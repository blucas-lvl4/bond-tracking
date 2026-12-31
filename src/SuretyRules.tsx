import { useState, type FormEvent } from 'react'
import { ChevronDown, Pencil, Plus, Trash2, X } from 'lucide-react'
import { officeNames } from './common'
import { Choices, Close, discard, Empty, Layer, useUnsaved } from './RecordUi'
import {
  classes,
  type AgencyCode,
  type Context,
  type DiscountTier,
  type MultiYearDiscount,
  type RateCard,
  type RateTier,
  type Reference,
  type SuretyCommission,
} from './types'
import './surety-rules.css'

const labels = {
  commissions: ['Commission details', 'commission'],
  rateCards: ['Surety rate cards', 'rate card'],
  agencyCodes: ['Agency codes', 'agency code'],
  discounts: ['Multi-year discounts', 'discount'],
} as const
type Section = keyof typeof labels
type Rule = AgencyCode | SuretyCommission | RateCard | MultiYearDiscount
type Props = {
  ctx: Context
  record: Reference
  section: Section
  change?: (next: Reference) => void
}
const states =
  'AK AL AR AZ CA CO CT DC DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VA VT WA WI WV WY'.split(
    ' ',
  )
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const amountLimit = 9999999999
const newRate = (): RateTier => ({ min: 0, max: amountLimit, scoreMin: 0, scoreMax: 850, rate: NaN })
const newDiscount = (years = 2): DiscountTier => ({ years, percent: NaN })

function newRule(section: Section, category: string): Rule {
  const scope = { category, type: '' }
  switch (section) {
    case 'commissions':
      return { ...scope, percent: NaN }
    case 'rateCards':
      return { ...scope, state: '', minimumPremium: NaN, tiers: [newRate()] }
    case 'discounts':
      return { ...scope, tiers: [newDiscount()] }
    case 'agencyCodes':
      return { office: '', code: '' }
  }
}

function scopeOf(r: Rule) {
  if ('office' in r) return r.office
  return [r.category, r.type || 'All types', 'state' in r ? r.state || 'All states' : '']
    .filter(Boolean)
    .join(' · ')
}

function sameKey(a: Rule, b: Rule) {
  if ('office' in a) return 'office' in b && a.office === b.office
  if ('office' in b || a.category !== b.category || a.type !== b.type) return false
  return !('state' in a) || ('state' in b && a.state === b.state)
}

function validation(rule: Rule, rows: Rule[], index: number) {
  if (rows.some((r, i) => i !== index && sameKey(rule, r)))
    return 'office' in rule
      ? 'This office already has an agency code. Edit its code instead.'
      : 'This combination already has a rule. Edit the existing rule or choose a different scope.'
  if ('code' in rule && rule.code && !rule.code.trim()) return 'Enter an agency code.'
  if (!('tiers' in rule)) return ''
  if ('state' in rule) {
    for (const [i, t] of rule.tiers.entries()) {
      if (t.max < t.min || t.scoreMax < t.scoreMin)
        return 'Tier ' + (i + 1) + ' has a maximum below its minimum.'
      const k = rule.tiers.findIndex(
        (other, j) =>
          j < i &&
          t.min <= other.max &&
          other.min <= t.max &&
          t.scoreMin <= other.scoreMax &&
          other.scoreMin <= t.scoreMax,
      )
      if (k >= 0)
        return 'Tiers ' + (k + 1) + ' and ' + (i + 1) + ' overlap in both amount and score. Adjust one range.'
    }
  } else {
    const years = new Set<number>()
    for (const t of rule.tiers) {
      if (years.has(t.years)) return 'Enter only one discount for each number of terms.'
      years.add(t.years)
    }
  }
  return ''
}

function Summary({ rule, opened }: { rule: Rule; opened?: () => void }) {
  if ('code' in rule) return <strong>{rule.code}</strong>
  if ('percent' in rule) return <strong>{rule.percent}% commission</strong>
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) opened?.()
      }}
    >
      <summary>
        <ChevronDown size={15} />
        {rule.tiers.length} {rule.tiers.length === 1 ? 'tier' : 'tiers'}
        {'state' in rule && ' · ' + usd.format(rule.minimumPremium) + ' minimum'}
      </summary>
      <div className="sr-summary">
        {'state' in rule
          ? rule.tiers.map((tier, i) => (
              <div key={i}>
                <span>
                  ${tier.min.toLocaleString('en-US')} – ${tier.max.toLocaleString('en-US')} · Score{' '}
                  {tier.scoreMin}–{tier.scoreMax}
                </span>
                <b>{tier.rate}%</b>
              </div>
            ))
          : rule.tiers.map((tier, i) => (
              <div key={i}>
                <span>{tier.years} terms</span>
                <b>{tier.percent}% off</b>
              </div>
            ))}
      </div>
    </details>
  )
}

function NumberField({
  label,
  value,
  onChange,
  max,
  min = 0,
  step = 1,
}: {
  label: string
  value: number
  max: number
  min?: number
  step?: number
  onChange: (value: number) => void
}) {
  return (
    <label className="field">
      {label}
      <input
        required
        type="number"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : ''}
        inputMode={step === 1 ? 'numeric' : 'decimal'}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
    </label>
  )
}

function TierFields({ rule, update }: { rule: RateCard | MultiYearDiscount; update: (rule: Rule) => void }) {
  function add() {
    if ('state' in rule) {
      const last = rule.tiers.at(-1)
      const tier = newRate()
      if (last && last.max < amountLimit) tier.min = last.max + 1
      else if (last && last.scoreMax < 850) tier.scoreMin = last.scoreMax + 1
      update({ ...rule, tiers: [...rule.tiers, tier] })
    } else {
      const used = new Set(rule.tiers.map((t) => t.years))
      let years = 2
      while (used.has(years)) years++
      update({ ...rule, tiers: [...rule.tiers, newDiscount(years)] })
    }
  }
  function remove(i: number) {
    const next = structuredClone(rule)
    next.tiers.splice(i, 1)
    update(next)
  }
  return (
    <section className="sr-tiers">
      <h3>{'state' in rule ? 'Rate tiers' : 'Discount tiers'}</h3>
      <p className="muted">
        {'state' in rule
          ? 'Use whole dollars and scores from 0 to 850. Both ends of each range are included.'
          : 'The sample estimator matches the number of bond terms. Enter a value from 2 to 100.'}
      </p>
      {rule.tiers.map((t, i) => (
        <fieldset key={i}>
          <legend>Tier {i + 1}</legend>
          <div className="sr-pair">
            {'rate' in t && 'state' in rule
              ? (
                  [
                    ['min', 'Minimum amount ($)', amountLimit],
                    ['max', 'Maximum amount ($)', amountLimit],
                    ['scoreMin', 'Minimum score', 850],
                    ['scoreMax', 'Maximum score', 850],
                    ['rate', 'Annual rate (%)', 100],
                  ] as const
                ).map(([key, label, limit]) => (
                  <NumberField
                    key={key}
                    label={label}
                    value={t[key]}
                    max={limit}
                    step={key === 'rate' ? 0.0001 : 1}
                    onChange={(number) =>
                      update({
                        ...rule,
                        tiers: rule.tiers.map((tier, j) => (i === j ? { ...tier, [key]: number } : tier)),
                      })
                    }
                  />
                ))
              : !('rate' in t) &&
                !('state' in rule) && (
                  <>
                    <NumberField
                      label="Number of terms"
                      value={t.years}
                      min={2}
                      max={100}
                      onChange={(years) =>
                        update({
                          ...rule,
                          tiers: rule.tiers.map((tier, j) => (i === j ? { ...tier, years } : tier)),
                        })
                      }
                    />
                    <NumberField
                      label="Discount (%)"
                      value={t.percent}
                      max={100}
                      step={0.01}
                      onChange={(percent) =>
                        update({
                          ...rule,
                          tiers: rule.tiers.map((tier, j) => (i === j ? { ...tier, percent } : tier)),
                        })
                      }
                    />
                  </>
                )}
            {rule.tiers.length > 1 && (
              <button
                type="button"
                className="bs-link sr-delete"
                aria-label={'Remove tier ' + (i + 1)}
                onClick={() => remove(i)}
              >
                <X size={15} />
                Remove tier
              </button>
            )}
          </div>
        </fieldset>
      ))}
      <button type="button" className="btn small" onClick={add} disabled={rule.tiers.length >= 50}>
        <Plus size={15} />
        Add tier
      </button>
    </section>
  )
}

type Draft = { index: number; rule: Rule; remove?: boolean }
function Editor({
  draft,
  rows,
  section,
  ctx,
  record,
  close,
  apply,
}: Props & {
  draft: Draft
  rows: Rule[]
  close: () => void
  apply: (rule: Rule) => void
}) {
  const { rule: original, index, remove } = draft
  const [rule, update] = useState(original)
  const dirty = JSON.stringify(original) !== JSON.stringify(rule)
  useUnsaved(dirty)
  function cancel() {
    if (!dirty || discard()) close()
  }
  const title = (remove ? 'Remove ' : index < 0 ? 'Add ' : 'Edit ') + labels[section][1]
  const error = remove ? '' : validation(rule, rows, index)
  const types =
    'category' in rule
      ? ctx.data.references
          .filter((r) => r.kind === 'Bond type' && !r.inactive && r.category === rule.category)
          .map((r) => r.name)
          .sort()
      : []
  const existingType =
    'category' in rule &&
    'category' in original &&
    original.category === rule.category &&
    (!('state' in rule) || ('state' in original && original.state === rule.state))
      ? original.type
      : ''
  function submit(e: FormEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (error || (!remove && !dirty)) return
    apply('code' in rule ? { ...rule, code: rule.code.trim() } : rule)
  }
  return (
    <Layer label={title} close={cancel}>
      <form className="bs-form sr-form" onSubmit={submit} autoComplete="off">
        <div className="bs-top">
          <div>
            <h2>{title}</h2>
            <span className="muted">{record.name || 'New surety'}</span>
          </div>
          <Close onClick={cancel} />
        </div>
        <div className="bs-pad">
          {remove ? (
            <div className="sr-removal">
              <strong>{scopeOf(rule)}</strong>
              <Summary rule={rule} />
              <p className="muted">Choose Save surety to confirm the removal after reviewing your changes.</p>
            </div>
          ) : 'office' in rule ? (
            <div className="bs-grid">
              <label className="field">
                Office
                <select
                  required
                  value={rule.office}
                  onChange={(e) => update({ ...rule, office: e.target.value })}
                >
                  <option value="">Select office</option>
                  <Choices
                    values={officeNames(ctx.data, true)}
                    current={'office' in original ? original.office : ''}
                  />
                </select>
              </label>
              <label className="field">
                Agency code
                <input
                  required
                  maxLength={80}
                  value={rule.code}
                  onChange={(e) => update({ ...rule, code: e.target.value })}
                />
              </label>
            </div>
          ) : (
            <>
              <div className="bs-grid">
                <label className="field">
                  Bond class
                  <select
                    required
                    value={rule.category}
                    onChange={(e) => update({ ...rule, category: e.target.value, type: '' })}
                  >
                    <option value="">Select class</option>
                    <Choices values={classes} />
                  </select>
                </label>
                <label className="field">
                  Bond type
                  <select
                    disabled={!rule.category}
                    value={rule.type}
                    onChange={(e) => update({ ...rule, type: e.target.value })}
                  >
                    <option value="">All types</option>
                    <Choices values={types} current={existingType} />
                  </select>
                </label>
                {'percent' in rule && (
                  <NumberField
                    label="Commission (%)"
                    max={100}
                    step={0.01}
                    value={rule.percent}
                    onChange={(percent) => update({ ...rule, percent })}
                  />
                )}
                {'state' in rule && (
                  <>
                    <label className="field">
                      State
                      <select
                        value={rule.state}
                        onChange={(e) =>
                          update({
                            ...rule,
                            state: e.target.value,
                            type: types.includes(rule.type) ? rule.type : '',
                          })
                        }
                      >
                        <option value="">All states</option>
                        <Choices values={states} current={rule.state} />
                      </select>
                    </label>
                    <NumberField
                      label="Minimum premium ($)"
                      max={amountLimit}
                      step={0.01}
                      value={rule.minimumPremium}
                      onChange={(minimumPremium) => update({ ...rule, minimumPremium })}
                    />
                  </>
                )}
              </div>
              {'tiers' in rule && <TierFields rule={rule} update={update} />}
            </>
          )}
        </div>
        <div className="bs-foot">
          {error && (
            <p className="bs-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn" onClick={cancel}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={!!error || (!remove && !dirty)}
            className={remove ? 'btn sr-delete' : 'btn primary'}
          >
            {index >= 0 && !remove ? 'Apply changes' : title}
          </button>
        </div>
      </form>
    </Layer>
  )
}

export function SuretyRules(props: Props) {
  return <RuleList key={props.section} {...props} />
}

function RuleList({ ctx, section, record, change }: Props) {
  const [draft, edit] = useState<Draft>()
  const [category, choose] = useState('')
  const [query, find] = useState('')
  const [state, region] = useState('')
  const [title, label] = labels[section]
  const rows: Rule[] = record[section] || []
  const agency = section === 'agencyCodes'
  const term = query.trim().toLowerCase()
  const filtered = rows
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => {
      if (category && (!('category' in rule) || rule.category !== category)) return false
      if (state && (!('state' in rule) || rule.state !== state)) return false
      return !term || [scopeOf(rule), 'code' in rule ? rule.code : ''].join(' ').toLowerCase().includes(term)
    })
  const audit = (action: string) => void ctx.log(action + ' ' + label, record.id || 'New surety')
  function open(d: Draft) {
    edit(d)
    audit(d.remove ? 'Reviewed removal of' : d.index < 0 ? 'Started' : 'Opened')
  }
  function reset() {
    choose('')
    find('')
    region('')
  }
  function apply(rule: Rule) {
    if (!draft || !change) return
    const next = rows.slice()
    if (draft.remove) next.splice(draft.index, 1)
    else if (draft.index === -1) next.push(rule)
    else next[draft.index] = rule
    change({ ...record, [section]: next })
    audit(draft.remove ? 'Removed from draft' : draft.index < 0 ? 'Added draft' : 'Edited draft')
    edit(undefined)
    if (!draft.remove) reset()
  }
  return (
    <section className="sr-list" aria-label={title}>
      <div className="sr-heading">
        <h3>{title}</h3>
        {change && (
          <button
            type="button"
            className="btn small"
            disabled={rows.length >= 100}
            onClick={() => open({ index: -1, rule: newRule(section, category) })}
          >
            <Plus size={16} />
            Add {label}
          </button>
        )}
      </div>
      {change && (
        <p className="muted">
          Review your changes, then choose <strong>Save surety</strong> to keep them.
        </p>
      )}
      {rows.length > 0 && (
        <>
          <div className="sr-filters">
            <label className="field">
              {agency ? 'Office or agency code' : 'Bond type'}
              <input
                type="search"
                value={query}
                placeholder={agency ? 'Find an office or code' : 'Search types'}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault()
                }}
                onChange={(e) => find(e.target.value)}
                onBlur={() => {
                  if (term) audit('Searched')
                }}
              />
            </label>
            {!agency && (
              <label className="field">
                Bond class
                <select
                  value={category}
                  onChange={(e) => {
                    choose(e.target.value)
                    audit('Filtered by class for')
                  }}
                >
                  <option value="">All classes</option>
                  <Choices values={classes} />
                </select>
              </label>
            )}
            {section === 'rateCards' && (
              <label className="field">
                State
                <select
                  value={state}
                  onChange={(e) => {
                    region(e.target.value)
                    audit('Filtered by state for')
                  }}
                >
                  <option value="">All states</option>
                  <Choices values={states} />
                </select>
              </label>
            )}
          </div>
          <div className="sr-count">
            <span aria-live="polite">
              {filtered.length} of {rows.length} {label}
              {rows.length === 1 ? '' : 's'}
            </span>
            {(term || category || state) && (
              <button
                type="button"
                className="bs-link"
                onClick={() => {
                  reset()
                  audit('Reset filters for')
                }}
              >
                Reset filters
              </button>
            )}
          </div>
        </>
      )}
      {!filtered.length && (
        <Empty>{rows.length ? 'No matching rules.' : 'No ' + label + 's configured.'}</Empty>
      )}
      {filtered.map(({ rule, index }) => (
        <div className="sr-rule" key={index + '-' + scopeOf(rule)}>
          <div>
            <h4>{scopeOf(rule)}</h4>
            <Summary rule={rule} opened={() => audit('Viewed tiers for')} />
          </div>
          {change && (
            <div className="sr-actions">
              <button
                type="button"
                className="icon-btn"
                aria-label={'Edit ' + label + ' for ' + scopeOf(rule)}
                title={'Edit ' + label}
                onClick={() => open({ rule, index })}
              >
                <Pencil />
              </button>
              <button
                type="button"
                className="icon-btn sr-delete"
                aria-label={'Remove ' + label + ' for ' + scopeOf(rule)}
                title={'Remove ' + label}
                onClick={() => open({ rule, index, remove: true })}
              >
                <Trash2 />
              </button>
            </div>
          )}
        </div>
      ))}
      {change && draft && (
        <Editor
          draft={draft}
          rows={rows}
          ctx={ctx}
          section={section}
          record={record}
          apply={apply}
          close={() => {
            audit('Cancelled')
            edit(undefined)
          }}
        />
      )}
    </section>
  )
}
