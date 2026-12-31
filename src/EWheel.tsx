import { useState } from 'react'
import { ArrowRight, Check, Minus, Plus } from 'lucide-react'
import type { Bond, Context } from './types'
import { can, date, iso } from './common'
import { validDay } from './reportActionRules'
import {
  adjustmentProjection,
  invoiceBalance,
  premiumInvoices,
  wheelCodes,
  type Direction,
} from './wheelRules'
import './e-wheel.css'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const money = (cents: number) => currency.format(cents / 100)

type Props = { ctx: Context; b: Bond; close: () => void }
export function EWheel({ ctx, b, close }: Props) {
  const { data } = ctx
  if (!can(data, 'billing.read') || !data.demo || data.staging || b.legacy) return null
  const invoices = premiumInvoices(data, b)
  const codes = wheelCodes(data)
  if (!invoices.length || !codes.length)
    return (
      <>
        <div className="bs-pad">
          <p className="bs-empty">
            {!invoices.length
              ? 'E-Wheel needs a posted premium invoice for an issued bond.'
              : 'There are no active E-Wheel ledger codes.'}
          </p>
        </div>
        <div className="bs-foot">
          <button className="btn" onClick={close}>
            Done
          </button>
        </div>
      </>
    )
  return <Adjustment key={b.id} ctx={ctx} b={b} close={close} invoices={invoices} codes={codes} />
}

function Adjustment({
  ctx,
  b,
  close,
  invoices,
  codes,
}: Props & { invoices: ReturnType<typeof premiumInvoices>; codes: ReturnType<typeof wheelCodes> }) {
  const canPost =
    ctx.data.user.role !== 'Viewer' &&
    ['billing.ledger', 'billing.adjust', 'notes.add'].every((grant) => can(ctx.data, grant))
  const [invoiceId, choose] = useState(invoices[0].id)
  const [ledgerCode, code] = useState(codes[0].code)
  const [direction, setDirection] = useState<Direction>('Increase')
  const [amount, change] = useState('')
  const [day, setDay] = useState(iso)
  const [reason, explain] = useState('')
  const [busy, setBusy] = useState(false)
  const invoice = invoices.find((i) => i.id === invoiceId)
  const item = codes.find((c) => c.code === ledgerCode)
  const balance = invoice ? invoiceBalance(invoice, ctx.data.entries) : 0
  const estimate = adjustmentProjection(balance, amount, direction)
  const payload = {
    bondId: b.id,
    updatedAt: b.updatedAt,
    invoiceId,
    balance,
    ledgerCode,
    amount: (estimate?.change ?? 0) / 100,
    date: day,
    reason: reason.trim(),
  }
  const [review, setReview] = useState<{ payload: typeof payload; name: string; write: boolean }>()
  const stale =
    !invoice ||
    !item ||
    (!!review &&
      (review.payload.balance !== balance ||
        review.payload.updatedAt !== b.updatedAt ||
        review.name !== item.name ||
        review.write !== canPost))
  const ready = !stale && estimate && validDay(day) && (!canPost || payload.reason)
  const auditTarget = [
    b.number || b.caseNumber,
    invoice?.number,
    ledgerCode,
    item?.name,
    day,
    estimate && money(estimate.change),
  ]
    .filter(Boolean)
    .join(' · ')
  async function next() {
    if (!ready || busy || !item) return
    if (!review) {
      setReview({ payload, name: item.name, write: canPost })
      void ctx.log('Reviewed sample E-Wheel adjustment', auditTarget, b.id)
      return
    }
    if (!canPost) {
      close()
      return
    }
    setBusy(true)
    try {
      const id = await ctx.save(
        'ewheel',
        review.payload,
        'Posted sample adjustment and added an E-Wheel note',
      )
      if (id) close()
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div key={review ? 'review' : 'edit'} className="bs-pad ew-panel">
        <div className="ew-intro">
          <span className="badge">{canPost ? 'Editable demo' : 'Preview only'}</span>
          <span>Bond {b.number || b.caseNumber}</span>
        </div>
        {stale ? (
          <p className="bs-error" role="alert">
            This record changed. Reopen E-Wheel to review the latest details.
          </p>
        ) : (
          <>
            {review ? (
              <dl className="ew-review">
                <div>
                  <dt>Premium invoice</dt>
                  <dd>{invoice.number}</dd>
                </div>
                <div>
                  <dt>Ledger code</dt>
                  <dd>
                    {item.code} · {item.name}
                  </dd>
                </div>
                <div>
                  <dt>Posting date</dt>
                  <dd>{date(day)}</dd>
                </div>
                {payload.reason && (
                  <div>
                    <dt>Reason</dt>
                    <dd>{payload.reason}</dd>
                  </div>
                )}
              </dl>
            ) : (
              <>
                <label className="field">
                  Premium invoice
                  <select value={invoiceId} onChange={(e) => choose(e.target.value)}>
                    {invoices.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.number} · {date(i.issued)} · {money(Math.round(i.amount * 100))}
                      </option>
                    ))}
                  </select>
                  <small>
                    {invoice.description} · Due {date(invoice.due)}
                  </small>
                </label>
                <label className="field">
                  E-Wheel code
                  <select value={ledgerCode} onChange={(e) => code(e.target.value)}>
                    {codes.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} · {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="ew-sign" role="group" aria-label="Adjustment direction">
                  {(['Increase', 'Decrease'] as const).map((sign) => (
                    <button
                      type="button"
                      key={sign}
                      aria-pressed={direction === sign}
                      onClick={() => setDirection(sign)}
                    >
                      {sign === 'Increase' ? <Plus size={15} /> : <Minus size={15} />}
                      {sign}
                    </button>
                  ))}
                </div>
                <div className="ew-fields">
                  <label className="field">
                    Adjustment amount ($)
                    <input
                      type="text"
                      inputMode="decimal"
                      required
                      placeholder="0.00"
                      value={amount}
                      onChange={(e) => change(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Posting date
                    <input type="date" required value={day} onChange={(e) => setDay(e.target.value)} />
                  </label>
                </div>
                {amount && !estimate && (
                  <p className="bs-error" role="alert">
                    Enter a positive amount with up to two decimals. Use Decrease to subtract it.
                  </p>
                )}
                {canPost && (
                  <label className="field">
                    Reason for adjustment
                    <input
                      required
                      type="text"
                      maxLength={240}
                      placeholder="Required for the ledger and audit log"
                      value={reason}
                      onChange={(e) => explain(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
            <dl className="ew-balance" aria-live="polite">
              <div>
                <dt>Invoice balance</dt>
                <dd>{money(balance)}</dd>
              </div>
              <div>
                <dt>Adjustment</dt>
                <dd>{estimate ? (estimate.change > 0 ? '+' : '') + money(estimate.change) : '—'}</dd>
              </div>
              <div>
                <dt>{estimate && estimate.after < 0 ? 'Projected credit' : 'Projected balance'}</dt>
                <dd>{estimate ? money(Math.abs(estimate.after)) : '—'}</dd>
              </div>
            </dl>
            <p className="muted">
              {canPost
                ? 'Posting adds a sample ledger adjustment and an E-Wheel note.'
                : 'This calculation is a preview. Nothing will be saved.'}{' '}
              The bond amount, premium and status stay unchanged. No funds move.
            </p>
          </>
        )}
      </div>
      <div className="bs-foot">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={review && !stale ? () => setReview(undefined) : close}
        >
          {review && !stale ? 'Back' : 'Cancel'}
        </button>
        {!stale && (
          <button type="button" className="btn primary" onClick={next} disabled={!ready || busy}>
            {busy ? 'Posting…' : !review ? 'Review adjustment' : canPost ? 'Post adjustment' : 'Done'}
            {review ? <Check /> : <ArrowRight />}
          </button>
        )}
      </div>
    </>
  )
}
