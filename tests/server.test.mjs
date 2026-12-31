import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { Store } from '../server/store.mjs'
import { authenticator, hashPassword } from '../server/auth.mjs'
import { app } from '../server/app.mjs'
import { seed } from '../server/seed.mjs'

import { mapDropbox } from '../tools/map-dropbox.mjs'
import { migrate } from '../tools/import-dropbox.mjs'
import { mkdirSync } from 'node:fs'

for (const k of ['BOND_S3_BUCKET', 'BOND_S3_ENDPOINT', 'BOND_S3_REGION']) delete process.env[k]
const master = randomBytes(32)

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bond-services-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function setup(t, { dir = temp(t), userFile, initial = () => ({}) } = {}) {
  const store = new Store(dir, userFile ? null : initial, master)
  const server = app(store, authenticator(userFile), join(dir, 'dist'))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise((done) => server.close(done))
    store.db.close()
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const request = (path, init) => fetch(origin + path, init)
  async function get(path, status = 200, headers = {}) {
    const res = await request(path, { headers })
    const result = await res.json()
    assert.equal(res.status, status, result.error)
    return result
  }
  async function send(action, payload, status = 200, headers = {}) {
    const res = await request('/api/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ action, payload }),
    })
    const body = await res.json()
    assert.equal(res.status, status, action + ': ' + JSON.stringify(body))
    return status === 200 ? body.id : body.error
  }
  return { origin, request, get, send, store, data: () => store.data({}) }
}

const newBond = {
  id: '',
  number: 'B-100',
  caseNumber: 'C-1',
  category: 'Probate',
  type: 'Administrator',
  status: 'Unissued',
  office: 'Los Angeles',
  flags: [],
  amount: 10000,
  premium: 50,
  anniversary: '2027-01-02',
  suretyPercent: 60,
}

async function createBond(fixture) {
  const principal = await fixture.send('party', { role: 'Principal', name: 'Test Principal' })
  const id = await fixture.send('bond', { ...newBond, principal })
  return fixture.store.read('bond', id)
}

test('sample portfolio is initialized once, persists across connections and stays separate from authenticated data', async (t) => {
  const dir = temp(t)
  const { data, store, get } = await setup(t, { dir, initial: seed })
  assert.equal(data().bonds.length, seed().bonds.length)
  assert.ok((await get('/api/audit')).some((row) => row.source === 'sample'))
  const other = new Store(dir, () => assert.fail('Unexpected reseed'), master)
  const empty = new Store(dir, null, master)
  t.after(() => {
    other.db.close()
    empty.db.close()
  })
  assert.equal(other.history().length, store.history().length)
  assert.equal(empty.data({}).bonds.length, 0)
})

test('bond lifecycle, draft creation, audit identity, optimistic locking and rollback', async (t) => {
  const fixture = await setup(t)
  const { send, data, get, store } = fixture
  const bond = await createBond(fixture)
  const issue = { id: bond.id, updatedAt: bond.updatedAt, issued: '2026-01-02' }
  await send('bond', { ...bond, id: '', number: 'b-100' }, 409)
  await send('bond', { ...bond, status: 'Open' }, 400)
  await send('issue', issue)
  await send('issue', issue, 409)
  await send('bond', bond, 409)
  const current = data().bonds[0]
  assert.equal(current.status, 'Open')
  assert.equal(data().invoices[0].status, 'Draft')
  assert.equal(data().invoices[0].batch, 'Daily')
  await send('renew', { ...current, anniversary: '2026-12-31' }, 400)
  await send('renew', { ...current, anniversary: '2028-01-02', premium: 0 }, 400)
  assert.equal(data().invoices.length, 1)
  assert.equal(data().renewals.length, 0)
  assert.equal(data().bonds[0].anniversary, bond.anniversary)
  await send('renew', { ...current, anniversary: '2028-01-02', premium: 70 })
  assert.equal(data().invoices[0].amount, 70)
  assert.equal(data().renewals[0].premium, 70)
  assert.equal(data().renewals[0].bondId, bond.id)
  assert.equal(data().invoices[0].batch, 'Monthly')
  assert.equal(data().invoices.length, 2)
  const history = await get('/api/audit?bondId=' + bond.id)
  assert.ok(history.every((row) => row.bondId === bond.id))
  const events = history.filter((row) => row.action === 'Renewed bond')
  assert.equal(events.length, 1)
  assert.equal(events[0].actor, 'Avery Ellis')
  assert.equal(events[0].actorId, 'demo')
  assert.deepEqual(events[0].changes.premium, [50, 70])
  assert.ok(history.some((row) => row.action === 'Rejected renew'))
  assert.throws(() => store.db.exec('DELETE FROM audit'), /append-only/)
  assert.throws(() => store.db.exec("UPDATE audit SET actor='tampered'"), /append-only/)
  assert.throws(() => store.db.exec('DELETE FROM records'), /disabled/)
})

test('required fields, reference/party relationships and No invoice rules', async (t) => {
  const fixture = await setup(t)
  const { send, data, store } = fixture
  const bond = await createBond(fixture)
  await send('bond', { ...bond, amount: 10.005 }, 400)
  await send('bond', { ...bond, effective: '2026-02-29' }, 400)
  await send('bond', { ...bond, principal: 'not-a-person' }, 404)
  await send('bond', { ...bond, obligee: bond.principal }, 400)
  await send('party', { ...data().parties[0], role: 'Attorney' }, 409)
  const ref = { kind: 'Bond type', name: bond.type, category: bond.category, code: 'ADM', term: 1, lead: 30 }
  const id = await send('reference', ref)
  await send('reference', { ...ref, id, lead: 45 })
  await send('reference', { ...ref, id, name: 'Changed' }, 409)
  await send('reference', { ...ref, name: 'Other' }, 409)
  await send('bond', { ...bond, flags: ['No invoice'], premium: 0 })
  await send('issue', { ...store.read('bond', bond.id), issued: '2026-02-28' })
  await send('renew', { ...store.read('bond', bond.id), anniversary: '2028-01-02' })
  assert.equal(data().renewals.length, 1)
  assert.equal(data().renewals[0].premium, 0)
  assert.equal(data().invoices.length, 0)
  await send(
    'invoice',
    { bondId: bond.id, amount: 10, status: 'Draft', issued: '2026-01-01', due: '2026-01-01', batch: 'Daily' },
    400,
  )
})

test('posted ledger is immutable, exact to cents and rejects overlapping or partially invalid batches', async (t) => {
  const fixture = await setup(t)
  const { send, data, store } = fixture
  const bond = await createBond(fixture)
  const input = {
    bondId: bond.id,
    amount: 10.3,
    issued: '2026-01-01',
    due: '2026-02-01',
    status: 'Draft',
    batch: 'Daily',
  }
  const invoiceId = await send('invoice', input)
  const receipt = { invoiceId, kind: 'Receipt', date: '2026-01-02', amount: 10 }
  await send('entry', receipt, 400)
  await send('invoice', { ...data().invoices[0], status: 'Posted' })
  await send('invoice', { ...data().invoices[0], amount: 9 }, 409)
  await send('entry', { ...receipt, amount: 0.001 }, 400)
  await send('entry', { ...receipt, amount: -1 }, 400)
  await send('receipts', { entries: [receipt, receipt] }, 409)
  assert.equal(data().entries.length, 0)
  assert.equal(store.history().filter((row) => row.action === 'Recorded receipt').length, 0)
  const status = await Promise.all(
    [1, 2].map(() =>
      fixture
        .request('/api/action', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'entry', payload: receipt }),
        })
        .then((r) => r.status),
    ),
  )
  assert.deepEqual(status.sort(), [200, 409])
  await send('entry', data().entries[0], 409)
  await send('entry', { ...receipt, kind: 'Adjustment', amount: -0.1 })
  await send('entry', { ...receipt, amount: 0.21 }, 409)
  await send('entry', { ...receipt, kind: 'Return premium', amount: 0.2 })
  await send('entry', { ...receipt, amount: 0.01 }, 409)
  await send('entry', { ...receipt, kind: 'Adjustment', amount: 0.2 })
  await send('receipts', {
    entries: [
      { ...receipt, amount: 0.1 },
      { ...receipt, amount: 0.1 },
    ],
  })
  assert.equal(data().entries.length, 6)
  assert.throws(() => store.db.exec("UPDATE records SET body='{}' WHERE kind='entry'"), /cannot be edited/)
})

test('server attributes note authors and file downloads and omits binary content from data and audit', async (t) => {
  const fixture = await setup(t)
  const { send, data, store, request } = fixture
  const { id: bondId } = await createBond(fixture)
  await send('note', {
    bondId,
    text: 'Follow up',
    pinned: false,
    tag: '',
    author: 'Other author',
    at: 'fake',
  })
  const note = data().notes[0]
  assert.equal(note.author, 'Avery Ellis')
  await send('note', { ...note, expected: note, pinned: true, tag: 'eWheel' })
  assert.equal(data().notes[0].pinned, true)
  const base64 = Buffer.from('file content').toString('base64')
  await send('document', { bondId, name: '../test', base64 }, 400)
  const id = await send('document', { bondId, name: "sample's file.txt", base64 })
  const res = await request('/api/documents/' + id)
  assert.match(res.headers.get('content-disposition'), /^attachment;.*sample%27s%20file.txt$/)
  assert.equal(await res.text(), 'file content')
  assert.equal(store.history()[0].action, 'Downloaded document')
  assert.ok(!JSON.stringify([store.history(), data()]).includes(base64))
})

test('authenticated mode requires credentials, keeps Viewer read-only and separates client events', async (t) => {
  const dir = temp(t)
  const userFile = join(dir, 'users.json')
  const secret = randomUUID()
  const hash = await hashPassword(secret)
  writeFileSync(userFile, JSON.stringify([{ id: 'review', name: 'Reviewer', role: 'Viewer', hash }]))
  const { get, send, request } = await setup(t, { dir, userFile })
  const headers = { authorization: 'Basic ' + Buffer.from('review:' + secret).toString('base64') }
  assert.deepEqual(await get('/health'), { ok: true })
  assert.match((await request('/')).headers.get('www-authenticate'), /^Basic /)
  await get('/api/data', 401, { authorization: 'Basic ' + Buffer.from('review:invalid').toString('base64') })
  const data = await get('/api/data', 200, headers)
  assert.equal(data.demo, false)
  assert.equal(data.user.id, 'review')
  assert.ok(!('hash' in data.user))
  await send('party', { role: 'Principal', name: 'Test' }, 403, headers)
  await send('log', { action: 'Viewed report', target: 'Aging', actor: 'Impersonator' }, 200, headers)
  await send('log', {}, 403, { ...headers, 'sec-fetch-site': 'cross-site' })
  await send('log', {}, 415, { ...headers, 'content-type': 'text/plain' })
  const history = await get('/api/audit', 200, headers)
  assert.ok(
    history.some(
      (row) => row.source === 'client' && row.actor === 'Reviewer' && row.action === 'Viewed report',
    ),
  )
  assert.ok(history.some((row) => row.action === 'Failed sign-in'))
  assert.ok(!JSON.stringify(history).includes(secret))
})

test('encrypted database and WAL hide names, prevent opening with the wrong key and reject duplicate uploads', async (t) => {
  const dir = temp(t)
  const fixture = await setup(t, { dir })
  const bond = await createBond(fixture)
  const file = { bondId: bond.id, name: 'private-scan.txt', base64: randomBytes(128).toString('base64') }
  await fixture.send('document', file)
  await fixture.send('document', { ...file, name: 'renamed.txt' }, 409)
  assert.equal(fixture.data().documents.length, 1)
  for (const suffix of ['', '-wal']) {
    const bytes = readFileSync(join(dir, 'demo.sqlite' + suffix))
    for (const text of ['SQLite format 3', 'Test Principal', 'private-scan.txt', 'Created bond'])
      assert.equal(bytes.includes(text), false)
  }
  assert.throws(() => new Store(dir, seed, randomBytes(32)))
})

test('a simulated Dropbox export maps, previews, imports and verifies through the real encrypted API on retry', async (t) => {
  const fixture = await setup(t)
  const bond = await createBond(fixture)
  const root = join(temp(t), 'synced'),
    out = join(temp(t), 'review')
  mkdirSync(join(root, bond.number), { recursive: true })
  const bytes = randomBytes(4500)
  writeFileSync(join(root, bond.number, 'attachment.pdf'), bytes)
  writeFileSync(join(root, 'unmapped.pdf'), randomBytes(100))
  const url = fixture.origin
  const mapped = await mapDropbox({ root, url, out }, { env: {} })
  assert.equal(mapped.mapped, 1)
  assert.equal(mapped.exceptions, 1)
  const run = (apply) =>
    migrate(
      { root, url, manifest: join(out, 'manifest.json'), apply, allowDemo: true },
      { env: {}, report: () => {} },
    )
  const preview = await run(false)
  assert.equal(preview.planned, 1)
  assert.equal(fixture.data().documents.length, 0)
  const applied = await run(true)
  assert.equal(applied.uploaded, 1)
  assert.equal(applied.verified, 1)
  assert.equal(applied.errors, 0)
  const retry = await run(true)
  assert.equal(retry.uploaded, 0)
  assert.equal(retry.verified, 1)
  assert.equal(retry.duplicates, 1)
  const index = await fixture.get('/api/import-index?offset=0')
  assert.equal(index.documents.length, 1)
  assert.deepEqual(Object.keys(index.bonds[0]).sort(), ['caseNumber', 'id', 'number'])
  assert.deepEqual(Object.keys(index.documents[0]).sort(), ['bondId', 'id', 'sha256'])
  assert.equal(index.documents[0].bondId, bond.id)
  assert.equal(index.next, null)
  await fixture.get('/api/import-index?offset=-1', 400)
  const downloaded = await fixture.request('/api/documents/' + index.documents[0].id)
  assert.equal(downloaded.status, 200)
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes)
  assert.equal((await fixture.get('/api/recent?office=Los%20Angeles'))[0].action, 'Downloaded document')
  assert.deepEqual(await fixture.get('/api/recent?office=Concord'), [])
  assert.ok(fixture.store.history().some((e) => e.action === 'Dropbox import · completed'))
})
