import assert from 'node:assert/strict'
import test from 'node:test'
import { seed } from '../server/seed.mjs'
import { buildStandardReport, countyFor, reportTypes, standardDefaults } from '../src/standardReports.ts'

const today = '2026-06-30'
const base = {
  id: 'a',
  number: 'A',
  issued: '2025-01-01',
  anniversary: today,
  specialNotice: today,
  office: 'Main',
  type: 'Estate',
  category: 'Probate',
  status: 'Open',
  surety: 'Example',
  principal: 'p',
  attorney: 'a1',
  court: 'San Diego Superior Court',
  underwriter: 'Kim',
  amount: 20000,
  premium: 200.21,
  description: 'Estate premium',
}
const other = {
  ...base,
  id: 'b',
  number: 'B',
  category: 'Civil',
  court: 'City Court',
  surety: 'Other',
  anniversary: '2026-07-01',
}
const data = {
  demo: true,
  references: [{ kind: 'Court', name: 'City Court', county: 'Example County' }],
  noticeSigners: { Main: { preparer: 'Sam', signatory: 'Lee' } },
}
const parties = new Map([
  ['p', { id: 'p', role: 'Principal', name: 'A. Principal' }],
  ['a1', { id: 'a1', role: 'Attorney', company: 'Example Law' }],
])
function bill(bond, due, inputs = {}, entries = []) {
  return {
    bond,
    entries,
    principal: parties.get(bond.principal),
    invoice: {
      id: 'i' + bond.id + due,
      number: 'INV-' + bond.number,
      bondId: bond.id,
      issued: bond.issued,
      status: 'Posted',
      amount: 10.11,
      due,
      ...inputs,
    },
  }
}
function workspace(bonds, bills = [], renewals = []) {
  return { bonds, bills, renewals, parties, posted: bills.filter((b) => b.invoice.status === 'Posted') }
}
function run(name, books, filters = {}, from = '', to = '', extra = {}) {
  return buildStandardReport(
    name,
    books,
    from,
    to,
    { ...standardDefaults, ...filters },
    { ...data, ...extra },
    today,
  )
}

test('aging reconstructs cutoff balances, groups by firm, bond or principal, and links invoice detail', () => {
  const books = workspace(
    [base, other],
    [
      bill(base, '2026-03-02', {}, [{ kind: 'Receipt', amount: 10.11, date: today }]),
      bill(base, '2026-03-01', {}, [{ kind: 'Receipt', amount: 2, date: '2026-06-29' }]),
      bill(other, '2026-03-01'),
      bill(base, '2026-01-01', { issued: '2026-07-01' }),
      bill(base, '2026-01-01', { status: 'Draft' }),
    ],
  )
  const asOf = '2026-06-29'
  const firms = run('Aging', books, { asOf })
  assert.deepEqual(
    firms.rows.map((r) => r.raw),
    [['Example Law', 3, 0, 0, 0, 0, 10.11, 18.22, 28.33]],
  )
  assert.deepEqual(run('Aging', books, { view: 'Principal' }).rows[0].raw.slice(0, 2), ['A. Principal', 2])
  const summary = run('Aging', books, { asOf, view: 'Bond number' })
  assert.deepEqual(
    summary.rows.map((r) => [r.id, r.raw.at(-1)]),
    [
      ['a', 18.22],
      ['b', 10.11],
    ],
  )
  assert.equal(summary.rawFooter.at(-1), 28.33)
  const detail = run('Aging', books, { asOf, agingType: 'Detail aging' }, '2026-03-02')
  assert.deepEqual(
    detail.rows.map((r) => [r.id, r.raw[1], r.raw.at(-1)]),
    [['a', 'Example Law', 10.11]],
  )
  const surety = run('Surety detail unpaid 120+', books, { asOf, surety: base.surety })
  assert.deepEqual(
    surety.rows.map((r) => [r.id, r.raw.at(-1)]),
    [['a', 8.11]],
  )
})

test('collection modes distinguish over 60, strictly over 90 in collections, and zero-due collections', () => {
  const a = { ...base, status: 'Collection' }
  const b = { ...other, accountStatus: 'Turned over to Surety' }
  const c = { ...other, id: 'c', number: 'C', status: 'Direct Collection (Surety)' }
  const d = { ...other, id: 'd', number: 'D' }
  const books = workspace(
    [a, b, c, d],
    [
      bill(a, '2026-03-31'),
      bill(a, '2026-04-01'),
      bill(b, '2026-01-01'),
      bill(b, '2026-05-01'),
      bill(d, '2026-04-30'),
      bill(d, '2026-01-01'),
    ],
  )
  const ids = (agingType, from) =>
    run('Aging', books, { agingType, view: 'Bond number' }, from).rows.map((r) => r.id)
  assert.deepEqual(ids('Over 60'), ['a', 'a', 'b', 'd', 'd'])
  assert.deepEqual(ids('Over 90 collections'), ['a', 'b'])
  assert.deepEqual(ids('All bonds in collections'), ['a', 'b', 'c'])
  assert.deepEqual(ids('All bonds in collections', '2026-04-30'), ['b'])
})

test('issued and business reports count eligible bonds and preserve historical premiums across renewals', () => {
  const renewals = [
    {
      id: 'r1',
      bondId: 'a',
      date: '2026-01-01',
      anniversary: '2027-01-01',
      previousPremium: 120.13,
      premium: 190.01,
    },
    {
      id: 'r2',
      bondId: 'a',
      date: '2026-06-01',
      anniversary: '2028-01-01',
      previousPremium: 190.01,
      premium: base.premium,
    },
    { id: 'r3', bondId: 'b', date: '2026-01-01', anniversary: '2027-01-01', premium: other.premium },
  ]
  const books = workspace([base, other, { ...base, id: 'c', status: 'Unissued' }], [], renewals)
  const summary = run('Bonds issued', books, { format: 'Summary', county: 'San Diego' })
  assert.deepEqual(
    summary.rows.map((r) => r.raw),
    [['Probate', 1, 1, 0, 20000, 120.13]],
  )
  const detail = run('Bonds issued', books, {}, base.issued, base.issued)
  assert.deepEqual(
    detail.rows.map((r) => [r.id, r.raw.at(-1)]),
    [
      ['a', 120.13],
      ['b', '—'],
    ],
  )
  assert.match(detail.note, /1 missing original/)
  const business = run('Business summary', books, { category: 'Probate', underwriter: 'Kim', type: 'Estate' })
  assert.deepEqual(business.rawFooter, ['Grand total', 1, 1, 0, 20000, 120.13])
  assert.equal(run('Business summary', books, { underwriter: 'Mismatch' }).rows.length, 0)
  assert.equal(run('Bonds issued', books, { type: 'Other' }).rows.length, 0)
  const renewalsSummary = run('Bond renewals', books, { format: 'Summary', category: 'Probate' })
  assert.deepEqual(
    renewalsSummary.rows.map((r) => r.raw),
    [['San Diego', 2, 1, 390.22]],
  )
  const renewed = run('Bond renewals', books, { county: 'Example County' }, '2026-01-01', '2026-01-01')
  assert.deepEqual(
    renewed.rows.map((r) => [r.id, ...r.raw.slice(-2)]),
    [['b', 'Example County', 200.21]],
  )
  assert.equal(countyFor(base, [{ kind: 'Court', name: base.court, county: '  Override ' }]), 'Override')
  assert.equal(countyFor(other, []), 'Unknown')
})

test('notice, anniversary, exception, and exoneration reports respect event dates and office signers', () => {
  const c = { ...base, id: 'c', status: 'Closed', exonerated: today, specialNotice: '' }
  const books = workspace([base, other, c])
  const notices = run('Special notice', books, { bondId: 'b', noticeDate: today })
  assert.deepEqual(
    notices.rows.map((r) => [r.id, ...r.raw.slice(-2)]),
    [['b', 'Sam', 'Lee']],
  )
  assert.equal(run('Special notice', books, { noticeDate: '2026-06-29' }).rows.length, 0)
  assert.deepEqual(
    run('Renewal schedule', books).rows.map((r) => r.id),
    ['a', 'b'],
  )
  assert.deepEqual(
    run('Daily renewal exceptions', books).rows.map((r) => r.id),
    ['a'],
  )
  assert.deepEqual(
    run('Bond exoneration', books, {}, today, today).rows.map((r) => r.id),
    ['c'],
  )
})

const payment = {
  id: 'e1',
  kind: 'Receipt',
  amount: 8.11,
  date: '2026-06-27',
  depositDate: '2026-06-29',
  ledgerCode: '5',
}
const reversal = { ...payment, id: 'e2', reversalOf: 'e1', amount: -8.11, date: today, depositDate: today }
const codes = [
  { id: 'ledger-1', kind: 'ledger', code: '100', category: 'Invoice', name: 'New bond' },
  { id: 'ledger-2', kind: 'ledger', code: '200', category: 'Invoice', name: 'Renewal' },
  { id: 'ledger-5', kind: 'ledger', code: '5', category: 'Cash Receipt', name: 'Payment' },
]
test('cash receipt summaries apply filters, date basis, and reversal dates before grouping', () => {
  const books = workspace(
    [base, other],
    [
      bill(base, '2025-01-01', { ledgerCode: '100' }, [payment, reversal]),
      bill(base, '2026-01-01', { ledgerCode: '200' }, [{ ...payment, amount: 2.22 }]),
      bill(base, '2026-02-01', { ledgerCode: '3' }, [{ ...payment, amount: 1.23 }]),
      bill(other, '2026-01-01', {}, [{ ...payment, depositDate: '' }]),
    ],
  )
  const bySurety = { format: 'Surety company' }
  const bank = run('Cash receipts', books, bySurety, '2026-06-29', '2026-06-29')
  assert.deepEqual(
    bank.rows.map((r) => r.raw),
    [['Example', 3, 0, 11.56, 0, 11.56]],
  )
  const onReversal = run('Cash receipts', books, bySurety, today, today)
  assert.deepEqual(onReversal.rawFooter, ['Grand total', 0, 1, 0, 8.11, -8.11])
  const post = run('Cash receipts', books, { basis: 'Post Date', court: other.court })
  assert.deepEqual(
    post.rows.map((r) => [r.id, r.raw[2], r.raw.at(-1)]),
    [['b', payment.date, 8.11]],
  )
  const newRenewal = run(
    'Cash receipts',
    books,
    { format: 'New/renewal', surety: 'Example', basis: 'Post Date' },
    '',
    '',
    { codes },
  )
  assert.deepEqual(
    newRenewal.rows.map((r) => r.raw),
    [
      ['New', 1, 1, 8.11, 8.11, 0],
      ['Renewal', 1, 0, 2.22, 0, 2.22],
      ['Unmatched', 1, 0, 1.23, 0, 1.23],
    ],
  )
  assert.equal(newRenewal.rawFooter.at(-1), 3.45)
})

test('ledger summary reconciles debits, credits, grouped entry types and net change to detail', () => {
  const books = workspace(
    [base],
    [
      bill(base, today, { ledgerCode: '100' }, [
        payment,
        reversal,
        { kind: 'Adjustment', date: today, amount: 3.03 },
        { kind: 'Return premium', date: today, amount: 2.22 },
      ]),
    ],
  )
  const summary = run('Ledger summary', books, { format: 'Summary' }, '', '', { codes })
  assert.deepEqual(summary.rawFooter, ['Grand total', 5, 21.25, 10.33, 10.92])
  assert.ok(summary.rows.some((r) => r.raw[0] === '5 · Payment · Receipt reversal'))
  assert.equal(summary.total, run('Ledger summary', books).total)
  assert.equal(run('Ledger summary', books, {}, today, today).total, '$8.92 net change')
})

test('all standard reports return aligned export rows on a synthetic portfolio, including seeded receipt matching', () => {
  const sample = seed(new Date(today))
  const index = new Map(sample.bonds.map((b) => [b.id, b]))
  const parties = new Map(sample.parties.map((p) => [p.id, p]))
  const bills = sample.invoices.map((invoice) => {
    const bond = index.get(invoice.bondId)
    return {
      bond,
      principal: parties.get(bond.principal),
      invoice,
      entries: sample.entries.filter((e) => e.invoiceId === invoice.id),
    }
  })
  const books = { ...workspace(sample.bonds, bills, sample.renewals), parties }
  assert.equal(Object.keys(reportTypes).length, 11)
  for (const name of Object.keys(reportTypes)) {
    const report = run(name, books)
    for (const { cells, raw } of report.rows) {
      assert.equal(cells.length, report.columns.length, name)
      assert.equal(raw.length, report.columns.length, name)
      assert.ok(
        raw.every((v) => typeof v === 'string' || Number.isFinite(v)),
        name,
      )
    }
    if (report.footer) {
      assert.equal(report.footer.length, report.columns.length, name)
      assert.equal(report.rawFooter.length, report.columns.length, name)
    }
  }
  const summary = run('Cash receipts', books, { format: 'New/renewal' })
  assert.deepEqual(
    summary.rows.map((r) => r.raw[0]),
    ['New', 'Renewal'],
  )
  assert.equal(summary.rawFooter[1], sample.entries.length)
  assert.equal(summary.total, run('Cash receipts', books).total)
  const staging = run('Cash receipts', books, { format: 'New/renewal' }, '', '', { staging: true })
  assert.deepEqual(
    staging.rows.map((r) => r.raw[0]),
    ['Unmatched'],
  )
})
