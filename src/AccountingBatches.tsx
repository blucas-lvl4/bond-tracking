import { useState } from 'react'
import { ArrowLeft, Check, Search } from 'lucide-react'
import type { Context, Entry } from './types'
import type { Bill } from './Finance'
import { can, date, iso } from './common'
import { Pager, useLogFilter } from './Directory'
import './batch-tools.css'

const modes = ['CR post dates', 'Surety checks', 'Adjustments', 'Return premiums', 'Refund checks'] as const
const permissions = ['billing.dates', 'billing.checks', 'billing.adjust', 'billing.return', 'billing.return']
const available = (ctx: Context) => modes.filter((_, i) => can(ctx.data, permissions[i]))
type Mode = (typeof modes)[number]
const tips: Record<Mode, string> = {
  'CR post dates':
    'Correct the reporting date of selected cash receipts. Original dates and bank deposits are retained.',
  'Surety checks':
    'Link selected receipts to a sample surety check. Changes appear in the surety payments report. No money moves.',
  Adjustments:
    'Use positive amounts to increase a balance and negative amounts to decrease it. Enter a reason for the batch.',
  'Return premiums':
    'Reduce outstanding charges for returned premiums. Enter the sample check reference. No money moves.',
  'Refund checks': 'Apply an offsetting adjustment against an invoice credit. No check is issued.',
}
type Row = { id: string; bill: Bill; entry?: Entry }
const dollars = (amount: number) =>
  (amount / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
type Props = { ctx: Context; posted: Bill[]; close: () => void }

export function AccountingBatches(props: Props) {
  const options = available(props.ctx)
  const [picked, setMode] = useState<Mode>(options[0])
  const mode = options.includes(picked) ? picked : options[0]
  if (!mode) return null
  return (
    <div className="finance bt-batch">
      <div className="page-head">
        <div>
          <h1>Batch tools</h1>
          <p className="muted">{props.ctx.office || 'All offices'} · Sample ledger</p>
        </div>
        <button className="btn" onClick={props.close}>
          <ArrowLeft />
          Accounting
        </button>
      </div>
      <BatchForm
        key={mode}
        {...props}
        mode={mode}
        change={(value) => {
          setMode(value)
          void props.ctx.log('Opened accounting batch', value)
        }}
      />
    </div>
  )
}
function BatchForm({ ctx, posted, mode, change }: Props & { mode: Mode; change: (mode: Mode) => void }) {
  const [query, search] = useState('')
  const [postDate, post] = useState('')
  const [bankDate, bank] = useState('')
  const [mine, onlyMine] = useState(false)
  const [page, move] = useState(0)
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [check, setCheck] = useState('')
  const [when, setWhen] = useState(iso())
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState<Row[] | null>(null)
  const [carrier, selectCarrier] = useState('')
  const payee = (r: Row) => r.entry?.checkPayee || r.bill.bond.surety
  const share = (r: Row) => r.entry?.checkPercent ?? r.bill.bond.suretyPercent
  const [result, setResult] = useState('')
  const receipts = mode === modes[0] || mode === modes[1]
  const surety = mode === modes[1]
  const adjustment = mode === 'Adjustments'
  const refund = mode === 'Refund checks'
  const source: Row[] = receipts
    ? posted.flatMap((bill) =>
        bill.entries.filter((e) => e.kind === 'Receipt').map((entry) => ({ bill, id: entry.id, entry })),
      )
    : posted
        .filter((b) => adjustment || (refund ? b.balance < 0 : b.balance > 0))
        .map((bill) => ({ id: bill.invoice.id, bill }))
  const rows = source.filter(
    ({ bill: b, entry: e }) =>
      (!carrier || carrier === (e?.checkPayee || b.bond.surety)) &&
      (!mine || e?.postedById === ctx.data.user.id) &&
      (!postDate || e?.date === postDate) &&
      (!bankDate || e?.depositDate === bankDate) &&
      [
        b.invoice.number,
        b.bond.number,
        b.bond.caseNumber,
        b.bond.surety,
        b.principal?.name,
        e?.reference,
        e?.suretyCheck,
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  useLogFilter(
    ctx.log,
    'Filtered ' + mode,
    [query ? 'Search' : '', postDate, bankDate, mine ? 'Mine' : '', rows.length].filter(Boolean).join(' · '),
  )
  const currentRows = source.filter((r) => Object.hasOwn(selected, r.id))
  const chosen = review || currentRows
  const live = new Map(currentRows.map((r) => [r.id, r]))
  const changed = review?.some((r) => {
    const next = live.get(r.id)
    return (
      !next ||
      next.bill.balance !== r.bill.balance ||
      next.entry?.revision !== r.entry?.revision ||
      next.bill.bond.updatedAt !== r.bill.bond.updatedAt
    )
  })
  const checkError = surety && chosen.some((r) => !payee(r) || payee(r) !== payee(chosen[0]))
  const amount = (r: Row) => Math.round(Number(selected[r.id]) * 100)
  const total = chosen.reduce((n, r) => n + amount(r), 0)
  const totalText = surety
    ? dollars(total) +
      ' gross · ' +
      dollars(chosen.reduce((n, r) => n + Math.round((amount(r) * Math.round(share(r) * 100)) / 10000), 0)) +
      ' estimated share'
    : dollars(total)
  const list = review ? chosen : rows
  const index = Math.min(page, Math.max(0, Math.ceil(list.length / 20) - 1))
  const all = !!rows.length && rows.every((r) => Object.hasOwn(selected, r.id))
  const pick = (list: Row[], checked: boolean) => {
    const next = { ...selected }
    for (const r of list) {
      if (checked)
        next[r.id] ??= r.entry
          ? String(r.entry.amount)
          : adjustment
            ? ''
            : (Math.abs(r.bill.balance) / 100).toFixed(2)
      else delete next[r.id]
    }
    setSelected(next)
    setResult('')
  }
  const invalid = (r: Row) => {
    if (r.entry)
      return surety
        ? r.entry.suretyDate === when && r.entry.suretyCheck === check.trim()
        : r.entry.date === when
    const v = Number(selected[r.id])
    return (
      !Number.isFinite(v) ||
      !v ||
      amount(r) / 100 !== v ||
      (!adjustment && (v < 0 || amount(r) > Math.abs(r.bill.balance)))
    )
  }
  const problem = changed
    ? 'An entry changed. Go back and review your selection again.'
    : checkError
      ? 'Select a single named surety for this check.'
      : chosen.length > 500
        ? 'Choose at most 500 entries.'
        : chosen.some(invalid)
          ? receipts
            ? 'The selection includes unchanged receipts. Change the date or check, or deselect those receipts.'
            : 'Enter valid nonzero amounts with up to two decimals. Returns and refunds cannot exceed the available balance.'
          : ''
  const allowed =
    !busy && chosen.length > 0 && !problem && !!when && !!reason.trim() && (!surety || !!check.trim())
  async function apply() {
    if (!allowed || !review) return
    setBusy(true)
    try {
      const id = receipts
        ? await ctx.save(
            'receiptupdate',
            {
              field: surety ? 'surety' : 'date',
              date: when,
              reason,
              check,
              rows: chosen.map((r) => ({
                id: r.id,
                revision: r.entry?.revision || '',
                ...(surety ? { payee: payee(r), share: share(r) } : {}),
              })),
            },
            'Receipt updates recorded',
          )
        : await ctx.save(
            'ledgerbatch',
            {
              kind: adjustment ? 'Adjustment' : refund ? 'Refund check' : 'Return premium',
              date: when,
              reference: reason,
              rows: chosen.map((r) => ({
                invoiceId: r.id,
                balance: r.bill.balance,
                amount: amount(r) / 100,
              })),
            },
            'Sample batch posted',
          )
      if (id) {
        setResult(mode + ' · ' + chosen.length + ' saved · ' + totalText)
        setSelected({})
        setReason('')
        setCheck('')
        setReview(null)
        move(0)
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <section className="panel fin-list">
        <div className="fin-toolbar batch-tabs">
          {available(ctx).map((m) => (
            <button
              key={m}
              className={'btn small ' + (mode === m ? 'primary' : '')}
              disabled={busy}
              aria-pressed={mode === m}
              onClick={() => {
                if (mode !== m && (!chosen.length || window.confirm('Discard this batch selection?')))
                  change(m)
              }}
            >
              {m}
            </button>
          ))}
        </div>
        <p className="muted batch-tip">{tips[mode]}</p>
        {!review && (
          <div className="fin-toolbar" onChange={() => move(0)}>
            <label className="fin-search">
              <Search size={16} />
              <input
                type="search"
                aria-label="Find batch records"
                placeholder="Bond, case, invoice, surety or check"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            {surety && (
              <label className="field">
                Surety
                <select value={carrier} onChange={(e) => selectCarrier(e.target.value)}>
                  <option value="">All sureties</option>
                  {[...new Set(source.map(payee).filter(Boolean))].sort().map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            )}
            {receipts && (
              <>
                <label className="field">
                  Post date
                  <input type="date" value={postDate} onChange={(e) => post(e.target.value)} />
                </label>
                <label className="field">
                  Bank date
                  <input type="date" value={bankDate} onChange={(e) => bank(e.target.value)} />
                </label>
                <label>
                  <input type="checkbox" checked={mine} onChange={(e) => onlyMine(e.target.checked)} /> Only
                  my entries
                </label>
              </>
            )}
          </div>
        )}
        <div className="fin-toolbar batch-summary" role="status">
          <strong>
            {review ? 'Review batch · ' : ''}
            {chosen.length} selected · {totalText}
          </strong>
          {!review && !!chosen.length && (
            <button className="btn small" onClick={() => setSelected({})}>
              Clear selection
            </button>
          )}
          {result && (
            <span>
              <Check size={14} /> {result}
            </span>
          )}
          {!review && <small>Selections carry across pages and filters.</small>}
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {!review && (
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select all matching entries"
                      disabled={!rows.length}
                      checked={all}
                      onChange={(e) => pick(rows, e.target.checked)}
                    />
                  </th>
                )}
                <th>Bond / Invoice</th>
                {receipts ? (
                  <>
                    <th>Receipt / Entered by</th>
                    <th>Post / Bank date</th>
                    <th>Surety / Check</th>
                    <th>Amount</th>
                  </>
                ) : (
                  <>
                    <th>Principal</th>
                    <th>Open balance</th>
                    <th>Apply ($)</th>
                    <th>New balance</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {list.slice(index * 20, index * 20 + 20).map((r) => {
                const { bill: b, entry: e, id } = r
                const checked = Object.hasOwn(selected, id)
                return (
                  <tr key={id}>
                    {!review && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={'Select ' + b.invoice.number + ' ' + (e?.reference || '')}
                          checked={checked}
                          onChange={(ev) => pick([r], ev.target.checked)}
                        />
                      </td>
                    )}
                    <td>
                      <button className="fin-link" onClick={() => ctx.openBond(b.bond.id)}>
                        {b.bond.number || b.bond.caseNumber}
                      </button>
                      <small>{b.invoice.number}</small>
                    </td>
                    {e ? (
                      <>
                        <td>
                          {e.reference || '—'}
                          <small>{e.postedBy || 'Sample archive'}</small>
                        </td>
                        <td>
                          {date(e.date)}
                          <small>{date(e.depositDate)}</small>
                          {e.originalDate && e.originalDate !== e.date && (
                            <small>Original · {date(e.originalDate)}</small>
                          )}
                        </td>
                        <td>
                          {payee(r)}
                          <small>
                            {e.suretyCheck
                              ? [e.suretyCheck, date(e.suretyDate || '')].join(' · ')
                              : 'No check'}
                          </small>
                        </td>
                        <td>{dollars(Math.round(e.amount * 100))}</td>
                      </>
                    ) : (
                      <>
                        <td>{b.principal?.name}</td>
                        <td>{dollars(b.balance)}</td>
                        <td>
                          {review ? (
                            dollars(amount(r))
                          ) : (
                            <input
                              aria-label={'Apply to ' + b.invoice.number}
                              className="batch-amount"
                              type="number"
                              step=".01"
                              value={selected[id] || ''}
                              onChange={(ev) => {
                                setSelected({ ...selected, [id]: ev.target.value })
                                setResult('')
                              }}
                            />
                          )}
                        </td>
                        <td>
                          {checked && !invalid(r)
                            ? dollars(b.balance + (adjustment || refund ? 1 : -1) * amount(r))
                            : '—'}
                        </td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!list.length && (
            <p className="empty">
              {refund ? 'No matching credit balances.' : 'No matches. Check your filters and office.'}
            </p>
          )}
        </div>
        <Pager count={list.length} page={index} move={move} />
      </section>
      <section className="panel batch-config">
        <div className="fin-toolbar">
          <label className="field">
            {surety || (!adjustment && !receipts)
              ? 'Check date'
              : receipts
                ? 'New post date'
                : 'Adjustment date'}
            <input type="date" value={when} disabled={!!review} onChange={(e) => setWhen(e.target.value)} />
          </label>
          {surety && (
            <label className="field">
              Surety check #
              <input
                value={check}
                disabled={!!review}
                maxLength={80}
                onChange={(e) => setCheck(e.target.value)}
              />
            </label>
          )}
          <label className="field batch-fill">
            {receipts || adjustment ? 'Reason' : 'Sample check #'}
            <input
              maxLength={220}
              disabled={!!review}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {review && (
            <button
              className="btn"
              disabled={busy}
              onClick={() => {
                setReview(null)
                move(0)
              }}
            >
              Back to selection
            </button>
          )}
          <button
            className="btn primary"
            disabled={!allowed}
            onClick={() => {
              if (review) void apply()
              else {
                setReview(currentRows)
                move(0)
                void ctx.log('Reviewed ' + mode, chosen.length + ' selected')
                window.scrollTo(0, 0)
              }
            }}
          >
            {busy
              ? 'Saving…'
              : review
                ? 'Confirm ' + chosen.length + (chosen.length === 1 ? ' update' : ' updates')
                : 'Review batch'}
          </button>
        </div>
        {problem && <p className="fin-error batch-tip">{problem}</p>}
      </section>
    </>
  )
}
