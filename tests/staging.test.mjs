import { verifyBatch } from '../server/verify.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { app } from '../server/app.mjs'
import { review } from '../server/intake.mjs'
import { approve, stagingStore } from '../server/staging.mjs'
import { Store } from '../server/store.mjs'

const host = 'bond-staging.localhost:4291'
const batch = {
  source: 'manual',
  label: 'Staging test',
  rows: [
    {
      legacyId: 'fixture-001',
      number: 'TEST-001',
      office: 'LA',
      status: 'O',
      files: ['example/archive.pdf'],
      ledger: [['Amount'], ['42.00']],
    },
  ],
}

// node --test runs this file in its own process. Never inherit real storage or user settings.
for (const key of [
  'BOND_USERS_FILE',
  'BOND_S3_BUCKET',
  'BOND_S3_REGION',
  'BOND_S3_ENDPOINT',
  'BOND_KEY_FILE',
])
  delete process.env[key]

function workspace(t, close) {
  const root = mkdtempSync(join(tmpdir(), 'bond-staging-test-'))
  const dir = join(root, 'data')
  const key = join(root, 'test.key')
  process.env.BOND_KEY_FILE = key
  t.after(async () => {
    try {
      await close?.()
    } finally {
      delete process.env.BOND_KEY_FILE
      rmSync(root, { recursive: true, force: true })
    }
  })
  return { root, dir, key }
}

async function fixture(t, mode = 'staging') {
  let store, server
  const { root, dir } = workspace(t, async () => {
    if (server?.listening) await new Promise((done) => server.close(done))
    store?.db.close()
  })
  store =
    mode === 'staging'
      ? stagingStore(dir)
      : new Store(dir, mode === 'demo' ? () => ({}) : null, randomBytes(32))
  const auth = mode === 'staging' ? null : () => ({ id: 'admin', name: 'Test Admin', role: 'Administrator' })
  const dist = join(root, 'dist')
  mkdirSync(dist)
  writeFileSync(join(dist, 'index.html'), 'Private workspace')
  server = app(store, auth, dist)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  // Connect only to the ephemeral loopback listener and supply the browser's expected Host header.
  async function call(path, status = 200, { cookie, body, headers } = {}) {
    const req = request({
      hostname: '127.0.0.1',
      port: server.address().port,
      path,
      agent: false,
      method: body === undefined ? 'GET' : 'POST',
      headers: { host, 'content-type': 'application/json', ...(cookie && { cookie }), ...headers },
    })
    const response = once(req, 'response')
    req.end(body instanceof URLSearchParams ? body.toString() : JSON.stringify(body))
    const [res] = await response
    const raw = await text(res)
    assert.equal(res.statusCode, status, path + ' returned HTTP ' + res.statusCode)
    assert.equal(res.headers['cache-control'], 'no-store')
    return {
      headers: res.headers,
      body: res.headers['content-type']?.includes('application/json') ? JSON.parse(raw) : raw,
    }
  }
  async function pair(actor) {
    const { headers, body } = await call('/')
    const id = body.match(/Request <b>([a-f0-9]{12})<\/b>/)?.[1]
    assert.ok(id)
    const [issued] = headers['set-cookie']
    assert.match(issued, /^__Host-bond-pilot=[0-9a-f]{64};/)
    for (const attribute of ['HttpOnly', 'Secure', 'Path=/', 'SameSite=Strict', 'Max-Age=43200'])
      assert.ok(issued.split('; ').includes(attribute))
    assert.doesNotMatch(issued, /Domain=/i)
    const cookie = issued.split(';')[0]
    const token = cookie.split('=')[1]
    assert.ok(!body.includes(token))
    if (actor) approve(store, id, actor)
    return { id, cookie }
  }
  return { store, dir, call, pair }
}

test('staging creates a private key once and never replaces a missing or invalid key for an existing database', (t) => {
  const { dir, key } = workspace(t)
  const store = stagingStore(dir)
  store.db.close()
  const initial = readFileSync(key, 'utf8')
  assert.match(initial, /^[0-9a-f]{64}$/)
  if (process.platform !== 'win32') assert.equal(statSync(key).mode & 0o777, 0o600)
  stagingStore(dir).db.close()
  assert.equal(readFileSync(key, 'utf8'), initial)
  writeFileSync(key, randomBytes(32).toString('hex'))
  assert.throws(() => stagingStore(dir))
  writeFileSync(key, 'invalid')
  assert.throws(() => stagingStore(dir), /storage key/)
  assert.equal(readFileSync(key, 'utf8'), 'invalid')
  rmSync(key)
  assert.throws(() => stagingStore(dir), /Restore the staging key/)
  assert.equal(existsSync(key), false)
})

test('staging rejects mixed settings before creating a key or database', (t) => {
  const { dir, key } = workspace(t)
  for (const name of ['BOND_USERS_FILE', 'BOND_S3_BUCKET']) {
    process.env[name] = 'synthetic'
    try {
      assert.throws(() => stagingStore(dir), /isolated staging/)
    } finally {
      delete process.env[name]
    }
  }
  delete process.env.BOND_KEY_FILE
  assert.throws(() => stagingStore(dir), /isolated staging/)
  assert.equal(existsSync(key), false)
  assert.equal(existsSync(dir), false)
})

test('only a paired browser can load the private app, data, audit, attachments or imports', async (t) => {
  const { call, pair, store, dir } = await fixture(t)
  assert.deepEqual((await call('/health')).body, { ok: true })
  await call('/', 403, { headers: { host: 'localhost:4291' } })
  for (const path of [
    '/index.html',
    '/api/data',
    '/api/audit',
    '/api/documents/sample',
    '/api/imports',
    '/api/import-index',
  ])
    await call(path, 401)
  const { id, cookie } = await pair()
  const pending = await call('/', 200, { cookie })
  assert.ok(pending.body.includes(id))
  assert.equal(pending.headers['set-cookie'], undefined)
  await call('/api/data', 401, { cookie })
  await call('/api/imports/preview', 401, { body: batch, cookie })
  await call('/api/imports/apply', 401, { body: batch })
  await call('/api/action', 401, { cookie, body: {} })
  assert.throws(() => approve(store, id, ' invalid '), { status: 400 })
  // The approval command opens its own encrypted connection while the server is running.
  const operator = stagingStore(dir)
  try {
    approve(operator, id, 'test.operator')
  } finally {
    operator.db.close()
  }
  assert.throws(() => approve(store, id, 'other'), { status: 400 })
  await call('/api/data', 401)
  await call('/api/data', 403, { cookie, headers: { host: 'localhost:4291' } })
  const page = await call('/', 200, { cookie })
  assert.equal(page.body, 'Private workspace')
  assert.match(page.headers['content-security-policy'], /connect-src 'self';/)
  const { body } = await call('/api/data', 200, { cookie })
  assert.equal(body.staging, true)
  assert.equal(body.demo, false)
  assert.deepEqual(body.bonds, [])
  assert.deepEqual(body.user, { id: 'stage:test.operator', name: 'test.operator', role: 'Administrator' })
  const history = (await call('/api/audit', 200, { cookie })).body
  assert.equal(history.filter((e) => e.action === 'Requested staging access').length, 1)
  assert.ok(history.some((e) => e.action === 'Rejected staging access' && e.actorId === 'anonymous'))
  assert.ok(
    history.some(
      (e) => e.action === 'Approved staging browser' && e.actorId === body.user.id && e.target === id,
    ),
  )
  assert.ok(!JSON.stringify([body, history]).includes(cookie.split('=')[1]))
})

test('pending approvals expire after ten minutes and approved access expires after twelve hours', async (t) => {
  const { call, pair, store } = await fixture(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const first = await pair()
  now += 10 * 60 * 1000
  assert.throws(() => approve(store, first.id, 'operator'), { status: 400 })
  await call('/api/data', 401, first)
  const second = await pair('operator')
  now += 12 * 60 * 60 * 1000 - 1
  await call('/api/data', 200, second)
  now++
  await call('/api/data', 401, second)
  await call('/api/imports/apply', 401, { ...second, body: batch })
  assert.throws(() => approve(store, second.id, 'operator'), { status: 400 })
  const replacement = await call('/', 200, second)
  assert.ok(!replacement.body.includes(second.id))
  assert.ok(replacement.headers['set-cookie'])
})

test('signout revokes only the current browser and records its operator', async (t) => {
  const { call, pair, store } = await fixture(t)
  const first = await pair('operator')
  const second = await pair('operator')
  await call('/api/signout', 403, { ...first, body: {}, headers: { 'sec-fetch-site': 'cross-site' } })
  await call('/api/data', 200, first)
  const { headers } = await call('/api/signout', 204, { ...first, body: {} })
  assert.match(headers['set-cookie'][0], /^__Host-bond-pilot=;.*Max-Age=0/)
  await call('/api/data', 401, first)
  await call('/api/signout', 401, { ...first, body: {} })
  await call('/api/data', 200, second)
  assert.ok(
    store
      .history()
      .some(
        (e) =>
          e.action === 'Signed out of staging' && e.actorId === 'stage:operator' && e.target === first.id,
      ),
  )
})

test('staging HTTP preview, import and rollback enforce operator identity and keep archived billing separate', async (t) => {
  const { call, pair } = await fixture(t)
  const first = await pair('reviewer')
  const other = await pair('other')
  await call('/api/imports/preview', 405, first)
  await call('/api/imports/preview', 415, {
    ...first,
    body: batch,
    headers: { 'content-type': 'text/plain' },
  })
  await call('/api/imports/preview', 403, {
    ...first,
    body: batch,
    headers: { 'sec-fetch-site': 'cross-site' },
  })
  const preview = (await call('/api/imports/preview', 200, { ...first, body: batch })).body
  assert.equal(preview.ready, 1)
  assert.deepEqual(preview.errors, [])
  const body = { ...batch, token: preview.token }
  await call('/api/imports/apply', 409, { ...other, body })
  assert.deepEqual((await call('/api/data', 200, first)).body.bonds, [])
  const { batchId } = (await call('/api/imports/apply', 200, { ...first, body })).body
  assert.ok(batchId)
  const data = (await call('/api/data', 200, first)).body
  assert.equal(data.bonds.length, 1)
  assert.equal(data.bonds[0].legacy.batchId, batchId)
  assert.deepEqual(data.bonds[0].legacy.files, batch.rows[0].files)
  assert.deepEqual([data.documents, data.invoices, data.entries], [[], [], []])
  const history = (await call('/api/imports', 200, first)).body
  assert.equal(history[0].actor, 'reviewer')
  assert.equal(history[0].id, batchId)
  await call('/api/imports/rollback', 200, { ...first, body: { batchId } })
  assert.deepEqual((await call('/api/data', 200, first)).body.bonds, [])
  assert.equal((await call('/api/imports', 200, first)).body[0].rolledBack, true)
  const audit = (await call('/api/audit', 200, first)).body
  for (const action of ['Previewed bond import', 'Imported bond batch', 'Rolled back bond batch'])
    assert.ok(audit.some((e) => e.action === action && e.actorId === 'stage:reviewer'))
  assert.ok(audit.some((e) => e.action === 'Rejected apply' && e.actorId === 'stage:other'))
})

for (const mode of ['demo', 'authenticated']) {
  test(mode + ' HTTP administrators cannot access staging imports', async (t) => {
    const { call, store } = await fixture(t, mode)
    assert.throws(() => review(store, 'open', []), { status: 403 })
    await call('/intake', 405, form(batch.rows))
    await call('/api/imports', 403)
    for (const op of ['preview', 'apply', 'rollback']) await call('/api/imports/' + op, 403, { body: batch })
    const { body } = await call('/api/data')
    assert.equal(body.staging, false)
    assert.deepEqual(body.bonds, [])
  })
}

function form(rows, headers = {}) {
  return {
    body: new URLSearchParams({ rows: JSON.stringify(rows) }),
    headers: {
      origin: 'http://' + host,
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/x-www-form-urlencoded',
      ...headers,
    },
  }
}

async function queue(call, rows = batch.rows) {
  const { body, headers } = await call('/intake', 200, form(rows))
  assert.equal(headers['set-cookie'], undefined)
  assert.doesNotMatch(body, /TEST-001|archive\.pdf/)
  const id = body.match(/Receipt ([0-9a-f-]{36})/)?.[1]
  assert.ok(id)
  return id
}

test('one-way intake defaults to closed and accepts only the local form while open', async (t) => {
  const { call, store, pair } = await fixture(t)
  await call('/intake', 403)
  await call('/intake', 403, form(batch.rows))
  assert.equal(review(store, 'open', []).minutes, 30)
  const page = await call('/intake')
  assert.match(page.body, /<form method="post" action="\/intake"/)
  assert.equal(page.headers['set-cookie'], undefined)
  for (const headers of [
    { host: 'localhost:4291' },
    { origin: 'http://example.invalid' },
    { 'sec-fetch-site': 'cross-site' },
    { 'content-type': 'application/json' },
  ])
    await call('/intake', 403, form(batch.rows, headers))
  for (const rows of [[], Array(86).fill(batch.rows[0]), 'malformed']) await call('/intake', 400, form(rows))
  assert.ok(!store.history().some((e) => e.action === 'Queued QA sample'))
  const receipt = await queue(call)
  await call('/api/data', 401)
  await call('/api/imports/apply', 401, { body: { receipt } })
  assert.doesNotMatch((await call('/intake?receipt=' + receipt)).body, /TEST-001|archive\.pdf/)
  const operator = await pair('operator')
  await call('/api/intake', 404, operator)
  for (const op of ['preview', 'apply']) await call('/intake/' + op, 405, { ...operator, body: { receipt } })
  review(store, 'close', [])
  await call('/intake', 403)
  await call('/intake', 403, form(batch.rows))
  assert.equal(review(store, 'preview', [receipt]).ready, 1)
  assert.deepEqual(store.data({}).bonds, [])
})

test('intake closes after 30 minutes and unaccepted receipts expire after one hour', async (t) => {
  const { call, store } = await fixture(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  review(store, 'open', [])
  const receipt = await queue(call)
  now += 30 * 60 * 1000
  await call('/intake', 403)
  await call('/intake', 403, form(batch.rows))
  assert.equal(review(store, 'preview', [receipt]).ready, 1)
  now += 30 * 60 * 1000
  for (const op of ['preview', 'apply']) assert.throws(() => review(store, op, [receipt]), /expired receipt/)
  assert.deepEqual(store.data({}).bonds, [])
})

test('intake review reports invalid and duplicate rows without writing a partial batch or printing source data', async (t) => {
  const { call, store } = await fixture(t)
  review(store, 'open', [])
  const valid = await queue(call)
  const invalid = await queue(call, [null, { ...batch.rows[0], notes: { length: 'confidential' } }])
  const summary = review(store, 'apply', [valid, invalid])
  assert.equal(summary.ready, 1)
  assert.equal(summary.errors.length, 2)
  assert.doesNotMatch(JSON.stringify(summary), /confidential|TEST-001|archive\.pdf/)
  const duplicate = await queue(call)
  const repeated = review(store, 'apply', [valid, duplicate])
  assert.equal(repeated.skipped, 1)
  assert.equal(repeated.batchId, undefined)
  assert.deepEqual(store.data({}).bonds, [])
})

test('local review combines receipts up to 85 records, consumes them on apply and closes intake', async (t) => {
  const { call, store } = await fixture(t)
  review(store, 'open', [])
  const rows = Array.from({ length: 84 }, (_, i) => ({
    ...batch.rows[0],
    legacyId: 'bulk-' + i,
    number: 'BULK-' + i,
    amount: 10,
    premium: 1,
    suretyPercent: 15,
  }))
  const receipts = [await queue(call), await queue(call, rows)]
  assert.throws(() => review(store, 'apply', [...receipts, receipts[0]]), /limit exceeded/)
  const preview = review(store, 'preview', receipts)
  assert.equal(preview.ready, 85)
  assert.equal(preview.files, 85)
  assert.deepEqual(store.data({}).bonds, [])
  const { batchId } = review(store, 'apply', receipts)
  assert.ok(batchId)
  const verified = verifyBatch(store, batchId)
  assert.equal(verified.active, 85)
  assert.equal(verified.auditedBonds, 85)
  assert.equal(verified.uniqueSourceIds, 85)
  assert.equal(verified.ledgerRows, 85)
  assert.equal(verified.references, 85)
  assert.equal(verified.localInvoices, 0)
  assert.equal(verified.databaseIntegrity, true)
  assert.doesNotMatch(JSON.stringify(verified), /TEST-001|archive\.pdf/)
  await call('/intake', 403)
  const { bonds, documents, invoices, entries } = store.data({})
  assert.equal(bonds.length, 85)
  assert.ok(bonds.every((b) => b.legacy.source === 'qa' && b.legacy.batchId === batchId))
  assert.deepEqual([documents, invoices, entries], [[], [], []])
  for (const id of receipts) {
    assert.throws(() => review(store, 'apply', [id]), /expired receipt/)
    assert.ok(
      store
        .history()
        .some((e) => e.action === 'Accepted QA receipt' && e.entityId === batchId && e.target === id),
    )
  }
})
