import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateSurety } from '../src/suretyEstimate.ts'

const sample = {
  category: 'Probate',
  type: 'Trustee',
  amount: 50_000,
  score: null,
  terms: 1,
  termYears: 1,
  state: '',
}
const base = { category: 'Probate', type: '' }
const tier = { min: 0, max: 9_999_999_999, scoreMin: 0, scoreMax: 850, rate: 1.2 }
const card = { ...base, state: '', minimumPremium: 100, tiers: [tier] }
const rate = (rate, overrides = {}) => ({ ...card, ...overrides, tiers: [{ ...tier, rate }] })
const estimate = (settings = {}, inputs = {}) =>
  estimateSurety({ kind: 'Surety', rateCards: [card], ...settings }, { ...sample, ...inputs })

test('Sample premium uses a type and state match before narrower defaults, independent of input order', () => {
  const cards = [
    rate(1),
    rate(2, { state: 'CA' }),
    rate(3, { type: 'Trustee' }),
    rate(4, { type: 'Trustee', state: 'CA' }),
  ]
  for (const rateCards of [cards, cards.toReversed()]) {
    assert.equal(estimate({ rateCards }, { state: 'CA' }).quote.premium, 2000)
    assert.equal(estimate({ rateCards }, { state: 'NY' }).quote.premium, 1500)
    assert.equal(estimate({ rateCards }, { state: 'CA', type: 'Other' }).quote.premium, 1000)
    assert.equal(estimate({ rateCards }, { type: 'Other' }).quote.premium, 500)
    assert.equal(estimate({ rateCards }, { category: 'Civil' }).quote, null)
  }
})

test('typed bond names with different case or spaces retain specific pricing and commission', () => {
  const specific = { ...base, type: 'Trustee' }
  const settings = {
    rateCards: [rate(1), rate(3, specific), rate(4, { ...specific, state: 'CA' })],
    commissions: [{ ...specific, percent: 55 }],
    discounts: [{ ...specific, tiers: [{ years: 2, percent: 10 }] }],
  }
  for (const type of ['trustee', ' Trustee ', 'TRUSTEE']) {
    assert.equal(estimate(settings, { type }).quote.premium, 1500)
    const result = estimate(settings, { type, state: 'CA', terms: 2 })
    assert.equal(result.quote.premium, 3600)
    assert.equal(result.commission, 55)
    assert.equal(result.discount, 10)
  }
})

test('Sample tiers use inclusive dollar and score bands, without inferring a missing score', () => {
  const rateCards = [
    {
      ...card,
      tiers: [
        { ...tier, max: 99_999 },
        { ...tier, min: 100_000, scoreMax: 599, rate: 1.1 },
        { ...tier, min: 100_000, scoreMin: 600, rate: 0.9 },
      ],
    },
  ]
  assert.equal(estimate({ rateCards }, { amount: 99_999.99 }).quote.premium, 1200)
  assert.equal(estimate({ rateCards }, { amount: 100_000 }).quote, null)
  for (const score of [0, 599])
    assert.equal(estimate({ rateCards }, { amount: 100_000, score }).quote.premium, 1100)
  for (const score of [600, 850])
    assert.equal(estimate({ rateCards }, { amount: 100_000, score }).quote.premium, 900)
})

test('More specific rate gaps do not silently reuse default class pricing', () => {
  const rateCards = [card, { ...card, type: 'Trustee', tiers: [{ ...tier, min: 60_000 }] }]
  assert.match(estimate({ rateCards }).reason, /amount/)
  assert.equal(estimate({ rateCards }, { amount: 60_000 }).quote.premium, 720)
  assert.equal(estimate({ rateCards: [] }).quote, null)
  assert.equal(estimate({ inactive: true }).quote, null)
  assert.equal(estimate({ archive: {} }).quote, null)
})

test('Commission, term discount and the minimum use the appropriate company or type defaults', () => {
  const settings = {
    defaultCommission: 70,
    minimumPremium: 150,
    commissions: [
      { ...base, percent: 65 },
      { ...base, type: 'Trustee', percent: 0 },
    ],
    discounts: [
      { ...base, tiers: [{ years: 2, percent: 5 }] },
      { ...base, type: 'Trustee', tiers: [{ years: 2, percent: 10 }] },
    ],
  }
  const result = estimate(settings, { terms: 2, termYears: 2 })
  assert.equal(result.quote.years, 4)
  assert.equal(result.quote.premium, 2160)
  assert.equal(result.commission, 0)
  assert.equal(result.discount, 10)
  assert.equal(estimate(settings, { terms: 3 }).discount, 0)
  assert.equal(estimate(settings, { terms: 2, type: 'Other' }).discount, 5)
  assert.equal(estimate(settings, { type: 'Other' }).commission, 65)
  assert.equal(estimate({ defaultCommission: 70 }).commission, 70)
  assert.equal(estimate().commission, null)
  assert.equal(estimate(settings, { amount: 500, terms: 2 }).quote.premium, 150)
  assert.equal(estimate({ minimumPremium: 25 }, { amount: 500 }).quote.premium, 100)
})

test('Demo rounding is half up at one cent after discounts, including a four-decimal rate', () => {
  const options = { rateCards: [rate(0.0001, { minimumPremium: 0 })] }
  assert.equal(estimate(options, { amount: 5_000 }).quote.premium, 0.01)
  assert.equal(estimate(options, { amount: 4_999.99 }).quote.premium, 0)
  assert.equal(estimate(options, { amount: 9_999_999_999 }).quote.premium, 10_000)
  assert.equal(
    estimate({ rateCards: [rate(100)] }, { amount: 9_999_999_999, termYears: 100, terms: 100 }).quote,
    null,
  )
})

test('Invalid demo inputs return a reason rather than an estimate', () => {
  for (const bad of [
    { amount: 0 },
    { amount: 0.005 },
    { amount: Infinity },
    { amount: 1e10 },
    { score: NaN },
    { score: -1 },
    { score: 851 },
    { score: 710.2 },
    { terms: 0 },
    { terms: 101 },
    { termYears: -1 },
    { terms: 2.5 },
  ]) {
    const result = estimate({}, bad)
    assert.equal(result.quote, null)
    assert.ok(result.reason)
  }
})
