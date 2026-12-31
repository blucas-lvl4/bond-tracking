import type { Audit, Bond, Data, Invoice, TermSnapshot } from './types'

type Term = Pick<TermSnapshot, 'effective' | 'anniversary'>

const formatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})
const display = (iso: string) => formatter.format(new Date(iso + 'T12:00:00'))

// Missing boundaries are intentionally left open. Issue date, invoice due date
// and today's bond fields are not evidence of an earlier effective term.
export function effectiveTerm(term?: Term) {
  if (term?.effective && term.anniversary) return display(term.effective) + ' – ' + display(term.anniversary)
  if (term?.effective) return 'Starts ' + display(term.effective) + ' · End unknown'
  if (term?.anniversary) return 'Start unknown · Ends ' + display(term.anniversary)
  return 'Not recorded'
}

type TimelineEvent = Omit<TermSnapshot, 'premium'> & {
  premium?: number
  invoice?: Invoice
}

export function termTimeline(bond: Bond, renewals: Data['renewals'], invoices: Invoice[], events: Audit[]) {
  const drafts = new Map(
    invoices.filter((i) => i.bondId === bond.id && i.termSnapshot).map((i) => [i.termSnapshot!.id, i]),
  )
  const timeline: TimelineEvent[] = []
  for (const event of events) {
    if (
      event.source !== 'server' ||
      event.entity !== 'bond' ||
      event.entityId !== bond.id ||
      event.bondId !== bond.id ||
      event.action !== 'Recorded issue term'
    )
      continue
    const term = event.changes.termSnapshot?.[1] as TermSnapshot | undefined
    if (term?.kind === 'Issue') timeline.push({ ...term, invoice: drafts.get(term.id) })
  }
  if (!timeline.length && bond.issued) {
    timeline.push({
      id: 'original-' + bond.id,
      kind: 'Issue',
      date: bond.issued,
      effective: '',
      anniversary: '',
    })
  }
  for (const r of renewals) {
    if (r.bondId !== bond.id) continue
    const term = r.termSnapshot
    timeline.push(
      term
        ? { ...term, invoice: drafts.get(term.id) }
        : {
            id: r.id,
            kind: 'Renewal',
            date: r.date,
            premium: r.premium,
            effective: '',
            anniversary: r.anniversary,
          },
    )
  }
  return timeline.sort((a, b) => b.date.localeCompare(a.date) || b.anniversary.localeCompare(a.anniversary))
}
