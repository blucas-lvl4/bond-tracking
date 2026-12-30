import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { perform } from '../server/actions.mjs'
import { Store } from '../server/store.mjs'
import {
  columns,
  csvFields,
  previewReceipts,
  previousUploads,
  readReceipts,
  sampleReceipts,
} from '../src/receiptCsv.ts'

const staff = { id: 'demo', name: 'Demo Staff', role: 'Staff' }
const settlement = '2026-12-29'
const bond = { id: 'bond', number: 'B-1' }
const invoice = { id: 'i1', number: 'INV-1', status: 'Posted', amount: 10, bondId: bond.id }
const draft = { ...invoice, id: 'i2', number: 'INV-2', status: 'Draft' }
const bills = [invoice, draft].map((invoice) => ({ invoice, bond, balance: 1000, entries: [] }))
const file = (text, name = 'test.csv') => new File([text], name)
const csv = (body) => readReceipts(file('Invoice,Amount,Reference\n' + body))

test('Bulk CR template selects posted balances, parses quoted UTF-8 and respects optional columns', async () => {
  const sample = sampleReceipts([...bills, { ...bills[0], balance: 0 }])
  assert.equal(sample.length, 1)
  const rows = await readReceipts(file([columns, ...sample.map(csvFields)].join('\r\n')))
  assert.equal(previewReceipts(rows, bills, settlement).total, 1000)
  const reordered = await readReceipts(
    file('\ufeff"Paid by",Reference,Amount,Invoice\r\n"Sample, Inc.", A-7, 0.10, INV-1\r\n', 'demo.CSV'),
  )
  const result = previewReceipts(reordered, bills, settlement)
  assert.equal(result.total, 10)
  assert.equal(result.review[0].bond, bond.number)
  assert.deepEqual(result.entries[0], {
    kind: 'Receipt',
    invoiceId: invoice.id,
    invoiceNumber: invoice.number,
    bondNumber: '',
    reference: 'A-7',
    paidBy: 'Sample, Inc.',
    date: settlement,
    depositDate: settlement,
    amount: 0.1,
  })
})

test('Bulk CR refuses ambiguous headers, malformed files, oversize and more than 500 receipts', async () => {
  await assert.rejects(readReceipts(file('')), /non-empty/)
  await assert.rejects(readReceipts(file('text', 'other.xlsx')), /CSV/)
  await assert.rejects(readReceipts({ name: 'big.csv', size: 10_000_001 }), /10 MB/)
  await assert.rejects(readReceipts(file('Invoice,Amount,Reference,Account number\n')), /headers/)
  await assert.rejects(readReceipts(file('Invoice,Amount,amount,Reference\n')), /headers/)
  await assert.rejects(readReceipts(file('Invoice,Amount\n')), /headers/)
  await assert.rejects(csv(''), /500/)
  await assert.rejects(csv('INV-1,1,"missing quote'), /Could not read/)
  await assert.rejects(csv('INV-1,1,B\0'), /Could not read/)
  await assert.rejects(csv(','.repeat(10000)), /Could not read/)
  assert.equal((await csv('INV-1,1,A\n'.repeat(500))).length, 500)
  await assert.rejects(csv('INV-1,1,A\n'.repeat(501)), /500/)
})

test('preview rejects ambiguous, unmatched, invalid, repeated and overallocated receipts without mutating balances', async () => {
  const rows = await csv(
    [
      'INV-1,3.33,A',
      'INV-1,6.68,B',
      'INV-1,6.67,C',
      'INV-1,0.01,D',
      'inv-1,5,E',
      'INV-2,5,F',
      'INV-1,1,G',
      'INV-1,1,g',
      'INV-1,2.111,H',
      'INV-1,0,I',
      'INV-1,-5,J',
      'INV-1,12e3,K',
      'INV-1,5,',
      'INV-1,5',
      'INV-1,5,L',
      'INV-1,5,M',
    ].join('\n'),
  )
  rows.at(-1).bond = 'B-10'
  const bill = { ...bills[0], entries: [{ kind: 'Receipt', reference: 'l' }] }
  const result = previewReceipts(rows, [bill, bills[1]], settlement)
  assert.equal(bill.balance, 1000)
  assert.deepEqual(
    result.entries.map((e) => e.reference),
    ['A', 'C'],
  )
  assert.equal(result.total, 1000)
  assert.deepEqual(
    result.rejected.map((e) => e.code),
    [
      'balance',
      'balance',
      'invoice',
      'draft',
      'duplicate',
      'duplicate',
      'amount',
      'amount',
      'amount',
      'amount',
      'reference',
      'columns',
      'recorded',
      'bond',
    ],
  )
  assert.equal(result.rejected[0].row, 3)
})

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'demo-receipts-'))
  const store = new Store(dir, () => ({ invoices: [invoice, draft], bonds: [bond] }), randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return store
}

test('atomic Bulk CR writes retain only the posted rows and safe rejection summaries', async (t) => {
  const store = fixture(t)
  const rows = await csv('INV-1,2.13,PART-A\nUNKNOWN,3,NEVER-STORE\nINV-1,1.02,PART-B')
  const { entries, rejected } = previewReceipts(rows, bills, settlement)
  const bulkCR = { settlement, rejected: [{ ...rejected[0], original: 'NEVER-STORE' }] }
  const payload = { entries, bulkCR }
  const send = (input) => perform(store, staff, 'receipts', input)
  const first = send(payload)
  assert.equal(store.read('entry', first).reference, 'PART-A')
  assert.equal(store.data(staff).entries.length, 2)
  assert.throws(() => send(payload), /reference already used/)
  assert.throws(
    () => send({ ...payload, entries: [{ ...entries[1], reference: ' part-b ' }] }),
    /already used/,
  )
  assert.doesNotMatch(JSON.stringify(store.history()), /NEVER-STORE/)
  perform(store, staff, 'log', { action: 'Posted Bulk CR', target: 'fake' })
  const batches = previousUploads(store.history())
  assert.equal(batches.length, 1)
  assert.equal(batches[0].total, 315)
  assert.equal(batches[0].posted, 2)
  assert.equal(batches[0].settlement, settlement)
  assert.deepEqual(batches[0].rejected, [{ row: 3, code: 'invoice' }])
})

test('server rechecks scope, matches, settlement, duplicates and balances, rolling back every failure', (t) => {
  const store = fixture(t)
  const initialHistory = store.history()
  const {
    entries: [entry],
  } = previewReceipts(sampleReceipts(bills), bills, settlement)
  const first = { ...entry, amount: 2 }
  const second = { ...entry, amount: 2, reference: 'SECOND' }
  const bulkCR = { settlement, rejected: [] }
  const send = (extra, metadata = bulkCR, user = staff) =>
    perform(store, user, 'receipts', {
      entries: [first, { ...second, ...extra }],
      bulkCR: metadata,
    })
  for (const role of ['Administrator', 'Viewer'])
    assert.throws(() => send({}, bulkCR, { ...staff, role }), { status: 403 })
  store.demo = false
  assert.throws(() => send({}), { status: 403 })
  store.demo = true
  store.staging = true
  assert.throws(() => send({}), { status: 403 })
  store.staging = false
  assert.throws(() => send({ invoiceNumber: 'INV-other' }), /Invoice number/)
  assert.throws(() => send({ bondNumber: 'B-other' }), /Bond number/)
  assert.throws(() => send({ depositDate: '2026-10-01' }), /Settlement/)
  assert.throws(() => send({ reference: ' ' }), /required/)
  assert.throws(() => send({ reference: entry.reference }), /already used/)
  assert.throws(() => send({ amount: 9 }), /balance/)
  assert.throws(() => send({}, { ...bulkCR, rejected: [{ row: 4, code: 'untrusted' }] }), /rejected row/)
  assert.throws(() => send({}, { ...bulkCR, rejected: Array(499).fill({}) }), /up to 500/)
  assert.equal(store.data(staff).entries.length, 0)
  assert.deepEqual(store.history(), initialHistory)
  perform(store, staff, 'receipts', { entries: [first] })
  assert.equal(store.history()[0].action, 'Posted receipt batch')
  assert.equal(previousUploads(store.history()).length, 0)
})
