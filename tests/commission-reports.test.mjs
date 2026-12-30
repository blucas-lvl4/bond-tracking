import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildCommissionReport,
  commissionCsv,
  commissionDefaults,
  commissionNames,
  reportNames as names,
} from '../src/commissionMath.ts'

const day = '2026-04-15'
const next = '2026-04-16'
const first = {
  id: 'one',
  number: 'B-1',
  status: 'Open',
  issued: day,
  court: 'Demo Court',
  category: 'Civil',
  type: 'Appeal',
  surety: 'Sample Co.',
  premium: 100.05,
  suretyPercent: 70,
  agent: 'A',
  underwriter: 'Jo',
  subagent: 'p',
}
const second = { ...first, id: 'two', number: 'B-2', issued: next, underwriter: 'Zoe', subagent: '' }
const legacy = { ...first, id: 'import', legacy: { legacyId: 'old' } }
const receipt = { kind: 'Receipt', amount: 25, date: day, depositDate: next }
const bill = {
  bond: first,
  invoice: { number: 'I-1', status: 'Posted' },
  entries: [
    { ...receipt, suretyDate: next, suretyCheck: '100' },
    { ...receipt, amount: 10.01, depositDate: '' },
    { ...receipt, amount: 5, date: next, suretyCheck: '101' },
    { ...receipt, kind: 'Return premium' },
    { ...receipt, kind: 'Adjustment' },
  ],
}
const books = {
  bonds: [first, second, legacy, { ...first, issued: '' }, { ...first, status: 'Unissued' }],
  parties: new Map([['p', { name: 'Sample agency' }]]),
  posted: [
    bill,
    { ...bill, bond: second, entries: [receipt] },
    { ...bill, bond: legacy },
    { ...bill, invoice: { ...bill.invoice, status: 'Draft' } },
  ],
}
const sample = {
  demo: true,
  references: [{ kind: 'Court', name: first.court, county: 'Example', underwriter: 'Jan' }],
}
function report(name, filters = {}, from = '', to = '', data = sample) {
  return buildCommissionReport(name, books, from, to, { ...commissionDefaults, ...filters }, data)
}

test('all five reports require the demo and exclude imports, drafts and unissued bonds', () => {
  for (const name of commissionNames) {
    for (const data of [
      { ...sample, demo: false },
      { ...sample, staging: true },
    ])
      assert.throws(() => report(name, {}, '', '', data), /sample workspace/)
    const result = report(name)
    assert.equal(result.rows.length, name === names.agent ? 3 : name === names.payments ? 4 : 2)
    assert.ok(result.rows.every((r) => r.id !== 'import'))
    const csv = commissionCsv(result)
    assert.match(csv[0].at(-1), /Sample/)
    assert.equal(csv.length, result.rows.length + 1)
    assert.ok(csv.every((row) => row.length === result.columns.length))
    assert.equal(
      csv.slice(1).reduce((sum, row) => sum + Math.round(Number(row.at(-1)) * 100), 0),
      result.totals.estimate,
    )
  }
})

test('sales use inclusive issue dates, court counties and per-line rounding before grouping', () => {
  const f = { byCounty: true, county: 'Example', court: first.court, surety: first.surety, type: first.type }
  const grouped = report(names.sales, f, day, next)
  assert.equal(grouped.groups.get('Example').estimate, 2002)
  assert.equal(report(names.sales, f, day, day).totals.estimate, 1001)
  assert.equal(report(names.sales, { ...f, rate: '12.5' }).totals.estimate, 2502)
  assert.equal(report(names.sales, { ...f, rate: '0' }).totals.estimate, 0)
  assert.equal(report(names.sales, { ...f, type: 'Fidelity' }).rows.length, 0)
  assert.equal(report(names.sales, f, next, day).rows.length, 0)
  for (const rate of ['', '-1', '101', '0.001']) {
    const invalid = report(names.sales, { rate })
    assert.ok(invalid.error)
    assert.equal(invalid.rows.length, 0)
  }
})

test('assigned courts prefer the reference, then break sample ties before applying date filters', () => {
  assert.equal(report(names.writer, { underwriter: 'Jo' }).rows.length, 1)
  assert.equal(report(names.assigned, { underwriter: 'Jo' }).rows.length, 0)
  assert.equal(report(names.assigned, { underwriter: 'Jan' }).rows.length, 2)
  const fallback = report(names.assigned, { underwriter: 'Jo' }, next, next, { demo: true, references: [] })
  assert.deepEqual(
    fallback.rows.map((r) => r.id),
    ['two'],
  )
  assert.equal(report(names.writer, { category: 'Probate' }).rows.length, 0)
})

test('subagent estimates require a linked party and distinguish posting from bank deposit dates', () => {
  assert.equal(report(names.agent, {}, day, day).groups.get('Sample agency').base, 3501)
  const deposit = { basis: 'Bank Deposit Date' }
  assert.equal(report(names.agent, deposit, day, day).totals.base, 0)
  assert.equal(report(names.agent, deposit, next, next).totals.base, 3000)
  assert.equal(report(names.agent, { underwriter: 'Zoe' }).rows.length, 0)
})

test('surety estimates use the bond share and filtered check status', () => {
  const result = report(names.payments, { underwriter: 'Jo', rate: '100' })
  assert.deepEqual(result.totals, {
    count: 3,
    base: 4001,
    estimate: 2801,
    Paid: 1750,
    Unpaid: 701,
    Incomplete: 350,
  })
  assert.equal(report(names.payments, { status: 'Paid' }).rows[0].cells.includes('100'), true)
  const unpaid = report(names.payments, {
    status: 'Unpaid',
    basis: 'Bank Deposit Date',
    format: 'By underwriter',
  })
  assert.equal(unpaid.groups.get('Zoe').estimate, 1750)
  assert.equal(unpaid.rows.length, 1)
  assert.equal(report(names.payments, { surety: 'Other' }).rows.length, 0)
})

test('surety check history uses the original check payee and rate after a bond edit', () => {
  const line = {
    ...receipt,
    suretyDate: next,
    suretyCheck: 'S-1',
    checkPayee: 'Historical Co.',
    checkPercent: 60,
  }
  const result = buildCommissionReport(
    names.payments,
    { ...books, posted: [{ ...bill, entries: [line] }] },
    '',
    '',
    { ...commissionDefaults, surety: line.checkPayee },
    sample,
  )
  assert.equal(result.rows.length, 1)
  assert.equal(result.rows[0].cells[1], line.checkPayee)
  assert.equal(result.totals.Paid, 1500)
})

const employee = {
  name: 'Agent Example',
  code: 'a',
  newPercent: 12,
  renewalPercent: 4,
  commissionType: '% of BS Commission',
  courts: [{ courtId: 'court', newPercent: 20, renewalPercent: null }],
}
const staff = {
  ...sample,
  references: [{ ...sample.references[0], id: 'court' }],
  commissionRules: [
    employee,
    { ...employee, name: ' Jo ', code: 'J', courts: [], commissionType: '% of Bond Premium' },
  ],
}
const employeeRates = { employeeRates: true }

test('employee mode is opt-in and limited to the three sales commission reports', () => {
  for (const name of commissionNames) {
    assert.deepEqual(report(name, {}, '', '', staff), report(name))
  }
  for (const name of [names.agent, names.payments]) {
    assert.deepEqual(report(name, employeeRates, '', '', staff), report(name))
  }
  const result = report(names.sales, { ...employeeRates, byCounty: true }, day, day, staff)
  assert.equal(result.groups.get('Example').count, 1)
  // $100.05 less the rounded $70.04 surety share leaves $30.01.
  assert.equal(result.totals.base, 3001)
  assert.equal(result.totals.estimate, 600)
  assert.equal(result.rows[0].rate, 20)
  assert.ok(result.rows[0].cells.includes('Court · BS'))
  assert.match(result.scope, /Employee rates/)
  const byWriter = report(names.writer, employeeRates, '', '', staff)
  assert.equal(byWriter.groups.get('Jo').estimate, 1201)
  assert.equal(byWriter.groups.get('Zoe').estimate, 1001)
  assert.ok(byWriter.rows[1].cells.includes('Fallback · premium'))
})

test('an ambiguous name or code and missing rates use the sample percentage on the premium', () => {
  const [agent, jo] = staff.commissionRules
  const rates = { ...employeeRates, rate: '5' }
  const ambiguous = {
    ...staff,
    commissionRules: [...staff.commissionRules, { ...jo, name: 'jo', code: 'A' }],
  }
  for (const name of [names.sales, names.writer]) {
    const result = report(name, rates, '', '', ambiguous)
    assert.equal(result.totals.estimate, 1000)
    assert.ok(result.rows.every((r) => r.cells.includes('Fallback · premium')))
  }
  const missing = { ...staff, commissionRules: [{ ...agent, newPercent: null, courts: [] }] }
  assert.equal(report(names.sales, rates, '', '', missing).totals.estimate, 1000)
  const zero = { ...staff, commissionRules: [{ ...agent, newPercent: 0, courts: [] }] }
  assert.equal(report(names.sales, rates, '', '', zero).totals.estimate, 0)
  assert.ok(report(names.sales, { ...rates, rate: '101' }, '', '', staff).error)
})

test('assigned court commissions count each bond once and prefer the reference, then a sole assignment', () => {
  const linked = report(names.assigned, employeeRates, '', '', staff)
  assert.equal(linked.groups.get('Jan').count, 2)
  assert.equal(linked.totals.base, 20010)
  const unlisted = { ...staff, references: [{ ...staff.references[0], underwriter: '' }] }
  const owned = report(names.assigned, employeeRates, '', '', unlisted)
  assert.equal(owned.groups.get(employee.name).count, 2)
  assert.equal(owned.totals.base, 6002)
  const shared = { ...unlisted, commissionRules: [employee, { ...employee, name: 'Jo', code: 'J' }] }
  const fallback = report(names.assigned, employeeRates, next, next, shared)
  assert.equal(fallback.groups.get('Jo').count, 1)
  assert.equal(fallback.totals.estimate, 600)
})

test('issue and renewal events preserve original amounts, independent date filters and CSV totals', () => {
  const later = '2027-01-03'
  const atRenewal = { id: 'r1', bondId: first.id, date: next, previousPremium: 100, premium: 150 }
  const newest = { ...atRenewal, id: 'r2', date: later, previousPremium: 150, premium: 250 }
  const records = {
    ...books,
    bonds: [{ ...first, premium: newest.premium }, legacy],
    renewals: [newest, atRenewal, newest, { ...atRenewal, id: 'r3', bondId: legacy.id }],
  }
  const calculate = (from, to) =>
    buildCommissionReport(names.sales, records, from, to, { ...commissionDefaults, ...employeeRates }, staff)
  const all = calculate('', '')
  assert.equal(all.totals.count, 3)
  assert.equal(all.totals.base, 15000)
  assert.equal(all.totals.estimate, 1080)
  assert.equal(calculate(day, day).totals.estimate, 600)
  assert.equal(calculate(next, next).totals.estimate, 180)
  assert.equal(calculate(later, later).totals.estimate, 300)
  const csv = commissionCsv(all)
  assert.ok(csv.every((row) => row.length === all.columns.length))
  assert.deepEqual(
    csv.slice(1).map((row) => row[2]),
    ['Renewal', 'Renewal', 'New'],
  )
  assert.deepEqual(
    csv.slice(1).map((row) => row.at(-1)),
    ['3.00', '1.80', '6.00'],
  )
})

test('older renewed bonds use a unique issue invoice or omit an unverifiable original', () => {
  const renewal = { id: 'r', bondId: first.id, date: next, premium: 80 }
  const original = { bondId: first.id, issued: day, description: 'Initial premium · B-1', amount: 180 }
  const records = { ...books, bonds: [{ ...first, premium: renewal.premium }], renewals: [renewal] }
  function calculate(invoices) {
    return buildCommissionReport(
      names.writer,
      records,
      '',
      '',
      { ...commissionDefaults, ...employeeRates },
      { ...staff, invoices },
    )
  }
  assert.equal(calculate([original]).totals.estimate, 2480)
  assert.equal(calculate([{ ...original, issued: next }]).totals.estimate, 320)
  const ambiguous = calculate([original, { ...original, amount: 181 }])
  assert.equal(ambiguous.totals.count, 1)
  assert.match(ambiguous.note, /omits 1 issue/)
})
