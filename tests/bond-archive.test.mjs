import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { actingUser, resolveAccess, workspace } from '../server/access.mjs'
import { perform } from '../server/actions.mjs'
import { Store } from '../server/store.mjs'

for (const name of Object.keys(process.env)) if (name.startsWith('BOND_')) delete process.env[name]
const admin = { id: 'demo-operator', name: 'Sample operator', role: 'Administrator' }
const viewer = { id: 'viewer', name: 'Sample viewer', role: 'Viewer' }
const day = '2026-04-05'
const sample = {
  number: 'DEMO-41',
  caseNumber: 'EXAMPLE-1',
  category: 'Probate',
  type: 'Administrator',
  status: 'Unissued',
  office: 'San Diego',
  flags: [],
  amount: 10000,
  premium: 100,
  suretyPercent: 60,
}
function fixture(t, seed = () => ({})) {
  const dir = mkdtempSync(join(tmpdir(), 'archive-bond-'))
  const key = randomBytes(32)
  let store = new Store(dir, seed, key)
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = (action, payload, user = admin) => perform(store, user, action, payload)
  const read = (id) => store.read('bond', id)
  const principal = run('party', { role: 'Principal', name: 'Sample applicant' })
  return {
    get store() {
      return store
    },
    restart() {
      store.db.close()
      store = new Store(dir, seed, key)
    },
    run,
    read,
    add: (values = {}) => read(run('bond', { ...sample, principal, ...values })),
    profile: (id) => actingUser(admin, resolveAccess(store, admin, id)),
    data: (user = admin) => workspace(store, user),
    archive: (bond, patch = {}, who) =>
      run(
        'bondarchive',
        {
          bondId: bond.id,
          updatedAt: bond.updatedAt,
          archived: !bond.archive,
          reason: bond.archive ? 'Reopened application' : 'Application withdrawn',
          ...patch,
        },
        who,
      ),
  }
}

test('archive hides a sample application and its notes and attachments, locks changes and reserves its number until restored', async (t) => {
  const f = fixture(t)
  const bond = f.add({ additionalInfo: 'Extra information', creditScore: '700' })
  const bondId = bond.id
  const note = { bondId, text: 'Example note', tag: 'Cash receipt', pinned: true }
  const noteId = f.run('note', note)
  const bytes = Buffer.from('sample attachment')
  const doc = { bondId, name: 'attachment.txt', base64: bytes.toString('base64') }
  const docId = await f.run('document', doc)
  const savedNote = f.store.read('note', noteId)
  const savedDoc = f.store.read('document', docId)
  const peer = f.add({ number: 'DEMO-42' })
  f.run('note', { bondId: peer.id, text: 'Unrelated note', pinned: false })
  assert.equal(
    f.archive(bond, { office: 'Arizona', reason: '  Application withdrawn  ', by: 'Spoof' }),
    bondId,
  )
  f.restart()
  const archived = f.read(bondId)
  assert.deepEqual(archived.archive, {
    by: admin.name,
    at: archived.updatedAt,
    reason: 'Application withdrawn',
  })
  assert.ok(archived.updatedAt > bond.updatedAt)
  const projection = f.data()
  assert.deepEqual(
    projection.bonds.map((b) => b.id),
    [peer.id],
  )
  assert.deepEqual(
    projection.notes.map((n) => n.bondId),
    [peer.id],
  )
  assert.deepEqual(projection.documents, [])
  assert.equal(projection.archivedBonds.length, 1)
  const summary = projection.archivedBonds[0]
  assert.equal(summary.id, bondId)
  assert.equal(summary.office, bond.office)
  for (const key of ['principal', 'creditScore', 'additionalInfo', 'amount', 'premium'])
    assert.equal(Object.hasOwn(summary, key), false)
  const history = f.store.history(bondId)
  const msg = /Restore this archived bond/
  for (const [action, payload] of [
    ['bond', { ...bond, premium: 99 }],
    ['bond', { ...archived, archive: undefined }],
    ['issue', { ...archived, issued: day }],
    ['renew', { ...archived, anniversary: '2027-01-02' }],
    ['noticedate', { ...archived, date: day, reason: 'Changed' }],
    ['note', note],
    ['note', { ...note, id: noteId, text: 'Replace' }],
    ['invoice', { bondId, status: 'Draft', amount: 50, issued: day, due: day, batch: 'Daily' }],
  ])
    assert.throws(() => f.run(action, payload), msg)
  await assert.rejects(f.run('document', doc), msg)
  assert.throws(() => f.add({ number: bond.number.toLowerCase() }), /number is already in use/)
  assert.throws(() => f.archive(archived, { archived: true }), { status: 409 })
  assert.throws(() => f.archive(archived, { updatedAt: bond.updatedAt }), { status: 409 })
  assert.throws(() => f.archive(archived, { reason: ' ' }), { status: 400 })
  assert.deepEqual(f.store.history(bondId), history)
  f.archive(archived)
  const restored = f.read(bondId)
  assert.ok(restored.updatedAt > archived.updatedAt)
  assert.deepEqual(restored, { ...bond, updatedAt: restored.updatedAt })
  assert.throws(() => f.run('bond', bond), { status: 409 })
  const restoredData = f.data()
  assert.ok(!restoredData.archivedBonds?.length)
  assert.deepEqual(restoredData.documents, [savedDoc])
  assert.deepEqual(await f.store.vault.get(savedDoc), bytes)
  assert.deepEqual(
    restoredData.notes.find((n) => n.id === noteId),
    savedNote,
  )
  const events = f.store.history(bondId)
  assert.deepEqual(
    events.slice(0, 2).map((e) => e.action),
    ['Restored unissued bond', 'Archived unissued bond'],
  )
  assert.deepEqual(events[0].changes.archive, [archived.archive, null])
  assert.deepEqual(events[1].changes.archive, [null, archived.archive])
  assert.ok(events.every((e) => e.actorId === admin.id))
  assert.ok(events[0].target.includes('Reopened application'))
  assert.ok(events.some((e) => e.action === 'Created note' && e.entityId === noteId))
})

test('archive requires a reason and current version, rejects issued, imported and financially linked applications', (t) => {
  const imported = { ...sample, number: 'LEGACY', id: 'legacy', legacy: {}, updatedAt: day }
  const renewed = { ...sample, number: 'RENEWED', id: 'renewed', updatedAt: day }
  const f = fixture(t, () => ({
    bonds: [imported, renewed],
    renewals: [{ id: 'old-renewal', bondId: renewed.id, date: day }],
  }))
  const bond = f.add()
  const history = f.store.history(bond.id)
  for (const reason of ['', '  ', 'a\nb', 'a'.repeat(241), 1])
    assert.throws(() => f.archive(bond, { reason }), { status: 400 })
  for (const patch of [{ updatedAt: '' }, { archived: false }, { archived: 'true' }])
    assert.throws(() => f.archive(bond, patch), { status: 409 })
  assert.deepEqual(f.store.history(bond.id), history)
  f.run('bond', { ...bond, description: 'Later edit' })
  assert.throws(() => f.archive(bond), /changed since/)
  assert.throws(() => f.archive(imported), /Only unissued/)
  assert.throws(() => f.archive(renewed), /renewal history/)
  assert.throws(() => f.archive(f.add({ number: 'DATED', issued: day })), /Only unissued/)
  assert.throws(() => f.archive(f.add({ number: 'ISSUED', status: 'Open' })), /Only unissued/)
  for (const status of ['Draft', 'Posted']) {
    const application = f.add({ number: 'WITH-' + status })
    f.run('invoice', { bondId: application.id, status, amount: 100, issued: day, due: day, batch: 'Daily' })
    assert.throws(() => f.archive(application), /invoices or renewal history/)
  }
  assert.ok(!f.data().archivedBonds?.length)
})

test('office grants apply to archive, listing and restore, and the audit actor includes the actual profile', (t) => {
  const f = fixture(t)
  const editor = f.profile('leo'),
    accountant = f.profile('nora')
  const sd = f.add(),
    la = f.add({ number: 'DEMO-LA', office: 'Los Angeles' })
  assert.throws(() => f.archive(sd, {}, viewer), { status: 403 })
  assert.throws(() => f.archive(sd, {}, accountant), { status: 403 })
  assert.throws(() => f.archive(la, {}, editor), /outside your assigned offices/)
  f.archive(la)
  f.archive(sd, {}, editor)
  assert.deepEqual(
    f.data(editor).archivedBonds.map((b) => b.id),
    [sd.id],
  )
  for (const user of [accountant, viewer]) {
    const projected = f.data(user)
    assert.ok(!projected.archivedBonds?.length)
    assert.equal(projected.bonds.length, 0)
    assert.throws(() => f.archive(f.read(sd.id), {}, user), { status: 403 })
  }
  assert.throws(() => f.archive(f.read(la.id), {}, editor), { status: 403 })
  f.archive(f.read(sd.id), {}, editor)
  assert.deepEqual(
    f.data(editor).bonds.map((b) => b.id),
    [sd.id],
  )
  assert.ok(
    f.store
      .history(sd.id)
      .slice(0, 2)
      .every((e) => e.actorId === admin.id && e.actor === editor.name),
  )
})

test('sample bond fields validate, survive partial edits and clear with No credit or explicit empty text', (t) => {
  const f = fixture(t)
  for (const creditScore of ['12a', '1234', '-2', 123])
    assert.throws(() => f.add({ creditScore }), { status: 400 })
  assert.throws(() => f.add({ additionalInfo: 'a'.repeat(2001) }), { status: 400 })
  const bond = f.add({ additionalInfo: '  Sample\nnotes  ', creditScore: ' 070 ' })
  assert.equal(bond.additionalInfo, 'Sample\nnotes')
  assert.equal(bond.creditScore, '070')
  const { additionalInfo, creditScore, ...partial } = bond
  f.run('bond', { ...partial, description: 'New description' })
  const retained = f.read(bond.id)
  assert.equal(retained.creditScore, creditScore)
  assert.equal(retained.additionalInfo, additionalInfo)
  f.run('bond', { ...retained, flags: ['No credit'], additionalInfo: '' })
  const cleared = f.read(bond.id)
  assert.equal(cleared.creditScore, undefined)
  assert.equal(cleared.additionalInfo, undefined)
  assert.deepEqual(f.store.history(bond.id)[0].changes.creditScore, ['070', null])
  f.run('bond', { ...cleared, creditScore: '705', flags: [' No credit '] })
  assert.equal(f.read(bond.id).creditScore, undefined)
})

test('archive and extra processing fields are limited to sample stores', (t) => {
  const f = fixture(t, null)
  const bond = f.add({ additionalInfo: 'Sample only', creditScore: '740' })
  assert.equal(bond.additionalInfo, undefined)
  assert.equal(bond.creditScore, undefined)
  assert.throws(() => f.archive(bond), { status: 403 })
  assert.deepEqual(f.data().bonds, [bond])
  const staging = fixture(t)
  staging.store.staging = true
  assert.throws(() => staging.archive(staging.add()), { status: 403 })
})

test('archiving during an upload rolls back the pending attachment', async (t) => {
  const f = fixture(t)
  const bond = f.add()
  const vault = f.store.vault
  const put = vault.put.bind(vault)
  let upload
  vault.put = async (file, contents) => {
    upload = file
    await put(file, contents)
    f.archive(bond)
  }
  await assert.rejects(
    f.run('document', {
      bondId: bond.id,
      name: 'upload.txt',
      base64: Buffer.from('Fictional note').toString('base64'),
    }),
    { status: 409 },
  )
  assert.equal(f.store.data(admin).documents.length, 0)
  await assert.rejects(vault.get(upload), /Unable to read document/)
  assert.ok(!f.store.history(bond.id).some((event) => event.entity === 'document'))
})
