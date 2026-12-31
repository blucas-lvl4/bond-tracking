import { invoiceEmails } from './partyDirectory.ts'
import type { Bill } from './Finance'
import type { Bond, Data, Party } from './types'
import { invoiceSettings } from './officeTypes.ts'

// Directory has already applied its search criteria and ordering. Retain that
// order and exclude imported rows even in a mixed sample fixture.
export function sampleResults(rows: Bond[], office: string) {
  return rows.filter((b) => !b.legacy && (!office || b.office === office))
}

export function billingDestination(bond: Bond, recipient?: Party) {
  const other = bond.mailTo === 'Other'
  const recipients = other ? [bond.otherRecipient?.trim().toLowerCase() || ''] : invoiceEmails(recipient)
  const email = recipients.join(', ')
  const name = (other ? bond.otherRecipient : recipient?.name || recipient?.company) || 'Unassigned'
  // Match the invoice batch simulator's example-domain policy. Never infer an
  // address from an unrelated contact when the chosen billing party is absent.
  let reason = ''
  if (!other && !recipient) reason = 'Missing recipient'
  else if (!other && (recipient?.inactive || recipient?.archive)) reason = 'Inactive recipient'
  else if (!other && recipient?.invoiceMail && !recipient.invoiceEmail) reason = 'Mail only'
  else if (!email || !email.includes('@')) reason = 'Missing email'
  else if (
    recipients.some((to) => !/^[a-z0-9_+-]+(?:[.][a-z0-9_+-]+)*@example\.(com|net|org|invalid)$/i.test(to))
  )
    reason = 'Use a sample address'

  return { name, email: reason ? '' : email, reason }
}

function destination({ bond, recipient, invoice, balance }: Bill) {
  const delivery = billingDestination(bond, recipient)
  const reason =
    invoice.status !== 'Posted'
      ? 'Draft'
      : balance < 0
        ? 'Credit balance'
        : balance === 0
          ? 'Paid in full'
          : bond.flags.includes('No invoice')
            ? 'Invoicing disabled'
            : delivery.reason
  return { ...delivery, reason }
}

export function invoicePlan(bonds: Bond[], bills: Bill[], offices?: Data['officePrint']) {
  const order = new Map(bonds.map((b, i) => [b.id, i]))
  const seen = new Set<string>()
  const rows = bills
    .filter(({ invoice, bond }) => {
      if (bond.legacy || invoice.bondId !== bond.id || !order.has(bond.id) || seen.has(invoice.id))
        return false
      seen.add(invoice.id)
      return true
    })
    .sort(
      (a, b) => order.get(a.bond.id)! - order.get(b.bond.id)! || a.invoice.due.localeCompare(b.invoice.due),
    )
    .map((bill) => {
      const { invoiceText } = invoiceSettings(offices?.[bill.bond.office], bill.bond)
      return {
        ...bill,
        ...destination(bill),
        message:
          invoiceText?.emailBody?.trim() ||
          'Please review the attached outstanding invoices for your account.',
      }
    })
  return {
    eligible: rows.filter((r) => !r.reason),
    skipped: rows.filter((r) => r.reason),
    noInvoices: bonds.length - new Set(rows.map((r) => r.bond.id)).size,
  }
}
export type ResultInvoice = ReturnType<typeof invoicePlan>['eligible'][number]

export function emailGroups(eligible: ResultInvoice[], ids: Set<string>) {
  const groups = new Map<string, ResultInvoice[]>()
  for (const r of eligible) {
    if (r.reason || !ids.has(r.invoice.id)) continue
    // Shared mailboxes can belong to several recipients. Keep those parties
    // and offices separate, including each free-form 'Other' destination.
    const key = JSON.stringify([r.bond.office, r.recipient?.id || r.bond.id, r.email, r.message])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(r)
  }
  return [...groups.values()]
}
