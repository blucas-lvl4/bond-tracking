import type { Bond, Data, Party } from './types'

export type Recap = {
  name: string
  number: string
  at: number
  duration: string
  bondId?: string
  outcome: string
  outbound: boolean
  partyIds: string[]
  noteId?: string
}

// US formatting and country code differences are harmless. Don't infer identity
// from partial numbers, private caller IDs or international suffix matches.
export function normalized(raw: string) {
  const n = raw
    .trim()
    .replace(/[\s().-]/g, '')
    .replace(/^\+1(?=\d{10}$)/, '')
  return /^1?\d{10}$/.test(n) ? n.slice(-10) : ''
}

export function callerIds(b: Bond) {
  return [b.principal, b.attorney, b.paralegal, b.obligee, b.subagent].filter(Boolean)
}

function numbers(p: Party) {
  const main = normalized(p.phone)
  const mobile = normalized(p.mobile || '')
  return [main, ...(mobile !== main ? [mobile] : [])].filter(Boolean)
}

type Caller = Pick<Party, 'id' | 'name' | 'company' | 'role' | 'phone'> & {
  count: number
  shared: boolean
}

// Group the visible contacts once per demo snapshot. Count a bond only once
// when the same number is on multiple roles or both work and mobile.
export function callerDirectory(data: Data): Caller[] {
  if (!data.demo || data.staging) return []
  const lines = new Map<string, { owners: number; count: number }>()
  const parties = new Map<string, string[]>()
  const entries: Omit<Caller, 'count' | 'shared'>[] = []
  for (const p of data.parties) {
    if (p.archive) continue
    const phones = numbers(p)
    parties.set(p.id, phones)
    for (const key of phones) {
      const line = lines.get(key) || { owners: 0, count: 0 }
      line.owners++
      lines.set(key, line)
      const mobile = key !== normalized(p.phone)
      entries.push({
        id: p.id,
        name: p.name,
        company: p.company,
        role: p.role + (mobile ? ' · Mobile' : ''),
        phone: mobile ? p.mobile! : p.phone,
      })
    }
  }
  for (const b of data.bonds) {
    const distinct = new Set(callerIds(b).flatMap((id) => parties.get(id) || []))
    for (const key of distinct) lines.get(key)!.count++
  }
  return entries.map((p) => {
    const line = lines.get(normalized(p.phone))!
    return { ...p, count: line.count, shared: line.owners > 1 }
  })
}

export function findCallers(callers: Caller[], search: string) {
  const query = search.toLowerCase().trim()
  const digits = query.replace(/\D/g, '')
  if (query)
    return callers
      .filter(
        (p) =>
          [p.name, p.company, p.role, p.phone].join(' ').toLowerCase().includes(query) ||
          (digits && p.phone.replace(/\D/g, '').includes(digits)),
      )
      .slice(0, 8)
  const one = callers.filter((p) => p.count === 1 && !p.shared)
  const many = callers.filter((p) => p.count > 1)
  const examples = [
    one.find((p) => p.role.startsWith('Principal')) || one[0],
    many.find((p) => p.role.startsWith('Attorney') && !p.shared) || many[0],
  ]
  return [
    ...new Set([...examples.filter((p): p is Caller => !!p), ...callers.filter((p) => p.count), ...callers]),
  ].slice(0, 8)
}

// A call stays attached only while an original party on that record still
// owns the number. The server independently checks notes.add and office scope.
export function linkedSampleBond(data: Data, call: Recap) {
  if (!data.demo || data.staging || !call.bondId) return
  const bond = data.bonds.find((b) => b.id === call.bondId)
  if (!bond || bond.legacy || (data.access && !data.access.offices.includes(bond.office))) return
  const phone = normalized(call.number)
  const ids = callerIds(bond).filter((id) => call.partyIds.includes(id))
  if (phone && data.parties.some((p) => !p.archive && ids.includes(p.id) && numbers(p).includes(phone)))
    return bond
}

export function canSaveCallNote(data: Data, call: Recap) {
  return (
    !call.noteId &&
    ['Staff', 'Administrator'].includes(data.user.role) &&
    (!data.access || data.access.permissions.includes('notes.add')) &&
    !!linkedSampleBond(data, call)
  )
}

export function callSummary(call: Recap) {
  const ended = new Date(call.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'long' })
  return [
    'Simulated ' + (call.outbound ? 'outbound' : 'inbound') + ' call · ' + call.name,
    'Ended ' + ended + ' · Duration ' + call.duration,
    'Outcome · ' + call.outcome,
  ].join('\n')
}
