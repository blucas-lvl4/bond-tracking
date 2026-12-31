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
  await send('note', { ...note, pinned: true }, 409)
  await send('note', { ...note, expected: note, pinned: true })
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

test('demo collection settings, optional dates and firm links are validated and persisted', async (t) => {
  const { start, get, send } = fixture(t)
  await start()
  const data = await get(staff)
  const b = data.bonds[0]
  const firmId = await send('party', {
    role: 'Law firm',
    name: 'Fictional firm',
    branch: 'South',
    city: 'Example',
    state: 'CA',
    zip: '00000',
  })
  const attorney = await send('party', {
    role: 'Attorney',
    name: 'Sample Attorney',
    company: 'Incorrect',
    firmId,
  })
  await send('party', { role: 'Principal', name: 'Sample Principal', firmId }, 400)
  await send('party', { id: firmId, role: 'Law firm', name: 'New name' }, 409)
  const patch = {
    ...b,
    attorney,
    terms: 3,
    discount: 12.5,
    mailTo: 'Paralegal',
    accountStatus: '3rd Reminder',
    invoiceNote: 'Sample reminder',
    additionalDate: '2027-01-10',
    additionalLabel: 'File review',
  }
  await send('bond', { ...patch, terms: 0 }, 400)
  await send('bond', { ...patch, additionalLabel: '' }, 400)
  await send('bond', { ...patch, mailTo: 'Other' }, 400)
  await send('bond', { ...patch, accountStatus: 'Bad option' }, 400)
  await send('bond', patch)
  await start()
  const after = await get(staff)
  assert.equal(after.parties.find((p) => p.id === attorney).company, 'Fictional firm')
  const updated = after.bonds.find((r) => r.id === b.id)
  for (const k of [
    'terms',
    'discount',
    'additionalDate',
    'additionalLabel',
    'invoiceNote',
    'mailTo',
    'accountStatus',
    'attorney',
  ])
    assert.equal(updated[k], patch[k])
  const court = after.references.find((r) => r.kind === 'Court' && r.name !== updated.court)
  await send('reference', { ...court, inactive: true, county: 'Example', underwriter: 'Sample Writer' })
  await send('bond', { ...updated, court: court.name }, 400)
  const savedCourt = (await get(staff)).references.find((r) => r.id === court.id)
  await send('reference', { ...savedCourt, inactive: false })
  await send('bond', { ...updated, court: court.name, accountStatus: '' })
  assert.equal((await get(staff)).bonds.find((r) => r.id === b.id).accountStatus, undefined)
})

test('sample receipt corrections preserve originals, reject stale batches and feed reports after restart', async (t) => {
  const { start, get, send } = fixture(t)
  await start()
  const initial = await get(staff)
  const [a, b] = initial.entries.filter((e) => e.kind === 'Receipt')
  const change = {
    field: 'date',
    reason: 'Sample correction',
    date: '2034-01-01',
    rows: [{ id: a.id, revision: '' }],
  }
  await send('receiptupdate', change, 403, viewer)
  await send('receiptupdate', { ...change, reason: '' }, 400)
  await send('receiptupdate', { ...change, rows: [...change.rows, ...change.rows] }, 400)
  await send('receiptupdate', change)
  await send('receiptupdate', { ...change, rows: [{ id: b.id, revision: '' }, ...change.rows] }, 409)
  const next = await get(staff)
  const row = next.entries.find((e) => e.id === a.id)
  assert.equal(row.date, change.date)
  assert.equal(row.originalDate, a.date)
  assert.equal(row.depositDate, a.depositDate)
  assert.equal(next.entries.find((e) => e.id === b.id).date, b.date)
  const carrier = (e) =>
    initial.bonds.find((b) => b.id === initial.invoices.find((i) => i.id === e.invoiceId).bondId)
  const markLine = (e) => ({
    id: e.id,
    revision: e.revision || '',
    payee: carrier(e).surety,
    share: carrier(e).suretyPercent,
  })
  const other = initial.entries.find((e) => e.kind === 'Receipt' && carrier(e).surety !== carrier(a).surety)
  const mark = {
    field: 'surety',
    check: 'MOCK-01',
    reason: 'Sample payout',
    date: '2034-01-02',
    rows: [markLine(row)],
  }
  await send('receiptupdate', { ...mark, rows: [markLine(row), markLine(other)] }, 400)
  await send('receiptupdate', { ...mark, rows: [{ ...markLine(row), share: 52.01 }] }, 409)
  await send('receiptupdate', { ...mark, check: '' }, 400)
  await send('receiptupdate', mark)
  await send('receiptupdate', mark, 409)
  await start()
  const final = (await get(staff)).entries.find((e) => e.id === a.id)
  assert.equal(final.suretyDate, mark.date)
  assert.equal(final.checkPayee, carrier(a).surety)
  assert.equal(final.checkPercent, carrier(a).suretyPercent)
  assert.equal(final.suretyCheck, mark.check)
  assert.equal(final.amount, a.amount)
  assert.equal(final.date, change.date)
  assert.equal(final.originalDate, a.date)
  const bondId = initial.invoices.find((i) => i.id === a.invoiceId).bondId
  const events = await get(staff, '/api/audit?bondId=' + bondId)
  assert.ok(
    events.some(
      (e) =>
        e.action === 'Corrected receipt post date' &&
        e.actorId === staff.user.id &&
        e.changes.originalDate[1] === a.date,
    ),
  )
  assert.ok(
    events.some(
      (e) => e.action === 'Recorded sample surety check' && e.changes.suretyCheck[1] === mark.check,
    ),
  )
  assert.ok(!(await get(viewer)).entries.some((e) => e.revision))
})

test('adjustments, returns and credit refunds use current balances and roll back together on a stale line', async (t) => {
  const { start, get, send } = fixture(t)
  await start()
  const b = (await get(staff)).bonds.find((b) => !b.flags.includes('No invoice'))
  const i = {
    bondId: b.id,
    amount: 100,
    status: 'Posted',
    batch: 'Daily',
    issued: '2027-01-01',
    due: '2027-02-01',
  }
  const a = await send('invoice', i)
  const c = await send('invoice', i)
  const first = { invoiceId: a, balance: 10000, amount: -150 }
  const second = { invoiceId: c, balance: 10000, amount: 50 }
  const batch = {
    kind: 'Adjustment',
    date: '2027-01-04',
    reference: 'Sample recalculation',
    rows: [first, second],
  }
  await send('ledgerbatch', batch, 403, viewer)
  await send('ledgerbatch', { ...batch, rows: [first, { ...second, balance: 10001 }] }, 409)
  await send('ledgerbatch', batch)
  await send('ledgerbatch', batch, 409)
  await send(
    'ledgerbatch',
    { ...batch, kind: 'Refund check', rows: [{ invoiceId: a, balance: -5000, amount: 50.01 }] },
    400,
  )
  await send('ledgerbatch', {
    ...batch,
    kind: 'Refund check',
    rows: [{ invoiceId: a, balance: -5000, amount: 50 }],
  })
  await send('ledgerbatch', {
    ...batch,
    kind: 'Return premium',
    rows: [{ invoiceId: c, balance: 15000, amount: 150 }],
  })
  const state = await get(staff)
  for (const id of [a, c]) {
    const entries = state.entries.filter((e) => e.invoiceId === id)
    assert.equal(entries.length, 2)
    assert.equal(
      entries.reduce((v, e) => v + (e.kind === 'Adjustment' ? 1 : -1) * e.amount, 100),
      0,
    )
    assert.ok(entries.every((e) => e.postedById === staff.user.id))
  }
})

function profileApi(request, id) {
  const header = { 'X-Demo-Profile': id }
  return {
    read: async (path = '/api/data', expected = 200) =>
      (await request(staff, path, expected, undefined, header)).json(),
    submit: async (action, payload, expected = 200) =>
      (await (await request(staff, '/api/action', expected, { action, payload }, header)).json()).id,
    file: (id, expected = 200) => request(staff, '/api/documents/' + id, expected, undefined, header),
  }
}

test('access profiles combine roles and scope the workspace, actions, contact edits, downloads and history', async (t) => {
  const { start, get, request, send } = fixture(t)
  await start()
  const owner = await get(staff)
  assert.equal(owner.admin.roles.length, 5)
  assert.equal((await get(viewer)).admin, undefined)
  await request(viewer, '/api/data', 403, undefined, { 'X-Demo-Profile': 'alex' })
  await send('adminoffice', {}, 403, viewer)
  await profileApi(request, 'robin').read('/api/data', 403)
  await profileApi(request, 'unknown').read('/api/data', 403)
  const restricted = profileApi(request, 'zoe')
  const agent = profileApi(request, 'leo')
  const multi = profileApi(request, 'sam')
  const finance = profileApi(request, 'nora')
  const audit = profileApi(request, 'avery')
  const la = owner.bonds.find((b) => b.office === 'Los Angeles')
  const sd = owner.bonds.find((b) => b.office === 'San Diego')
  const other = owner.bonds.find((b) => !['Los Angeles', 'San Diego'].includes(b.office))
  const snapshot = await restricted.read()
  assert.equal(snapshot.access.homeOffice, 'Los Angeles')
  assert.ok(snapshot.access.preview)
  assert.equal(snapshot.admin, undefined)
  assert.ok(snapshot.bonds.length > 0 && snapshot.bonds.every((b) => b.office === 'Los Angeles'))
  const ids = new Set(snapshot.bonds.map((b) => b.id))
  for (const row of [...snapshot.notes, ...snapshot.renewals]) assert.ok(ids.has(row.bondId))
  for (const key of ['entries', 'invoices', 'documents']) assert.deepEqual(snapshot[key], [])
  await restricted.submit('note', { bondId: la.id, text: 'Should not save' }, 403)
  await restricted.submit('adminuser', {}, 403)
  await restricted.read('/api/audit', 403)
  assert.deepEqual(await restricted.read('/api/recent'), [])
  const both = await multi.read()
  assert.ok(
    both.access.permissions.includes('billing.ledger') && both.access.permissions.includes('bonds.edit'),
  )
  assert.deepEqual(both.access.offices, ['Los Angeles', 'San Diego'])
  assert.ok(both.invoices.length > 0 && both.entries.length > 0)
  assert.ok(both.entries.every((e) => both.invoices.some((i) => i.id === e.invoiceId)))
  const foreign = owner.invoices.find((i) => !both.bonds.some((b) => b.id === i.bondId))
  const rows = [{ invoiceId: both.invoices[0].id }, { invoiceId: foreign.id }]
  await multi.submit('receipts', { entries: rows }, 403)
  await multi.submit('ledgerbatch', { rows }, 403)
  await multi.submit('bond', other, 403)
  await multi.submit('bond', { ...sd, office: other.office }, 403)
  await multi.submit('reference', {}, 403)
  await agent.submit('note', { bondId: la.id, text: 'Outside' }, 403)
  await agent.submit('invoice', { bondId: sd.id }, 403)
  await finance.submit('issue', { id: sd.id }, 403)
  const note = await agent.submit('note', { bondId: sd.id, text: 'Scoped example', pinned: false })
  const after = await agent.read()
  assert.ok(after.notes.some((n) => n.id === note))
  assert.deepEqual(after.invoices, [])
  const log = await get(staff, '/api/audit?bondId=' + sd.id)
  const event = log.find((e) => e.entityId === note)
  assert.equal(event.actorId, staff.user.id)
  assert.match(event.actor, /Preview Leo Davis \(leo\)/)
  const shared = await send('party', { role: 'Principal', name: 'Shared sample' })
  await send('bond', { ...sd, principal: shared })
  await send('bond', { ...other, principal: shared })
  const sharedRow = (await agent.read()).parties.find((p) => p.id === shared)
  assert.ok(sharedRow.readOnly)
  await agent.submit('party', { ...sharedRow, name: 'Should fail' }, 403)
  const privateFirm = await send('party', { role: 'Law firm', name: 'Hidden Example Firm' })
  const contact = await agent.submit('party', {
    role: 'Attorney',
    name: 'Scoped sample',
    company: 'Hidden Example Firm',
  })
  const scoped = (await agent.read()).parties
  assert.ok(scoped.some((p) => p.id === contact) && !scoped.some((p) => p.id === privateFirm))
  await agent.submit('party', { ...scoped.find((p) => p.id === contact), firmId: privateFirm }, 403)
  const file = {
    bondId: sd.id,
    name: 'Scoped.pdf',
    base64: Buffer.from('%PDF-1.7\n% Sample scan\n' + ' '.repeat(40000) + '\n%%EOF\n').toString('base64'),
  }
  await agent.submit('document', { ...file, bondId: la.id }, 403)
  const fileId = await agent.submit('document', file)
  const laFileId = await send('document', { ...file, bondId: la.id })
  assert.deepEqual(
    (await agent.read()).documents.map((f) => f.id),
    [fileId],
  )
  await agent.file(laFileId, 403)
  await restricted.file(laFileId, 403)
  await finance.file(fileId, 403)
  assert.deepEqual((await finance.read()).documents, [])
  assert.equal(Buffer.from(await (await audit.file(fileId)).arrayBuffer()).toString('base64'), file.base64)
  const events = await audit.read('/api/audit')
  assert.ok(events.some((e) => e.entityId === fileId))
  assert.ok(events.every((e) => e.bondId && e.source !== 'client'))
  assert.ok((await profileApi(request, 'alex').read()).admin)
})

test('administration changes take effect on the next request and survive restart, including fixed demo bindings', async (t) => {
  const { start, get, request, send, save } = fixture(t)
  await start()
  const initial = await get(staff)
  const sd = initial.bonds.find((b) => b.office === 'San Diego')
  let version = initial.admin.version
  const role = {
    id: '',
    active: true,
    name: 'Intake',
    description: 'Intake staff',
    permissions: ['bonds.edit', 'audit.read'],
  }
  const roleId = await send('adminrole', { version: version++, record: role })
  const restricted = profileApi(request, 'leo')
  const leo = { ...initial.admin.users.find((u) => u.id === 'leo'), roleIds: [roleId] }
  await send('adminuser', { version: version++, record: leo })
  const snapshot = await restricted.read()
  assert.deepEqual(snapshot.access.roles, ['Intake'])
  await restricted.submit('issue', { id: sd.id }, 403)
  await restricted.submit('bond', { ...sd, id: '', status: ' Open ' }, 403)
  await restricted.submit('bond', { ...sd, description: 'Allowed edit' })
  const la = initial.bonds.find((b) => b.office === 'Los Angeles')
  await restricted.read('/api/audit?bondId=' + la.id, 403)
  const history = await restricted.read('/api/audit')
  assert.ok(history.some((e) => e.bondId === sd.id))
  assert.ok(history.every((e) => snapshot.bonds.some((b) => b.id === e.bondId)))
  assert.deepEqual(await restricted.read('/api/recent?office=Los%20Angeles'), [])
  await send('adminuser', { version: version - 1, record: leo }, 409)
  await send('adminuser', { version: version++, record: { ...leo, active: false } })
  await restricted.read('/api/data', 403)
  await restricted.submit('bond', sd, 403)
  const office = {
    id: '',
    code: 'EX',
    name: 'Example County',
    active: true,
    address: '',
    city: '',
    state: '',
    zip: '',
    phone: '',
    email: '',
  }
  const officeId = await send('adminoffice', { version: version++, record: office })
  const sample = { ...sd, number: 'EX-871', id: '', office: office.name }
  const id = await send('bond', sample)
  await send('adminoffice', { version: version++, record: { ...office, id: officeId, active: false } })
  await send('bond', { ...sample, number: 'EX-872' }, 400)
  const existing = (await get(staff)).bonds.find((b) => b.id === id)
  await send('bond', { ...existing, description: 'Historical bond' })
  await start()
  const restarted = await get(staff)
  assert.equal(restarted.admin.version, version)
  const log = await get(staff, '/api/audit')
  assert.ok(
    log.some(
      (e) =>
        e.entity === 'adminuser' &&
        e.entityId === 'leo' &&
        e.actorId === 'staff' &&
        e.changes.active?.[1] === false,
    ),
  )
  save({ demoProfile: 'leo' })
  await start()
  await request(staff, '/api/data', 403)
  save({ demoProfile: 'zoe' })
  await start()
  const bound = await get(staff)
  assert.equal(bound.access.preview, false)
  assert.ok(bound.bonds.length && bound.bonds.every((b) => b.office === 'Los Angeles'))
  await send('adminuser', {}, 403)
  await send('bond', la, 403)
  await profileApi(request, 'alex').read('/api/data', 403)
  assert.equal((await get(staff)).admin, undefined)
})

test('delegated code access excludes employee data, enforces office scope and records changes', async (t) => {
  const { start, get, send, request } = fixture(t)
  await start()
  const { admin } = await get(staff)
  let version = admin.version
  const update = async (action, record) => send(action, { version: version++, record })
  const catalog = admin.codes
  assert.deepEqual(
    ['status', 'court', 'title', 'ledger'].map((kind) => catalog.filter((c) => c.kind === kind).length),
    [12, 6, 8, 29],
  )
  const id = await update('adminrole', {
    id: '',
    active: true,
    name: 'Titles',
    description: 'Title editor',
    permissions: ['admin.title'],
  })
  const user = admin.users.find((u) => u.id === 'zoe')
  const modified = { ...user, roleIds: [id] }
  const restricted = profileApi(request, 'zoe')
  await update('adminuser', modified)
  assert.equal((await restricted.read()).admin, undefined)
  const row = { id: '', kind: 'title', code: 'PX', name: 'Sample title', category: '', active: true }
  await restricted.submit('admincode', { version, record: row }, 403)
  await update('adminuser', { ...modified, allOffices: true })
  const ready = await restricted.read()
  assert.equal(ready.admin.codes.length, 8)
  assert.deepEqual(ready.admin.users, [])
  assert.deepEqual(ready.admin.offices, [])
  assert.deepEqual(ready.admin.roles, [])
  assert.equal(ready.commissionRules, undefined)
  assert.equal(ready.officePrint, undefined)
  await restricted.submit('adminuser', { version, record: user }, 403)
  await restricted.submit('adminrole', { version, record: admin.roles[0] }, 403)
  await restricted.submit('adminoffice', { version, record: admin.offices[0] }, 403)
  await restricted.submit('admincode', { version, record: { ...row, kind: 'court' } }, 403)
  await restricted.submit(
    'admincode',
    { version, record: { ...row, id: catalog.find((c) => c.kind === 'court').id } },
    400,
  )
  const entry = await restricted.submit('admincode', { version: version++, record: row })
  assert.ok((await restricted.read()).admin.codes.some((c) => c.id === entry))
  const history = await get(staff, '/api/audit')
  assert.ok(
    history.some(
      (e) => e.entityId === entry && e.actorId === staff.user.id && e.changes.code[1] === row.code,
    ),
  )
  await start()
  assert.equal((await get(staff)).admin.version, version)
})

test('profile and office settings are projected only for their intended workflows', async (t) => {
  const { start, get, send, request } = fixture(t)
  await start()
  const { admin } = await get(staff)
  let version = admin.version
  const u = admin.users.find((u) => u.id === 'leo')
  const office = admin.offices.find((o) => o.id === 'SD')
  const text = {
    active: true,
    category: 'ALL',
    invoiceText: 'Payment example',
    address: '',
    emailBody: 'Payment message',
  }
  const settings = {
    ...office.settings,
    officeIp: '192.0.2.2',
    hccCode: 'HIDDEN-HCC',
    packageMessage: 'Sample office message',
    noticePreparer: 'Test preparer',
    noticeSignatory: 'Test signer',
    invoiceTexts: [text, { ...text, category: 'Civil', active: false, invoiceText: 'Hidden prototype' }],
  }
  await send('adminoffice', { version: version++, record: { ...office, settings } })
  const profile = {
    ...u.profile,
    birthDate: '1985-01-02',
    messageBody: 'Internal sample message',
    newPercent: 13,
  }
  await send('adminuser', { version: version++, record: { ...u, profile } })
  const audit = await get(staff, '/api/audit')
  assert.ok(audit.some((e) => e.entityId === 'leo' && e.changes['profile.newPercent']?.[1] === 13))
  assert.ok(audit.some((e) => e.entityId === 'SD' && e.changes['settings.hccCode']?.[1] === 'HIDDEN-HCC'))
  const agent = await profileApi(request, 'leo').read()
  assert.equal(agent.officePrint, undefined)
  assert.deepEqual(agent.packageMessages, { 'San Diego': 'Internal sample message' })
  assert.equal(agent.noticeSigners, undefined)
  assert.equal(agent.commissionRules, undefined)
  assert.ok(agent.staffNames.some((s) => s.name === u.name && s.underwriter))
  const accounting = await profileApi(request, 'sam').read()
  assert.deepEqual(Object.keys(accounting.officePrint), ['Los Angeles', 'San Diego'])
  assert.deepEqual(accounting.officePrint['San Diego'].invoiceTexts, [text])
  assert.equal(accounting.packageMessages['San Diego'], 'Sample office message')
  assert.deepEqual(Object.keys(accounting.noticeSigners), ['Los Angeles', 'San Diego'])
  assert.deepEqual(accounting.noticeSigners['San Diego'], {
    preparer: 'Test preparer',
    signatory: 'Test signer',
  })
  assert.equal(accounting.commissionRules.find((r) => r.code === u.employeeCode).newPercent, 13)
  assert.equal(accounting.admin, undefined)
  for (const state of [agent, accounting, await profileApi(request, 'avery').read(), await get(viewer)]) {
    if (state !== agent) assert.ok(!JSON.stringify(state).includes('Internal sample message'))
    for (const value of ['1985-01-02', '192.0.2.2', 'HIDDEN-HCC', 'Hidden prototype'])
      assert.ok(!JSON.stringify(state).includes(value))
  }
})

test('report grants isolate office notice names from commission rules even after a role change', async (t) => {
  const { start, get, send, request } = fixture(t)
  await start()
  const { admin } = await get(staff)
  const role = admin.roles.find((r) => r.id === 'accounting')
  const profile = profileApi(request, 'nora')
  let version = admin.version
  for (const grant of ['reports.bonds', 'reports.read', 'reports.exceptions', 'reports.payments']) {
    await send('adminrole', { version: version++, record: { ...role, permissions: ['billing.read', grant] } })
    const state = await profile.read()
    assert.deepEqual(state.access.permissions, ['billing.read', grant])
    assert.equal(!!state.noticeSigners, grant === 'reports.bonds')
    assert.equal(!!state.commissionRules, grant === 'reports.read')
    assert.equal(state.packageMessages, undefined)
  }
})

test('report notice dates require bond editing, report access and the selected office, with an isolated audit trail', async (t) => {
  const { start, get, send, request } = fixture(t)
  await start()
  const { admin, bonds } = await get(staff)
  const sam = profileApi(request, 'sam')
  const local = bonds.find((b) => b.office === 'San Diego' && b.specialNotice)
  const viewerBond = (await get(viewer)).bonds.find((b) => b.id === local.id)
  const outside = bonds.find((b) => !['Los Angeles', 'San Diego'].includes(b.office))
  const change = {
    id: local.id,
    updatedAt: local.updatedAt,
    date: '2034-08-15',
    reason: 'Correct the sample follow-up schedule',
  }
  await send('noticedate', { ...change, updatedAt: viewerBond.updatedAt }, 403, viewer)
  await profileApi(request, 'leo').submit('noticedate', change, 403)
  await profileApi(request, 'nora').submit('noticedate', change, 403)
  await sam.submit('noticedate', { ...change, id: outside.id, updatedAt: outside.updatedAt }, 403)
  for (const bad of [
    { date: '2034-02-29' },
    { date: local.specialNotice },
    { reason: '' },
    { reason: '   ' },
    { reason: 'First line\nSecond line' },
  ])
    await sam.submit('noticedate', { ...change, ...bad }, 400)

  // A user with edit and billing access still needs the bond report grant.
  const role = admin.roles.find((r) => r.id === 'accounting')
  const restricted = { ...role, permissions: role.permissions.filter((id) => id !== 'reports.bonds') }
  await send('adminrole', { version: admin.version, record: restricted })
  await sam.submit('noticedate', change, 403)
  await send('adminrole', { version: admin.version + 1, record: role })
  const id = await sam.submit('noticedate', {
    ...change,
    office: outside.office,
    premium: local.premium + 1,
    specialNotice: '2034-09-01',
    underwriter: 'Unrelated change',
  })
  assert.equal(id, local.id)
  await sam.submit('noticedate', { ...change, date: '2034-08-16' }, 409)
  await send('bond', { ...local, description: 'A stale form must not overwrite the date' }, 409)
  await start()
  const saved = (await get(staff)).bonds
  const updated = saved.find((b) => b.id === id)
  assert.ok(Date.parse(updated.updatedAt) > Date.parse(local.updatedAt))
  assert.deepEqual(updated, { ...local, specialNotice: change.date, updatedAt: updated.updatedAt })
  assert.deepEqual(
    saved.find((b) => b.id === outside.id),
    outside,
  )
  assert.deepEqual(
    (await get(viewer)).bonds.find((b) => b.id === id),
    viewerBond,
  )

  const history = await get(staff, '/api/audit?bondId=' + id)
  const writes = history.filter((e) => e.action === 'Updated special notice date')
  assert.equal(writes.length, 1)
  const [event] = writes
  assert.equal(event.actorId, staff.user.id)
  assert.match(event.actor, /Preview Sam Rivera \(sam\)/)
  assert.equal(event.source, 'server')
  assert.equal(event.entity, 'bond')
  assert.equal(event.entityId, id)
  assert.equal(event.target, local.number + ' · ' + change.reason)
  assert.deepEqual(event.changes, {
    specialNotice: [local.specialNotice, change.date],
    updatedAt: [local.updatedAt, updated.updatedAt],
  })
  assert.ok(history.some((e) => e.action === 'Rejected noticedate' && /changed since/.test(e.target)))
  const otherHistory = await get(staff, '/api/audit?bondId=' + outside.id)
  assert.ok(otherHistory.some((e) => e.action === 'Rejected noticedate' && /outside/.test(e.target)))
})

test('narrow write grants enforce reassignment, contact, date, cash and batch restrictions', async (t) => {
  const { start, get, send, request } = fixture(t)
  await start()
  const { admin } = await get(staff)
  let version = admin.version
  const permissions = [
    'bonds.edit',
    'notes.add',
    'parties.paralegal',
    'maintenance.courts',
    'billing.read',
    'billing.ledger',
    'billing.invoice',
  ]
  const roleId = await send('adminrole', {
    version: version++,
    record: { name: 'Intake staff', id: '', permissions, active: true, description: '' },
  })
  const user = admin.users.find((u) => u.id === 'zoe')
  await send('adminuser', { version: version++, record: { ...user, allOffices: true, roleIds: [roleId] } })
  const r = profileApi(request, 'zoe')
  const data = await r.read()
  const bond = data.bonds[0]
  for (const patch of [
    { office: bond.office === 'San Diego' ? 'Los Angeles' : 'San Diego' },
    { underwriter: 'Example' },
    { suretyPercent: 17 },
    { surety: 'Other sample' },
  ])
    await r.submit('bond', { ...bond, ...patch }, 403)
  const note = await r.submit('note', { bondId: bond.id, text: 'Sample', pinned: false })
  await r.submit('note', { id: note, bondId: bond.id, text: 'Change', pinned: false }, 403)
  await r.submit('party', { role: 'Principal', name: 'No' }, 403)
  const party = await r.submit('party', { role: 'Paralegal', name: 'Sample assistant' })
  assert.ok(party)
  await r.submit('party', { role: 'Attorney', name: 'Change', id: party }, 403)
  const surety = data.references.find((r) => r.kind === 'Surety')
  await r.submit('reference', surety, 403)
  await r.submit('reference', { ...surety, kind: 'Court' }, 403)
  const court = data.references.find((r) => r.kind === 'Court')
  await r.submit('reference', { ...court, branch: 'South' })
  const invoice = data.invoices[0]
  await r.submit('invoice', { ...invoice, issued: '2000-02-03' }, 403)
  await r.submit('receipts', { bulkCR: {}, entries: [] }, 403)
  for (const kind of ['Adjustment', 'Return premium']) {
    await r.submit('entry', { invoiceId: invoice.id, kind }, 403)
    await r.submit('ledgerbatch', { kind }, 403)
  }
  for (const field of ['date', 'surety']) await r.submit('receiptupdate', { field }, 403)
})

test('preview accounting enforces office, bank, reversal, archive and audit grants separately', async (t) => {
  const { start, get, send, request } = fixture(t)
  await start()
  const { admin, bonds } = await get(staff)
  const bond = bonds.find((b) => b.office === 'Los Angeles' && !b.flags.includes('No invoice'))
  const outside = bonds.find((b) => b.office === 'San Diego' && !b.flags.includes('No invoice'))
  const invoice = (b) =>
    send('invoice', {
      bondId: b.id,
      amount: 150,
      status: 'Posted',
      batch: 'Daily',
      issued: '2026-06-01',
      due: '2026-06-15',
    })
  const a = await invoice(bond),
    b = await invoice(outside)
  const posted = (id) => ({
    invoiceId: id,
    kind: 'Receipt',
    amount: 20,
    paidBy: 'ACH',
    reference: 'TEST-1',
    date: '2026-06-02',
    depositDate: '2026-06-02',
    ledgerCode: '5',
    expectedBalance: 15000,
  })
  const payload = (id) => ({ entries: [posted(id)], cashReceipt: { amount: 20, shortPay: true } })
  const remote = await send('receipts', payload(b))
  const profile = profileApi(request, 'zoe')
  let version = admin.version
  let role = {
    id: '',
    name: 'Cashier',
    description: '',
    active: true,
    permissions: ['billing.read', 'billing.ledger', 'billing.dates', 'billing.bulk', 'audit.read'],
  }
  const update = () => send('adminrole', { version: version++, record: role })
  role.id = await update()
  const person = { ...admin.users.find((u) => u.id === 'zoe'), roleIds: [role.id] }
  const assign = () => send('adminuser', { version: version++, record: person })
  await assign()
  await profile.submit('receipts', payload(b), 403)
  const local = await profile.submit('receipts', payload(a))
  const row = async () => (await profile.read()).entries.find((e) => e.id === local)
  assert.equal((await row()).postedProfileId, 'zoe')
  const correct = (field, id, revision = '') => ({
    field,
    reason: 'Sample receipt',
    date: '2026-06-05',
    rows: [{ id, revision }],
  })
  await profile.submit('receiptupdate', correct('bank', local), 403)
  await profile.submit('receiptupdate', correct('reverse', local), 403)
  role.permissions.push('billing.bankDates')
  await update()
  await profile.submit('receiptupdate', correct('bank', remote), 403)
  await profile.submit('receiptupdate', correct('bank', local))
  const current = await row()
  assert.equal(current.originalDepositDate, '2026-06-02')
  const reverse = correct('reverse', local, current.revision)
  await profile.submit('receiptupdate', reverse, 403)
  role.permissions.push('billing.reverse')
  await update()
  await profile.submit('receiptupdate', correct('reverse', remote), 403)
  await profile.submit('receiptupdate', reverse)
  assert.ok((await row()).reversedBy)
  const invoiceNumber = (await profile.read()).invoices.find((i) => i.id === a).number
  await profile.submit('receipts', {
    entries: [{ ...posted(a), invoiceNumber, reference: 'File test' }],
    bulkCR: { settlement: '2026-06-02', fileName: 'sample.csv', rejected: [] },
  })
  const history = () => profile.read('/api/audit')
  const uploaded = (await get(staff, '/api/audit')).find((e) => e.action === 'Posted Bulk CR')
  assert.equal(uploaded.changes.fileName[1], 'sample.csv')
  assert.ok(!(await history()).some((e) => e.id === uploaded.id))
  const archive = { ids: [String(uploaded.id)], archived: true }
  await profile.submit('bulkarchive', archive, 403)
  await send('bulkarchive', archive, 403, viewer)
  person.allOffices = true
  await assign()
  await profile.submit('bulkarchive', archive)
  assert.ok((await history()).some((e) => e.entity === 'bulkArchive' && e.entityId === String(uploaded.id)))
  role.permissions = role.permissions.filter((id) => id !== 'audit.read')
  await update()
  await profile.submit('bulkarchive', { ...archive, archived: false }, 403)
  await start()
  assert.ok((await row()).reversedBy)
  assert.ok(!(await get(viewer)).entries.some((e) => e.reversalOf))
})

test('E-Wheel posts one reviewed premium adjustment and safe note with office and role checks', async (t) => {
  const { start, get, send, request } = fixture(t)
  await start()
  const { bonds, admin } = await get(staff)
  const sam = profileApi(request, 'sam')
  const nora = profileApi(request, 'nora')
  const leo = profileApi(request, 'leo')
  const eligible = bonds.filter((b) => b.status === 'Open' && !b.flags.includes('No invoice'))
  const [bond, other] = eligible.filter((b) => b.office === 'San Diego')
  const outside = eligible.find((b) => !['San Diego', 'Los Angeles'].includes(b.office))
  const invoice = (b, ledgerCode = '1', status = 'Posted') =>
    send('invoice', {
      bondId: b.id,
      status,
      amount: 50.25,
      description: 'Sample premium',
      issued: '2026-06-15',
      due: '2026-07-15',
      batch: 'Daily',
      ledgerCode,
    })
  const invoiceId = await invoice(bond)
  const fee = await invoice(bond, '23')
  const draft = await invoice(bond, '2', 'Draft')
  const crossBond = await invoice(other)
  const foreign = await invoice(outside)
  const initial = await get(staff)
  const change = {
    bondId: bond.id,
    updatedAt: bond.updatedAt,
    invoiceId,
    balance: 5025,
    amount: -10.05,
    ledgerCode: '30',
    reason: 'Sample premium correction',
    date: '2026-07-01',
  }

  await send('ewheel', change, 403, viewer)
  await leo.submit('ewheel', change, 403)
  const finance = (await nora.read()).access.permissions
  assert.ok(finance.includes('billing.adjust') && !finance.includes('notes.add'))
  await nora.submit('ewheel', change, 403)
  await sam.submit('ewheel', { ...change, invoiceId: foreign }, 403)
  await sam.submit('ewheel', { ...change, bondId: outside.id, updatedAt: outside.updatedAt }, 403)
  const role = admin.roles.find((r) => r.id === 'accounting')
  await send('adminrole', {
    version: admin.version,
    record: { ...role, permissions: role.permissions.filter((p) => p !== 'billing.adjust') },
  })
  await sam.submit('ewheel', change, 403)
  await send('adminrole', { version: admin.version + 1, record: role })

  for (const bad of [
    { invoiceId: crossBond },
    { invoiceId: fee },
    { invoiceId: draft },
    { balance: 5026 },
    { updatedAt: 'stale' },
  ])
    await sam.submit('ewheel', { ...change, ...bad }, 409)
  for (const bad of [
    { ledgerCode: '6' },
    { ledgerCode: '999' },
    { reason: ' ' },
    { reason: 'multi\nline' },
    { amount: 0 },
    { amount: 1.345 },
    { date: '2026-06-31' },
  ])
    await sam.submit('ewheel', { ...change, ...bad }, 400)
  const id = await sam.submit('ewheel', {
    ...change,
    premium: 0,
    amountDue: 0,
    status: 'Closed',
    author: 'Spoofed',
  })
  await sam.submit('ewheel', change, 409)
  await start()
  const saved = await get(staff)
  assert.deepEqual(
    saved.bonds.find((b) => b.id === bond.id),
    bond,
  )
  assert.deepEqual(
    saved.invoices.find((i) => i.id === invoiceId),
    initial.invoices.find((i) => i.id === invoiceId),
  )
  assert.equal(saved.entries.length, initial.entries.length + 1)
  const entry = saved.entries.find((e) => e.id === id)
  assert.equal(entry.wheel, true)
  assert.equal(entry.kind, 'Adjustment')
  assert.equal(entry.reference, change.reason)
  assert.equal(entry.invoiceId, invoiceId)
  assert.equal(entry.amount, change.amount)
  assert.equal(entry.date, change.date)
  assert.equal(entry.ledgerCode, change.ledgerCode)
  assert.equal(entry.postedById, staff.user.id)
  assert.equal(entry.postedProfileId, 'sam')
  assert.equal(saved.notes.length, initial.notes.length + 1)
  const note = saved.notes.find((n) => !initial.notes.some((old) => old.id === n.id))
  assert.equal(note.bondId, bond.id)
  assert.equal(note.tag, 'eWheel')
  assert.match(note.author, /Preview Sam Rivera \(sam\)/)
  const scoped = await leo.read()
  assert.ok(scoped.notes.some((n) => n.id === note.id))
  assert.equal(scoped.entries.length, 0)
  assert.ok(!note.text.includes(change.reason) && !note.text.includes('10.05'))
  assert.ok(!(await get(viewer)).entries.some((e) => e.id === id))
  const history = await get(staff, '/api/audit?bondId=' + bond.id)
  const writes = history.filter((e) => e.entityId === id || e.entityId === note.id)
  assert.equal(writes.length, 2)
  assert.ok(
    writes.every((e) => e.source === 'server' && e.actorId === staff.user.id && e.actor.includes('(sam)')),
  )
  assert.deepEqual(writes.find((e) => e.action === 'Posted E-Wheel adjustment').changes.amount, [
    null,
    change.amount,
  ])
  assert.deepEqual(writes.find((e) => e.entity === 'note').changes.tag, [null, 'eWheel'])
  assert.ok(history.some((e) => e.action === 'Rejected ewheel' && /balance changed/.test(e.target)))
})

test('old attachment links stay locked during archive and quick note tags reject stale text', async (t) => {
  const { start, send, get, request } = fixture(t)
  await start()
  const bond = (await get(staff)).bonds.find((b) => b.status === 'Unissued')
  const bondId = bond.id
  const noteId = await send('note', { bondId, text: 'Sample note', pinned: false, tag: '' })
  const note = (await get(staff)).notes.find((n) => n.id === noteId)
  await send('note', { ...note, expected: note, tag: 'Cash receipt' })
  await send('note', { ...note, expected: note, tag: 'eWheel' }, 409)
  const updated = (await get(staff)).notes.find((n) => n.id === noteId)
  assert.equal(updated.tag, 'Cash receipt')
  await send('note', { ...updated, expected: updated, text: 'Latest sample wording' })
  await send('note', { ...updated, expected: updated, pinned: true }, 409)
  const bytes = Buffer.from('%PDF-1.7\n% Sample attachment\n%%EOF\n')
  const file = await send('document', { bondId, name: 'Sample.pdf', base64: bytes.toString('base64') })
  const path = '/api/documents/' + file
  const checkFile = async () =>
    assert.deepEqual(Buffer.from(await (await request(staff, path)).arrayBuffer()), bytes)
  await checkFile()
  const change = { bondId, updatedAt: bond.updatedAt, archived: true, reason: 'Archive review' }
  await send('bondarchive', change, 403, viewer)
  await send('bondarchive', change)
  await request(staff, path, 404)
  const archived = await get(staff)
  assert.ok(!archived.documents.some((d) => d.id === file))
  assert.ok(!archived.notes.some((n) => n.id === noteId))
  assert.ok(!(await get(staff, '/api/recent')).some((e) => e.bondId === bondId))
  await start()
  await request(staff, path, 404)
  const old = archived.archivedBonds.find((b) => b.id === bondId)
  await send('bondarchive', {
    ...change,
    archived: false,
    updatedAt: old.updatedAt,
    reason: 'Restore review',
  })
  await checkFile()
  const state = await get(staff)
  assert.equal(state.notes.find((n) => n.id === noteId).text, 'Latest sample wording')
  assert.equal(state.documents.find((d) => d.id === file).bondId, bondId)
  const audit = await get(staff, '/api/audit?bondId=' + bondId)
  for (const action of ['Marked note as cash receipt', 'Archived unissued bond', 'Restored unissued bond'])
    assert.ok(audit.some((e) => e.action === action && e.actorId === staff.user.id && e.bondId === bondId))
})
