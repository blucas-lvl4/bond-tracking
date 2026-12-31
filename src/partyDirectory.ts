import type { Bond, Party } from './types'

const links = ['principal', 'obligee', 'attorney', 'paralegal', 'subagent'] as const
const key = (s: string) => s.trim().toLowerCase()
export const firmName = (p: Party) => [p.name, p.branch, p.city].filter(Boolean).join(' · ')
export function addressLine(p: Party) {
  return [p.address, p.address2, p.city, [p.state, p.zip].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ')
}
export const partyGroups = {
  'All parties': ['Principal', 'Obligee', 'Attorney', 'Law firm', 'Paralegal', 'Subagent'],
  Entities: ['Principal', 'Obligee'],
  'Law firms & attorneys': ['Law firm', 'Attorney'],
  Paralegals: ['Paralegal'],
  Subagents: ['Subagent'],
}
export type PartyGroup = keyof typeof partyGroups
export function partyIndex(parties: Party[], bonds: Bond[], office: string) {
  const people = new Map(parties.map((p) => [p.id, p]))
  const firms = parties
    .filter((p) => p.role === 'Law firm')
    .sort((a, b) => firmName(a).localeCompare(firmName(b)))
  const unique = new Map<string, Party | null>()
  for (const firm of firms) {
    const name = key(firm.name)
    unique.set(name, unique.has(name) ? null : firm)
  }
  const parent = new Map<string, Party>()
  const members = new Map<string, Party[]>()
  const ambiguous = new Set<string>()
  for (const p of parties) {
    if (!['Attorney', 'Paralegal'].includes(p.role)) continue
    const firm = p.firmId ? people.get(p.firmId) : unique.get(key(p.company))
    if (firm === null) ambiguous.add(key(p.company))
    if (firm?.role !== 'Law firm') continue
    parent.set(p.id, firm)
    if (!members.has(firm.id)) members.set(firm.id, [])
    members.get(firm.id)!.push(p)
  }
  // Use all permitted links for edit locks. Counts, searches and drill-downs
  // reflect the selected office, even when both legal contacts are on a bond.
  const assigned = new Set<string>()
  const related = new Map<string, Bond[]>()
  for (const b of bonds) {
    const ids = new Set<string>()
    for (const field of links) {
      const id = b[field]
      if (!id) continue
      ids.add(id)
      const firm = parent.get(id)
      if (firm) ids.add(firm.id)
    }
    for (const id of ids) {
      assigned.add(id)
      if (office && b.office !== office) continue
      if (!related.has(id)) related.set(id, [])
      related.get(id)!.push(b)
    }
  }
  const visible = (p: Party) => !office || related.has(p.id)
  const contacts = new Map([...members].map(([id, rows]) => [id, rows.filter(visible)]))
  const hasAmbiguous = (p: Party) => p.role === 'Law firm' && ambiguous.has(key(p.name))
  const locked = (p: Party) => assigned.has(p.id) || members.has(p.id) || hasAmbiguous(p)
  return { people, firms, parent, members, contacts, related, assigned, visible, locked, hasAmbiguous }
}
export type PartyIndex = ReturnType<typeof partyIndex>

export function matchesContact(p: Party, search: string) {
  const term = key(search)
  if (!term) return true
  const digits = term.replace(/\D/g, '')
  if (
    digits &&
    /^[\d+\s.()/-]+$/.test(term) &&
    [p.phone, p.fax, p.mobile].some((n) => n?.replace(/\D/g, '').includes(digits))
  )
    return true
  const text = [
    p.id,
    p.name,
    p.firstName,
    p.middleName,
    p.lastName,
    p.company,
    p.branch,
    p.title,
    p.email,
    p.phone,
    p.mobile,
    p.fax,
    p.barNumber,
    p.referralSource,
    addressLine(p),
    ...(p.alternateAddresses || []),
  ]
    .join(' ')
    .toLowerCase()
  return term.split(/[\s,]+/).every((word) => text.includes(word))
}

export function matchesParty(
  p: Party,
  index: PartyIndex,
  search: string,
  assignment: string,
  attorney: string,
) {
  const bonds = index.related.get(p.id) || []
  const matchesBond = (s: string) =>
    bonds.some((b) => [b.number, b.caseNumber].some((t) => t.toLowerCase().includes(key(s))))
  if (assignment.trim() && !matchesBond(assignment)) return false
  const lawyers = (index.contacts.get(p.id) || []).filter((c) => c.role === 'Attorney')
  if (
    attorney.trim() &&
    !(p.role === 'Attorney' ? matchesContact(p, attorney) : lawyers.some((c) => matchesContact(c, attorney)))
  )
    return false
  return matchesContact(p, search) || matchesBond(search) || lawyers.some((c) => matchesContact(c, search))
}

export function delivery(p: Party) {
  return [
    p.invoiceFrequency === 'Bi-Monthly' ? '1st & 15th' : p.invoiceFrequency,
    p.invoiceEmail ? 'Email' : '',
    p.invoiceMail ? 'Mail' : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
// Only the existing, simulated invoice workflow consumes addresses. Preserve
// the primary-email fallback for records with no explicit delivery settings.
export function invoiceEmails(p?: Party) {
  if (!p || p.inactive || p.archive || (p.invoiceMail && !p.invoiceEmail)) return []
  const list = p.invoiceRecipients?.length ? p.invoiceRecipients : [p.email || '']
  return [...new Set(list.map((s) => s.trim().toLowerCase()).filter(Boolean))]
}
