import { useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, Check, CircleCheck, FileText, Mail, Search } from 'lucide-react'
import { can, date, iso } from './common'
import type { Bond, Context } from './types'
import {
  checkCandidates,
  checkSelection,
  emailReview,
  noticeOptions,
  validDay,
  type CheckLine,
} from './reportActionRules'
import './report-actions.css'

type Base = { ctx: Context; close: () => void }
const allowed = (ctx: Context, ...permissions: string[]) =>
  ctx.data.demo && !ctx.data.staging && ['billing.read', ...permissions].every((key) => can(ctx.data, key))
const receiptCount = (n: number) => n + (n === 1 ? ' receipt' : ' receipts')
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const dollars = (cents: number) => currency.format(cents / 100)

function Actions({
  back,
  next,
  review,
  busy,
  disabled,
  label,
}: {
  back: () => void
  next: () => void
  review: boolean
  busy: boolean
  disabled: boolean
  label: string
}) {
  return (
    <footer className="dialog-foot">
      <button type="button" className="btn" onClick={back} disabled={busy}>
        {review ? 'Back' : 'Cancel'}
      </button>
      <button type="button" className="btn primary" onClick={next} disabled={busy || disabled}>
        {review ? <Check size={16} /> : <ArrowRight size={16} />}
        {busy ? 'Working…' : label}
      </button>
    </footer>
  )
}
function ReviewFields({ fields }: { fields: [string, ReactNode][] }) {
  return (
    <dl className="rpa-review">
      {fields.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
function Reason({ value, set }: { value: string; set: (value: string) => void }) {
  return (
    <label className="field">
      Reason for change
      <input
        maxLength={240}
        required
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder="Required for the audit log"
      />
    </label>
  )
}
function SearchField({
  value,
  set,
  label,
  hint,
}: {
  value: string
  set: (value: string) => void
  label: string
  hint: string
}) {
  return (
    <label className="search-box">
      <Search />
      <input
        type="search"
        value={value}
        onChange={(e) => set(e.target.value)}
        aria-label={label}
        placeholder={hint}
      />
    </label>
  )
}

type EmailProps = Base & {
  name: string
  scope: string
  count: number
  total: string
  statement?: { bondId: string; recipient: string; preview: ReactNode }
}
export function ReportEmail({ ctx, name, scope, count, total, close, statement }: EmailProps) {
  const [to, setTo] = useState(statement?.recipient || '')
  const [cc, setCc] = useState('')
  const [subject, setSubject] = useState('Bond Services · ' + name)
  const [body, setBody] = useState('I’ve attached the ' + name + ' for your review.')
  const [preview, setPreview] = useState(false)
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  if (!allowed(ctx)) return null
  const people = emailReview(to, cc)
  const error = !count
    ? 'No report rows are available.'
    : people.error ||
      (statement &&
      [...people.primary, ...people.copies].some((a) => !/@example\.(com|net|org|invalid)$/i.test(a))
        ? 'Use fictional addresses such as billing@example.com.'
        : '') ||
      (!subject.trim() ? 'Enter a subject.' : !body.trim() ? 'Enter a message.' : '')
  const size = count + (statement ? (count === 1 ? ' invoice' : ' invoices') : count === 1 ? ' row' : ' rows')
  const target = [name, scope, size, people.count + (people.count === 1 ? ' recipient' : ' recipients')].join(
    ' · ',
  )
  function back() {
    if (preview) setPreview(false)
    else close()
  }
  async function next() {
    setSubmitted(true)
    if (error || busy || sent) return
    if (!preview) {
      void ctx.log(
        statement ? 'Previewed statement email' : 'Previewed report email',
        target,
        statement?.bondId,
      )
      setPreview(true)
      return
    }
    setBusy(true)
    try {
      await ctx.log(
        statement ? 'Simulated statement email' : 'Simulated report email',
        target,
        statement?.bondId,
      )
      setSent(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="dialog-body rpa-body" key={sent ? 'done' : preview ? 'preview' : 'draft'}>
        {sent ? (
          <div role="status" className="rpa-success">
            <CircleCheck />
            <h3>Email simulation complete</h3>
            <p>No message was sent. The draft closes when you choose Done.</p>
          </div>
        ) : (
          <>
            <p className="rpa-help">
              <Mail size={17} />
              Demo only. Use fictional addresses. No email or attachment will leave this workspace.
            </p>
            {preview ? (
              <ReviewFields
                fields={[
                  ['To', people.primary.join(', ')],
                  ['Cc', people.copies.join(', ') || '—'],
                  ['Subject', subject],
                  ['Message', body],
                ]}
              />
            ) : (
              <>
                <label className="field">
                  To
                  <input
                    type="text"
                    inputMode="email"
                    aria-label="To"
                    value={to}
                    autoComplete="off"
                    onChange={(e) => setTo(e.target.value)}
                    required
                    placeholder="recipient@example.com"
                    maxLength={4000}
                  />
                  <span className="muted">Separate multiple addresses with commas.</span>
                </label>
                <label className="field">
                  Cc
                  <input
                    type="text"
                    inputMode="email"
                    value={cc}
                    autoComplete="off"
                    onChange={(e) => setCc(e.target.value)}
                    placeholder="Optional"
                    maxLength={4000}
                  />
                </label>
                <label className="field">
                  Subject
                  <input
                    value={subject}
                    required
                    maxLength={160}
                    onChange={(e) => setSubject(e.target.value)}
                  />
                </label>
                <label className="field">
                  Message
                  <textarea
                    rows={3}
                    value={body}
                    required
                    maxLength={3000}
                    onChange={(e) => setBody(e.target.value)}
                  />
                </label>
                {submitted && error && (
                  <span className="fin-error" role="alert">
                    {error}
                  </span>
                )}
              </>
            )}
          </>
        )}
        {statement && !sent && (
          <div className="bp-mail">
            <details
              onToggle={(e) => {
                if (e.currentTarget.open) void ctx.log('Viewed statement attachment', scope, statement.bondId)
              }}
            >
              <summary>View sample statement</summary>
              {statement.preview}
            </details>
          </div>
        )}
        <div className="rpa-attached">
          <FileText size={21} />
          <div>
            <strong>{name} · Sample PDF</strong>
            <small>{scope}</small>
            <small>
              {size} · {total}
            </small>
          </div>
        </div>
      </div>
      {sent ? (
        <footer className="dialog-foot">
          <button className="btn primary" onClick={close}>
            Done
          </button>
        </footer>
      ) : (
        <Actions
          back={back}
          next={next}
          review={preview}
          busy={busy}
          disabled={!!error && submitted}
          label={preview ? 'Simulate send' : 'Preview email'}
        />
      )}
    </>
  )
}

type NoticeProps = Base & { bonds: Bond[]; initialId: string; done: (bondId: string, day: string) => void }
export function NoticeUpdate({ ctx, bonds, initialId, done, close }: NoticeProps) {
  const [query, setQuery] = useState('')
  const [selected, select] = useState(() => bonds.find((b) => b.id === initialId))
  const [day, setDay] = useState(iso)
  const [reason, setReason] = useState('')
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const matches = useMemo(() => noticeOptions(bonds, ctx.office, query), [bonds, ctx.office, query])
  if (!allowed(ctx, 'reports.bonds', 'bonds.edit')) return null
  const item = matches.find((b) => b.id === selected?.id)
  const stale =
    !!selected &&
    (!item || selected.updatedAt !== item.updatedAt || selected.specialNotice !== item.specialNotice)
  const unchanged = !!item && item.specialNotice === day
  const ready = item && !stale && !unchanged && validDay(day) && reason.trim()
  const title = item?.number || item?.caseNumber || 'Unnumbered bond'
  const before = item?.specialNotice ? date(item.specialNotice) : item ? 'Not set' : '—'
  async function next() {
    if (!ready || busy || !item) return
    if (!review) {
      setReview(true)
      void ctx.log('Reviewed special notice date', title + ' · ' + day, item.id)
      return
    }
    setBusy(true)
    try {
      const saved = await ctx.save(
        'noticedate',
        { id: item.id, updatedAt: item.updatedAt || '', date: day, reason: reason.trim() },
        'Updated special notice date',
      )
      if (saved) done(item.id, day)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="dialog-body rpa-body" key={review ? 'review' : 'edit'}>
        <p className="rpa-help">
          This updates one sample bond and its notice report. No notice will be sent.
        </p>
        {review && item ? (
          <ReviewFields
            fields={[
              ['Bond', title],
              ['Case', item.caseNumber],
              ['Office', item.office],
              ['Current date', before],
              ['New date', date(day)],
              ['Reason', reason.trim()],
            ]}
          />
        ) : (
          !review && (
            <>
              <SearchField
                label="Search bonds"
                value={query}
                set={(s) => {
                  setQuery(s)
                  select(undefined)
                }}
                hint="Bond, case, office or surety"
              />
              <label className="field">
                Bond number
                <select
                  value={item?.id || ''}
                  onChange={(e) => select(matches.find((b) => b.id === e.target.value))}
                  required
                >
                  <option value="">
                    {matches.length ? 'Select a bond (' + matches.length + ')' : 'No matching bonds'}
                  </option>
                  {matches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {[b.number, b.caseNumber, b.office].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </select>
              </label>
              <div className="rpa-pair">
                <div className="field">
                  Current notice date
                  <strong className="rpa-current">{before}</strong>
                </div>
                <label className="field">
                  New notice date
                  <input type="date" value={day} required onChange={(e) => setDay(e.target.value)} />
                </label>
              </div>
              <Reason value={reason} set={setReason} />
            </>
          )
        )}
        {(stale || unchanged) && (
          <span role="alert" className="fin-error">
            {stale
              ? 'The bond changed. Reopen the report to review the current date.'
              : 'Choose a different special notice date.'}
          </span>
        )}
      </div>
      <Actions
        review={review}
        busy={busy}
        disabled={!ready}
        back={review ? () => setReview(false) : close}
        next={next}
        label={review ? 'Update notice date' : 'Review change'}
      />
    </>
  )
}

type CheckProps = Base & { eligibleIds: string[]; byDeposit: boolean }
export function CheckUpdate({ ctx, eligibleIds, byDeposit, close }: CheckProps) {
  const [first] = useState(() => new Set(eligibleIds))
  const current = useMemo(
    () =>
      checkCandidates(
        ctx.data,
        ctx.office,
        eligibleIds.filter((id) => first.has(id)),
      ),
    [ctx.data, ctx.office, eligibleIds, first],
  )
  const sureties = [...new Set(current.map((r) => r.payee))].sort()
  const [payee, setPayee] = useState(sureties.length === 1 ? sureties[0] : '')
  const [query, setQuery] = useState('')
  const [basis, setBasis] = useState<'post' | 'bank'>(byDeposit ? 'bank' : 'post')
  const [on, setOn] = useState('')
  const [picked, select] = useState<CheckLine[]>([])
  const [when, setWhen] = useState(iso)
  const [number, setNumber] = useState('')
  const [reason, setReason] = useState('')
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!allowed(ctx, 'reports.payments', 'billing.checks', 'billing.ledger')) return null
  const matches = current.filter(
    (r) =>
      r.payee === payee &&
      (!on || r[basis] === on) &&
      [r.invoice, r.bond, r.ref].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const ids = new Set(picked.map((r) => r.id))
  const all = matches.length > 0 && matches.every((r) => ids.has(r.id))
  const added = matches.filter((r) => !ids.has(r.id))
  function toggleAll() {
    if (all) {
      const shown = new Set(matches.map((r) => r.id))
      select(picked.filter((r) => !shown.has(r.id)))
    } else select([...picked, ...added])
  }
  const problem = checkSelection(current, picked, payee)
  const stale = !!problem && !!picked.length
  const ready = !problem && validDay(when) && number.trim() && reason.trim()
  const gross = picked.reduce((v, r) => v + r.gross, 0)
  const share = picked.reduce((v, r) => v + r.estimate, 0)
  const shown = review ? picked : matches
  async function next() {
    if (busy || !ready) return
    if (!review) {
      setReview(true)
      void ctx.log(
        'Reviewed surety check from report',
        payee + ' · ' + receiptCount(picked.length) + ' · ' + dollars(share),
      )
      return
    }
    setBusy(true)
    try {
      const id = await ctx.save(
        'receiptupdate',
        {
          field: 'surety',
          check: number.trim(),
          date: when,
          reason: reason.trim(),
          rows: picked.map(({ id, revision, payee, share }) => ({ id, revision, payee, share })),
        },
        'Recorded sample surety check',
      )
      if (id) close()
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="dialog-body rpa-body rpa-check" key={review ? 'review' : 'edit'}>
        <p className="rpa-help">
          Link eligible receipts to one sample surety check. No funds move and no check is issued.
        </p>
        {stale ? (
          <span className="fin-error" role="alert">
            {problem}
          </span>
        ) : (
          <>
            {review ? (
              <ReviewFields
                fields={[
                  ['Surety', payee],
                  ['Check number', number],
                  ['Check date', date(when)],
                  ['Reason', reason.trim()],
                ]}
              />
            ) : (
              <>
                <label className="field">
                  Surety
                  <select
                    value={payee}
                    onChange={(e) => {
                      setPayee(e.target.value)
                      select([])
                      setOn('')
                      setQuery('')
                    }}
                  >
                    <option value="">{current.length ? 'Select a surety' : 'No eligible receipts'}</option>
                    {sureties.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                {payee && (
                  <>
                    <SearchField
                      label="Search eligible receipts"
                      hint="Invoice, bond or reference"
                      value={query}
                      set={setQuery}
                    />
                    <div className="rpa-pair">
                      <label className="field">
                        Date basis
                        <select
                          value={basis}
                          onChange={(e) => setBasis(e.target.value === 'bank' ? 'bank' : 'post')}
                        >
                          <option value="post">Post date</option>
                          <option value="bank">Bank deposit date</option>
                        </select>
                      </label>
                      <label className="field">
                        Receipt date
                        <input type="date" value={on} onChange={(e) => setOn(e.target.value)} />
                      </label>
                    </div>
                    <div className="rpa-row">
                      <label className="fin-check">
                        <input
                          type="checkbox"
                          checked={all}
                          ref={(el) => {
                            if (el) el.indeterminate = !all && added.length < matches.length
                          }}
                          disabled={!matches.length || (!all && picked.length + added.length > 500)}
                          onChange={toggleAll}
                        />
                        Select all {matches.length} matching
                      </label>
                      <button
                        type="button"
                        className="fin-link"
                        disabled={!picked.length}
                        onClick={() => select([])}
                      >
                        Clear selection
                      </button>
                    </div>
                    {!all && picked.length + added.length > 500 && (
                      <small>Filter or select up to 500 receipts per check.</small>
                    )}
                  </>
                )}
              </>
            )}
            {payee && (
              <>
                {shown.length ? (
                  <div className="rpa-lines" aria-label="Eligible receipts" role="group">
                    {shown.map((r) => (
                      <label key={r.id} className="rpa-line" data-picked={ids.has(r.id)}>
                        {!review && (
                          <input
                            type="checkbox"
                            checked={ids.has(r.id)}
                            disabled={!ids.has(r.id) && picked.length >= 500}
                            aria-label={'Select ' + r.invoice + ' ' + r.ref}
                            onChange={(e) =>
                              select(
                                e.target.checked ? [...picked, r] : picked.filter((item) => item.id !== r.id),
                              )
                            }
                          />
                        )}
                        <span>
                          <strong>{r.invoice}</strong> · {r.bond}
                          <small>
                            {r.ref || 'No reference'} · {basis === 'bank' ? 'Bank' : 'Posted'}{' '}
                            {date(r[basis])}
                          </small>
                        </span>
                        <span>
                          <strong>{dollars(r.gross)}</strong>
                          <small>
                            {r.share}% · {dollars(r.estimate)}
                          </small>
                        </span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <span className="muted">No matches. Try a different date or search.</span>
                )}
                <div className="rpa-totals" role="status">
                  <div>
                    <small>Selected</small>
                    <strong>{receiptCount(picked.length)}</strong>
                  </div>
                  <div>
                    <small>Gross</small>
                    <strong>{dollars(gross)}</strong>
                  </div>
                  <div>
                    <small>Estimated share</small>
                    <strong>{dollars(share)}</strong>
                  </div>
                </div>
                {!review && (
                  <>
                    <div className="rpa-pair">
                      <label className="field">
                        Check number
                        <input
                          value={number}
                          maxLength={80}
                          required
                          onChange={(e) => setNumber(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        Check date
                        <input type="date" value={when} required onChange={(e) => setWhen(e.target.value)} />
                      </label>
                    </div>
                    <Reason value={reason} set={setReason} />
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
      <Actions
        review={review}
        busy={busy}
        disabled={!ready}
        back={review && !stale ? () => setReview(false) : close}
        next={next}
        label={review ? 'Record check' : 'Review check'}
      />
    </>
  )
}
