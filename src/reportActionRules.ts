import type { Bond, Data } from './types'

export function emailReview(to: string, cc: string) {
  const read = (line: string) => (line.trim() ? line.split(/[,;]/).map((s) => s.trim()) : [])
  const primary = read(to),
    copies = read(cc)
  const list = [...primary, ...copies]
  const count = list.length
  const valid = (address: string) => {
    if (address.length > 254 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+@[a-z0-9.-]+$/i.test(address)) return false
    const [user, host] = address.split('@')
    return (
      user.length <= 64 &&
      !user.startsWith('.') &&
      !user.endsWith('.') &&
      !user.includes('..') &&
      host.includes('.') &&
      host.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
    )
  }
  let error = ''
  if (!primary.length) error = 'Enter a recipient in To.'
  else if (primary.some((a) => !valid(a))) error = 'Check the addresses in To.'
  else if (copies.some((a) => !valid(a))) error = 'Check the addresses in Cc.'
  else if (count > 50) error = 'Use up to 50 sample recipients.'
  else if (new Set(list.map((s) => s.toLowerCase())).size !== count) error = 'List each address only once.'
  return { primary, copies, count, error }
}

export function noticeOptions(bonds: Bond[], office: string, query: string) {
  const term = query.trim().toLowerCase()
  return bonds
    .filter(
      (b) =>
        !b.legacy &&
        (!office || b.office === office) &&
        [b.number, b.caseNumber, b.office, b.surety].some((v) => v?.toLowerCase().includes(term)),
    )
    .sort((a, b) => (a.number || a.caseNumber).localeCompare(b.number || b.caseNumber))
}

export function validDay(day: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  )
}

export function checkCandidates(
  data: Pick<Data, 'entries' | 'invoices' | 'bonds'>,
  office: string,
  eligibleIds: string[],
) {
  const allowed = new Set(eligibleIds)
  const bonds = new Map(
    data.bonds.filter((b) => !b.legacy && b.surety && (!office || b.office === office)).map((b) => [b.id, b]),
  )
  const invoices = new Map(data.invoices.filter((i) => i.status === 'Posted').map((i) => [i.id, i]))
  const rows = []
  for (const e of data.entries) {
    if (
      !allowed.has(e.id) ||
      e.kind !== 'Receipt' ||
      !(e.amount > 0) ||
      e.reversedBy ||
      e.reversalOf ||
      e.suretyCheck ||
      e.suretyDate
    )
      continue
    const i = invoices.get(e.invoiceId)
    const b = i && bonds.get(i.bondId)
    if (!i || !b) continue
    const payee = e.checkPayee || b.surety
    const share = e.checkPercent ?? b.suretyPercent
    if (!Number.isFinite(share) || share < 0 || share > 100) continue
    const gross = Math.round(e.amount * 100)
    rows.push({
      id: e.id,
      revision: e.revision || '',
      payee,
      share,
      gross,
      estimate: Math.round((gross * Math.round(share * 100)) / 10000),
      invoice: i.number,
      bond: b.number || b.caseNumber,
      ref: e.reference,
      post: e.date,
      bank: e.depositDate,
    })
  }
  return rows.sort((a, b) => b.post.localeCompare(a.post) || a.invoice.localeCompare(b.invoice))
}

export type CheckLine = ReturnType<typeof checkCandidates>[number]

export function checkSelection(current: CheckLine[], picked: CheckLine[], payee: string) {
  if (!picked.length) return 'Choose at least one receipt.'
  if (picked.length > 500) return 'Choose up to 500 receipts per check.'
  if (new Set(picked.map((r) => r.id)).size !== picked.length) return 'Choose each receipt once.'
  if (!payee || picked.some((r) => r.payee !== payee)) return 'Use one surety per check.'
  const live = new Map(current.map((r) => [r.id, r]))
  if (
    picked.some((r) => {
      const now = live.get(r.id)
      return (
        !now ||
        now.revision !== r.revision ||
        now.payee !== r.payee ||
        now.share !== r.share ||
        now.gross !== r.gross ||
        now.invoice !== r.invoice ||
        now.ref !== r.ref ||
        now.bond !== r.bond ||
        now.post !== r.post ||
        now.bank !== r.bank
      )
    })
  )
    return 'A selected receipt changed. Reopen this report and review the current entries.'
  return ''
}
