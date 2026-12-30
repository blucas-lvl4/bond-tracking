import type { Bill } from './Finance'
import type { Bond, Party } from './types'

export const agingViews = ['Invoice detail', 'Law firm', 'Principal', 'Bond number'] as const
export type AgingView = (typeof agingViews)[number]
export const ageLabels = ['Current', '1–30 days', '31–60 days', '61–90 days', '91–119 days', '120+ days']
const upperBounds = [0, 30, 60, 90, 119, Infinity]
export const ageIndex = (days: number) => upperBounds.findIndex((end) => days <= end)

// Use entry posting dates, including any date corrections. The invoice's due
// date affects its aging bucket independently of the transaction cutoff.
export function agingAt(bills: Bill[], asOf: string): Bill[] {
  const result: Bill[] = []
  const day = Date.parse(asOf)
  for (const bill of bills) {
    const { invoice } = bill
    if (invoice.status !== 'Posted' || !invoice.issued || invoice.issued > asOf || !invoice.due) continue
    const entries = bill.entries.filter((e) => e.date && e.date <= asOf)
    const balance = entries.reduce(
      (n, e) => n + (e.kind === 'Adjustment' ? 1 : -1) * Math.round(e.amount * 100),
      Math.round(invoice.amount * 100),
    )
    const daysLate = Math.max(0, (day - Date.parse(invoice.due)) / 86400000)
    if (balance > 0) result.push({ ...bill, entries, balance, daysLate })
  }
  return result
}

function emptyGroup(name: string, id?: string) {
  return { name, ...(id && { id }), count: 0, buckets: ageLabels.map(() => 0), balance: 0 }
}

export function agingGrouper(parties: Map<string, Party>, view: Exclude<AgingView, 'Invoice detail'>) {
  const firms = new Map<string, Party | undefined>()
  for (const party of parties.values()) {
    if (party.role !== 'Law firm') continue
    const name = party.name.trim().toLowerCase()
    firms.set(name, firms.has(name) ? undefined : party)
  }
  return (bond: Bond, principal = parties.get(bond.principal)) => {
    if (view === 'Bond number')
      return { key: 'bond:' + bond.id, name: bond.number || 'Case ' + bond.caseNumber, id: bond.id }
    const attorney = parties.get(bond.attorney)
    const company = attorney?.company?.trim() || ''
    const firm = parties.get(attorney?.firmId || '') ?? firms.get(company.toLowerCase())
    const byFirm = view === 'Law firm' && !!(firm || company)
    const key = byFirm
      ? firm
        ? 'firm:' + firm.id
        : 'company:' + company.toLowerCase()
      : 'principal:' + bond.principal
    const name = byFirm
      ? firm?.name || company
      : (view === 'Law firm' ? 'Principal · ' : '') + (principal?.name || 'Unassigned')
    return { key, name }
  }
}

export function agingSummary(
  bills: Bill[],
  parties: Map<string, Party>,
  view: Exclude<AgingView, 'Invoice detail'>,
) {
  const groups = new Map<string, ReturnType<typeof emptyGroup>>()
  const total = emptyGroup('Grand total')
  const groupBy = agingGrouper(parties, view)
  for (const { bond, daysLate, balance, principal } of bills) {
    const { key, name, id } = groupBy(bond, principal)
    const group = groups.get(key) ?? emptyGroup(name, id)
    groups.set(key, group)
    const bucket = ageIndex(daysLate)
    for (const line of [group, total]) {
      line.count++
      line.buckets[bucket] += balance
      line.balance += balance
    }
  }
  return { groups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)), total }
}
