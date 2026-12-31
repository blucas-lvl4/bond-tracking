import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildCommissionReport, commissionCsv, reportDefaults, reportNames } from '../src/commissionMath.ts'

const day = '2026-01-09'
const later = '2026-01-10'
const sample = { demo: true, references: [] }
const receipt = { kind: 'Receipt', date: day, depositDate: day, amount: 100 }
const agent = { name: 'Sample agency', defaultCommission: 60 }
const parties = new Map([['agent', agent]])

function build(posted, filters, from = '', to = '') {
  return buildCommissionReport(
    reportNames.agent,
    { bonds: posted.map(({ bond }) => bond), posted, parties },
    from,
    to,
    { ...reportDefaults(reportNames.agent), ...filters },
    sample,
  )
}
function bill(id, subagentCommission, entries = [receipt]) {
  return {
    bond: { id, number: 'B-' + id, subagent: 'agent', subagentCommission },
    invoice: { number: 'I-' + id, status: 'Posted' },
    entries,
  }
}

test('bond subagent rates are opt-in and distinguish an explicit zero from a blank or missing rate', () => {
  const posted = [bill('A', 0), bill('B', 12.34), bill('C', null), bill('D', undefined)]
  const standard = build(posted, { rate: '8' })
  assert.equal(standard.totals.estimate, 3200)
  assert.ok(!standard.columns.includes('Rate source'))
  const report = build(posted, { subagentRates: true, rate: '8' })
  assert.match(report.scope, /Bond subagent rates · 8% fallback/)
  assert.equal(report.groups.get(agent.name).estimate, 2834)
  const [header, ...rows] = commissionCsv(report)
  const source = header.indexOf('Rate source')
  assert.ok(source > 0)
  assert.ok(rows.every((row) => row.length === header.length))
  assert.deepEqual(
    rows.map((row) => [row[source], row.at(-2), row.at(-1)]),
    [
      ['Bond', '0%', 0],
      ['Bond', '12.34%', 12.34],
      ['Fallback', '8%', 8],
      ['Fallback', '8%', 8],
    ],
  )
  const invalid = build(posted, { subagentRates: true, rate: '109' })
  assert.ok(invalid.error)
  assert.equal(invalid.rows.length, 0)
})

test('subagent receipt reversals offset exactly at half-cent boundaries on their own dates', () => {
  const posted = [
    bill('A', 10, [
      { ...receipt, id: 'one', amount: 10.05, reversedBy: 'two' },
      { ...receipt, id: 'two', amount: -10.05, reversalOf: 'one', date: later, depositDate: later },
    ]),
  ]
  const filters = { subagentRates: true, rate: '5' }
  assert.equal(build(posted, filters).totals.estimate, 0)
  assert.equal(build(posted, filters, day, day).totals.estimate, 101)
  assert.equal(build(posted, filters, later, later).totals.estimate, -101)
})
