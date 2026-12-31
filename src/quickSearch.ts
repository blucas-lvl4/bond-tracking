import type { Bond } from './types'
import type { Filters } from './demoSearch'

// Store the criteria, never a list of matching IDs. Each workspace refresh
// supplies a new keyword index and may also change the visible records.
export function bondQuery(criteria: Filters, keywords: ReadonlyMap<string, string>) {
  const query = criteria.query?.trim().toLowerCase() || ''
  const words = query.split(/\s+/).filter(Boolean)
  const number = criteria.number?.trim().toLowerCase()
  const caseNumber = criteria.caseNumber?.trim().toLowerCase()
  function matches(b: Bond) {
    if (!words.length) return true
    const text = keywords.get(b.id)
    return !!text && words.every((w) => text.includes(w))
  }

  function priority(b: Bond) {
    if (b.number && (query || number)) {
      const id = b.number.trim().toLowerCase()
      if (id === query || id === number) return 2
    }
    if (b.caseNumber && (query || caseNumber)) {
      const id = b.caseNumber.trim().toLowerCase()
      if (id === query || id === caseNumber) return 1
    }
    return 0
  }
  function compare(a: Bond, b: Bond) {
    return priority(b) - priority(a) || b.updatedAt.localeCompare(a.updatedAt)
  }
  return { matches, compare }
}

export function quickResults(
  bonds: Bond[],
  criteria: Filters,
  keywords: ReadonlyMap<string, string>,
  details: (bond: Bond) => boolean,
) {
  const query = bondQuery(criteria, keywords)
  return bonds
    .filter(
      (b) =>
        (!criteria.office || criteria.office === b.office) &&
        (!criteria.status || criteria.status === b.status) &&
        (!criteria.category || criteria.category === b.category) &&
        query.matches(b) &&
        details(b),
    )
    .sort(query.compare)
}
