import assert from 'node:assert/strict'
import test from 'node:test'
import { ageIndex, agingAt, agingSummary } from '../src/aging.ts'

const day = '2026-06-30'
const principal = { id: 'p1', name: 'Sample Principal' }
const base = {
  invoice: { id: 'one', issued: '2026-01-01', due: '2026-05-31', status: 'Posted', amount: 50.71 },
  entries: [],
  principal,
  bond: { principal: principal.id, attorney: 'a1' },
  balance: 0,
  daysLate: 0,
}

test('aging reconstructs balances through the cutoff using posting dates and integer cents', () => {
  const bill = {
    ...base,
    entries: [
      { kind: 'Receipt', amount: 10.1, date: '2026-06-29', depositDate: '2026-07-01' },
      { kind: 'Adjustment', amount: 1.05, date: day },
      { kind: 'Adjustment', amount: -2.06, date: day },
      { kind: 'Return premium', amount: 3.2, date: day },
      { kind: 'Receipt', amount: 36.4, date: '2026-07-01', depositDate: day },
    ],
  }
  const [before] = agingAt([bill], day)
  assert.equal(before.balance, 3640)
  assert.equal(before.entries.length, 4)
  assert.equal(before.daysLate, 30)
  assert.equal(bill.entries.length, 5)
  assert.equal(bill.balance, 0)
  assert.equal(agingAt([bill], '2026-07-01').length, 0)
})

test('only posted invoices issued by the cutoff qualify, including invoices due later', () => {
  const candidate = (extra) => ({ ...base, invoice: { ...base.invoice, ...extra } })
  const result = agingAt(
    [
      candidate({ status: 'Draft' }),
      candidate({ issued: '2026-07-01' }),
      candidate({ issued: day, due: '2026-07-31' }),
      { ...base, entries: [{ kind: 'Adjustment', amount: -55, date: day }] },
    ],
    day,
  )
  assert.equal(result.length, 1)
  assert.equal(result[0].daysLate, 0)
  assert.equal(result[0].balance, 5071)
})

test('aging boundaries cover all six existing buckets without gaps', () => {
  assert.deepEqual(
    [0, 1, 30, 31, 60, 61, 90, 91, 119, 120, 500].map(ageIndex),
    [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5],
  )
})

test('firm links outrank company, unique firm names match and missing firms fall back to principal', () => {
  const parties = new Map([
    ['f', { id: 'f', role: 'Law firm', name: 'Example Law' }],
    ['a1', { firmId: 'f', company: 'Stale name' }],
    ['a2', { company: ' EXAMPLE law ' }],
    ['a3', { company: 'Standalone Law' }],
    ['a4', { company: '' }],
  ])
  const bills = ['a1', 'a2', 'a3', 'a4'].map((attorney, i) => ({
    ...base,
    bond: { ...base.bond, attorney },
    balance: 101 + i,
    daysLate: [0, 31, 119, 120][i],
  }))
  const { groups, total } = agingSummary(bills, parties, 'Law firm')
  assert.deepEqual(
    groups.map((g) => [g.name, g.count, g.balance]),
    [
      ['Example Law', 2, 203],
      ['Principal · Sample Principal', 1, 104],
      ['Standalone Law', 1, 103],
    ],
  )
  assert.deepEqual(total.buckets, [101, 0, 102, 0, 103, 104])
  assert.equal(total.count, 4)
  assert.equal(total.balance, 410)
  const principals = agingSummary(bills, parties, 'Principal')
  assert.equal(principals.groups.length, 1)
  assert.deepEqual(principals.total, total)
})
