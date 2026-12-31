import { useEffect, useState, type ReactNode } from 'react'
import { ArrowUpRight, Calculator, CalendarRange, Clock3, RotateCcw } from 'lucide-react'
import { Layer, Close } from './RecordUi'
import { classes } from './types'
import { request, date, iso, can, money } from './common'
import type { DeskProps } from './DeskTools'
import { deskNames } from './DeskTools'
import { findBondType, sameName } from './maintenanceData.ts'
import {
  availableRates,
  compareRates,
  exampleSurety,
  modes,
  parseDollars,
  prorate,
  type AdjustmentInputs,
} from './bondCalculators.ts'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const dollars = (n: number) => usd.format(n)

type View = { bondId: string; at: string }
function RecentBonds({ ctx, close, index }: DeskProps) {
  const [rows, set] = useState<View[]>()
  const [error, fail] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    set(undefined)
    fail(false)
    request<View[]>('recent?viewed=1&office=' + encodeURIComponent(ctx.office))
      .then((v) => {
        if (active) set(v)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [ctx.office, ctx.data, attempt])
  const visible = rows?.flatMap((row) => {
    const b = index?.bonds.get(row.bondId)
    return b && !b.legacy && (!ctx.office || ctx.office === b.office) ? [{ b, at: row.at }] : []
  })
  return (
    <div className="bs-pad">
      <p className="muted">
        The last 20 distinct bonds opened with this login and profile. People using the same login share this
        list.
      </p>
      {error ? (
        <p role="alert">
          Could not load recent bonds.{' '}
          <button className="bs-link" onClick={() => retry(attempt + 1)}>
            Try again
          </button>
        </p>
      ) : !visible ? (
        <p role="status">Loading recent bonds…</p>
      ) : !visible.length ? (
        <p className="empty">Open a bond in this office to see it here.</p>
      ) : (
        <div className="desk-history">
          {visible.map(({ b, at }) => (
            <button
              key={b.id}
              onClick={() => {
                void ctx.log('Reopened recently viewed bond', b.number || b.caseNumber, b.id)
                close()
                ctx.openBond(b.id)
              }}
            >
              <span>
                <b>{b.number || 'Unassigned'}</b>
                <small>
                  Case {b.caseNumber || '—'} · {b.office}
                </small>
              </span>
              <span className="badge" data-status={b.status}>
                {b.status}
              </span>
              <span>{money(b.amount)}</span>
              <ArrowUpRight size={16} />
              <small>
                {b.type} · {index?.parties.get(b.principal)?.name || 'No principal'} →{' '}
                {index?.parties.get(b.obligee)?.name || 'No obligee'}
              </small>
              <time dateTime={at}>{new Date(at).toLocaleString()}</time>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  kind = 'money',
  optional = false,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  kind?: 'date' | 'money' | 'integer'
  optional?: boolean
}) {
  return (
    <label className="field">
      {label}
      <input
        required={!optional}
        type={kind === 'date' ? 'date' : 'text'}
        placeholder={kind === 'money' ? '0.00' : optional ? 'Optional' : ''}
        inputMode={kind === 'money' ? 'decimal' : kind === 'integer' ? 'numeric' : undefined}
        maxLength={kind === 'integer' ? 3 : 14}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}
function Picker({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: string[]
  onChange: (v: string) => void
}) {
  return (
    <label className="field">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
    </label>
  )
}
function Controls({ title, clear, children }: { title: string; clear: () => void; children?: ReactNode }) {
  return (
    <div className="bs-foot desk-ctrl">
      {children}
      <button type="button" className="btn" onClick={clear}>
        <RotateCcw size={15} />
        Clear
      </button>
      <button type="submit" className="btn primary">
        {title}
      </button>
    </div>
  )
}
function Proration({ ctx, bond }: DeskProps) {
  const blank: AdjustmentInputs = {
    mode: 'Reduction',
    start: '',
    change: '',
    years: '1',
    original: '',
    replacement: '',
    paid: '',
  }
  const snapshot =
    bond &&
    ctx.data.renewals.find(
      (r) => r.bondId === bond.id && r.anniversary === bond.anniversary && r.termSnapshot,
    )?.termSnapshot
  const preset = bond
    ? {
        ...blank,
        start: snapshot?.effective || bond.effective,
        change: iso(),
        years: String((findBondType(ctx.data.references, bond)?.term || 1) * (bond.terms || 1)),
        original: String(bond.premium || ''),
      }
    : blank
  const [draft, change] = useState(preset)
  const [out, result] = useState<ReturnType<typeof prorate>>()
  function update(p: Partial<AdjustmentInputs>) {
    change({ ...draft, ...p })
    result(undefined)
  }
  const setter = (key: keyof AdjustmentInputs) => (value: string) => update({ [key]: value })
  const r = out?.result
  const year = new Date().getFullYear()
  return (
    <form
      className="desk-form"
      onSubmit={(e) => {
        e.preventDefault()
        const answer = prorate(draft)
        result(answer)
        void ctx.log(
          'Calculated sample proration',
          draft.mode + ' · ' + (answer.result ? 'Estimate' : 'Check inputs'),
          bond?.id,
        )
      }}
    >
      <div className="bs-pad">
        {bond && (
          <p className="bs-info">
            Confirm the effective date and term for this period. The recorded anniversary is{' '}
            {date(bond.anniversary)}. Enter payments for this term only.
          </p>
        )}
        <div className="bs-grid">
          <Picker label="Proration type" value={draft.mode} options={[...modes]} onChange={setter('mode')} />
          <Field label="Term (years)" kind="integer" value={draft.years} onChange={setter('years')} />
          <Field label="Effective from" kind="date" value={draft.start} onChange={setter('start')} />
          <Field label="Date of change" kind="date" value={draft.change} onChange={setter('change')} />
          <Field label="Initial premium ($)" value={draft.original} onChange={setter('original')} />
          {draft.mode !== 'Cancellation' && (
            <Field label="New premium ($)" value={draft.replacement} onChange={setter('replacement')} />
          )}
          <Field label="Amount paid ($)" value={draft.paid} onChange={setter('paid')} />
        </div>
        {out?.error && (
          <p className="bs-error" role="alert">
            {out.error}
          </p>
        )}
        {r && (
          <section className="desk-result" role="status">
            <header>
              <b>
                {r.balance > 0 ? 'Estimated amount due' : r.balance < 0 ? 'Estimated credit' : 'Paid in full'}
              </b>
              <strong>{dollars(Math.abs(r.balance))}</strong>
            </header>
            <p>
              Revised term premium <b>{dollars(r.premium)}</b>
            </p>
            <p>
              {r.adjustment <= 0 ? 'Premium reduction' : 'Additional premium'}{' '}
              <b>{dollars(Math.abs(r.adjustment))}</b>
            </p>
            <p>
              Term ends {date(r.end)} <b>{r.days} days</b>
            </p>
            <div className="desk-bar">
              <i style={{ width: (100 * r.elapsed) / r.days + '%' }} />
            </div>
            <p>
              {r.elapsed} days at the initial premium{' '}
              <span>
                {r.remaining} days {draft.mode === 'Cancellation' ? 'cancelled' : 'at the new premium'}
              </span>
            </p>
            {bond?.anniversary && r.end !== bond.anniversary && (
              <p className="bs-error">
                Calculated end date differs from this bond’s anniversary. Confirm the dates before relying on
                this estimate.
              </p>
            )}
          </section>
        )}
        <p className="desk-hint">
          Sample calculation using actual calendar days. Enter premiums for the full term. The change starts
          on the selected day. Cancellation uses zero premium for remaining days. Minimums, penalties and fees
          are excluded. No balance or invoice will change.
        </p>
      </div>
      <Controls
        title="Calculate proration"
        clear={() => {
          update(blank)
          void ctx.log('Cleared proration calculator', 'Sample', bond?.id)
        }}
      >
        {!bond && (
          <button
            type="button"
            className="bs-link"
            onClick={() => {
              update({
                ...blank,
                start: year + '-01-01',
                change: year + '-07-01',
                original: '1200',
                replacement: '900',
                paid: '1200',
              })
              void ctx.log('Loaded sample proration', 'Overview')
            }}
          >
            Use example
          </button>
        )}
      </Controls>
    </form>
  )
}
function Premium({ ctx }: DeskProps) {
  const { data, log } = ctx
  const configured = can(data, 'bonds.share') || can(data, 'maintenance.sureties')
  const types = (category: string) =>
    data.references
      .filter((r) => r.kind === 'Bond type' && r.category === category && !r.inactive)
      .map((r) => r.name)
      .sort()
  const blank = { category: 'Probate', type: '', surety: '', amount: '', score: '', state: '', terms: '1' }
  const [draft, change] = useState(blank)
  const [quotes, set] = useState<ReturnType<typeof compareRates>>()
  const [error, fail] = useState('')
  const { category, type, surety, amount, terms, score, state } = draft
  const companies = availableRates(data.references, category, type, configured)
  const selected = companies.filter((s) =>
    surety ? s.id === surety : s.id !== exampleSurety.id || companies.length === 1,
  )
  const states = [
    ...new Set(
      selected.flatMap(
        (s) =>
          s.rateCards
            ?.filter((c) => c.category === category && (!c.type || sameName(c.type, type)) && c.state)
            .map((c) => c.state) || [],
      ),
    ),
  ].sort()
  const termYears = findBondType(data.references, { category, type })?.term || 1
  function update(p: Partial<typeof draft>) {
    change({ ...draft, ...p })
    set(undefined)
    fail('')
  }
  function calculate() {
    const inputs = {
      category,
      type,
      amount: parseDollars(amount),
      state,
      score: score === '' ? null : /^\d{1,3}$/.test(score) ? Number(score) : NaN,
      terms: /^\d+$/.test(terms) ? Number(terms) : NaN,
      termYears,
    }
    const values = compareRates(selected, inputs)
    if (!values.length) fail('No active surety has a matching rate card. Try a different type or class.')
    else if (values.every((v) => v.reason === values[0].reason) && values[0].reason) fail(values[0].reason)
    else set(values)
    void log(
      'Calculated sample premium',
      category + ' · ' + values.filter((v) => v.quote).length + ' matching rates',
    )
  }
  return (
    <form
      className="desk-form"
      onSubmit={(e) => {
        e.preventDefault()
        calculate()
      }}
    >
      <div className="bs-pad">
        <div className="bs-grid">
          <Picker
            label="Bond class"
            value={category}
            options={classes}
            onChange={(v) => update({ category: v, type: '', surety: '', state: '' })}
          />
          <label className="field">
            Bond type
            <select value={type} onChange={(e) => update({ type: e.target.value, surety: '', state: '' })}>
              <option value="">Class defaults only</option>
              {types(category).map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <Field label="Bond amount ($)" value={amount} onChange={(v) => update({ amount: v })} />
          <Field
            label="Sample credit score (0–850)"
            kind="integer"
            optional
            value={score}
            onChange={(v) => update({ score: v })}
          />
          <label className="field">
            Surety company
            <select value={surety} onChange={(e) => update({ surety: e.target.value, state: '' })}>
              <option value="">
                {companies.length === 1 && companies[0].id === exampleSurety.id
                  ? 'Example probate rates only'
                  : companies.length
                    ? 'Compare configured sureties'
                    : 'No matching rate cards'}
              </option>
              {companies
                .filter((s) => companies.length !== 1 || s.id !== exampleSurety.id)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
          <Field
            label="Number of terms"
            value={terms}
            kind="integer"
            onChange={(v) => update({ terms: v })}
          />
          {!!states.length && (
            <label className="field">
              Rate card state
              <select value={state} onChange={(e) => update({ state: e.target.value })}>
                <option value="">All-state rules only</option>
                {states.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        {error && (
          <p className="bs-error" role="alert">
            {error}
          </p>
        )}
        {quotes && (
          <div role="status" className="desk-quotes">
            {quotes.map((q) => (
              <section className="desk-result" key={q.id}>
                <header>
                  <b>{q.name}</b>
                  <strong>{q.quote ? dollars(q.quote.premium) : '—'}</strong>
                </header>
                {q.quote ? (
                  <>
                    <p>
                      Annual rate · {q.quote.tier.rate}%{' '}
                      <span>
                        {q.quote.card.type || category} · {q.quote.card.state || 'All states'}
                      </span>
                    </p>
                    <p>
                      {q.quote.years} {q.quote.years === 1 ? 'year' : 'years'} · {q.discount}% discount{' '}
                      <span>Minimum {dollars(q.quote.minimum)}</span>
                    </p>
                    {q.commission != null && can(data, 'bonds.share') && (
                      <p>
                        Surety share <b>{q.commission}%</b>
                      </p>
                    )}
                  </>
                ) : (
                  <p>{q.reason}</p>
                )}
              </section>
            ))}
          </div>
        )}
        <p className="desk-hint">
          {!configured ? 'This login can use the fictional probate example only. ' : ''}Each term is{' '}
          {termYears} {termYears === 1 ? 'year' : 'years'}. The estimate uses the annual percentage on the
          full amount, a discount by term count and the higher applicable minimum. No credit check, binding
          quote or bond change.
        </p>
      </div>
      <Controls
        title="Calculate premium"
        clear={() => {
          update(blank)
          void log('Cleared premium calculator', 'Overview')
        }}
      >
        <button
          type="button"
          className="bs-link"
          onClick={() => {
            update({
              ...blank,
              surety:
                configured && availableRates(data.references, 'Probate', '', true).length > 1
                  ? exampleSurety.id
                  : '',
              amount: '50000',
            })
            void log('Loaded example premium', 'Overview')
          }}
        >
          Use example
        </button>
      </Controls>
    </form>
  )
}
export default function DeskWindow(props: DeskProps) {
  const { mode, close, ctx, bond } = props
  const Icon = mode === 'premium' ? Calculator : mode === 'proration' ? CalendarRange : Clock3
  return (
    <Layer drawer label={deskNames[mode]} close={close}>
      <div className="bs-top">
        <div>
          <h2>
            <Icon size={19} /> {deskNames[mode]}
          </h2>
          <div className="muted">
            {bond?.number || ctx.office || 'All permitted offices'} · Fictional data
          </div>
        </div>
        <Close onClick={close} />
      </div>
      {mode === 'viewed' ? (
        <RecentBonds {...props} />
      ) : mode === 'premium' ? (
        <Premium {...props} />
      ) : (
        <Proration {...props} />
      )}
    </Layer>
  )
}
