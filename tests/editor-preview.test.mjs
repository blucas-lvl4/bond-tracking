import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { authenticator, hashPassword } from '../server/auth.mjs'
import { previewServer } from '../server/preview.mjs'
import { seed } from '../server/seed.mjs'

for (const key of Object.keys(process.env)) if (key.startsWith('BOND_')) delete process.env[key]
const day = 86400000
async function account(role) {
  const id = role.toLowerCase()
  const password = randomUUID()
  const hash = await hashPassword(password)
  const expiresAt = new Date(Date.now() + day).toISOString()
  return {
    user: { id, name: 'Example ' + role, role, hash, expiresAt },
    authorization: 'Basic ' + Buffer.from(id + ':' + password).toString('base64'),
  }
}
const staff = await account('Staff')
const viewer = await account('Viewer')

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'editor-fixture-'))
  const dir = join(root, 'store')
  const dist = join(root, 'dist')
  mkdirSync(dist)
  writeFileSync(join(dist, 'index.html'), 'Synthetic demo')
  const users = join(root, 'users.json')
  const save = (overrides) =>
    writeFileSync(users, JSON.stringify([viewer.user, { ...staff.user, ...overrides }]))
  save()
  process.env.BOND_USERS_FILE = users
  process.env.BOND_KEY_FILE = join(root, 'demo.key')
  writeFileSync(process.env.BOND_KEY_FILE, randomBytes(32).toString('hex'))
  process.env.BOND_DEMO_EDITING = '1'
  let server, origin
  async function close() {
    if (server?.listening) await new Promise((resolve) => server.close(resolve))
  }
  async function start() {
    await close()
    server = previewServer(dir, dist)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origin = 'http://127.0.0.1:' + server.address().port
  }
  t.after(async () => {
    await close()
    delete process.env.BOND_USERS_FILE
    delete process.env.BOND_KEY_FILE
    delete process.env.BOND_DEMO_EDITING
    rmSync(root, { recursive: true, force: true })
  })
  async function request(account, path, expected = 200, body, headers) {
    const res = await fetch(origin + path, {
      method: body ? 'POST' : 'GET',
      body: body && JSON.stringify(body),
      headers: {
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
        authorization: account.authorization,
        ...headers,
      },
    })
    assert.equal(res.status, expected, account.user.role + ' ' + path + ' ' + (body?.action ?? ''))
    assert.equal(res.headers.get('cache-control'), 'no-store')
    return res
  }
  const get = async (who, path = '/api/data') => (await request(who, path)).json()
  const send = async (action, payload, expected = 200, who = staff) =>
    (await (await request(who, '/api/action', expected, { action, payload })).json()).id
  return { start, dir, users, save, request, get, send }
}

test('demo editors require explicit opt-in and expiring Staff accounts, including on cached requests', async (t) => {
  const { dir, users, save } = fixture(t)
  delete process.env.BOND_DEMO_EDITING
  assert.throws(() => previewServer(dir), /expiration and preview permissions/)
  process.env.BOND_DEMO_EDITING = '1'
  for (const invalid of [
    { role: 'Administrator' },
    { expiresAt: undefined },
    { expiresAt: new Date(Date.now() + 31 * day).toISOString() },
  ]) {
    save(invalid)
    assert.throws(() => previewServer(dir), /expiration and preview permissions/)
  }
  save()
  let now = Date.parse(staff.user.expiresAt) - 1
  const login = authenticator(users, { preview: true, demoEditing: true, now: () => now })
  assert.equal((await login(staff.authorization)).role, 'Staff')
  now++
  assert.equal(await login(staff.authorization), null)
})

test('Staff work through a bond lifecycle with an isolated audit trail and no migration access', async (t) => {
  const { start, get, send, request } = fixture(t)
  await start()
  const initial = await get(viewer)
  const workspace = await get(staff)
  assert.equal(initial.user.role, 'Viewer')
  assert.equal(workspace.user.role, 'Staff')
  assert.equal(workspace.demo, true)
  assert.equal(workspace.staging, false)
  assert.equal(workspace.bonds.length, seed().bonds.length)
  assert.deepEqual(
    workspace.bonds.map((b) => b.id),
    initial.bonds.map((b) => b.id),
  )
  for (const who of [staff, viewer]) {
    for (const path of ['/api/import-index', '/api/imports', '/api/imports/progress', '/intake'])
      await request(who, path, 403)
    for (const op of ['preview', 'apply', 'rollback']) await request(who, '/api/imports/' + op, 403, {})
    await send('import', {}, 403, who)
  }
  for (const op of ['bond', 'issue', 'renew', 'note', 'invoice', 'entry', 'party', 'reference', 'receipts'])
    await send(op, {}, 403, viewer)
  const edit = { ...workspace.bonds[0], description: 'Staff only detail' }
  await request(staff, '/api/action', 403, { action: 'bond', payload: edit }, { 'x-forwarded-proto': 'http' })
  await request(
    staff,
    '/api/action',
    415,
    { action: 'bond', payload: edit },
    { 'content-type': 'text/plain' },
  )
  await send('bond', edit)
  const principal = await send('party', { role: 'Principal', name: 'Synthetic Company' })
  const bondId = await send('bond', {
    principal,
    number: 'EDIT-001',
    caseNumber: 'CASE-001',
    status: 'Unissued',
    category: 'Probate',
    type: 'Administrator',
    office: 'Los Angeles',
    flags: [],
    amount: 10000,
    premium: 50.25,
    anniversary: '2027-01-02',
    suretyPercent: 60,
  })
  const read = async () => (await get(staff)).bonds.find((b) => b.id === bondId)
  const original = await read()
  await send('bond', { ...original, premium: 55.25 })
  await send('bond', original, 409)
  await send('issue', { ...(await read()), issued: '2026-01-02' })
  const issued = await read()
  assert.equal(issued.status, 'Open')
  assert.equal(issued.premium, 55.25)
  await send('renew', { ...issued, anniversary: '2028-01-02', premium: 70 })
  const noteId = await send('note', { bondId, text: 'Synthetic note', pinned: false, author: 'Unknown' })
  const state = await get(staff)
  const linked = (row) => row.bondId === bondId
  assert.equal(state.bonds.find((b) => b.id === edit.id).description, edit.description)
  assert.equal(state.renewals.find(linked).anniversary, '2028-01-02')
  const note = state.notes.find((n) => n.id === noteId)
  assert.equal(note.author, staff.user.name)
  await send('note', { ...note, pinned: true })
  assert.deepEqual(
    state.invoices
      .filter(linked)
      .map((i) => [i.batch, i.amount, i.due, i.status])
      .sort(),
    [
      ['Daily', 55.25, '2026-01-02', 'Draft'],
      ['Monthly', 70, '2027-01-02', 'Draft'],
    ],
  )
  const invoiceId = await send('invoice', {
    bondId,
    amount: 12.34,
    status: 'Draft',
    issued: '2026-03-01',
    due: '2026-03-15',
    batch: 'Daily',
  })
  const draft = (await get(staff)).invoices.find((i) => i.id === invoiceId)
  await send('invoice', { ...draft, status: 'Posted' })
  await send('entry', { invoiceId, kind: 'Receipt', date: '2026-03-15', amount: 12.34 })
  const history = await get(staff, '/api/audit?bondId=' + bondId)
  const actions = history
    .filter((e) => e.actorId === staff.user.id && e.source === 'server')
    .map((e) => e.action)
  for (const event of [
    'Created bond',
    'Updated bond',
    'Issued bond',
    'Renewed bond',
    'Recorded renewal',
    'Created note',
    'Pinned note',
    'Created invoice',
    'Posted invoice',
    'Recorded receipt',
  ])
    assert.ok(actions.includes(event), event)
  assert.deepEqual(history.find((e) => e.action === 'Updated bond').changes.premium, [50.25, 55.25])
  assert.deepEqual(await get(viewer), initial)
  assert.ok(!(await get(viewer, '/api/audit')).some((e) => e.actorId === staff.user.id || linked(e)))
  assert.ok(!(await get(viewer, '/api/recent')).some(linked))
})

test('Staff scans persist encrypted across restart, validate type and size, and stay private from Viewer', async (t) => {
  const { start, dir, get, send, request } = fixture(t)
  await start()
  const bondId = (await get(staff)).bonds[0].id
  const pdf = Buffer.from('%PDF-1.7\n% Synthetic private scan\n' + ' '.repeat(40000) + '\n%%EOF\n')
  const scan = { bondId, name: 'Synthetic.pdf', base64: pdf.toString('base64') }
  const png = {
    bondId,
    name: 'Image.png',
    base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  }
  const jpeg = {
    bondId,
    name: 'Image.jpeg',
    base64:
      '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==',
  }
  await send('document', png, 403, viewer)
  await send('document', { ...scan, name: 'Image.png' }, 415)
  await send('document', { ...scan, name: 'file.html' }, 415)
  await send('document', { ...scan, base64: Buffer.from('%PDF-1.7\ntruncated').toString('base64') }, 415)
  await send('document', { ...scan, name: '../Synthetic.pdf' }, 400)
  const oversized = Buffer.alloc(32 * 1024 * 1024 + 1, 32)
  oversized.write('%PDF-1.7\n')
  oversized.write('%%EOF\n', oversized.length - 6)
  await send('document', { ...scan, base64: oversized.toString('base64') }, 400)
  const id = await send('document', scan)
  await send('document', scan, 409)
  await send('document', png)
  await send('document', jpeg)
  const path = '/api/documents/' + id
  async function verify() {
    const files = (await get(staff)).documents
    assert.equal(files.length, 3)
    const stored = files.find((d) => d.id === id)
    assert.equal(stored.bondId, bondId)
    assert.equal(stored.size, pdf.length)
    assert.equal(stored.name, scan.name)
    const download = await request(staff, path)
    assert.equal(download.headers.get('content-type'), 'application/octet-stream')
    assert.match(download.headers.get('content-disposition'), /^attachment;.*Synthetic\.pdf$/)
    assert.ok(Buffer.from(await download.arrayBuffer()).equals(pdf))
    await request(viewer, path, 403)
    assert.deepEqual((await get(viewer)).documents, [])
    assert.ok(!JSON.stringify(await get(viewer, '/api/audit')).includes(scan.name))
  }
  await verify()
  await start()
  await verify()
  const history = await get(staff, '/api/audit?bondId=' + bondId)
  const events = history.filter((e) => e.entityId === id && e.actorId === staff.user.id)
  assert.deepEqual(
    events.map((e) => e.action),
    ['Downloaded document', 'Downloaded document', 'Uploaded document'],
  )
  assert.ok(!JSON.stringify(history).includes(scan.base64))
  const files = readdirSync(dir, { recursive: true }).filter((p) => p.endsWith('.bsv'))
  assert.equal(files.length, 3)
  for (const file of files) {
    const bytes = readFileSync(join(dir, file))
    assert.equal(bytes.toString('ascii', 0, 4), 'BSV1')
    assert.ok(!bytes.includes('Synthetic private scan'))
  }
})
