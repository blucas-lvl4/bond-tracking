import type { Bond, Data, Reference, ProbatePackage } from './types'
export const referenceKinds = ['Bond type', 'Court', 'Surety'] as const
export type Kind = Reference['kind']
export const kindNames: Record<Kind, string> = {
  'Bond type': 'Bond types',
  Court: 'Courts',
  Surety: 'Surety companies',
}
export const kindFields = { 'Bond type': 'type', Court: 'court', Surety: 'surety' } as const
export const blankProbate: ProbatePackage = {
  principalType: '',
  obligeeType: '',
  obligeePortion: '',
  estate: '',
  testate: '',
  guardianship: false,
  trust: false,
  veterans: false,
}
export const referenceKey = (text = '') => text.trim().toLowerCase()
// Bond fields are free text. Use the same name comparison for links, forms and pricing.
export const sameName = (a: string, b: string) => referenceKey(a) === referenceKey(b)
export function findBondType(refs: Reference[], { category, type }: Pick<Bond, 'category' | 'type'>) {
  return refs.find((r) => r.kind === 'Bond type' && r.category === category && sameName(r.name, type))
}

export type RenewalPeriod = number | 'lead' | 'automatic'
export function inRenewalPeriod(period: RenewalPeriod, days: number, refs: Reference[], b: Bond) {
  if (typeof period === 'number') return period === -1 ? days < 0 : days <= period
  if (b.legacy) return false
  const spec = findBondType(refs, b)
  return !!spec && days <= spec.lead && (period === 'lead' || !!spec.autoRenew)
}

export function newReference(all: Reference[], kind: Kind): Reference {
  const codes = new Set(all.filter((r) => r.kind === kind).map((r) => referenceKey(r.code)))
  let i = 1
  while (codes.has(kind[0].toLowerCase() + String(i).padStart(3, '0'))) i++
  return {
    kind,
    id: '',
    code: kind[0] + String(i).padStart(3, '0'),
    name: '',
    category: kind === 'Bond type' ? 'Probate' : '',
    lead: 30,
    term: 1,
  }
}
export function referenceBonds(kind: Kind, bonds: Bond[]) {
  const groups = new Map<string, Bond[]>()
  for (const b of bonds) {
    const name = b[kindFields[kind]]
    if (!name) continue
    const match = referenceKey(name)
    if (!groups.has(match)) groups.set(match, [])
    groups.get(match)!.push(b)
  }
  return (r: Reference) => groups.get(referenceKey(r.name)) || []
}
export function locationText(r: Reference, mail = false) {
  const [street, city, state, zip] = mail
    ? [r.mailAddress, r.mailCity, r.mailState, r.mailZip]
    : [[r.address, r.address2].filter(Boolean).join(', '), r.city, r.state, r.zip]
  return [street, city, [state, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')
}
export function matchesReference(r: Reference, query: string) {
  const term = referenceKey(query)
  if (!term) return true
  const digits = term.replace(/\D/g, '')
  if (
    digits &&
    /^[+\d ()\-.]+$/.test(term) &&
    [r.phone, r.fax].some((n) => n?.replace(/\D/g, '').includes(digits))
  )
    return true
  const fields = [
    r.code,
    r.name,
    r.category,
    r.courtType,
    r.branch,
    r.county,
    r.underwriter,
    r.phone,
    r.fax,
    r.email,
    locationText(r),
    locationText(r, true),
    r.principalLabel,
    ...(r.agencyCodes || []).flatMap((a) => [a.office, a.code]),
  ]
    .join(' ')
    .toLowerCase()
  return term.split(/\s+/).every((t) => fields.includes(t))
}
// UI hints come only from the current workspace. The server checks every dependency.
export function officeNameLock(data: Data, office: string, bonds: number) {
  if (bonds)
    return bonds.toLocaleString() + (bonds === 1 ? ' bond references' : ' bonds reference') + ' this office.'
  if (data.archivedBonds?.some((b) => b.office === office)) return 'An archived bond references this office.'
  const assigned = (s: Reference) => s.kind === 'Surety' && s.agencyCodes?.some((a) => a.office === office)
  if (data.references.some(assigned))
    return 'Remove the linked surety agency code before renaming this office.'
  if (data.archivedReferences?.some(assigned)) return 'An archived surety has an agency code for this office.'
  return ''
}
export function usedBy(data: Data, r: Reference) {
  if (r.kind === 'Court' && data.admin?.users.some((u) => u.profile?.courts.some((c) => c.courtId === r.id)))
    return 'an employee court assignment'
  if (r.kind === 'Surety' && data.admin?.users.some((u) => u.profile?.nonBSSuretyId === r.id))
    return 'an employee profile'
  if (r.kind === 'Bond type') {
    if (data.archivedBonds?.some((b) => sameName(b.type, r.name))) return 'an archived bond'
    const match = (row: { category: string; type: string }) =>
      !!row.type && sameName(row.type, r.name) && sameName(row.category, r.category)
    if (data.admin?.offices.some((o) => o.settings?.paymentRecommendations.some(match)))
      return 'an office payment recommendation'
    const linked = (s: Reference) =>
      s.kind === 'Surety' &&
      (s.rateCards?.some(match) || s.commissions?.some(match) || s.discounts?.some(match))
    if (data.references.some(linked)) return 'a surety rule'
    if (data.archivedReferences?.some(linked)) return 'a rule on an archived surety'
  }
  return ''
}
export function exampleRates(r: Reference): Reference {
  if (r.kind !== 'Surety' || r.rateCards?.length || r.commissions?.length || r.discounts?.length) return r
  const scope = { category: 'Probate', type: '' }
  return {
    ...r,
    commissions: [{ ...scope, percent: 70 }],
    rateCards: [
      {
        ...scope,
        state: '',
        minimumPremium: 100,
        tiers: [
          { min: 0, max: 99999, scoreMin: 0, scoreMax: 850, rate: 1.2 },
          { min: 100000, max: 9999999999, scoreMin: 0, scoreMax: 850, rate: 0.9 },
        ],
      },
    ],
    discounts: [
      {
        ...scope,
        tiers: [
          { years: 2, percent: 5 },
          { years: 3, percent: 10 },
        ],
      },
    ],
  }
}
export function principalLabel(data: Data, b: Bond) {
  if (!data.demo || data.staging || b.legacy) return 'Principal'
  return findBondType(data.references, b)?.principalLabel || 'Principal'
}
