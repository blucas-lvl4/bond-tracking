import type { Bond, Data, Party } from './types'

export type Filters = Record<string, string>
export const dateFields = [
  ['issued', 'Issued'],
  ['effective', 'Hearing / effective'],
  ['anniversary', 'Anniversary'],
  ['specialNotice', 'Special notice'],
  ['payment', 'Payment posted'],
  ['closed', 'Closed'],
  ['exonerated', 'Exonerated'],
  ['additionalDate', 'Additional date'],
] as const
export const addressFields = ['address', 'city', 'state', 'zip', 'email'] as const
export const refundBalance = 'Bonds with refund balance'
const exactFields = ['type', 'surety', 'court', 'agent', 'underwriter', 'mailTo'] as const
export function balanceMatches(choice: string, balance?: number) {
  if (balance === undefined) return false
  if (choice === 'Amount due') return balance > 0
  if (choice === 'Zero balance') return balance === 0
  return (choice === 'Credit' || choice === refundBalance) && balance < 0
}

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const id = key(row)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(row)
  }
  return groups
}

type SearchLookups = {
  parties: ReadonlyMap<string, Party>
  accountStatusFor: (bond: Bond, data: Data) => string
  hasValue: (bond: Bond, field: 'amount' | 'premium') => boolean
}

// Build indexes once per workspace snapshot, then compile each set of search criteria.
export function searchMatcher(data: Data, { parties, accountStatusFor, hasValue }: SearchLookups) {
  const notes = groupBy(data.notes, (n) => n.bondId)
  const invoices = groupBy(data.invoices, (i) => i.bondId)
  const receipts = groupBy(
    data.entries.filter((e) => e.kind === 'Receipt'),
    (e) => e.invoiceId,
  )
  const firms = groupBy(
    data.parties.filter((p) => p.role === 'Law firm'),
    (p) => p.name.trim().toLowerCase(),
  )
  const firmOf = (p: Party) => {
    if (p.firmId) return parties.get(p.firmId)
    const matches = firms.get(p.company.trim().toLowerCase())
    return matches?.length === 1 ? matches[0] : undefined
  }

  return function predicate(criteria: Filters) {
    const filter = Object.fromEntries(
      Object.entries(criteria)
        .map(([k, v]) => [k, v.trim()])
        .filter(([, v]) => v),
    )
    const keys = Object.keys(filter)
    const contains = (key: string, value = '') =>
      !filter[key] || value.toLowerCase().includes(filter[key].toLowerCase())
    const hasRange = (key: string) => filter[key + '.from'] || filter[key + '.to']
    const inRange = (key: string, value?: number | string) => {
      const from = filter[key + '.from'],
        to = filter[key + '.to']
      if (!from && !to) return true
      if (value == null || value === '') return false
      return typeof value === 'number'
        ? (!from || value >= Number(from)) && (!to || value <= Number(to))
        : (!from || value >= from) && (!to || value <= to)
    }
    const dates = dateFields
      .map(([key]) => key)
      .filter((key) => key !== 'payment')
      .filter(hasRange)
    const required = keys.filter((key) => key.startsWith('flag.')).map((key) => key.slice(5))
    const entity = keys.some((key) => key.startsWith('entity.'))
    const attorney = keys.some((key) => key.startsWith('attorney.'))
    const payment = filter.reference || filter.suretyCheck || hasRange('payment')
    const matchesParty = (prefix: string, p?: Party) =>
      !!p &&
      (!filter[prefix + '.role'] || filter[prefix + '.role'] === p.role) &&
      contains(prefix + '.name', p.name) &&
      contains(prefix + '.company', firmOf(p)?.name || p.company) &&
      // Older demo contacts store the city in a combined mailing address.
      addressFields.every((key) =>
        contains(prefix + '.' + key, key === 'city' ? p.city || p.address : p[key]),
      )

    return (b: Bond, balance?: number) => {
      if (exactFields.some((key) => filter[key] && b[key] !== filter[key])) return false
      if (filter.balance && !balanceMatches(filter.balance, balance)) return false
      if (
        !contains('number', b.number) ||
        !contains('caseNumber', b.caseNumber) ||
        !contains('dayFile', b.dayFile) ||
        !contains('invoiceNote', b.invoiceNote)
      )
        return false
      if (filter.accountStatus && filter.accountStatus !== accountStatusFor(b, data)) return false
      if (!required.every((flag) => b.flags.includes(flag))) return false
      if (filter.notes && !notes.get(b.id)?.some((n) => contains('notes', n.text))) return false
      if (dates.some((key) => !inRange(key, b[key]))) return false
      if (!inRange('due', balance)) return false
      for (const key of ['amount', 'premium'] as const)
        if (hasRange(key) && (!hasValue(b, key) || !inRange(key, b[key]))) return false

      // Keep all criteria for an entity on the same contact.
      if (entity) {
        const linked = [b.principal, b.obligee, b.attorney, b.paralegal, b.subagent].map((id) =>
          parties.get(id),
        )
        if (
          !linked.some(
            (p) =>
              matchesParty('entity', p) ||
              (p && ['Attorney', 'Paralegal'].includes(p.role) && matchesParty('entity', firmOf(p))),
          )
        )
          return false
      }
      if (attorney && !matchesParty('attorney', parties.get(b.attorney))) return false
      if (!contains('paralegal', parties.get(b.paralegal)?.name)) return false

      // A check number and payment date must identify one receipt for the selected invoice.
      if (!filter.invoice && !payment && contains('description', b.description)) return true
      return (invoices.get(b.id) ?? []).some((i) => {
        if (!contains('invoice', i.number) || !contains('description', i.description)) return false
        if (!payment) return true
        if (i.status !== 'Posted') return false
        return receipts
          .get(i.id)
          ?.some(
            (e) =>
              contains('reference', e.reference) &&
              contains('suretyCheck', e.suretyCheck) &&
              inRange('payment', e.date),
          )
      })
    }
  }
}
