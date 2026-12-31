import type { Entry } from './types'

export function entryLabel(entry: Entry) {
  if (entry.reversalOf) return 'Receipt reversal'
  if (entry.reversedBy) return 'Reversed receipt'
  if (entry.wheel) return 'E-Wheel adjustment'
  if (entry.refund) return 'Refund check'
  return entry.kind
}
