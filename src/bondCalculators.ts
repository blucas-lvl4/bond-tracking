import type { Reference } from './types'
import { estimateSurety, type EstimateInputs } from './suretyEstimate.ts'
import { exampleRates, sameName } from './maintenanceData.ts'

export const modes = ['Reduction', 'Cancellation', 'Additional'] as const
export type Change = (typeof modes)[number]
export type AdjustmentInputs = {
  mode: Change
  start: string
  change: string
  years: string
  original: string
  replacement: string
  paid: string
}

export function parseDollars(text: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(text.trim())) return NaN
  const n = Number(text)
  return n <= 9_999_999_999 ? n : NaN
}
const day = 86_400_000
function dayNumber(text: string) {
  const value = Date.parse(text + 'T00:00:00Z')
  return /^\d{4}-\d{2}-\d{2}$/.test(text) &&
    Number.isFinite(value) &&
    new Date(value).toISOString().slice(0, 10) === text
    ? value / day
    : NaN
}

// The change takes effect at the start of the selected date. Work in UTC calendar
// days, then round the blended full-term charge once to avoid rounding both parts.
export function prorate(input: AdjustmentInputs) {
  const fail = (error: string) => ({ error, result: null })
  const { mode, start, change } = input
  if (!modes.includes(mode)) return fail('Choose a proration type.')
  const from = dayNumber(start),
    at = dayNumber(change)
  if (!Number.isInteger(from) || !Number.isInteger(at)) return fail('Enter valid effective and change dates.')
  const years = Number(input.years)
  if (!/^\d+$/.test(input.years) || years < 1 || years > 100)
    return fail('Enter a whole term from 1 to 100 years.')
  const end = new Date(from * day)
  const month = end.getUTCMonth()
  end.setUTCFullYear(end.getUTCFullYear() + years)
  if (end.getUTCMonth() !== month) end.setUTCDate(0)
  if (end.getUTCFullYear() > 9999) return fail('Choose an earlier effective date.')
  const until = end.getTime() / day
  if (at < from || at > until)
    return fail('Choose a change date between the effective date and the term end.')
  const original = Math.round(parseDollars(input.original) * 100)
  const replacement = mode === 'Cancellation' ? 0 : Math.round(parseDollars(input.replacement) * 100)
  const paid = Math.round(parseDollars(input.paid) * 100)
  if (![original, replacement, paid].every(Number.isSafeInteger) || original <= 0)
    return fail('Use a positive initial premium and nonnegative dollar amounts with up to two decimals.')
  if (mode === 'Reduction' && replacement >= original)
    return fail('A reduction requires a lower new premium.')
  if (mode === 'Additional' && replacement <= original)
    return fail('An additional premium requires a higher new premium.')
  const days = until - from,
    elapsed = at - from,
    remaining = until - at
  const units = BigInt(original) * BigInt(elapsed) + BigInt(replacement) * BigInt(remaining)
  const revised = Number((units + BigInt(Math.floor(days / 2))) / BigInt(days))
  return {
    error: '',
    result: {
      end: end.toISOString().slice(0, 10),
      days,
      elapsed,
      remaining,
      premium: revised / 100,
      adjustment: (revised - original) / 100,
      balance: (revised - paid) / 100,
    },
  }
}

export const exampleSurety = exampleRates({
  id: 'demo-example',
  name: 'Example probate rates',
  category: '',
  kind: 'Surety',
  code: '',
  lead: 0,
  term: 1,
})
export function availableRates(refs: Reference[], category: string, type: string, showConfigured: boolean) {
  const list = showConfigured
    ? refs
        .filter(
          (r) =>
            r.kind === 'Surety' &&
            !r.archive &&
            !r.inactive &&
            r.rateCards?.some(
              (card) => card.category === category && (!card.type || sameName(card.type, type)),
            ),
        )
        .sort((a, b) => a.name.localeCompare(b.name))
    : []
  if (category === 'Probate') list.push(exampleSurety)
  return list
}
export function compareRates(list: Reference[], values: EstimateInputs) {
  return list.map((s) => ({ id: s.id, name: s.name, ...estimateSurety(s, values) }))
}
