import { useState } from 'react'
import { Calculator } from 'lucide-react'
import { can } from './common'
import { classes, type Bond, type Context, type Reference } from './types'
import { estimateSurety } from './suretyEstimate.ts'
import { findBondType, sameName } from './maintenanceData'
import './surety-estimate.css'

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const money = (n: number) => dollars.format(n)
const scoreFor = (text?: string) => (!text?.trim() ? null : /^\d{1,3}$/.test(text) ? Number(text) : NaN)

export function SuretyEstimate({
  ctx,
  surety,
  bond,
  apply,
}: {
  ctx: Context
  surety: Reference
  bond?: Bond
  apply?: (next: Bond) => void
}) {
  const { data, log } = ctx
  const first = surety.rateCards?.[0]
  const types = (category: string) =>
    data.references.filter((r) => r.kind === 'Bond type' && r.category === category && !r.inactive)
  const initial = first?.category || classes[0]
  const [sampleClass, chooseClass] = useState(initial)
  const [sampleType, chooseType] = useState(first?.type || types(initial)[0]?.name || '')
  const band = first?.tiers.find((t) => t.max > 0)
  const [sampleAmount, amount] = useState(
    String(Math.max(band?.min ?? 1, Math.min(50000, band?.max ?? 50000))),
  )
  const [sampleTerms, terms] = useState('1')
  const [sampleScore, score] = useState(
    band && (band.scoreMin > 0 || band.scoreMax < 850)
      ? String(Math.floor((band.scoreMin + band.scoreMax) / 2))
      : '',
  )
  const [state, chooseState] = useState(bond ? '' : first?.state || '')
  const [applied, mark] = useState('')
  if (
    !data.demo ||
    data.staging ||
    (!can(data, 'bonds.share') && (bond || !can(data, 'maintenance.sureties')))
  )
    return null
  const category = bond?.category ?? sampleClass
  const inputType = bond?.type ?? sampleType
  const spec = findBondType(data.references, { category, type: inputType })
  const type = spec?.name ?? inputType.trim()
  const states = [
    ...new Set(
      surety.rateCards
        ?.filter((c) => c.category === category && (!c.type || sameName(c.type, type)) && c.state)
        .map((c) => c.state),
    ),
  ].sort()
  const values = {
    category,
    type,
    state: states.includes(state) ? state : '',
    amount: bond?.amount ?? (/^\d+(?:\.\d{0,2})?$/.test(sampleAmount) ? Number(sampleAmount) : NaN),
    score: bond
      ? bond.flags.includes('No credit')
        ? null
        : scoreFor(bond.creditScore)
      : scoreFor(sampleScore),
    terms: bond ? (bond.terms ?? 1) : /^\d{1,3}$/.test(sampleTerms) ? Number(sampleTerms) : NaN,
    termYears: spec?.term ?? 1,
  }
  const { quote, reason, commission, discount } = estimateSurety(surety, values)
  const signature = JSON.stringify([values, quote?.premium, commission, discount])
  const savedToDraft =
    signature === applied &&
    bond?.premium === quote?.premium &&
    (bond?.discount || 0) === discount &&
    (commission == null || bond?.suretyPercent === commission)
  const note = () =>
    void log(
      'Previewed surety estimate',
      surety.id + ' · ' + category + ' · ' + (quote ? 'Matched tier' : 'No estimate'),
      bond?.id,
    )
  if (!surety.rateCards?.length)
    return <p className="bs-info">Add a rate card to this surety to preview a sample premium.</p>
  return (
    <div
      className="se-panel"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
      }}
    >
      <div className="se-heading">
        <Calculator size={17} />
        <strong>{surety.name || 'Sample surety'}</strong>
        <span className="badge">Demo estimate</span>
      </div>
      {bond ? (
        <p className="muted">
          {[
            category,
            type,
            money(values.amount),
            values.terms + (values.terms === 1 ? ' term' : ' terms'),
            values.score == null ? 'No score' : 'Score ' + values.score,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      ) : null}
      <div className="se-fields" onBlur={note}>
        {!bond && (
          <>
            <label className="field">
              Bond class
              <select
                value={category}
                onChange={(e) => {
                  const c = e.target.value
                  chooseClass(c)
                  chooseType(types(c)[0]?.name || '')
                  chooseState('')
                }}
              >
                {classes.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Bond type
              <select
                value={type}
                onChange={(e) => {
                  chooseType(e.target.value)
                  chooseState('')
                }}
              >
                <option value="">Class default</option>
                {types(category).map((r) => (
                  <option key={r.id}>{r.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Bond amount ($)
              <input
                inputMode="decimal"
                maxLength={14}
                value={sampleAmount}
                onChange={(e) => amount(e.target.value)}
              />
            </label>
            <label className="field">
              Number of terms
              <input
                inputMode="numeric"
                maxLength={3}
                value={sampleTerms}
                onChange={(e) => terms(e.target.value)}
              />
            </label>
            <label className="field">
              Sample credit score
              <input
                inputMode="numeric"
                maxLength={3}
                placeholder="Optional, 0–850"
                value={sampleScore}
                onChange={(e) => score(e.target.value)}
              />
            </label>
          </>
        )}
        {(!!states.length || !bond) && (
          <label className="field">
            Rate card state
            <select value={values.state} onChange={(e) => chooseState(e.target.value)}>
              <option value="">All-state rules only</option>
              {states.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="se-output" role="status">
        {quote ? (
          <>
            <div className="se-total">
              <strong>{money(quote.premium)}</strong>Estimated premium
            </div>
            <p>
              {[category, quote.card.type || 'All types', quote.card.state || 'All states'].join(' · ')} ·{' '}
              {quote.tier.rate}% per year
            </p>
            <p>
              Amount band {money(quote.tier.min)} – {money(quote.tier.max)} · Scores {quote.tier.scoreMin}–
              {quote.tier.scoreMax}
            </p>
            <p>
              {quote.years} {quote.years === 1 ? 'year' : 'years'} · {discount}% discount ·{' '}
              {money(quote.minimum)} minimum
            </p>
            {quote.discounted < quote.minimum && (
              <p>The minimum replaces the calculated {money(quote.discounted)} premium.</p>
            )}
          </>
        ) : (
          <p>{reason}</p>
        )}
        {commission != null && <p>Surety share · {commission}%</p>}
      </div>
      <small>
        Sample method uses whole dollars to select a tier and applies its annual rate to the full amount. Each
        term spans {values.termYears || 1} {(values.termYears || 1) === 1 ? 'year' : 'years'}. The term count
        selects the discount, then the higher company or card minimum applies. Type-specific rules take
        priority over state-only rules.
      </small>
      {bond && apply && quote && (
        <div className="se-bottom">
          <button
            type="button"
            className="btn small"
            disabled={savedToDraft || !type.trim()}
            onClick={() => {
              apply({
                ...bond,
                premium: quote.premium,
                discount,
                suretyPercent: commission ?? bond.suretyPercent,
              })
              mark(signature)
              void log(
                'Applied surety estimate to draft',
                [
                  surety.id,
                  category,
                  type,
                  values.state || 'All states',
                  quote.tier.rate + '%',
                  money(quote.premium),
                ].join(' · '),
                bond.id,
              )
            }}
          >
            {savedToDraft ? 'Applied to draft' : 'Apply estimate'}
          </button>
          <small>
            {savedToDraft
              ? 'Save the bond to keep these changes.'
              : 'Replaces the draft premium and discount' +
                (commission == null ? '' : ', plus the surety share') +
                '.'}
          </small>
        </div>
      )}
    </div>
  )
}
