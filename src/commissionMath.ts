import type { Bond, CommissionRule, Party, Data, Invoice, Entry } from './types'
import { estimateCommission, flatCommission } from './profileTypes.ts'
import { entryLabel } from './ledgerLabels.ts'
import { referenceKey } from './maintenanceData.ts'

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
  groupBy: '',
  byCounty: false,
  employeeRates: false,
  subagentRates: false,
  rate: '10',
  basis: 'Post Date',
  format: 'Standard',
  status: '',
}
export type Filters = typeof commissionDefaults
export const salesGroups = ['County', 'Bond type', 'Office', 'Agent'] as const
export const suretyFormats = ['Standard', 'Principal Address', 'Adjustments', 'By underwriter'] as const

export function reportDefaults(name: string): Filters {
  return {
    ...commissionDefaults,
    groupBy: name === sales ? 'County' : '',
    basis: name === agent || name === payments ? 'Bank Deposit Date' : 'Post Date',
  }
}
type Books = {
  bonds: Bond[]
  renewals?: Data['renewals']
  bills?: { invoice: Invoice }[]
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
export const counties = new Map([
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

function employeeIndex(rules: CommissionRule[]) {
  const normalize = (text = '') => text.trim().replace(/\s+/g, ' ').toLowerCase()
  const staff = new Map<string, CommissionRule | null>()
  const assignments = new Map<string, CommissionRule | null>()
  function index(map: typeof staff, key: string, rule: CommissionRule) {
    if (!key) return
    // An ambiguous name, code or court must never pick an arbitrary employee.
    map.set(key, map.has(key) && map.get(key) !== rule ? null : rule)
  }
  for (const rule of rules) {
    index(staff, normalize(rule.name), rule)
    index(staff, normalize(rule.code), rule)
    for (const row of rule.courts) index(assignments, row.courtId, rule)
  }
  const find = (label: string) => staff.get(normalize(label))
  return {
    find,
    assignedTo(courtId: string) {
      const rule = assignments.get(courtId)
      if (!rule) return ''
      if (find(rule.name) === rule) return rule.name
      return find(rule.code) === rule ? rule.code : ''
    },
  }
}

// Renewing overwrites the current bond premium. Recover the issue amount once,
// even when this report's date range excludes the bond's first renewal.
export function renewalHistory(renewals: Data['renewals'], invoices: Invoice[]) {
  const byBond = new Map<string, Data['renewals']>()
  const seen = new Set<string>()
  for (const row of renewals) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    if (!byBond.has(row.bondId)) byBond.set(row.bondId, [])
    byBond.get(row.bondId)!.push(row)
  }
  const bills = new Map<string, Invoice[]>()
  for (const row of invoices) {
    if (!byBond.has(row.bondId)) continue
    if (!bills.has(row.bondId)) bills.set(row.bondId, [])
    bills.get(row.bondId)!.push(row)
  }
  return (bond: Bond) => {
    const rows = byBond.get(bond.id) ?? []
    if (!rows.length) return { rows, original: bond.premium }
    rows.sort((a, b) => a.date.localeCompare(b.date) || a.anniversary.localeCompare(b.anniversary))
    const first = rows[0]
    if (first.previousPremium != null) return { rows, original: first.previousPremium }
    // Older demo records have no previousPremium. Prefer the new-bond invoice,
    // otherwise accept one unambiguous issue-day premium from the demo fixtures.
    const sameDay = (bills.get(bond.id) ?? []).filter((inv) => inv.issued === bond.issued)
    const initial = sameDay.filter(
      (inv) => inv.ledgerCode === '1' || /^Initial premium\b/i.test(inv.description),
    )
    const candidates = initial.length
      ? initial
      : sameDay.filter(
          (inv) => first.date !== bond.issued && !inv.ledgerCode && inv.description === bond.description,
        )
    return { rows, original: candidates.length === 1 ? candidates[0].amount : undefined }
  }
}

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const usd = (value: number) => currency.format(value / 100)
type Line = {
  id: string
  entryId?: string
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

function principalDetails(p?: Party) {
  const locality = [p?.city, [p?.state, p?.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return [p?.name || p?.company || '—', [p?.address, locality].filter(Boolean).join(', ') || '—']
}

export function buildCommissionReport(
  name: Name,
  books: Books,
  from: string,
  to: string,
  f: Filters,
  data: Pick<Data, 'demo' | 'staging' | 'references' | 'commissionRules'> &
    Partial<Pick<Data, 'invoices' | 'renewals'>>,
) {
  if (!data.demo || data.staging) throw new Error('Commission reports require the sample workspace.')
  const cash = name === agent || name === payments
  const surety = name === payments
  const adjustments = surety && f.format === 'Adjustments'
  const subagentRates = name === agent && f.subagentRates
  const employees = !cash && f.employeeRates ? employeeIndex(data.commissionRules ?? []) : undefined
  const basis = adjustments
    ? 'Post Date'
    : cash
      ? f.basis
      : employees
        ? 'Issue or renewal date'
        : 'Issue date'
  const deposit = cash && basis === 'Bank Deposit Date'
  const rate = Number(f.rate)
  const error =
    !surety && (!/^(?:\d+|\d*\.\d{1,2})$/.test(f.rate) || rate > 100)
      ? 'Enter a sample rate from 0 to 100 with up to two decimal places.'
      : ''
  const filters = filtersFor(name)
  const bonds = books.bonds.filter((b) => !b.legacy)
  const courts = new Map(
    data.references.filter((r) => r.kind === 'Court').map((r) => [referenceKey(r.name), r]),
  )
  const county = (b: Bond) =>
    courts.get(referenceKey(b.court))?.county?.trim() || counties.get(b.court) || 'Unknown'
  const owners = name === assigned ? courtAssignments(bonds) : undefined
  const writerFor = (b: Bond) => {
    if (!owners) return b.underwriter
    const court = courts.get(referenceKey(b.court))
    return (
      court?.underwriter?.trim() || (court && employees?.assignedTo(court.id)) || owners.get(b.court) || ''
    )
  }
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
          ...(surety && !adjustments && field === 'surety'
            ? books.posted
                .filter((i) => !i.bond.legacy && i.invoice.status === 'Posted')
                .flatMap((i) => i.entries.map((e) => e.checkPayee || ''))
            : []),
        ].filter(Boolean),
      ),
    ].sort(),
  }))
  const lines: Line[] = []
  const eligibleIds: string[] = []
  const inRange = (when: string) => !!when && (!from || when >= from) && (!to || when <= to)
  function add(
    b: Bond,
    group: string,
    when: string,
    detail: string[],
    { base, rate, estimate }: ReturnType<typeof flatCommission>,
    status?: Line['status'],
    entryId?: string,
  ) {
    if (error || !inRange(when)) return
    lines.push({
      id: b.id,
      entryId,
      group: group || 'Unassigned',
      when,
      cells: [b.number || 'Case ' + b.caseNumber, ...detail, usd(base), rate + '%', usd(estimate)],
      base,
      rate,
      estimate,
      status,
    })
  }

  let grouping: string
  let detail: string[]
  let method: string
  if (cash) {
    const byWriter = surety && f.format === 'By underwriter'
    const address = surety && f.format === 'Principal Address'
    grouping = surety ? (byWriter ? 'Underwriter' : 'Surety') : 'Subagent'
    detail = adjustments
      ? ['Surety', 'Invoice', 'Posted', 'Ledger code', 'Reason']
      : surety
        ? [
            'Surety',
            ...(byWriter ? ['Underwriter'] : []),
            ...(address ? ['Principal', 'Principal address'] : []),
            'Invoice',
            deposit ? 'Deposited' : 'Posted',
            'Entry',
            'Status',
            'Check #',
            'Check date',
          ]
        : [
            'Subagent',
            'Underwriter',
            'Invoice',
            'Posted',
            'Deposited',
            'Entry',
            ...(subagentRates ? ['Rate source'] : []),
          ]
    method = adjustments
      ? 'Signed ledger adjustments use the posting date and the current surety share. Refund checks and return premiums are excluded. Adjustments cannot be assigned to checks.'
      : surety
        ? 'Each bond’s surety share applies to posted receipts. Paid requires both a check number and a check date.'
        : subagentRates
          ? 'Receipts use the subagent and commission rate currently saved on the bond. A blank rate uses the fallback. A saved zero stays at zero.'
          : 'The sample rate applies to receipts on posted invoices with a linked subagent.'
    if (!adjustments) method += ' Reversals reduce the total on their own dates.'
    if (deposit) method += ' Receipts without a bank deposit date are excluded.'
    const seen = new Set<string>()
    for (const { invoice, bond: b, entries } of books.posted) {
      if (invoice.status !== 'Posted' || b.legacy) continue
      for (const entry of entries) {
        if (entry.kind !== (adjustments ? 'Adjustment' : 'Receipt')) continue
        if (entry.id && seen.has(entry.id)) continue
        if (entry.id) seen.add(entry.id)
        if (adjustments) {
          if (entry.refund || !matches(b)) continue
          add(
            b,
            b.surety,
            entry.date,
            [
              b.surety || 'Unassigned',
              invoice.number,
              date(entry.date),
              entry.ledgerCode || '—',
              entry.reference || '—',
            ],
            flatCommission(entry.amount, b.suretyPercent),
            undefined,
            entry.id,
          )
          continue
        }
        const linked = surety && entry.checkPayee ? { ...b, surety: entry.checkPayee } : b
        if (!matches(linked)) continue
        const payee = surety ? linked.surety : books.parties.get(b.subagent)?.name
        if (!surety && !payee) continue
        const when = deposit ? entry.depositDate : entry.date
        if (!inRange(when)) continue
        const check = entry.suretyCheck?.trim()
        const paid = entry.suretyDate
        const status = check && paid ? 'Paid' : check || paid ? 'Incomplete' : 'Unpaid'
        if (surety && f.status && f.status !== status) continue
        const kind = entryLabel(entry)
        if (
          surety &&
          payee?.trim() &&
          entry.id &&
          !entry.suretyCheck &&
          !paid &&
          entry.amount > 0 &&
          !entry.reversalOf &&
          !entry.reversedBy
        )
          eligibleIds.push(entry.id)
        const extra = surety
          ? [date(when), kind, status, check || '—', date(paid || '')]
          : [date(entry.date), date(entry.depositDate), kind]
        const writer = byWriter || !surety ? [b.underwriter || 'Unassigned'] : []
        const bondRate = subagentRates ? b.subagentCommission : undefined
        add(
          b,
          byWriter ? b.underwriter : payee || '',
          when,
          [
            payee || 'Unassigned',
            ...writer,
            ...(address ? principalDetails(books.parties.get(b.principal)) : []),
            invoice.number,
            ...extra,
            ...(subagentRates ? [bondRate == null ? 'Fallback' : 'Bond'] : []),
          ],
          flatCommission(entry.amount, surety ? (entry.checkPercent ?? b.suretyPercent) : (bondRate ?? rate)),
          surety ? status : undefined,
          entry.id,
        )
      }
    }
  } else {
    const groupBy = f.groupBy || (f.byCounty ? 'County' : 'Agent')
    grouping = name === sales ? groupBy : 'Underwriter'
    detail =
      name === sales
        ? ['Issued', 'Agent', 'County', 'Court', 'Type', 'Office']
        : ['Issued', owners ? 'Assigned underwriter' : 'Underwriter', 'Court', 'Type', 'Surety']
    method = 'The sample rate applies once to the original issue premium for each bond.'
    const history = renewalHistory(
      books.renewals ?? data.renewals ?? [],
      books.bills?.map((r) => r.invoice) ?? data.invoices ?? books.posted.map((r) => r.invoice),
    )
    if (employees) {
      detail = ['Date', 'Event', ...detail.slice(1), 'Rate source']
      method =
        'Each issue and renewal uses its own date and premium with current rates. Court rates override employee defaults. Missing rates or ambiguous names and codes use the fallback on the full premium. BS uses premium less the rounded surety share.'
    }
    if (name === sales) method += ' Missing counties use sample labels for the demo courts.'
    if (owners) {
      method += employees
        ? ' Assignment uses the listed underwriter, then a unique employee court assignment, then the most frequent writer in the selected offices.'
        : ' Courts without a listed underwriter use the most frequent writer on issued bonds in the selected offices.'
      method += ' Ties are alphabetical. Unassigned courts are excluded.'
    }
    let omitted = 0
    for (const b of bonds) {
      const underwriter = writerFor(b)
      if (!b.issued || b.status === 'Unissued' || (owners && !underwriter) || !matches(b)) continue
      const group =
        name !== sales
          ? underwriter
          : groupBy === 'County'
            ? county(b)
            : groupBy === 'Office'
              ? b.office
              : groupBy === 'Bond type'
                ? b.type
                : b.agent
      const fields =
        name === sales
          ? [b.agent || 'Unassigned', county(b), b.court, b.type, b.office || 'Unassigned']
          : [underwriter || 'Unassigned', b.court, b.type, b.surety]
      const { original, rows } = history(b)
      if (original == null && inRange(b.issued)) omitted++
      if (!employees) {
        if (original != null)
          add(b, group, b.issued, [date(b.issued), ...fields], flatCommission(original, rate))
        continue
      }
      const rule = employees.find(name === sales ? b.agent : underwriter)
      const courtId = courts.get(referenceKey(b.court))?.id
      const court = rule?.courts.find((row) => row.courtId === courtId)
      function addEvent(when: string, premium: number, renewal: boolean) {
        if (!inRange(when)) return
        const surety = flatCommission(premium, b.suretyPercent)
        const retained = (surety.base - surety.estimate) / 100
        const result = rule && estimateCommission(rule, { premium, retained, renewal, courtId })
        const override = renewal ? court?.renewalPercent : court?.newPercent
        const source = result
          ? (override != null ? 'Court' : 'Employee') +
            (rule?.commissionType === '% of BS Commission' ? ' · BS' : ' · premium')
          : 'Fallback · premium'
        add(
          b,
          group,
          when,
          [date(when), renewal ? 'Renewal' : 'New', ...fields, source],
          result ?? flatCommission(premium, rate),
        )
      }
      if (original != null) addEvent(b.issued, original, false)
      for (const renewal of rows) addEvent(renewal.date, renewal.premium, true)
    }
    if (omitted)
      method +=
        ' The report omits ' +
        omitted +
        (omitted === 1 ? ' issue' : ' issues') +
        ' without a verifiable original premium.'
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
  const amount = adjustments ? 'Sample share' : surety ? 'Sample payment' : 'Sample commission'
  const base = adjustments ? 'Adjustments' : cash ? 'Receipts' : employees ? 'Base' : 'Premium'
  const rateSource = employees ? 'Employee rates' : subagentRates ? 'Bond subagent rates' : ''
  const scope = [
    'Sample',
    basis,
    ...filters.filter((k) => f[k]).map((k) => fields[k][0] + ' ' + f[k]),
    'Grouped by ' + grouping.toLowerCase(),
    adjustments
      ? 'Adjustments'
      : surety
        ? f.format + ' · ' + (f.status || 'All statuses')
        : error || (rateSource ? rateSource + ' · ' + rate + '% fallback' : rate + '% rate'),
  ].join(' · ')
  return {
    scope,
    error,
    grouping,
    groups,
    totals: total,
    choices,
    surety,
    adjustments,
    eligibleIds,
    columns: ['Bond', ...detail, base, surety ? 'Share' : 'Rate', amount],
    rows: lines,
    note: 'Illustrative only. ' + method + ' This report posts no payments.',
    total:
      usd(total.estimate) +
      (adjustments
        ? ' estimated adjustment share'
        : surety
          ? ' estimated payments'
          : ' estimated commissions'),
    summaryColumns: [
      grouping,
      cash ? 'Entries' : employees ? 'Transactions' : 'Bonds',
      base,
      ...(surety && !adjustments ? ['Paid', 'Unpaid', 'Incomplete'] : []),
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
      row.base / 100,
      row.rate + '%',
      row.estimate / 100,
    ]),
  ]
}

export function commissionSummaryCsv(report: Report) {
  const values = (label: string, totals: Totals) => [
    label,
    totals.count,
    totals.base / 100,
    ...(report.surety && !report.adjustments
      ? [totals.Paid / 100, totals.Unpaid / 100, totals.Incomplete / 100]
      : []),
    totals.estimate / 100,
  ]
  return [
    report.summaryColumns,
    ...[...report.groups].map(([label, row]) => values(label, row)),
    values('Grand total', report.totals),
  ]
}
