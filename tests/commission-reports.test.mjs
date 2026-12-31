import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildCommissionReport,
  commissionCsv,
  commissionSummaryCsv,
  commissionDefaults,
  commissionNames,
  reportDefaults,
  reportNames as names,
  salesGroups,
  suretyFormats,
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
    const summary = commissionSummaryCsv(result)
    assert.equal(summary.length, result.groups.size + 2)
    assert.ok(summary.every((row) => row.length === result.summaryColumns.length))
    assert.equal(summary.at(-1).at(-1), result.totals.estimate / 100)
    assert.equal(
      summary.slice(1, -1).reduce((n, row) => n + Math.round(row.at(-1) * 100), 0),
      result.totals.estimate,
    )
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
  const mixedCase = { demo: true, references: [{ ...sample.references[0], name: ' DEMO COURT ' }] }
  assert.equal(
    report(names.assigned, { underwriter: 'Jan', county: 'Example' }, '', '', mixedCase).rows.length,
    2,
  )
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
    [3, 1.8, 6],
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

test('reports open with county grouping or bank deposit dates and retain independent filter state', () => {
  const sales = reportDefaults(names.sales)
  assert.equal(sales.groupBy, 'County')
  sales.groupBy = 'Office'
  assert.equal(reportDefaults(names.sales).groupBy, 'County')
  for (const name of [names.agent, names.payments]) {
    const defaults = reportDefaults(name)
    assert.equal(defaults.basis, 'Bank Deposit Date')
    assert.equal(defaults.format, 'Standard')
    assert.equal(report(name, defaults, day, day).rows.length, 0)
    assert.ok(report(name, { ...defaults, basis: 'Post Date' }, day, day).rows.length)
    assert.ok(!report(name, { ...defaults, category: 'Commercial' }).rows.length)
  }
  for (const name of [names.writer, names.assigned]) {
    const defaults = reportDefaults(name)
    const results = report(name, defaults)
    assert.equal(results.grouping, 'Underwriter')
    assert.deepEqual(results.choices.map((c) => c.field).sort(), [
      'category',
      'surety',
      'type',
      'underwriter',
    ])
    for (const { field } of results.choices)
      assert.equal(report(name, { ...defaults, [field]: 'Excluded' }).rows.length, 0)
  }
})

test('sales regroup without changing the original issued premium after renewals', () => {
  const records = {
    ...books,
    bonds: [
      { ...first, office: 'North', premium: 220 },
      { ...second, office: 'South', type: 'Probate' },
    ],
    renewals: [{ id: 'r', bondId: first.id, date: next, previousPremium: 120, premium: 220 }],
  }
  const expected = {
    County: ['Example'],
    'Bond type': ['Appeal', 'Probate'],
    Office: ['North', 'South'],
    Agent: ['A'],
  }
  assert.deepEqual(salesGroups, Object.keys(expected))
  for (const groupBy of salesGroups) {
    const result = buildCommissionReport(
      names.sales,
      records,
      day,
      next,
      {
        ...reportDefaults(names.sales),
        groupBy,
      },
      sample,
    )
    assert.deepEqual([...result.groups.keys()], expected[groupBy])
    assert.equal(result.totals.base, 22005)
    assert.equal(result.totals.estimate, 2201)
    assert.ok(result.scope.includes('Grouped by ' + groupBy.toLowerCase()))
    assert.deepEqual(result.eligibleIds, [])
    assert.ok(commissionCsv(result)[0].includes('Office'))
  }
})

test('surety address output adds only the linked principal name and mailing address', () => {
  const records = {
    ...books,
    parties: new Map([
      [
        'principal',
        {
          company: 'Sample Principal',
          email: 'demo@example.com',
          address: '123 Example Ave',
          city: 'Sacramento',
          state: 'CA',
          zip: '95000',
        },
      ],
    ]),
    posted: [
      { ...bill, bond: { ...first, principal: 'principal' }, entries: [{ ...receipt, id: 'p1' }] },
      { ...bill, bond: second, entries: [{ ...receipt, id: 'p2' }] },
    ],
  }
  assert.deepEqual(suretyFormats, ['Standard', 'Principal Address', 'Adjustments', 'By underwriter'])
  for (const format of ['Standard', 'Principal Address', 'By underwriter']) {
    const results = buildCommissionReport(
      names.payments,
      records,
      '',
      '',
      {
        ...reportDefaults(names.payments),
        format,
      },
      sample,
    )
    assert.equal(results.totals.base, 5000)
    assert.deepEqual(results.eligibleIds, ['p1', 'p2'])
    const rows = commissionCsv(results)
    assert.ok(rows.every((row) => row.length === results.columns.length))
    assert.ok(!rows.flat().includes('demo@example.com'))
    if (format === 'Principal Address') {
      const index = rows[0].indexOf('Principal')
      assert.deepEqual(rows[1].slice(index, index + 2), [
        'Sample Principal',
        '123 Example Ave, Sacramento, CA 95000',
      ])
      assert.deepEqual(rows[2].slice(index, index + 2), ['—', '—'])
    } else assert.ok(!rows.flat().includes('Sample Principal'))
  }
})

test('surety check candidates follow filters and exclude duplicates, checks, reversals and adjustments', () => {
  const entries = [
    { ...receipt, id: 'eligible' },
    { ...receipt, id: 'eligible' },
    { ...receipt, id: 'original', reversedBy: 'reverse' },
    { ...receipt, id: 'reverse', amount: -receipt.amount, reversalOf: 'original' },
    { ...receipt, id: 'missing-deposit', depositDate: '' },
    { ...receipt, id: 'paid', suretyDate: day, suretyCheck: '200' },
    { ...receipt, id: 'number', suretyCheck: '201' },
    { ...receipt, id: 'date', suretyDate: day },
    { ...receipt, id: 'negative', amount: -10 },
    { ...receipt, id: 'zero', amount: 0 },
    { ...receipt, id: 'adjustment', kind: 'Adjustment' },
  ]
  const records = {
    ...books,
    posted: [
      { ...bill, entries },
      { ...bill, bond: second, entries: [{ ...receipt, id: 'other' }] },
      { ...bill, bond: { ...first, surety: '' }, entries: [{ ...receipt, id: 'unnamed' }] },
      { ...bill, bond: legacy, entries: [{ ...receipt, id: 'imported' }] },
      { ...bill, invoice: { ...bill.invoice, status: 'Draft' }, entries: [{ ...receipt, id: 'draft' }] },
    ],
  }
  function calculate(filters = {}, name = names.payments) {
    return buildCommissionReport(
      name,
      records,
      day,
      next,
      { ...reportDefaults(name), underwriter: 'Jo', ...filters },
      sample,
    )
  }
  assert.deepEqual(calculate().eligibleIds, ['eligible'])
  assert.deepEqual(calculate({ basis: 'Post Date' }).eligibleIds, ['eligible', 'missing-deposit'])
  assert.deepEqual(calculate({ underwriter: 'Zoe' }).eligibleIds, ['other'])
  assert.deepEqual(calculate({ status: 'Unpaid' }).eligibleIds, ['eligible'])
  for (const status of ['Paid', 'Incomplete']) assert.deepEqual(calculate({ status }).eligibleIds, [])
  assert.deepEqual(calculate({ format: 'Adjustments' }).eligibleIds, [])
  assert.deepEqual(calculate({}, names.agent).eligibleIds, [])
})

test('receipts and reversals net once at half-cent boundaries and export signed amounts', () => {
  const original = { ...receipt, id: 'entry', amount: 10.05, depositDate: day, reversedBy: 'reversal' }
  const reverse = { ...receipt, id: 'reversal', amount: -10.05, date: next, reversalOf: 'entry' }
  const records = { ...books, posted: [{ ...bill, entries: [original, reverse, reverse] }] }
  for (const name of [names.agent, names.payments]) {
    const all = buildCommissionReport(name, records, day, next, reportDefaults(name), sample)
    assert.equal(all.totals.base, 0)
    assert.equal(all.totals.estimate, 0)
    assert.equal(all.totals.count, 2)
    assert.deepEqual(all.eligibleIds, [])
    const reversal = buildCommissionReport(name, records, next, next, reportDefaults(name), sample)
    assert.ok(reversal.rows[0].cells.includes('Receipt reversal'))
    assert.equal(commissionCsv(reversal)[1].at(-3), -10.05)
    assert.equal(commissionCsv(reversal)[1].at(-1), name === names.agent ? -1.01 : -7.04)
  }
})

test('the adjustments format uses signed posted ledger adjustments and excludes receipts and refunds', () => {
  const credit = {
    ...receipt,
    kind: 'Adjustment',
    id: 'a',
    amount: -12.05,
    ledgerCode: '17',
    reference: 'Rate correction',
  }
  const debit = { ...credit, id: 'b', date: next, amount: 5, reference: 'Fee' }
  const records = {
    ...books,
    posted: [
      {
        ...bill,
        entries: [
          credit,
          credit,
          debit,
          receipt,
          { ...credit, id: 'refund', refund: true },
          { ...debit, id: 'return', kind: 'Return premium' },
        ],
      },
    ],
  }
  const calculate = (to, filters = {}) =>
    buildCommissionReport(
      names.payments,
      records,
      day,
      to,
      {
        ...reportDefaults(names.payments),
        format: 'Adjustments',
        status: 'Paid',
        ...filters,
      },
      sample,
    )
  const result = calculate(day)
  assert.equal(result.adjustments, true)
  assert.match(result.scope, /Post Date/)
  assert.doesNotMatch(result.scope, /Paid/)
  assert.equal(result.totals.count, 1)
  assert.deepEqual(result.eligibleIds, [])
  assert.deepEqual(result.summaryColumns, ['Surety', 'Entries', 'Adjustments', 'Sample share'])
  assert.deepEqual(commissionCsv(result)[1].slice(-5), ['17', 'Rate correction', -12.05, '70%', -8.44])
  assert.equal(calculate(next).totals.estimate, -494)
  assert.equal(calculate(next, { underwriter: 'Zoe' }).rows.length, 0)
  assert.equal(calculate(next, { surety: 'Other' }).rows.length, 0)
})
