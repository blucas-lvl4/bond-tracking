import type { Bill } from './Finance'

export const searchFields = ['Any', 'Bond number', 'Case number', 'Invoice number'] as const
export type SearchField = (typeof searchFields)[number]
export const methods = [
  'CHECK',
  'C/C',
  'ACH',
  'Cash',
  'Subagent Kept Their Portion',
  'Wire Transfer',
  'Other',
] as const

export function findInvoices(open: Bill[], field: SearchField, query: string, office: string) {
  const term = query.trim().toLowerCase()
  return open.filter(({ invoice, bond, principal }) => {
    if (office && bond.office !== office) return false
    if (!term) return true
    const numbers = {
      'Bond number': bond.number,
      'Case number': bond.caseNumber,
      'Invoice number': invoice.number,
    }
    const fields =
      field === 'Any' ? [...Object.values(numbers), principal?.name, principal?.company] : [numbers[field]]
    return fields.some((s) => s?.toLowerCase().includes(term))
  })
}

// Avoid rounding a fractional cent into a valid receipt, even transiently.
export function parseAmount(input: string) {
  if (!/^(?:\d{1,13}(?:\.\d{0,2})?|\.\d{1,2})$/.test(input)) return null
  const [whole, fraction = ''] = input.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}
export const dollars = (cents: number) => (cents / 100).toFixed(2)
export type Allocation = { bill: Bill; amount: string; code: string }
export function priorReference(bill: Bill, reference: string) {
  const ref = reference.trim().toUpperCase()
  return !!ref && bill.entries.some((e) => e.kind === 'Receipt' && e.reference?.trim().toUpperCase() === ref)
}
export function splitOldest(rows: Allocation[], cents: number) {
  const ordered = [...rows].sort(
    (a, b) =>
      a.bill.invoice.due.localeCompare(b.bill.invoice.due) ||
      a.bill.invoice.number.localeCompare(b.bill.invoice.number),
  )
  return ordered.map((row) => {
    const applied = Math.min(cents, row.bill.balance)
    cents -= applied
    return { ...row, amount: dollars(applied) }
  })
}

export function paymentTotals(rows: Allocation[], shortPay: boolean) {
  let applied = 0,
    outstanding = 0,
    flagged = 0
  const lines = rows.map(({ bill, amount, code }) => {
    const cents = parseAmount(amount)
    const invalid = cents === null || !Number.isSafeInteger(bill.balance) || cents > bill.balance
    const remaining = invalid ? null : bill.balance - cents
    const flag = !!(shortPay && bill.bond.subagent && cents && remaining)
    outstanding += bill.balance
    if (!invalid) applied += cents
    if (flag) flagged++
    return { bill, amount, code, cents, invalid, remaining, flag }
  })
  return {
    lines,
    items: lines.filter((line): line is typeof line & { cents: number } => !line.invalid && !!line.cents),
    outstanding,
    applied,
    flagged,
  }
}
