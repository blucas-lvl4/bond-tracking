import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { perform } from '../server/actions.mjs'
import { readAdmin, saveAdmin } from '../server/admin.mjs'
import { Store } from '../server/store.mjs'

const editor = { id: 'editor', name: 'Demo editor', role: 'Administrator' }
const bond = {
  id: 'sample',
  number: 'B-100',
  caseNumber: 'C-100',
  office: 'Los Angeles',
  category: 'Civil',
  type: 'Sample bond',
  status: 'Open',
  principal: 'principal',
  amount: 1000,
  premium: 100,
  suretyPercent: 20,
  flags: [],
}
const draft = {
  bondId: bond.id,
  status: 'Draft',
  batch: 'Daily',
  issued: '2026-01-01',
  due: '2026-01-31',
  amount: 100,
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sample-code-tables-'))
  const store = new Store(
    dir,
    () => ({
      bonds: [bond],
      parties: [{ id: bond.principal, name: 'Sample principal', role: 'Principal' }],
    }),
    randomBytes(32),
  )
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const read = () => readAdmin(store)
  const find = (kind, code) => read().codes.find((row) => row.kind === kind && row.code === code)
  const save = (record, version = read().version) =>
    saveAdmin(store, editor, 'admincode', { record, version })
  const write = (action, payload) => perform(store, editor, action, payload)
  return { store, read, find, save, write }
}

test('codes are unique within a table, versioned and audited with the exact changes', (t) => {
  const { store, read, find, save, write } = fixture(t)
  const { version } = read()
  const record = { id: '', kind: 'court', code: 'nw-1', name: 'Northwest', active: true, category: '' }
  const id = write('admincode', { record, version })
  const created = find('court', 'NW-1')
  assert.deepEqual(created, { ...record, id, code: 'NW-1' })
  const event = store.history()[0]
  assert.equal(event.entity, 'admincode')
  assert.equal(event.entityId, id)
  assert.equal(event.actorId, editor.id)
  assert.deepEqual(event.changes.code, [null, 'NW-1'])
  for (const patch of [
    { kind: 'unknown' },
    { category: 'Invoice' },
    { kind: 'ledger', category: 'Unknown' },
    { code: 'A--B' },
    { code: 'A'.repeat(13) },
    { name: ' ' },
    { extra: true },
  ])
    assert.throws(() => save({ ...record, code: 'NEW', name: 'New', ...patch }), { status: 400 })
  assert.throws(() => save({ ...created, kind: 'title' }), { status: 400 })
  assert.throws(() => save({ ...record, name: 'Duplicate code' }), { status: 409 })
  assert.throws(() => save({ ...record, name: 'NORTHWEST', code: 'NEW' }), { status: 409 })
  assert.throws(() => save({ ...created, active: false }, version), { status: 409 })
  save(created)
  assert.equal(read().version, version + 1)
  assert.deepEqual(store.history()[0], event)
  save({ ...created, active: false })
  assert.equal(store.history()[0].action, 'Deactivated court type')
  assert.deepEqual(store.history()[0].changes, { active: [true, false] })
  assert.throws(() => save(record), { status: 409 })
  save(created)
  assert.equal(store.history()[0].action, 'Reactivated court type')
  assert.deepEqual(store.history()[0].changes, { active: [false, true] })
  assert.ok(save({ ...record, kind: 'title' }))
})

test('workflow status names stay active and linked custom statuses survive retirement', (t) => {
  const { store, find, save, write } = fixture(t)
  for (const code of ['O', 'U', 'C']) {
    const row = find('status', code)
    assert.throws(() => save({ ...row, name: 'Replaced' }), { status: 409 })
    assert.throws(() => save({ ...row, active: false }), { status: 409 })
  }
  save({ ...find('status', 'O'), code: 'OPEN' })
  assert.deepEqual(store.history()[0].changes, { code: ['O', 'OPEN'] })
  assert.equal(store.read('bond', bond.id).status, 'Open')
  const custom = { id: '', kind: 'status', code: 'RV', name: 'Review', active: true, category: '' }
  const id = save(custom)
  write('bond', { ...bond, status: custom.name })
  assert.throws(() => save({ ...custom, id, name: 'Replaced' }), { status: 409 })
  save({ ...custom, id, code: 'REV', active: false })
  write('bond', { ...store.read('bond', bond.id), description: 'Updated' })
  assert.equal(store.read('bond', bond.id).status, custom.name)
  for (const status of ['Review', 'Unknown', 'open', '']) {
    assert.throws(() => write('bond', { ...bond, id: '', number: 'B-200', status }), /active bond status/)
  }
})

test('court types and law firm titles lock when used and can be retired without breaking existing records', (t) => {
  const { store, find, save, write } = fixture(t)
  for (const [kind, code, action, field, values] of [
    ['court', 'S', 'reference', 'courtType', { kind: 'Court', term: 0, lead: 0 }],
    ['title', '1', 'party', 'title', { role: 'Law firm' }],
  ]) {
    const row = find(kind, code)
    const payload = { ...values, name: 'Original', [field]: row.name }
    const id = write(action, payload)
    assert.throws(() => save({ ...row, code: 'REPLACED' }), { status: 409 })
    assert.throws(() => save({ ...row, name: 'Replaced' }), { status: 409 })
    save({ ...row, active: false })
    write(action, { ...payload, id, phone: '555-0111' })
    assert.equal(store.read(action, id)[field], row.name)
    const next = { ...payload, name: 'New', [field]: row.name.toUpperCase() }
    assert.throws(() => write(action, next), /Choose an active/)
    save(row)
    assert.ok(write(action, { ...next, [field]: row.name }))
  }
})

test('inactive invoice codes survive draft edits and posting but cannot be newly assigned', (t) => {
  const { store, find, save, write } = fixture(t)
  for (const ledgerCode of ['5', '34', '15', 'unknown', 1]) {
    assert.throws(() => write('invoice', { ...draft, ledgerCode }), /ledger code/)
  }
  const row = find('ledger', '0')
  const id = write('invoice', { ...draft, ledgerCode: row.code })
  assert.deepEqual(store.history()[0].changes.ledgerCode, [null, '0'])
  for (const patch of [{ code: 'OTHER' }, { name: 'Other fee' }, { category: 'Refund' }]) {
    assert.throws(() => save({ ...row, ...patch }), { status: 409 })
  }
  save({ ...row, active: false })
  assert.throws(() => write('invoice', { ...draft, ledgerCode: '0' }), /active ledger code/)
  write('invoice', { ...draft, id, amount: 110, updatedAt: store.read('invoice', id).updatedAt })
  assert.equal(store.read('invoice', id).ledgerCode, '0')
  write('invoice', { ...store.read('invoice', id), status: 'Posted' })
  assert.equal(store.read('invoice', id).ledgerCode, '0')
  const second = write('invoice', { ...draft, ledgerCode: '18' })
  const latest = store.read('invoice', second)
  assert.throws(() => write('invoice', { ...latest, ledgerCode: '0' }), /active ledger code/)
  write('invoice', { ...latest, ledgerCode: '' })
  assert.equal(store.read('invoice', second).ledgerCode, undefined)
  assert.deepEqual(store.history()[0].changes.ledgerCode, ['18', null])
})

test('entry codes must match the transaction and a bad split receipt rolls back all entries and audit rows', (t) => {
  const { store, find, save, write } = fixture(t)
  const invoiceId = write('invoice', { ...draft, status: 'Posted' })
  const otherId = write('invoice', { ...draft, status: 'Posted' })
  const entry = { invoiceId, date: draft.issued, amount: 5 }
  const receipt = { ...entry, kind: 'Receipt', ledgerCode: '5' }
  const before = store.history()
  assert.throws(
    () =>
      write('receipts', {
        entries: [receipt, { ...receipt, invoiceId: otherId, ledgerCode: '34' }],
      }),
    /active ledger code/,
  )
  assert.deepEqual(store.history(), before)
  assert.deepEqual(store.data(editor).entries, [])
  for (const [kind, ledgerCode, invalid] of [
    ['Adjustment', '6', '5'],
    ['Adjustment', '4', '1'],
    ['Return premium', '34', '6'],
    ['Receipt', '5', '4'],
  ]) {
    assert.throws(() => write('entry', { ...entry, kind, ledgerCode: invalid }), /active ledger code/)
    const id = write('entry', { ...entry, kind, ledgerCode })
    assert.equal(store.read('entry', id).ledgerCode, ledgerCode)
    assert.deepEqual(store.history()[0].changes.ledgerCode, [null, ledgerCode])
  }
  const code = find('ledger', '5')
  assert.throws(() => save({ ...code, code: 'CASH' }), { status: 409 })
  save({ ...code, active: false })
  assert.throws(() => write('entry', receipt), /active ledger code/)
  assert.ok(write('entry', { ...receipt, ledgerCode: '' }))
  save(code)
  write('receipts', { entries: [receipt, { ...receipt, invoiceId: otherId }] })
  assert.equal(store.data(editor).entries.filter((e) => e.ledgerCode === '5').length, 3)
})
