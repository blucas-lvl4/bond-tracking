import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { profileHistory } from '../server/access.mjs'
import { perform } from '../server/actions.mjs'
import { Store } from '../server/store.mjs'
import { detailCsv, ledgerCsv, postedLedger } from '../src/ledgerDetail.ts'
import { effectiveTerm, termTimeline } from '../src/termHistory.ts'

for (const key of Object.keys(process.env)) if (key.startsWith('BOND_')) delete process.env[key]
const actor = { id: 'demo', name: 'Term tester', role: 'Administrator' }
const historyOnly = { permissions: ['audit.read'], offices: ['San Diego'] }
function fixture(t, fields = {}, demo = true) {
  const dir = mkdtempSync(join(tmpdir(), 'sample-terms-'))
  const store = new Store(dir, demo ? () => ({}) : null, randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = (action, input) => perform(store, actor, action, input)
  const principal = run('party', { role: 'Principal', name: 'Example' })
  const id = run('bond', {
    category: 'Probate',
    type: 'Administrator',
    principal,
    office: 'San Diego',
    number: 'TERM-1',
    caseNumber: 'CASE-1',
    status: 'Unissued',
    amount: 5000,
    premium: 50,
    suretyPercent: 30,
    effective: '2024-02-29',
    anniversary: '2025-02-28',
    flags: [],
    ...fields,
  })
  const read = () => store.read('bond', id)
  const issue = () => run('issue', { id, updatedAt: read().updatedAt, issued: '2024-02-20' })
  const renew = (anniversary, premium) =>
    run('renew', { id, updatedAt: read().updatedAt, anniversary, premium })
  const timeline = () => {
    const { invoices, renewals } = store.data(actor)
    return termTimeline(read(), renewals, invoices, store.history(id))
  }
  return { store, run, read, issue, renew, timeline }
}

test('issued and renewed terms and premium remain tied to their own draft despite later edits and posting', (t) => {
  const { store, run, read, issue, renew, timeline } = fixture(t)
  issue()
  const original = store.data(actor).invoices[0]
  const term = original.termSnapshot
  assert.deepEqual(term, {
    id: term.id,
    kind: 'Issue',
    date: '2024-02-20',
    effective: '2024-02-29',
    anniversary: '2025-02-28',
    premium: 50,
  })
  assert.deepEqual(store.data(actor).renewals, [])
  renew('2028-03-01', 72.5)
  renew('2030-03-01', 98)
  const { renewals, invoices } = store.data(actor)
  assert.equal(renewals.length, 2)
  for (const r of renewals) {
    assert.equal(r.termSnapshot.id, r.id)
    assert.deepEqual(invoices.find((i) => i.termSnapshot.id === r.id).termSnapshot, r.termSnapshot)
  }
  assert.equal(renewals[1].termSnapshot.effective, '2025-02-28')
  assert.equal(renewals[0].termSnapshot.effective, '2028-03-01')
  assert.equal(renewals[0].termSnapshot.anniversary, '2030-03-01')
  run('bond', { ...read(), effective: '2024-02-01', anniversary: '2031-01-01', premium: 99 })
  run('invoice', { ...original, number: 'Edited', amount: 51, termSnapshot: renewals[0].termSnapshot })
  const edited = store.read('invoice', original.id)
  assert.deepEqual(edited.termSnapshot, term)
  run('invoice', { ...edited, status: 'Posted', termSnapshot: null })
  const posted = store.read('invoice', original.id)
  assert.deepEqual(posted.termSnapshot, term)
  const manual = run('invoice', { ...posted, id: '', number: 'Manual', status: 'Draft', termSnapshot: term })
  assert.equal(store.read('invoice', manual).termSnapshot, undefined)
  const history = timeline()
  assert.equal(history.length, 3)
  assert.equal(history[0].premium, 98)
  assert.equal(history[1].premium, 72.5)
  assert.deepEqual(history[2], { ...term, invoice: posted })
  assert.throws(() => store.db.prepare("UPDATE records SET body='{}' WHERE kind='renewal'").run(), /edited/)
  const audit = profileHistory(store, historyOnly, read().id)
  assert.equal(
    audit.some((e) => e.entity === 'invoice'),
    false,
  )
  assert.deepEqual(termTimeline(read(), renewals, [], audit)[2], { ...term, invoice: undefined })
  assert.throws(() => profileHistory(store, { ...historyOnly, offices: [] }, read().id), { status: 403 })
})

test('no-invoice snapshots retain known boundaries only, and failed drafts roll back the full operation', (t) => {
  const noInvoice = fixture(t, { flags: ['No invoice'], effective: '', anniversary: '', premium: 0 })
  noInvoice.issue()
  noInvoice.renew('2028-04-30', 0)
  assert.deepEqual(noInvoice.store.data(actor).invoices, [])
  const rows = noInvoice.timeline()
  assert.equal(rows.length, 2)
  assert.equal(effectiveTerm(rows[0]), 'Start unknown · Ends Apr 30, 2028')
  assert.equal(effectiveTerm(rows[1]), 'Not recorded')
  assert.equal(rows[1].premium, 0)
  const { store, read, run, issue, renew, timeline } = fixture(t, { premium: 0 })
  const before = store.history()
  assert.throws(issue, /positive premium/)
  assert.deepEqual(store.history(), before)
  assert.deepEqual(timeline(), [])
  run('bond', { ...read(), premium: 50 })
  issue()
  const issued = store.history()
  assert.throws(() => renew('2027-01-01', 0), /positive premium/)
  assert.deepEqual(store.history(), issued)
  assert.equal(timeline().length, 1)
})

test('old transactions preserve partial information without inferring dates from the current bond or an unrelated audit row', () => {
  const bond = {
    id: 'b',
    issued: '2021-03-01',
    effective: '2021-04-01',
    anniversary: '2030-04-01',
    premium: 100,
  }
  const renewal = { id: 'r', bondId: 'b', date: '2024-03-20', anniversary: '2025-04-01', premium: 80 }
  const event = {
    action: 'Recorded issue term',
    entity: 'bond',
    entityId: 'b',
    bondId: 'b',
    source: 'client',
    changes: { termSnapshot: [null, { kind: 'Issue', date: '2024-10-01', premium: 500 }] },
  }
  const timeline = termTimeline(
    bond,
    [renewal, { ...renewal, bondId: 'other' }],
    [],
    [event, { ...event, source: 'server', entityId: 'other' }],
  )
  assert.equal(timeline.length, 2)
  assert.equal(effectiveTerm(timeline[0]), 'Start unknown · Ends Apr 1, 2025')
  assert.equal(timeline[0].premium, 80)
  assert.equal(timeline[1].date, bond.issued)
  assert.equal(timeline[1].premium, undefined)
  assert.equal(effectiveTerm(timeline[1]), 'Not recorded')
  assert.equal(
    effectiveTerm({ effective: '2025-01-02', anniversary: '' }),
    'Starts Jan 2, 2025 · End unknown',
  )
})

test('ledger and outstanding CSV include original dates on invoices and payments and leave older records blank', (t) => {
  const { issue, run, store, read } = fixture(t)
  issue()
  const draft = store.data(actor).invoices[0]
  run('invoice', { ...draft, status: 'Posted' })
  run('invoice', { ...draft, id: '', number: 'Manual', status: 'Posted' })
  run('entry', { invoiceId: draft.id, kind: 'Receipt', amount: 1, date: '2024-04-01' })
  const { invoices, entries } = store.data(actor)
  const ledger = postedLedger(invoices, entries, read().id, '2024-04-30')
  assert.equal(ledger.rows.length, 3)
  for (const [headers, ...rows] of [ledgerCsv(read(), ledger.rows), detailCsv(read(), ledger.open)]) {
    assert.deepEqual(headers.slice(-3), ['Term source', 'Term effective date', 'Term anniversary'])
    for (const row of rows) {
      assert.equal(row.length, headers.length)
      assert.deepEqual(
        row.slice(-3),
        row[2] === draft.number ? ['Issue', '2024-02-29', '2025-02-28'] : ['', '', ''],
      )
    }
  }
})

test('non-demo issue and renewal preserve the original data contract', (t) => {
  const { store, issue, renew } = fixture(t, {}, false)
  issue()
  renew('2026-02-28', 75)
  const { invoices, renewals } = store.data(actor)
  assert.ok([...invoices, ...renewals].every((i) => !('termSnapshot' in i)))
  assert.ok(!store.history().some((e) => e.action === 'Recorded issue term'))
})
