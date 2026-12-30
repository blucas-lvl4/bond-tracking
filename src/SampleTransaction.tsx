import { useId, useState } from 'react'
import { CalendarClock, ChevronDown, ReceiptText, RotateCcw } from 'lucide-react'
import { date, iso } from './common'
import type { Bond, Context } from './types'
import './sample-transaction.css'

type Props = { ctx: Pick<Context, 'data' | 'log'>; bond: Bond }
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const businessDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

// Match the editor's term calculation, including 29 February in non-leap years.
function nextAnniversary(base: string, years: number) {
  const d = new Date(base + 'T12:00:00Z')
  const month = d.getUTCMonth()
  d.setUTCFullYear(d.getUTCFullYear() + years)
  if (month !== d.getUTCMonth()) d.setUTCDate(0)
  return d.toISOString().slice(0, 10)
}

export function SampleTransaction({ ctx, bond }: Props) {
  if (
    !ctx.data.demo ||
    ctx.data.staging ||
    ctx.data.user.role !== 'Viewer' ||
    bond.legacy ||
    !['Unissued', 'Open'].includes(bond.status)
  )
    return null
  return <Calculation key={bond.id} ctx={ctx} bond={bond} />
}

function Calculation({ ctx, bond }: Props) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const renew = bond.status === 'Open'
  const noInvoice = bond.flags.includes('No invoice')
  const term =
    ctx.data.references.find(
      (r) => r.kind === 'Bond type' && r.category === bond.category && r.name === bond.type,
    )?.term || 1
  const initial = renew ? nextAnniversary(bond.anniversary || iso(), term) : iso()
  const [when, setWhen] = useState(initial)
  const [input, setInput] = useState(String(bond.premium))
  const premium = Number(input)
  const premiumOk =
    input.trim() &&
    Number.isFinite(premium) &&
    premium < 1e13 &&
    premium === Math.round(premium * 100) / 100 &&
    premium >= (noInvoice ? 0 : 0.01)
  const validDate =
    /^\d{4}-\d{2}-\d{2}$/.test(when) &&
    Number.isFinite(Date.parse(when)) &&
    new Date(when).toISOString().slice(0, 10) === when
  const error = !bond.number
    ? 'A bond number is required.'
    : !validDate
      ? 'Choose a valid date.'
      : renew && when <= bond.anniversary
        ? 'Choose a date after the current anniversary.'
        : !premiumOk
          ? noInvoice
            ? 'Enter zero or a positive premium with up to two decimals.'
            : 'A positive premium with up to two decimals is required.'
          : ''
  // Renewals are billed today, with the old anniversary as the due date.
  // Issuance uses the selected issue date for both dates.
  const issued = renew ? businessDay.format(new Date()) : when
  const due = renew ? bond.anniversary || issued : when
  const label = renew ? 'renewal' : 'bond issue'
  const log = (action: string) => void ctx.log(action + ' sample ' + label, bond.number, bond.id)
  const changed = when !== initial || input !== String(bond.premium)
  return (
    <section className="sample-transaction">
      <button
        className="st-toggle"
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => {
          setExpanded(!expanded)
          log(expanded ? 'Closed' : 'Previewed')
        }}
      >
        <CalendarClock size={18} />
        <strong>Preview {label}</strong>
        <span className="badge">Sample</span>
        <ChevronDown size={17} />
      </button>
      <div className="st-body" hidden={!expanded} id={id}>
        <div className="st-summary">
          <span>
            {renew
              ? 'Current anniversary · ' + date(bond.anniversary) + ' · ' + term + '-year term'
              : 'Bond status · Unissued → Open'}
          </span>
          <button
            type="button"
            className="text-link"
            disabled={!changed}
            onClick={() => {
              setWhen(initial)
              setInput(String(bond.premium))
              log('Reset')
            }}
          >
            <RotateCcw size={13} />
            Reset
          </button>
        </div>
        <div className="bs-grid">
          <label className="field">
            {renew ? 'New anniversary' : 'Issue date'}
            <input
              type="date"
              required
              value={when}
              onChange={(e) => setWhen(e.target.value)}
              onBlur={() => {
                if (when !== initial) log('Changed date in')
              }}
            />
          </label>
          {renew ? (
            <label className="field">
              Renewal premium ($)
              <input
                type="number"
                required
                min={noInvoice ? 0 : 0.01}
                step="0.01"
                inputMode="decimal"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onBlur={() => {
                  if (premium !== bond.premium) log('Changed premium in')
                }}
              />
            </label>
          ) : (
            <div className="field">
              Initial premium<strong>{currency.format(bond.premium)}</strong>
            </div>
          )}
        </div>
        <div className="st-projection" aria-live="polite">
          {error ? (
            <p className="danger">{error}</p>
          ) : noInvoice ? (
            <p>
              The “No invoice” flag suppresses billing. The projected premium is {currency.format(premium)}.
            </p>
          ) : (
            <>
              <div>
                <ReceiptText size={16} />
                <strong>Draft invoice</strong>
                <span className="badge">{renew ? 'Monthly' : 'Daily'}</span>
                <b>{currency.format(premium)}</b>
              </div>
              <p>
                {renew ? 'Renewal' : 'Initial'} premium · {bond.number}
              </p>
              <div>
                <span>Invoice date · {date(issued)}</span>
                <span>Due · {date(due)}</span>
              </div>
            </>
          )}
        </div>
        <small>
          {renew && !noInvoice && bond.anniversary ? 'Payment falls due on the current anniversary. ' : ''}
          This calculation leaves the bond unchanged and sends no invoice.
        </small>
      </div>
    </section>
  )
}
