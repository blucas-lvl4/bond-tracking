import type { Reference } from './types'
import { sameName } from './maintenanceData.ts'

export type EstimateInputs = {
  category: string
  type: string
  state: string
  amount: number
  score: number | null
  terms: number
  termYears: number
}

// Exact type wins over state-only, then the class default. Once a card is
// chosen, a gap in its tiers never silently falls back to a broader card.
function matching<T extends { category: string; type: string; state?: string }>(
  rules: T[] = [],
  choice: EstimateInputs,
) {
  let selected: T | undefined
  let priority = -1
  for (const rule of rules) {
    if (rule.category !== choice.category || (rule.type && !sameName(rule.type, choice.type))) continue
    if (rule.state && rule.state !== choice.state) continue
    const weight = (rule.type ? 2 : 0) + (rule.state ? 1 : 0)
    if (weight > priority) {
      selected = rule
      priority = weight
    }
  }
  return selected
}

// Cents × a percent with four decimal places can exceed safe integer
// precision on the larger amount bands. Round once after discount.
function premiumCents(amount: number, rate: number, years: number, discount: number) {
  const principal = BigInt(Math.round(amount * 100))
  const rateUnits = BigInt(Math.round(rate * 10_000))
  const remainder = BigInt(10_000 - Math.round(discount * 100))
  const scale = 1_000_000n * 10_000n
  const product = principal * rateUnits * BigInt(years) * remainder
  return Number((product + scale / 2n) / scale)
}

export function estimateSurety(surety: Reference, input: EstimateInputs) {
  const { amount, score, terms, termYears } = input
  const card = matching(surety.rateCards, input)
  const commission = matching(surety.commissions, input)?.percent ?? surety.defaultCommission ?? null
  const discount = matching(surety.discounts, input)?.tiers.find((t) => t.years === terms)?.percent ?? 0
  const reject = (reason: string) => ({ reason, quote: null, commission, discount })
  if (surety.inactive || surety.archive) return reject('Choose an active surety.')
  if (!Number.isInteger(terms) || terms < 1 || terms > 100) return reject('Use 1 to 100 whole terms.')
  if (!Number.isInteger(termYears) || termYears < 0 || termYears > 100)
    return reject('Check the bond type term.')
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 9_999_999_999 ||
    Math.round(amount * 100) / 100 !== amount
  )
    return reject('Use a positive bond amount up to $9,999,999,999 with up to two decimal places.')
  if (score !== null && (!Number.isInteger(score) || score < 0 || score > 850))
    return reject('Use a whole sample credit score from 0 to 850, or leave it blank.')
  if (!card) return reject('No rate card matches this class, type and state.')
  const bands = card.tiers.filter((t) => Math.floor(amount) >= t.min && Math.floor(amount) <= t.max)
  if (!bands.length) return reject('The selected rate card has no tier for this amount.')
  const tier = bands.find((t) =>
    score === null ? t.scoreMin === 0 && t.scoreMax === 850 : score >= t.scoreMin && score <= t.scoreMax,
  )
  if (!tier)
    return reject(
      score === null
        ? 'A sample credit score is required for this tier.'
        : 'No tier covers this amount and score.',
    )
  const years = (termYears || 1) * terms
  const minimum = Math.max(card.minimumPremium, surety.minimumPremium ?? 0)
  const cents = premiumCents(amount, tier.rate, years, discount)
  if (!Number.isSafeInteger(cents) || cents >= 1e15) return reject('The premium exceeds the demo limit.')
  return {
    reason: '',
    commission,
    discount,
    quote: { card, tier, years, minimum, discounted: cents / 100, premium: Math.max(cents / 100, minimum) },
  }
}
