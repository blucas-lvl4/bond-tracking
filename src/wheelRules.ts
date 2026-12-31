import { parseAmount } from './cashReceipt.ts'
import type { Data, Bond, Invoice, Entry } from './types'

const initialPremiumCodes = ['1', '2', '22']

export function premiumInvoices(data: Data, bond: Bond): Invoice[] {
  if (!data.demo || data.staging || bond.legacy || bond.status === 'Unissued') return []
  const codes = data.codes ?? data.admin?.codes
  // A previously posted invoice retains its classification if the ledger code is deactivated.
  const premium = new Set(
    codes
      ? codes
          .filter(
            (c) =>
              c.kind === 'ledger' &&
              c.category === 'Invoice' &&
              initialPremiumCodes.some((id) => c.id === 'ledger-' + id),
          )
          .map((c) => c.code)
      : initialPremiumCodes,
  )
  return data.invoices
    .filter((i) => {
      if (i.bondId !== bond.id || i.status !== 'Posted') return false
      if (i.ledgerCode) return premium.has(i.ledgerCode)
      return (
        /\bpremium\b/i.test(i.description) ||
        (/^i-\d+$/.test(i.id) &&
          /^b-\d+$/.test(bond.id) &&
          i.amount === bond.premium &&
          !!bond.description &&
          i.description === bond.description)
      )
    })
    .sort((a, b) => b.issued.localeCompare(a.issued) || b.number.localeCompare(a.number))
}

// The viewer workspace is separate from the editor and has no administrative code tables.
const viewerCodes = [
  ['4', 'Premium adjustment'],
  ['30', 'Bond reduction'],
  ['31', 'Bond increase'],
  ['32', 'Bond cancellation'],
  ['33', 'Additional bond'],
].map(([code, name]) => ({ code, name }))

export function wheelCodes(data: Data) {
  if (!data.demo || data.staging) return []
  const configured = data.codes ?? data.admin?.codes
  if (!configured) return data.user.role === 'Viewer' ? viewerCodes : []
  return configured.filter((c) => c.active && c.kind === 'ledger' && c.category === 'E-Wheel')
}

export function invoiceBalance(invoice: Invoice, entries: Entry[]) {
  return entries.reduce(
    (total, e) =>
      e.invoiceId === invoice.id
        ? total + (e.kind === 'Adjustment' ? 1 : -1) * Math.round(e.amount * 100)
        : total,
    Math.round(invoice.amount * 100),
  )
}

export type Direction = 'Increase' | 'Decrease'
export function adjustmentProjection(balance: number, input: string, direction: Direction) {
  const cents = parseAmount(input.trim())
  if (!cents || !Number.isSafeInteger(balance)) return null
  const change = direction === 'Decrease' ? -cents : cents
  const after = balance + change
  if (!Number.isSafeInteger(after)) return null
  return { balance, change, after }
}
