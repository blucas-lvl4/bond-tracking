import type { Bond, Party, Data, Invoice, Entry } from './types'

const calendar = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
const date = (day: string) => (day ? calendar.format(new Date(day)) : '—')

export const reportNames = {
  sales: 'Sales Commissions Report',
  writer: 'Sales Commissions by Underwriter',
  assigned: 'Sales Commissions by Underwriter (All Assigned Courts)',
  agent: 'Subagent Commission Report',
  payments: 'Surety Payments Report',
} as const
const { sales, assigned, agent, payments } = reportNames
export const commissionNames = Object.values(reportNames)
export type Name = (typeof commissionNames)[number]
export const isCommission = (name: string): name is Name => commissionNames.some((n) => n === name)

export const commissionDefaults = {
  surety: '',
  type: '',
  court: '',
  county: '',
  category: '',
  underwriter: '',
  byCounty: false,
  rate: '10',
  basis: 'Post Date',
  format: 'Standard',
  status: '',
}
export type Filters = typeof commissionDefaults
type Books = {
  bonds: Bond[]
  posted: { bond: Bond; invoice: Invoice; entries: Entry[] }[]
  parties: Map<string, Party>
}
export const fields = {
  surety: ['Surety', 'All sureties'],
  type: ['Type', 'All types'],
  court: ['Court', 'All courts'],
  county: ['County', 'All counties'],
  category: ['Class', 'All classes'],
  underwriter: ['Underwriter', 'All underwriters'],
}
export type Field = keyof typeof fields
function filtersFor(name: Name): Field[] {
  if (name === sales) return ['surety', 'type', 'court', 'county']
  if (name === agent) return ['category', 'underwriter']
  if (name === payments) return ['surety', 'category', 'underwriter']
  return ['surety', 'category', 'type', 'underwriter']
}

// Illustrative labels for the seeded fictional courts. No county field exists on a bond.
const counties = new Map([
  ['Los Angeles Superior Court', 'Los Angeles'],
  ['San Diego Superior Court', 'San Diego'],
  ['Inland Empire Superior Court', 'Riverside'],
  ['Orange County Superior Court', 'Orange'],
  ['Concord Superior Court', 'Contra Costa'],
  ['Sacramento Superior Court', 'Sacramento'],
  ['San Jose Superior Court', 'Santa Clara'],
  ['Fort Worth Superior Court', 'Tarrant'],
  ['Arizona Superior Court', 'Maricopa'],
])

// Assign once per court, before applying date or product filters, so a bond is counted only once.
function courtAssignments(bonds: Bond[]) {
  const counts = new Map<string, Map<string, number>>()
  for (const b of bonds) {
    if (!b.issued || b.status === 'Unissued' || !b.court || !b.underwriter) continue
    const writers = counts.get(b.court) || new Map<string, number>()
    writers.set(b.underwriter, (writers.get(b.underwriter) || 0) + 1)
    counts.set(b.court, writers)
  }
  const owners = new Map<string, string>()
  for (const [court, writers] of counts) {
    const [owner] = [...writers].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    owners.set(court, owner[0])
  }
  return owners
}

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const usd = (value: number) => currency.format(value / 100)
type Line = {
  id: string
  group: string
  when: string
  cells: string[]
  base: number
  rate: number
  estimate: number
  status?: 'Paid' | 'Unpaid' | 'Incomplete'
}
const newTotals = () => ({ count: 0, base: 0, estimate: 0, Paid: 0, Unpaid: 0, Incomplete: 0 })
export type Totals = ReturnType<typeof newTotals>

export function buildCommissionReport(
  name: Name,
  books: Books,
  from: string,
  to: string,
  f: Filters,
  data: Pick<Data, 'demo' | 'staging' | 'references'>,
) {
  if (!data.demo || data.staging) throw new Error('Commission reports require the sample workspace.')
  const cash = name === agent || name === payments
  const surety = name === payments
  const basis = cash ? f.basis : 'Issue date'
  const deposit = cash && basis === 'Bank Deposit Date'
  const rate = Number(f.rate)
  const error =
    !surety && (!/^(?:\d+|\d*\.\d{1,2})$/.test(f.rate) || rate > 100)
      ? 'Enter a sample rate from 0 to 100 with up to two decimal places.'
      : ''
  const filters = filtersFor(name)
  const bonds = books.bonds.filter((b) => !b.legacy)
  const courts = new Map(data.references.filter((r) => r.kind === 'Court').map((r) => [r.name, r]))
  const county = (b: Bond) => courts.get(b.court)?.county?.trim() || counties.get(b.court) || 'Unknown'
  const owners = name === assigned ? courtAssignments(bonds) : undefined
  const writerFor = (b: Bond) =>
    owners ? courts.get(b.court)?.underwriter?.trim() || owners.get(b.court) || '' : b.underwriter
  const fieldValue = (b: Bond, key: Field) =>
    key === 'county' ? county(b) : key === 'underwriter' ? writerFor(b) : b[key]
  const matches = (b: Bond) => filters.every((key) => !f[key] || f[key] === fieldValue(b, key))
  const choices = filters.map((field) => ({
    field,
    options: [
      ...new Set(
        [
          f[field],
          ...bonds.map((b) => fieldValue(b, field)),
          ...(surety && field === 'surety'
            ? books.posted.flatMap((i) => i.entries.map((e) => e.checkPayee || ''))
            : []),
        ].filter(Boolean),
      ),
    ].sort(),
  }))
  const lines: Line[] = []
  function add(
    b: Bond,
    group: string,
    when: string,
    detail: string[],
    dollars: number,
    percent: number,
    status?: Line['status'],
  ) {
    if (error || !when || (from && when < from) || (to && when > to)) return
    // Round each line to cents before adding it to the group and report totals.
    const base = Math.round(dollars * 100)
    const basisPoints = Math.round(percent * 100)
    const estimate = Math.round((base * basisPoints) / 10000)
    lines.push({
      id: b.id,
      group: group || 'Unassigned',
      when,
      cells: [
        b.number || 'Case ' + b.caseNumber,
        ...detail,
        usd(base),
        basisPoints / 100 + '%',
        usd(estimate),
      ],
      base,
      rate: basisPoints / 100,
      estimate,
      status,
    })
  }

  let grouping: string
  let detail: string[]
  let method: string
  if (cash) {
    const byWriter = surety && f.format === 'By underwriter'
    grouping = surety ? (byWriter ? 'Underwriter' : 'Surety') : 'Subagent'
    detail = surety
      ? [
          'Surety',
          ...(byWriter ? ['Underwriter'] : []),
          'Invoice',
          deposit ? 'Deposited' : 'Posted',
          'Status',
          'Check #',
          'Check date',
        ]
      : ['Subagent', 'Underwriter', 'Invoice', 'Posted', 'Deposited']
    method = surety
      ? 'Each bond’s surety share applies to posted receipts. Paid requires both a check number and a check date.'
      : 'The sample rate applies to receipts on posted invoices with a linked subagent.'
    if (deposit) method += ' Receipts without a bank deposit date are excluded.'
    for (const { invoice, bond: b, entries } of books.posted) {
      if (invoice.status !== 'Posted' || b.legacy) continue
      for (const entry of entries) {
        if (entry.kind !== 'Receipt') continue
        const linked = surety && entry.checkPayee ? { ...b, surety: entry.checkPayee } : b
        if (!matches(linked)) continue
        const payee = surety ? linked.surety : books.parties.get(b.subagent)?.name
        if (!surety && !payee) continue
        const when = deposit ? entry.depositDate : entry.date
        const check = entry.suretyCheck?.trim()
        const paid = entry.suretyDate
        const status = check && paid ? 'Paid' : check || paid ? 'Incomplete' : 'Unpaid'
        if (surety && f.status && f.status !== status) continue
        const extra = surety
          ? [date(when), status, check || '—', date(paid || '')]
          : [date(entry.date), date(entry.depositDate)]
        const writer = byWriter || !surety ? [b.underwriter || 'Unassigned'] : []
        add(
          b,
          byWriter ? b.underwriter : payee || '',
          when,
          [payee || 'Unassigned', ...writer, invoice.number, ...extra],
          entry.amount,
          surety ? (entry.checkPercent ?? b.suretyPercent) : rate,
          surety ? status : undefined,
        )
      }
    }
  } else {
    grouping = name === sales ? (f.byCounty ? 'County' : 'Agent') : 'Underwriter'
    detail =
      name === sales
        ? ['Issued', 'Agent', 'County', 'Court', 'Type']
        : ['Issued', owners ? 'Assigned underwriter' : 'Underwriter', 'Court', 'Type', 'Surety']
    method = 'The sample rate applies once to each issued bond’s premium.'
    if (name === sales) method += ' Missing counties use sample labels for the demo courts.'
    if (owners)
      method +=
        ' Courts without a listed underwriter use the most frequent writer on issued bonds in the selected offices. Ties are alphabetical. Unassigned courts are excluded.'
    for (const b of bonds) {
      const underwriter = writerFor(b)
      if (b.status === 'Unissued' || (owners && !underwriter) || !matches(b)) continue
      const group = name === sales ? (f.byCounty ? county(b) : b.agent) : underwriter
      const fields =
        name === sales
          ? [b.agent || 'Unassigned', county(b), b.court, b.type]
          : [underwriter || 'Unassigned', b.court, b.type, b.surety]
      add(b, group, b.issued, [date(b.issued), ...fields], b.premium, rate)
    }
  }

  lines.sort(
    (a, b) => a.group.localeCompare(b.group) || b.when.localeCompare(a.when) || a.id.localeCompare(b.id),
  )
  const groups = new Map<string, Totals>()
  const total = newTotals()
  for (const line of lines) {
    const subtotal = groups.get(line.group) || newTotals()
    for (const row of [subtotal, total]) {
      row.count++
      row.base += line.base
      row.estimate += line.estimate
      if (line.status) row[line.status] += line.estimate
    }
    groups.set(line.group, subtotal)
  }
  const amount = surety ? 'Sample payment' : 'Sample commission'
  const base = cash ? 'Receipts' : 'Premium'
  const scope = [
    'Sample',
    basis,
    ...filters.filter((k) => f[k]).map((k) => fields[k][0] + ' ' + f[k]),
    'Grouped by ' + grouping.toLowerCase(),
    surety ? f.format + ' · ' + (f.status || 'All statuses') : error || rate + '% rate',
  ].join(' · ')
  return {
    scope,
    error,
    grouping,
    groups,
    totals: total,
    choices,
    surety,
    columns: ['Bond', ...detail, base, surety ? 'Share' : 'Rate', amount],
    rows: lines,
    note: 'Illustrative only. ' + method + ' This report posts no payments.',
    total: usd(total.estimate) + (surety ? ' estimated payments' : ' estimated commissions'),
    summaryColumns: [
      grouping,
      cash ? 'Entries' : 'Bonds',
      base,
      ...(surety ? ['Paid', 'Unpaid', 'Incomplete'] : []),
      amount,
    ],
  }
}

export type Report = ReturnType<typeof buildCommissionReport>
export function commissionCsv(report: Report) {
  return [
    report.columns,
    ...report.rows.map((row) => [
      ...row.cells.slice(0, -3),
      (row.base / 100).toFixed(2),
      row.rate + '%',
      (row.estimate / 100).toFixed(2),
    ]),
  ]
}
