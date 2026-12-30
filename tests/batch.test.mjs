import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../server/store.mjs'
import { perform } from '../server/actions.mjs'
import { apply, history, preview, rollback } from '../server/imports.mjs'

const admin = { id: 'test-operator', name: 'Synthetic operator', role: 'Administrator' }
function fixture(t, demo = false) {
  const directory = mkdtempSync(join(tmpdir(), 'synthetic-bonds-'))
  const store = new Store(directory, demo ? () => ({}) : null, randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return store
}
const sample = (n = 1) => ({
  legacyId: 'test-' + n,
  number: 'EX-' + n,
  caseNumber: 'CASE-' + n,
  office: 'LA',
  status: 'O',
  category: 'CIVIL',
  type: 'Synthetic bond',
  principal: 'Example Person',
  amount: '$10,000.25',
  premium: 50,
  suretyPercent: '80%',
  issued: '2/29/2024',
  scenario: 'Synthetic review',
  flags: ['No invoice'],
  parties: [{ role: 'Principal', name: 'Example Person', phone: '555-0100' }],
  files: ['archive/example.pdf'],
  notes: [{ text: 'Synthetic note', date: '03/01/2024', author: 'Example Writer' }],
  ledger: [
    ['When', 'Amount'],
    ['3/2/2024', '50.00'],
  ],
  invoices: [['Invoice'], ['EX-INV']],
  extra: { reference: 'Sample text' },
})
const batch = (...rows) => ({ source: 'qa', label: 'Synthetic batch', rows })
function ready(store, payload) {
  const { token, errors } = preview(store, admin, payload)
  assert.deepEqual(errors, [])
  return { ...payload, token }
}
const load = (store, ...rows) => apply(store, admin, ready(store, batch(...rows)))

test('import operations require a private workspace and administrator access', (t) => {
  const store = fixture(t)
  const demo = fixture(t, true)
  for (const fn of [preview, apply, rollback, history]) {
    for (const role of ['Staff', 'Read only'])
      assert.throws(() => fn(store, { ...admin, role }, {}), { status: 403 })
    assert.throws(() => fn(demo, admin, {}), { status: 403 })
  }
  for (const p of [
    null,
    batch(),
    batch(...Array(501).fill(sample())),
    { ...batch(sample()), label: ' ' },
    { ...batch(sample()), source: 'other' },
  ])
    assert.throws(() => preview(store, admin, p), { status: 400 })
})

test('preview reports row positions and blocks the entire batch without leaking data or making records', (t) => {
  const store = fixture(t)
  const invalid = [
    { office: 'unknown' },
    { legacyId: '' },
    { number: '', caseNumber: '' },
    { status: 'incorrect' },
    { amount: '$1,20.0' },
    { premium: 1.123 },
    { suretyPercent: 101 },
    { flags: 'No invoice' },
    { files: [{ file: 'name' }] },
    { ledger: [['date', 12]] },
    { extra: { field: [] } },
    { notes: [{ content: 'note' }] },
    { parties: [null] },
    { source: 'manual' },
    { batchId: 'mine' },
  ].map((v, i) => ({ ...sample(i + 2), ...v }))
  const payload = batch(sample(), ...invalid)
  const report = preview(store, admin, payload)
  assert.equal(report.ready, 1)
  assert.deepEqual(
    report.errors.map((e) => e.row),
    invalid.map((_, i) => i + 2),
  )
  assert.doesNotMatch(JSON.stringify(report), /Synthetic note|Example Person|archive\/example/)
  assert.throws(() => apply(store, admin, { ...payload, token: report.token }), { status: 409 })
  assert.equal(store.data(admin).bonds.length, 0)
  assert.equal(history(store, admin).length, 0)
})

test('token binds operator, label, raw history and existing bonds, unaffected by read-only activity', (t) => {
  const store = fixture(t)
  const other = fixture(t)
  const payload = ready(store, batch(sample()))
  assert.throws(() => apply(other, admin, payload), { status: 409 })
  assert.throws(() => apply(store, admin, batch(sample())), { status: 409 })
  assert.throws(() => apply(store, { ...admin, id: 'another' }, payload), { status: 409 })
  assert.throws(() => apply(store, admin, { ...payload, label: 'different' }), { status: 409 })
  assert.throws(() => apply(store, admin, { ...payload, rows: [{ ...sample(), ledger: [] }] }), {
    status: 409,
  })
  history(store, admin)
  assert.equal(preview(store, admin, payload).token, payload.token)
  load(store, sample(2))
  assert.throws(() => apply(store, admin, payload), { status: 409 })
  const refreshed = ready(store, batch(sample()))
  perform(store, admin, 'note', { bondId: store.data(admin).bonds[0].id, text: 'New note', pinned: false })
  assert.throws(() => apply(store, admin, refreshed), { status: 409 })
  assert.equal(store.data(admin).bonds.length, 1)
})

test('historical billing and paths stay metadata, parties are isolated, dated notes keep authors', (t) => {
  const store = fixture(t)
  const first = sample()
  const second = { ...sample(2), status: 'Closed', office: 'Inland Empire', legacyId: 2 }
  second.notes.push({ text: 'Timestamp', date: '2024-03-05T09:00:00-08:00', author: 'Source' })
  const result = load(store, first, second)
  assert.equal(result.ready, 2)
  assert.equal(result.skipped, 0)
  assert.deepEqual(result.warnings, [])
  const { bonds, parties, documents, invoices, entries, notes, renewals } = store.data(admin)
  assert.equal(bonds.length, 2)
  assert.equal(parties.length, 2)
  assert.notEqual(bonds[0].principal, bonds[1].principal)
  assert.equal(parties[0].phone, '555-0100')
  assert.deepEqual([documents, invoices, entries, renewals], [[], [], [], []])
  const b = bonds.find((v) => v.number === first.number)
  assert.equal(b.amount, 10000.25)
  assert.equal(b.suretyPercent, 80)
  assert.equal(b.status, 'Open')
  assert.equal(b.office, 'Los Angeles')
  assert.equal(b.category, 'Civil')
  assert.equal(b.issued, '2024-02-29')
  assert.deepEqual(b.legacy, { ...first, source: 'qa', batchId: result.batchId })
  assert.equal(bonds.find((v) => v.number === second.number).legacy.legacyId, '2')
  assert.equal(notes.length, 3)
  assert.equal(notes.find((n) => n.legacyIndex === 1).at, '2024-03-05T17:00:00.000Z')
  assert.equal(notes.find((n) => n.bondId === b.id).author, 'Example Writer')
  assert.equal(notes.find((n) => n.bondId === b.id).at, '2024-03-01')
  const [h] = history(store, admin)
  assert.deepEqual(h, {
    id: result.batchId,
    source: 'qa',
    actor: admin.name,
    at: b.updatedAt,
    label: 'Synthetic batch',
    count: 2,
    skipped: 0,
    rolledBack: false,
  })
  const events = store.history(b.id)
  assert.deepEqual(
    events.map((e) => e.entity),
    ['note', 'bond', 'party'],
  )
  assert.ok(events.every((e) => e.actorId === admin.id))
  assert.ok(store.history().some((e) => e.entityId === h.id && e.changes.count[1] === 2))
})

test('case-only rows work without inventing dates, parties, or posted balances', (t) => {
  const store = fixture(t)
  const raw = {
    legacyId: 17,
    office: 'PX',
    status: 'U',
    caseNumber: 'EX',
    issued: '02/30/2024',
    notes: [{ text: 'Uncertain year', date: '1/1/99' }],
    parties: [
      { role: 'Principal', name: 'Example A' },
      { role: 'Principal', name: 'Example B' },
    ],
  }
  const result = apply(store, admin, ready(store, { ...batch(raw), source: 'manual' }))
  assert.ok(result.warnings.every((w) => w.row === 1))
  assert.equal(result.warnings.length, 4)
  const {
    bonds: [bond],
    parties,
    notes,
  } = store.data(admin)
  assert.equal(bond.status, 'Unissued')
  assert.equal(bond.office, 'Arizona')
  assert.equal(bond.number, '')
  assert.equal(bond.issued, '')
  assert.equal(bond.principal, '')
  assert.equal(bond.legacy.amount, undefined)
  assert.equal(bond.legacy.issued, raw.issued)
  assert.deepEqual(bond.legacy.notes, raw.notes)
  assert.deepEqual([parties, notes], [[], []])
})

test('duplicate legacy rows skip on replay, conflicting legacy IDs or bond numbers never overwrite', (t) => {
  const store = fixture(t)
  const original = sample()
  const shuffled = Object.fromEntries(Object.entries(original).reverse())
  const first = load(store, original, shuffled)
  assert.equal(first.ready, 1)
  assert.equal(first.skipped, 1)
  assert.deepEqual(first.skippedRows, [2])
  const second = load(store, shuffled)
  assert.equal(second.ready, 0)
  assert.equal(second.skipped, 1)
  assert.deepEqual(second.skippedRows, [1])
  assert.equal(history(store, admin).length, 1)
  const mutations = batch({ ...original, files: [] }, { ...sample(2), number: 'ex-1' }, sample(3), {
    ...sample(3),
    status: 'C',
  })
  const report = preview(store, admin, mutations)
  assert.deepEqual(
    report.errors.map((e) => e.row),
    [1, 2, 4],
  )
  assert.throws(() => apply(store, admin, { ...mutations, token: report.token }), { status: 409 })
  assert.equal(store.data(admin).bonds.length, 1)
  assert.deepEqual(store.data(admin).bonds[0].legacy.files, original.files)
})

test('partial writes and audit changes roll back if persistence fails', (t) => {
  const store = fixture(t)
  const payload = ready(store, batch(sample(), sample(2)))
  const prior = store.history().length
  store.db.exec(`CREATE TEMP TRIGGER reject_second BEFORE INSERT ON records
    WHEN NEW.kind='bond' AND NEW.body->>'number'='EX-2'
    BEGIN SELECT RAISE(ABORT,'synthetic failure'); END`)
  assert.throws(() => apply(store, admin, payload), /synthetic failure/)
  assert.equal(store.history().length, prior)
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM records').get().count, 0)
  assert.deepEqual(history(store, admin), [])
})

test('rollback hides exactly the new records, preserves history and allows a corrected re-import', (t) => {
  const store = fixture(t)
  const prior = load(store, sample())
  const { batchId } = load(store, sample(), sample(2))
  const current = store.data(admin).bonds.find((v) => v.number === sample(2).number)
  const before = store.history(current.id)
  assert.deepEqual(rollback(store, admin, { batchId }), { batchId, count: 1 })
  const remaining = store.data(admin)
  for (const kind of ['bonds', 'parties', 'notes']) assert.equal(remaining[kind].length, 1)
  assert.equal(remaining.bonds[0].legacy.batchId, prior.batchId)
  assert.throws(() => store.read('bond', current.id), { status: 404 })
  assert.equal(store.importIndex(admin, 0).bonds.length, 1)
  assert.ok(store.recent('').every((e) => e.bondId !== current.id))
  assert.deepEqual(store.history(current.id).slice(-before.length), before)
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM records').get().count, 6)
  assert.equal(history(store, admin)[0].rolledBack, true)
  assert.throws(() => rollback(store, admin, { batchId }), { status: 409 })
  assert.throws(() => rollback(store, admin, { batchId: 'missing' }), { status: 404 })
  assert.equal(load(store, { ...sample(2), status: 'C' }).ready, 1)
  assert.equal(store.data(admin).bonds.length, 2)
})

for (const kind of ['note', 'party', 'bond', 'linked bond']) {
  test('rollback is blocked by a later ' + kind + ' change', (t) => {
    const store = fixture(t)
    const { batchId } = load(store, sample(), sample(2))
    const {
      bonds: [bond],
      parties: [party],
    } = store.data(admin)
    if (kind === 'note') perform(store, admin, 'note', { bondId: bond.id, text: 'New note', pinned: false })
    if (kind === 'party') {
      perform(store, admin, 'party', { ...party, phone: '555-0123' })
      perform(store, admin, 'party', party)
    }
    if (kind === 'bond') {
      perform(store, admin, 'bond', { ...bond, status: 'Closed', legacy: {} })
      assert.deepEqual(store.read('bond', bond.id).legacy, bond.legacy)
    }
    if (kind === 'linked bond') perform(store, admin, 'bond', { ...bond, id: '', number: 'EX-NEW' })
    assert.throws(() => rollback(store, admin, { batchId }), { status: 409 })
    assert.equal(history(store, admin)[0].rolledBack, false)
    assert.equal(store.data(admin).bonds.length, kind === 'linked bond' ? 3 : 2)
  })
}

test('85 synthetic rows span the accepted office and status codes and roll back together', (t) => {
  const store = fixture(t)
  const offices = ['LA', 'SD', 'IE', 'OC', 'CON', 'SAC', 'SJ', 'FW', 'PX']
  const statuses = ['A', 'B', 'C', 'D', 'E', 'F', 'I', 'N', 'O', 'Q', 'S', 'U']
  const rows = Array.from({ length: 85 }, (_, i) => ({
    ...sample(i),
    office: offices[i % offices.length],
    status: statuses[i % statuses.length],
  }))
  const report = load(store, ...rows)
  assert.equal(report.ready, 85)
  const { bonds, notes, parties } = store.data(admin)
  assert.equal(new Set(bonds.map((v) => v.office)).size, offices.length)
  assert.equal(new Set(bonds.map((v) => v.status)).size, statuses.length)
  assert.equal(parties.length, 85)
  assert.equal(notes.length, 85)
  assert.equal(preview(store, admin, batch(...rows)).skipped, 85)
  assert.equal(rollback(store, admin, report).count, 85)
  assert.equal(store.data(admin).bonds.length, 0)
})

test('a failed rollback leaves every active record, number reservation, and audit event intact', (t) => {
  const store = fixture(t)
  const report = load(store, sample(), sample(2))
  const before = store.data(admin)
  const events = store.history()
  store.db.exec(`CREATE TEMP TRIGGER reject_hide BEFORE INSERT ON hidden_imports WHEN NEW.kind='note'
    BEGIN SELECT RAISE(ABORT,'synthetic failure'); END`)
  assert.throws(() => rollback(store, admin, report), /synthetic failure/)
  assert.deepEqual(store.data(admin), before)
  assert.deepEqual(store.history(), events)
  assert.equal(history(store, admin)[0].rolledBack, false)
  const conflict = { ...sample(3), number: sample().number }
  assert.equal(preview(store, admin, batch(conflict)).errors.length, 1)
})
