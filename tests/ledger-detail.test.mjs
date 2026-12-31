import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ledgerCsv, detailCsv, paymentInfo, postedLedger } from '../src/ledgerDetail.ts'
const today = '2026-06-01'
const bond = {
  id: 'b',
  number: 'B-1',
  caseNumber: 'C-1',
  surety: 'Demo',
  suretyPercent: 70,
  effective: '2026-01-01',
  anniversary: '2027-01-01',
}
const invoice = {
  id: 'i',
  bondId: bond.id,
  status: 'Posted',
  number: 'I-1',
  amount: 100.01,
  due: today,
  issued: '2026-05-01',
  description: 'Premium',
}
const receipt = {
  id: 'r',
  kind: 'Receipt',
  invoiceId: 'i',
  amount: 38.15,
  reference: 'R',
  date: '2026-05-15',
  depositDate: '2026-05-18',
}
const compute = (invoices, entries) => postedLedger(invoices, entries, bond.id, today)

test('ledger scopes to posted invoices on one bond and reconciles current, future and credit balances', () => {
  const bills = [
    invoice,
    { ...invoice, id: 'j', number: 'I-2', due: '2026-06-02' },
    { ...invoice, id: 'k', number: 'I-3', due: '2026-05-31' },
    { ...invoice, id: 's', number: 'I-4' },
    { ...invoice, id: 'draft', status: 'Draft' },
    { ...invoice, id: 'other', bondId: 'other' },
  ]
  const rows = [
    receipt,
    { ...receipt, id: 's', invoiceId: 's', amount: 100.01 },
    { ...receipt, id: 'k', invoiceId: 'k', amount: 110.02 },
    { ...receipt, id: 'other', invoiceId: 'other' },
    { ...receipt, id: 'draft', invoiceId: 'draft' },
    { ...receipt, id: 'adj', kind: 'Adjustment', amount: -1.11 },
    { ...receipt, id: 'return', kind: 'Return premium', amount: 2.25 },
    { ...receipt, id: 'refund', kind: 'Adjustment', invoiceId: 'k', refund: true, amount: 4.01 },
  ]
  const data = compute(bills, rows)
  assert.equal(data.rows.length, 10)
  assert.deepEqual(
    data.open.map((r) => [r.invoice.id, r.bucket, r.balance]),
    [
      ['k', 'Current', -600],
      ['i', 'Current', 5850],
      ['j', 'Future', 10001],
    ],
  )
  assert.equal(data.current, 5250)
  assert.equal(data.future, 10001)
  assert.equal(
    data.rows.reduce((sum, l) => sum + l.amount, 0),
    data.current + data.future,
  )
  assert.ok(data.rows.every((r) => r.invoice.status === 'Posted' && r.invoice.bondId === bond.id))
  assert.deepEqual(detailCsv(bond, data.open)[2], [
    'B-1',
    'C-1',
    'I-1',
    '2026-05-01',
    today,
    'Current',
    100.01,
    38.15,
    -1.11,
    2.25,
    58.5,
  ])
})

test('a later reversal offsets the original even at a half cent, with all entries still visible', () => {
  const payments = [
    { ...receipt, reversedBy: 'rev' },
    { ...receipt, id: 'rev', amount: -38.15, date: today, reversalOf: 'r' },
  ]
  const data = compute([invoice], payments.reverse())
  assert.equal(data.rows.length, 3)
  assert.equal(data.current, 10001)
  assert.equal(data.open[0].receipts, 0)
  assert.equal(data.rows[1].amount, -3815)
  assert.equal(data.rows[2].amount, 3815)
  assert.equal(paymentInfo(bond, data.rows[1].entry).estimate, 2671)
  assert.equal(paymentInfo(bond, data.rows[2].entry).estimate, -2671)
  assert.equal(paymentInfo(bond, { ...receipt, kind: 'Adjustment' }), undefined)
  const csv = ledgerCsv(bond, data.rows)
  assert.equal(csv[2][3], 'Reversed receipt')
  assert.equal(csv[3][3], 'Receipt reversal')
  assert.equal(csv[3][15], -26.71)
})

test('selected ledger CSV uses recorded payee, percentage, check, corrected dates and current term', () => {
  const e = {
    ...receipt,
    checkPayee: 'Original',
    checkPercent: 0,
    suretyDate: today,
    suretyCheck: 'TEST',
    originalDate: '2026-05-17',
    originalDepositDate: '2026-05-16',
  }
  const data = compute([invoice], [e])
  const [columns, row, ...rest] = ledgerCsv(
    bond,
    data.rows.filter((line) => line.entry),
  )
  assert.equal(rest.length, 0)
  assert.equal(columns.length, row.length)
  assert.deepEqual(row.slice(6, 18), [
    receipt.date,
    invoice.due,
    0,
    38.15,
    'R',
    '',
    receipt.depositDate,
    'Original',
    0,
    0,
    today,
    'TEST',
  ])
  assert.deepEqual(row.slice(-2), [bond.effective, bond.anniversary])
  assert.deepEqual(compute([], []), { rows: [], open: [], current: 0, future: 0 })
})
