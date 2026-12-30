import assert from 'node:assert/strict'
import test from 'node:test'
import { findInvoices, parseAmount, splitOldest, paymentTotals, priorReference } from '../src/cashReceipt.ts'

function allocation(id, due, balance, office, subagent = '') {
  const invoice = { id, number: 'INV-' + id, due }
  const bond = { number: 'B-' + id, caseNumber: 'C-' + id, office, subagent }
  return {
    bill: { invoice, bond, balance, principal: { name: 'Sample ' + id } },
    amount: (balance / 100).toFixed(2),
    code: id,
  }
}
const rows = [
  allocation('3', '2026-06-01', 107, 'West'),
  allocation('1', '2026-03-01', 32, 'East'),
  allocation('2', '2026-03-01', 76, 'East', 'subagent'),
]

test('Cash receipt search respects the office and number selected', () => {
  const bills = rows.map((r) => r.bill)
  assert.deepEqual(findInvoices(bills, 'Any', ' sample 3 ', ''), [bills[0]])
  assert.deepEqual(findInvoices(bills, 'Any', '', 'East'), bills.slice(1))
  assert.deepEqual(findInvoices(bills, 'Invoice number', 'inv-1', 'East'), [bills[1]])
  assert.deepEqual(findInvoices(bills, 'Bond number', 'b-2', 'East'), [bills[2]])
  assert.deepEqual(findInvoices(bills, 'Case number', 'C-3', 'East'), [])
  assert.deepEqual(findInvoices(bills, 'Case number', 'b-2', ''), [])
})

test('Cash receipt amounts preserve cents and reject fractional cents or non-decimal syntax', () => {
  for (const v of ['1.005', '-2', '1e3', 'two', '', '12345678901234', '1,000', '.', '1 2'])
    assert.equal(parseAmount(v), null)
  for (const v of ['.05', '0.05', '00.05']) assert.equal(parseAmount(v), 5)
  assert.equal(parseAmount('1.'), 100)
  assert.equal(parseAmount('9999999999999.99'), 999999999999999)
})

test('A repeated reference is checked against previously posted receipts on its invoice', () => {
  const bill = {
    entries: [
      { kind: 'Receipt', reference: ' Ck-123 ' },
      { kind: 'Adjustment', reference: 'Change' },
      { kind: 'Receipt', reference: '' },
    ],
  }
  assert.equal(priorReference(bill, 'ck-123'), true)
  assert.equal(priorReference(bill, 'CHANGE'), false)
  assert.equal(priorReference(bill, ''), false)
  assert.equal(priorReference({ ...bill, entries: [] }, 'ck-123'), false)
})

test('Apply oldest uses the earliest due invoices first, keeping ledger codes and leaving the source unchanged', () => {
  const split = splitOldest(rows, 86)
  assert.deepEqual(
    split.map((r) => [r.amount, r.code]),
    [
      ['0.32', '1'],
      ['0.54', '2'],
      ['0.00', '3'],
    ],
  )
  assert.equal(rows[0].amount, '1.07')
  const { items, applied, outstanding, flagged } = paymentTotals(split, true)
  assert.equal(items.length, 2)
  assert.equal(applied, 86)
  assert.equal(outstanding, 215)
  assert.equal(flagged, 1)
  assert.equal(items[1].remaining, 22)
  assert.equal(paymentTotals(split, false).flagged, 0)
  assert.equal(paymentTotals(splitOldest(rows, 400), true).applied, 215)
})

test('An invalid split cannot create a negative balance or change the total to post', () => {
  const { lines, items, applied } = paymentTotals(
    [{ ...rows[0], amount: '1.08' }, { ...rows[1], amount: '0.001' }, rows[2]],
    true,
  )
  assert.equal(items.length, 1)
  assert.equal(applied, 76)
  assert.equal(lines[0].remaining, null)
  assert.equal(lines[1].invalid, true)
})
