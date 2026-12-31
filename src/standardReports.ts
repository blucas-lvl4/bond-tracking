import type { Bill } from './Finance'
import type { Bond, Data, Entry, Party } from './types'
import { agingAt, agingGrouper, agingSummary, ageIndex, ageLabels } from './aging.ts'
import { counties, renewalHistory, usd } from './commissionMath.ts'
import { entryLabel } from './ledgerLabels.ts'
import { sameName } from './maintenanceData.ts'

export const reportTypes = {
  Aging: 'Due',
  'Bond renewals': 'Renewed',
  'Renewal schedule': 'Anniversary',
  'Bonds issued': 'Issued',
  'Bond exoneration': 'Exonerated',
  'Special notice': 'Notice',
  'Daily renewal exceptions': 'Anniversary',
  'Cash receipts': 'Posted',
  'Ledger summary': 'Posted',
  'Business summary': 'Issued',
  'Surety detail unpaid 120+': 'Due',
} as const

export type ReportName = keyof typeof reportTypes
export const standardDefaults = {
  surety: '',
  court: '',
  county: '',
  category: '',
  type: '',
  underwriter: '',
  bondId: '',
  noticeDate: '',
  asOf: '',
  agingType: 'Summary aging',
  view: 'Law firm',
  basis: 'Bank Deposit Date',
  format: 'Detail',
}
export type StandardFilters = typeof standardDefaults
export type Books = {
  bonds: Bond[]
  bills: Bill[]
  posted: Bill[]
  renewals: Data['renewals']
  parties: Map<string, Party>
}
type Raw = string | number
type Field = Raw | { shown: string; value: Raw }
type ReportRow = { id?: string; cells: string[]; raw?: Raw[] }
export type Report = {
  columns: string[]
  rows: ReportRow[]
  note: string
  total: string
  footer?: string[]
  rawFooter?: Raw[]
}

const cents = (amount: number) => Math.round(amount * 100)
const money = (amount: number) => ({ shown: usd(amount), value: amount / 100 })
const calendar = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
const day = (value: string) => ({ shown: value ? calendar.format(new Date(value)) : '—', value: value || '' })
const bondName = (b: Bond) => b.number || 'Case ' + b.caseNumber
const sum = <T>(values: T[], get: (v: T) => number) => values.reduce((total, v) => total + get(v), 0)
const inPeriod = (from: string, to: string) => (value: string) =>
  !!value && (!from || value >= from) && (!to || value <= to)

export function countyFor(b: Bond, references: Data['references']) {
  return (
    references.find((r) => r.kind === 'Court' && sameName(r.name, b.court))?.county?.trim() ||
    counties.get(b.court) ||
    'Unknown'
  )
}

// Keep the spreadsheet amounts numeric and dates ISO, independent of display formatting.
function row(fields: Field[], id?: string) {
  return {
    ...(id && { id }),
    cells: fields.map((v) => (typeof v === 'object' ? v.shown : String(v))),
    raw: fields.map((v) => (typeof v === 'object' ? v.value : v)),
  }
}
function totals(fields: Field[]) {
  const { cells, raw } = row(fields)
  return { footer: cells, rawFooter: raw }
}
function summarize<T>(values: T[], key: (v: T) => string, fields: (name: string, items: T[]) => Field[]) {
  const groups = new Map<string, T[]>()
  for (const item of values) {
    const label = key(item) || 'Unassigned'
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label)!.push(item)
  }
  return {
    rows: [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, items]) => row(fields(name, items))),
    ...totals(fields('Grand total', values)),
  }
}

function collections(bond: Bond) {
  return (
    bond.status === 'Collection' ||
    bond.status === 'Direct Collection (Surety)' ||
    bond.accountStatus === 'Turned over to Surety'
  )
}

function agingReport(
  name: 'Aging' | 'Surety detail unpaid 120+',
  books: Books,
  from: string,
  to: string,
  f: StandardFilters,
  today: string,
): Report {
  const asOf = f.asOf || today
  const inRange = inPeriod(from, to)
  const surety = name !== 'Aging'
  const allCollections = !surety && f.agingType === 'All bonds in collections'
  const over90 = !surety && f.agingType === 'Over 90 collections'
  const threshold = surety ? 120 : over90 ? 91 : f.agingType === 'Over 60' ? 61 : 0
  const view = surety
    ? 'Bond number'
    : f.view === 'Law firm' || f.view === 'Principal'
      ? f.view
      : 'Bond number'
  const unpaid = agingAt(books.posted, asOf).filter(
    (b) =>
      inRange(b.invoice.due) &&
      b.daysLate >= threshold &&
      (!(allCollections || over90) || collections(b.bond)),
  )
  const byGroup = agingGrouper(books.parties, view)
  const note = [
    'Outstanding posted invoices as of ' + day(asOf).shown,
    threshold ? threshold + '+ days past due' : '',
    allCollections || over90 ? 'Current collection, direct collection or turned over to surety' : '',
    view === 'Law firm' ? 'Missing firm links fall back to the principal' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const total = usd(sum(unpaid, (b) => b.balance)) + ' outstanding'
  if (!surety && f.agingType === 'Summary aging') {
    const summary = agingSummary(unpaid, books.parties, view)
    const fields = (g: typeof summary.total) => [g.name, g.count, ...g.buckets.map(money), money(g.balance)]
    return {
      columns: [view, 'Invoices', ...ageLabels, 'Balance'],
      rows: summary.groups.map((g) => row(fields(g), g.id)),
      ...totals(fields(summary.total)),
      note,
      total,
    }
  }

  const principal = (b: Bond) => books.parties.get(b.principal)?.name || '—'
  const ordered = (a: Bond, b: Bond) =>
    byGroup(a).name.localeCompare(byGroup(b).name) || bondName(a).localeCompare(bondName(b))
  const identity = (b: Bond) => [
    bondName(b),
    ...(view === 'Law firm' ? [byGroup(b).name] : []),
    principal(b),
    b.surety,
  ]
  const columns = ['Bond', ...(view === 'Law firm' ? ['Law firm'] : []), 'Principal', 'Surety']
  if (allCollections) {
    const open = new Map<string, { count: number; balance: number; oldest: string }>()
    for (const { bond, invoice, balance } of unpaid) {
      const group = open.get(bond.id) ?? { count: 0, balance: 0, oldest: invoice.due }
      group.count++
      group.balance += balance
      if (invoice.due < group.oldest) group.oldest = invoice.due
      open.set(bond.id, group)
    }
    const bonds = books.bonds
      .filter((b) => collections(b) && (!b.issued || b.issued <= asOf) && ((!from && !to) || open.has(b.id)))
      .sort(ordered)
    return {
      columns: [...columns, 'Status', 'Open invoices', 'Oldest due', 'Outstanding'],
      rows: bonds.map((b) => {
        const group = open.get(b.id)
        return row(
          [
            ...identity(b),
            b.accountStatus === 'Turned over to Surety' ? b.accountStatus : b.status,
            group?.count || 0,
            day(group?.oldest || ''),
            money(group?.balance || 0),
          ],
          b.id,
        )
      }),
      note: note + (!from && !to ? ' · Includes bonds with no unpaid invoices' : ''),
      total: usd(sum(bonds, (b) => open.get(b.id)?.balance || 0)) + ' outstanding',
    }
  }

  unpaid.sort((a, b) => ordered(a.bond, b.bond) || a.invoice.due.localeCompare(b.invoice.due))
  return {
    columns: [...columns, 'Invoice', 'Due', 'Age', 'Balance'],
    rows: unpaid.map(({ bond, invoice, daysLate, balance }) =>
      row(
        [...identity(bond), invoice.number, day(invoice.due), ageLabels[ageIndex(daysLate)], money(balance)],
        bond.id,
      ),
    ),
    note,
    total,
  }
}

// Classify the invoice behind each payment. A cash receipt code describes
// the payment itself, never whether it paid for new business or a renewal.
function invoiceClassifier(books: Books, data: Data) {
  const codes = data.codes ?? data.admin?.codes
  const codeFor = (id: string) =>
    codes
      ? codes.find((c) => c.id === 'ledger-' + id && c.kind === 'ledger' && c.category === 'Invoice')?.code
      : id
  const initial = codeFor('1'),
    renewal = codeFor('2')
  const key = (id: string, date: string) => JSON.stringify([id, date])
  const byDay = new Map<string, number>()
  for (const { invoice: i } of books.bills) {
    const k = key(i.bondId, i.issued)
    byDay.set(k, (byDay.get(k) ?? 0) + 1)
  }
  const renewals = new Map<string, number | null>()
  for (const r of books.renewals) {
    const k = key(r.bondId, r.date)
    renewals.set(k, renewals.has(k) ? null : cents(r.premium))
  }
  return ({ invoice: i, bond: b }: Bill) => {
    if (i.ledgerCode)
      return i.ledgerCode === initial ? 'New' : i.ledgerCode === renewal ? 'Renewal' : 'Unmatched'
    const k = key(b.id, i.issued)
    // Only the synthetic records in seed.mjs use these IDs. User-created
    // invoices may reuse an issue date and description for other charges.
    if (
      !data.demo ||
      data.staging ||
      b.legacy ||
      !/^i-\d+$/.test(i.id) ||
      !/^b-\d+$/.test(b.id) ||
      byDay.get(k) !== 1
    )
      return 'Unmatched'
    if (i.issued === b.issued && !renewals.has(k) && b.description && i.description === b.description)
      return 'New'
    if (i.description === 'Renewal premium' && renewals.get(k) === cents(i.amount) && b.issued !== i.issued)
      return 'Renewal'
    return 'Unmatched'
  }
}

type Transaction = { bill: Bill; entry?: Entry; date: string; amount: number; code: string; kind: string }
function transactions(books: Books, cash: boolean, byBank: boolean, inRange: (date: string) => boolean) {
  const lines: Transaction[] = []
  for (const bill of books.posted) {
    const { invoice } = bill
    if (!cash && inRange(invoice.issued))
      lines.push({
        bill,
        date: invoice.issued,
        amount: cents(invoice.amount),
        code: invoice.ledgerCode || '',
        kind: 'Invoice',
      })
    for (const entry of bill.entries) {
      if (cash && entry.kind !== 'Receipt') continue
      const date = byBank ? entry.depositDate : entry.date
      if (!inRange(date)) continue
      const amount = cents(entry.amount) * (cash || entry.kind === 'Adjustment' ? 1 : -1)
      lines.push({
        bill,
        entry,
        date,
        amount: amount || 0,
        code: entry.ledgerCode || '',
        kind: entryLabel(entry),
      })
    }
  }
  return lines.sort((a, b) => b.date.localeCompare(a.date))
}

function transactionReport(
  cash: boolean,
  books: Books,
  from: string,
  to: string,
  f: StandardFilters,
  data: Data,
): Report {
  const byBank = cash && f.basis === 'Bank Deposit Date'
  const lines = transactions(books, cash, byBank, inPeriod(from, to))
  const total = usd(sum(lines, (l) => l.amount)) + (cash ? ' received' : ' net change')
  const note = cash
    ? (byBank ? 'Bank deposit date · Undated deposits excluded' : 'Receipt posting date') +
      ' · Reversals reduce receipts on their own date'
    : 'Invoiced charges plus adjustments, less receipts and returned premiums'
  if (cash && (f.format === 'Surety company' || f.format === 'New/renewal')) {
    const newRenewal = f.format === 'New/renewal'
    const classify = invoiceClassifier(books, data)
    const group = (l: Transaction) => (newRenewal ? classify(l.bill) : l.bill.bond.surety)
    return {
      columns: [f.format, 'Payments', 'Reversals', 'Received', 'Reversed', 'Net receipts'],
      ...summarize(lines, group, (label, items) => {
        const payments = items.filter((l) => l.amount > 0)
        const gross = sum(payments, (l) => l.amount),
          net = sum(items, (l) => l.amount)
        return [
          label,
          payments.length,
          items.length - payments.length,
          money(gross),
          money(gross - net),
          money(net),
        ]
      }),
      note:
        note +
        (newRenewal ? ' · Invoice codes or unique sample premium matches. Other lines are unmatched.' : ''),
      total,
    }
  }
  if (!cash && f.format === 'Summary') {
    const codes = new Map(
      (data.codes ?? data.admin?.codes ?? []).filter((c) => c.kind === 'ledger').map((c) => [c.code, c.name]),
    )
    return {
      columns: ['Code / Type', 'Entries', 'Debit', 'Credit', 'Net change'],
      ...summarize(
        lines,
        (l) =>
          l.code ? [l.code, codes.get(l.code), l.kind].filter(Boolean).join(' · ') : 'No code · ' + l.kind,
        (label, items) => [
          label,
          items.length,
          money(sum(items, (l) => Math.max(0, l.amount))),
          money(sum(items, (l) => Math.max(0, -l.amount))),
          money(sum(items, (l) => l.amount)),
        ],
      ),
      note,
      total,
    }
  }
  return {
    columns: [
      'Bond',
      'Invoice',
      'Posted',
      cash ? 'Paid by' : 'Entry',
      'Reference',
      cash ? 'Bank date' : 'Principal',
      cash ? 'Receipt' : 'Ledger change',
    ],
    rows: lines.map(({ bill, entry, amount, kind }) =>
      row(
        [
          bondName(bill.bond),
          bill.invoice.number,
          day(entry?.date || bill.invoice.issued),
          cash ? [entry?.paidBy, entry?.reversalOf && 'Reversal'].filter(Boolean).join(' · ') || '—' : kind,
          entry?.reference || '—',
          cash ? day(entry?.depositDate || '') : bill.principal?.name || '—',
          money(amount),
        ],
        bill.bond.id,
      ),
    ),
    note,
    total,
  }
}

function issuedReport(books: Books, issued: Bond[], business: boolean, summary: boolean): Report {
  const history = renewalHistory(
    books.renewals,
    books.bills.map((b) => b.invoice),
  )
  const rows = issued.map((bond) => ({ bond, premium: history(bond).original }))
  const omitted = rows.filter((x) => x.premium == null).length
  const premium = (items: typeof rows) => sum(items, (r) => cents(r.premium ?? 0))
  const total = usd(premium(rows)) + ' issue premium'
  const note =
    (business
      ? 'Issued by office and current status'
      : summary
        ? 'Issued by bond class'
        : 'Bonds by issue date') +
    (omitted ? ' · ' + omitted + ' missing original premiums excluded from premium totals' : '')
  if (!business && !summary)
    return {
      columns: ['Bond', 'Principal', 'Issued', 'Type', 'Status', 'Surety', 'Issue premium'],
      rows: rows.map(({ bond: b, premium: p }) =>
        row(
          [
            bondName(b),
            books.parties.get(b.principal)?.name || '—',
            day(b.issued),
            b.type,
            b.status,
            b.surety,
            p == null ? '—' : money(cents(p)),
          ],
          b.id,
        ),
      ),
      note,
      total,
    }
  return {
    columns: [business ? 'Office' : 'Class', 'Issued', 'Open', 'In claim', 'Bond amount', 'Issue premium'],
    ...summarize(
      rows,
      (r) => (business ? r.bond.office : r.bond.category),
      (label, items) => [
        label,
        items.length,
        items.filter((r) => r.bond.status === 'Open').length,
        items.filter((r) => r.bond.status === 'In Claim').length,
        money(sum(items, (r) => cents(r.bond.amount))),
        money(premium(items)),
      ],
    ),
    note,
    total,
  }
}

// All data comes from the current workspace's already office-scoped books.
export function buildStandardReport(
  name: ReportName,
  books: Books,
  from: string,
  to: string,
  f: StandardFilters,
  data: Data,
  today: string,
): Report {
  const inRange = inPeriod(from, to)
  const county = (b: Bond) => countyFor(b, data.references)
  const principal = (b: Bond) => books.parties.get(b.principal)?.name || '—'
  const bonds = books.bonds.filter(
    (b) =>
      (!f.surety || b.surety === f.surety) &&
      (!f.court || b.court === f.court) &&
      (!f.type || b.type === f.type) &&
      (!f.underwriter || b.underwriter === f.underwriter) &&
      (!f.category || b.category === f.category) &&
      (!f.county || county(b) === f.county) &&
      (!f.bondId || b.id === f.bondId) &&
      (!f.noticeDate || b.specialNotice === f.noticeDate),
  )
  const index = new Map(bonds.map((b) => [b.id, b]))
  const scoped = {
    ...books,
    bonds,
    posted: books.posted.filter((b) => index.has(b.bond.id) && b.invoice.status === 'Posted'),
  }
  if (name === 'Aging' || name === 'Surety detail unpaid 120+')
    return agingReport(name, scoped, from, to, f, today)
  if (name === 'Cash receipts' || name === 'Ledger summary')
    return transactionReport(name === 'Cash receipts', scoped, from, to, f, data)
  if (name === 'Bond renewals') {
    const renewals = books.renewals
      .filter((r) => index.has(r.bondId) && inRange(r.date))
      .sort((a, b) => b.date.localeCompare(a.date))
    const total = usd(sum(renewals, (r) => cents(r.premium))) + ' premium'
    if (f.format === 'Summary')
      return {
        columns: ['County', 'Renewals', 'Bonds', 'Premium'],
        ...summarize(
          renewals,
          (r) => county(index.get(r.bondId)!),
          (label, items) => [
            label,
            items.length,
            new Set(items.map((r) => r.bondId)).size,
            money(sum(items, (r) => cents(r.premium))),
          ],
        ),
        note: 'Completed renewals by court county and transaction date',
        total,
      }
    return {
      columns: ['Bond', 'Principal', 'Renewed', 'Next anniversary', 'Surety', 'County', 'Premium'],
      rows: renewals.map((r) => {
        const b = index.get(r.bondId)!
        return row(
          [
            bondName(b),
            principal(b),
            day(r.date),
            day(r.anniversary),
            b.surety,
            county(b),
            money(cents(r.premium)),
          ],
          b.id,
        )
      }),
      note: 'Completed renewals by transaction date',
      total,
    }
  }
  if (name === 'Business summary' || name === 'Bonds issued') {
    const issued = bonds
      .filter((b) => b.status !== 'Unissued' && inRange(b.issued))
      .sort((a, b) => a.issued.localeCompare(b.issued))
    return issuedReport(scoped, issued, name === 'Business summary', f.format === 'Summary')
  }
  const field =
    name === 'Bond exoneration' ? 'exonerated' : name === 'Special notice' ? 'specialNotice' : 'anniversary'
  const exceptions = name === 'Daily renewal exceptions'
  const showSigners = field === 'specialNotice' && !!data.noticeSigners
  const due = bonds
    .filter(
      (b) =>
        inRange(b[field]) &&
        (field !== 'anniversary' || b.status === 'Open') &&
        (!exceptions || b.anniversary <= today),
    )
    .sort((a, b) => a[field].localeCompare(b[field]))
  return {
    columns: [
      'Bond',
      'Principal',
      reportTypes[name],
      'Type',
      'Status',
      'Surety',
      'Premium',
      ...(showSigners ? ['Preparer', 'Signatory'] : []),
    ],
    rows: due.map((b) =>
      row(
        [
          bondName(b),
          principal(b),
          day(b[field]),
          b.type,
          b.status,
          b.surety,
          money(cents(b.premium)),
          ...(showSigners
            ? [
                data.noticeSigners?.[b.office]?.preparer || '—',
                data.noticeSigners?.[b.office]?.signatory || '—',
              ]
            : []),
        ],
        b.id,
      ),
    ),
    note: exceptions
      ? 'Open bonds with an anniversary today or earlier'
      : field === 'anniversary'
        ? 'Open bonds by anniversary date'
        : 'Bonds by ' + reportTypes[name].toLowerCase() + ' date',
    total: usd(sum(due, (b) => cents(b.premium))) + ' premium',
  }
}
