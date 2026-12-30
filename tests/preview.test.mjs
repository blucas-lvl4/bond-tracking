import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { authenticator, hashPassword } from '../server/auth.mjs'
import { limitPreviewAttempts, previewServer } from '../server/preview.mjs'
import { seed } from '../server/seed.mjs'

for (const key of Object.keys(process.env)) if (key.startsWith('BOND_')) delete process.env[key]
const password = randomUUID()
const hash = await hashPassword(password)
const asViewer = 'Basic ' + Buffer.from('viewer:' + password).toString('base64')
const day = 86400000
const viewer = {
  id: 'viewer',
  name: 'Example Viewer',
  role: 'Viewer',
  expiresAt: new Date(Date.now() + day).toISOString(),
  hash,
}

function configuration(t) {
  const root = mkdtempSync(join(tmpdir(), 'preview-fixture-'))
  const dir = join(root, 'store')
  const users = join(root, 'accounts.json')
  const key = join(root, 'test.key')
  process.env.BOND_USERS_FILE = users
  process.env.BOND_KEY_FILE = key
  const saveUser = (overrides) => writeFileSync(users, JSON.stringify([{ ...viewer, ...overrides }]))
  saveUser()
  writeFileSync(key, randomBytes(32).toString('hex'))
  t.after(() => {
    delete process.env.BOND_USERS_FILE
    delete process.env.BOND_KEY_FILE
    rmSync(root, { recursive: true, force: true })
  })
  return { dir, root, users, key, saveUser }
}

test('preview refuses missing, mixed and live workspace settings before any seed or demo fallback', (t) => {
  const { dir, key, users } = configuration(t)
  delete process.env.BOND_USERS_FILE
  assert.throws(() => previewServer(dir), /dedicated preview/)
  assert.throws(() => authenticator(undefined, { preview: true }), /user directory/)
  process.env.BOND_USERS_FILE = users
  delete process.env.BOND_KEY_FILE
  assert.throws(() => previewServer(dir), /dedicated preview/)
  process.env.BOND_KEY_FILE = key
  for (const name of ['BOND_STAGING', 'BOND_S3_BUCKET', 'BOND_S3_ENDPOINT', 'BOND_S3_REGION']) {
    process.env[name] = '1'
    try {
      assert.throws(() => previewServer(dir), /dedicated preview/)
    } finally {
      delete process.env[name]
    }
  }
  assert.equal(existsSync(dir), false)
  mkdirSync(dir)
  for (const file of ['bonds.sqlite', 'demo.sqlite']) {
    const path = join(dir, file)
    writeFileSync(path, 'untouched')
    assert.throws(() => previewServer(dir), /separate preview/)
    assert.equal(readFileSync(path, 'utf8'), 'untouched')
    rmSync(path)
  }
  assert.equal(existsSync(join(dir, 'preview')), false)
})

test('preview requires bounded Viewer accounts and enforces expiry on cached Basic requests', async (t) => {
  const { dir, users, saveUser } = configuration(t)
  for (const invalid of [
    { role: 'Administrator' },
    { role: 'Staff' },
    { expiresAt: undefined },
    { expiresAt: null },
    { expiresAt: 'no expiration' },
    { expiresAt: new Date(Date.now() + 31 * day).toISOString() },
  ]) {
    saveUser(invalid)
    assert.throws(() => previewServer(dir), /expiration and preview permissions/)
  }
  assert.equal(existsSync(dir), false)
  saveUser()
  let now = Date.parse(viewer.expiresAt) - 1
  const login = authenticator(users, { preview: true, now: () => now })
  assert.deepEqual(await login(asViewer), { id: 'viewer', name: 'Example Viewer', role: 'Viewer' })
  now++
  assert.equal(await login(asViewer), null)
  assert.equal(await authenticator(users, { preview: true, now: () => now })(asViewer), null)
})

test('preview throttles failures by final proxy address and resets the limit after the window', async () => {
  let now = 0
  let calls = 0
  const check = limitPreviewAttempts(
    async () => {
      calls++
      return null
    },
    () => now,
  )
  for (let i = 0; i < 6; i++) await check('invalid', '192.0.2.' + i + ', 192.0.2.99')
  assert.equal(await check(undefined, '192.0.2.99'), null)
  await assert.rejects(check('invalid', '192.0.2.99'), (e) => e.status === 429)
  assert.equal(calls, 6)
  await check('invalid', '192.0.2.100')
  now += 60000
  await check('invalid', '192.0.2.99')
  assert.equal(calls, 8)
})

test('preview requires HTTPS and authentication for HTML, assets and APIs and only allows audit writes', async (t) => {
  const { root, dir } = configuration(t)
  const dist = join(root, 'dist')
  mkdirSync(dist)
  writeFileSync(join(dist, 'index.html'), 'Synthetic app')
  writeFileSync(join(dist, 'fixture.js'), 'fixture')
  const server = previewServer(dir, dist)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const origin = 'http://127.0.0.1:' + server.address().port
    const proxy = { 'x-forwarded-proto': 'https', 'x-forwarded-for': '192.0.2.5' }
    const headers = { ...proxy, authorization: asViewer }
    const get = (path) => fetch(origin + path, { headers })
    const post = (action, payload = {}) =>
      fetch(origin + '/api/action', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ action, payload }),
      })
    assert.deepEqual(await (await fetch(origin + '/health')).json(), { ok: true })
    const clear = await fetch(origin + '/')
    assert.equal(clear.status, 403)
    assert.equal(clear.headers.has('www-authenticate'), false)
    for (const path of ['/', '/fixture.js', '/api/data', '/api/audit']) {
      const denied = await fetch(origin + path, { headers: proxy })
      assert.equal(denied.status, 401)
      assert.match(denied.headers.get('www-authenticate'), /^Basic /)
      assert.equal(denied.headers.get('cache-control'), 'no-store')
    }
    const invalid = await fetch(origin + '/', { headers: { ...proxy, authorization: 'Basic Zm9vOmJhcg==' } })
    assert.equal(invalid.status, 401)
    const page = await get('/')
    assert.equal(await page.text(), 'Synthetic app')
    assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow')
    assert.doesNotMatch(page.headers.get('content-security-policy'), /wss:/)
    assert.equal(await (await get('/fixture.js')).text(), 'fixture')
    const data = await (await get('/api/data')).json()
    assert.equal(data.demo, true)
    assert.equal(data.staging, false)
    assert.equal(data.user.role, 'Viewer')
    assert.equal(data.bonds.length, seed().bonds.length)
    assert.deepEqual(data.documents, [])
    for (const path of [
      '/api/import-index',
      '/api/imports',
      '/api/imports/progress',
      '/api/documents/sample',
      '/intake',
    ])
      assert.equal((await get(path)).status, 403)
    for (const op of ['bond', 'renew', 'issue', 'note', 'document', 'entry', 'invoice', 'party'])
      assert.equal((await post(op)).status, 403)
    assert.equal((await post('log', { target: 'x'.repeat(32768) })).status, 413)
    assert.equal((await post('log', { action: 'Viewed dashboard', target: 'Sample data' })).status, 200)
    const audit = await (await get('/api/audit')).json()
    assert.ok(
      audit.some((e) => e.actorId === 'viewer' && e.action === 'Viewed dashboard' && e.source === 'client'),
    )
    assert.ok(audit.some((e) => e.actorId === 'viewer' && e.action === 'Rejected bond'))
    assert.ok(audit.some((e) => e.actorId === 'anonymous' && e.action === 'Failed sign-in'))
    for (const secret of [password, hash, asViewer])
      assert.ok(!JSON.stringify({ audit, data }).includes(secret))
    assert.deepEqual(await (await get('/api/data')).json(), data)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
  const db = readFileSync(join(dir, 'preview', 'demo.sqlite'))
  assert.ok(!db.includes('SQLite format') && !db.includes('Example Viewer'))
})
