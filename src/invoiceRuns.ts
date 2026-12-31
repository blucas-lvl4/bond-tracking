import type { Bill } from './Finance'
import type { Context } from './types'

type Scope = Pick<Context, 'data' | 'office'>
type Kind = 'Print request' | 'Simulated email'
export type InvoiceRun = {
  id: number
  at: number
  owner: string
  kind: Kind
  outstanding: boolean
  invoiceIds: string[]
}

function owner({ data, office }: Scope) {
  const { user, access } = data
  if (!data.demo || data.staging || !user.id || (access && !access.permissions.includes('billing.read')))
    return ''
  return JSON.stringify([user.id, user.role, access?.id, access?.offices.slice().sort(), office])
}

function inScope({ data, office }: Scope, { bond, invoice }: Bill) {
  return (
    !bond.legacy &&
    !bond.flags.includes('No invoice') &&
    (!office || bond.office === office) &&
    (!data.access || data.access.offices.includes(bond.office)) &&
    invoice.status === 'Posted' &&
    invoice.bondId === bond.id
  )
}

// Keep only identifiers in tab memory. Always use current contacts, balances and
// invoice data when reviewing a set, including after a demo profile change.
export function rememberRun(
  history: InvoiceRun[],
  ctx: Scope,
  kind: Kind,
  bills: Bill[],
  outstanding: boolean,
) {
  const key = owner(ctx)
  if (!key) return history
  const invoiceIds = [...new Set(bills.filter((b) => inScope(ctx, b)).map((b) => b.invoice.id))]
  if (!invoiceIds.length) return history
  const id = (history[0]?.id ?? 0) + 1
  return [{ id, at: Date.now(), owner: key, kind, outstanding, invoiceIds }, ...history.slice(0, 19)]
}

export function reviewRuns(history: InvoiceRun[], ctx: Scope, bills: Bill[]) {
  const key = owner(ctx)
  if (!key) return []
  const current = new Map(bills.filter((b) => inScope(ctx, b)).map((b) => [b.invoice.id, b]))
  return history.flatMap((run) => {
    if (run.owner !== key) return []
    const rows = run.invoiceIds.map((id) => current.get(id)).filter((b): b is Bill => !!b)
    if (!rows.length) return []
    const batches = new Set(rows.map((b) => b.invoice.batch))
    const batch = batches.size === 1 ? rows[0].invoice.batch : 'Multiple batches'
    return [{ id: run.id, at: run.at, kind: run.kind, outstanding: run.outstanding, rows, batch }]
  })
}
