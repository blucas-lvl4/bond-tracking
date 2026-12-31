import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Plus, Search, X } from 'lucide-react'
import type { Bill } from './Finance'
import type { Context } from './types'
import { can, date, iso } from './common'
import { ledgerOptions } from './codeTables'
import { effectiveTerm } from './termHistory'
import {
  dollars,
  findInvoices,
  methods,
  parseAmount,
  paymentTotals,
  priorReference,
  searchFields,
  splitOldest,
  type Allocation,
  type SearchField,
} from './cashReceipt'
import './cash-receipts.css'

type Props = { ctx: Context; posted: Bill[]; initialId?: string; close: () => void }
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const usd = (cents: number) => currency.format(cents / 100)
const count = (n: number) => n + (n === 1 ? ' invoice' : ' invoices')
const pageSize = 6
const full = (bill: Bill, code: string): Allocation => ({ bill, amount: dollars(bill.balance), code })

export function CashReceipts(props: Props) {
  const { data, office } = props.ctx
  if (!data.demo || data.staging || !can(data, 'billing.read') || !can(data, 'billing.ledger')) return null
  return (
    <ReceiptEntry {...props} key={JSON.stringify([data.user.id, data.access, office, props.initialId])} />
  )
}

function ReceiptEntry({ ctx, posted, initialId, close }: Props) {
  const { data, log } = ctx
  const open = useMemo(() => posted.filter((b) => b.balance > 0), [posted])
  const lookup = useMemo(() => new Map(open.map((b) => [b.invoice.id, b])), [open])
  const offices = useMemo(() => [...new Set(open.map((b) => b.bond.office))].sort(), [open])
  const codes = ledgerOptions(data, 'Receipt')
  const defaultCode = codes.find((c) => c.code === '5')?.code || codes[0]?.code || ''
  const first = initialId && lookup.get(initialId)
  const [rows, setRows] = useState<Allocation[]>(() => (first ? [full(first, defaultCode)] : []))
  const [field, setField] = useState<SearchField>('Any')
  const [query, setQuery] = useState('')
  const [office, setOffice] = useState('')
  const [page, setPage] = useState(0)
  const [show, setShow] = useState(!first)
  const [amount, setAmount] = useState<string>()
  const [when, setWhen] = useState(() => iso())
  const [bank, setBank] = useState(() => iso())
  const [method, setMethod] = useState<string>(methods[0])
  const [ref, setRef] = useState('')
  const [short, setShort] = useState(true)
  const [review, setReview] = useState(false)
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const results = useMemo(() => findInvoices(open, field, query, office), [open, field, query, office])
  const index = Math.min(page, Math.max(0, Math.ceil(results.length / pageSize) - 1))
  const visible = results.slice(index * pageSize, (index + 1) * pageSize)
  const selected = new Set(rows.map((r) => r.bill.invoice.id))
  const { lines, items, applied, outstanding, flagged } = paymentTotals(rows, short)
  const receipt = amount ?? (rows.length ? dollars(outstanding) : '')
  const total = parseAmount(receipt)
  const remainder = (total ?? 0) - applied
  const stale = rows.some((r) => {
    const current = lookup.get(r.bill.invoice.id)
    return !current || current.balance !== r.bill.balance || current.bond.updatedAt !== r.bill.bond.updatedAt
  })
  const check = method === 'CHECK'
  const codeName = (code: string) => codes.find((c) => c.code === code)?.name
  const hasInvalid = lines.some((r) => r.invalid)
  const error = () => {
    if (stale) return 'An invoice changed. Clear the receipt and select the current invoices.'
    if (!codes.length || items.some((r) => !codeName(r.code)))
      return 'Select an active cash receipt code. Your administrator can enable one in Code tables.'
    if (!rows.length) return 'Add an invoice to get started.'
    if (!total) return 'Enter a positive receipt amount with up to two decimals.'
    if (hasInvalid) return 'Enter valid amounts up to each outstanding balance, with at most two decimals.'
    if (!when || !bank) return 'Enter the receipt and bank deposit dates.'
    if (remainder > 0) return 'Apply the full receipt before reviewing.'
    if (remainder < 0) return 'The amount applied exceeds the receipt.'
    if (check && !ref.trim()) return 'Enter the check number.'
    const duplicate = items.find((r) => priorReference(r.bill, ref))
    if (duplicate) return 'This reference was already used on ' + duplicate.bill.invoice.number + '.'
    return ''
  }
  const problem = error()
  const summary = usd(applied) + (items.length === 1 ? ' to ' : ' across ') + count(items.length)
  const reset = () => {
    setRows([])
    setAmount(undefined)
    setWhen(iso())
    setBank(iso())
    setRef('')
    setMethod(methods[0])
    setShort(true)
    setField('Any')
    setQuery('')
    setOffice('')
    setPage(0)
    setReview(false)
    setSuccess('')
    setDirty(false)
    setShow(true)
    requestAnimationFrame(() => search.current?.focus())
  }
  function leave(back: boolean) {
    if (busy || (dirty && !window.confirm('Discard the unposted receipt?'))) return
    if (back) close()
    else {
      void log('Cleared receipt form', count(rows.length))
      reset()
    }
  }
  function change() {
    setDirty(true)
    setSuccess('')
  }
  function add(bills: Bill[]) {
    const additions = bills.filter((b) => !selected.has(b.invoice.id))
    if (!additions.length || additions.length + rows.length > 500) return
    change()
    const pending = amount === undefined ? null : Math.max(0, remainder)
    const extra = additions.map((b) => full(b, defaultCode))
    setRows([...rows, ...(pending === null ? extra : splitOldest(extra, pending))])
    void log(
      'Added invoices to cash receipt',
      count(additions.length),
      additions.length === 1 ? additions[0].bond.id : undefined,
    )
  }
  function remove(id: string) {
    change()
    void log(
      'Removed invoice from unposted receipt',
      lookup.get(id)?.invoice.number || 'Invoice',
      lookup.get(id)?.bond.id,
    )
    setRows(rows.filter((r) => r.bill.invoice.id !== id))
    if (rows.length === 1) setShow(true)
  }
  function update(id: string, patch: Partial<Pick<Allocation, 'amount' | 'code'>>) {
    change()
    setRows(rows.map((r) => (r.bill.invoice.id === id ? { ...r, ...patch } : r)))
  }
  const changeStep = (next: boolean) => {
    setReview(next)
    void log(next ? 'Reviewed cash receipt' : 'Returned to receipt entry', summary)
    requestAnimationFrame(() => title.current?.focus())
  }
  async function post() {
    if (!review || busy || problem || !total) return
    const entries = items.map(({ bill, code, cents }) => ({
      invoiceId: bill.invoice.id,
      kind: 'Receipt',
      reference: ref.trim(),
      amount: cents / 100,
      paidBy: method,
      date: when,
      depositDate: bank,
      ledgerCode: code,
      expectedBalance: bill.balance,
    }))
    setBusy(true)
    try {
      const saved = await ctx.save(
        'receipts',
        { entries, cashReceipt: { amount: total / 100, shortPay: short } },
        'Cash receipt posted',
      )
      if (saved) {
        reset()
        setSuccess('Posted ' + summary + '. Ready for the next receipt.')
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="finance cash-desk">
      <div className="page-head">
        <div>
          <h1 ref={title} tabIndex={-1}>
            {review ? 'Review cash receipt' : 'Cash receipts'}
          </h1>
          <p className="muted">
            {ctx.office || 'All offices'} ·{' '}
            {review
              ? 'Confirm the allocations below. Posting changes the shared demo ledger.'
              : 'Sample payments only. No money moves.'}
          </p>
        </div>
        <button className="btn" onClick={() => leave(true)} disabled={busy}>
          <ArrowLeft /> Accounting
        </button>
      </div>
      {success && (
        <div role="status" className="cash-success">
          <Check size={16} />
          {success}
        </div>
      )}
      {!review && (
        <section className="panel cash-lookup" aria-label="Find open invoices">
          <form
            className="fin-toolbar"
            onSubmit={(event) => {
              event.preventDefault()
              void log(
                'Searched for receipt invoices',
                [field, office || ctx.office || 'All offices', count(results.length)].join(' · '),
              )
              if (
                query.trim() &&
                results.length === 1 &&
                (rows.length < 500 || selected.has(results[0].invoice.id))
              ) {
                add(results)
                setShow(false)
              } else {
                setShow(true)
                setPage(0)
              }
            }}
          >
            <label className="field">
              Search by
              <select
                value={field}
                onChange={(e) => {
                  setField(e.target.value as SearchField)
                  setPage(0)
                  setShow(true)
                }}
              >
                {searchFields.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
            <label className="field cash-criteria">
              Search criteria
              <input
                type="search"
                ref={search}
                value={query}
                placeholder={field === 'Any' ? 'Bond, case, invoice or principal' : field}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setPage(0)
                  setShow(true)
                }}
              />
            </label>
            <label className="field">
              Office
              <select
                value={office}
                disabled={!!ctx.office}
                onChange={(e) => {
                  setOffice(e.target.value)
                  setPage(0)
                  setShow(true)
                }}
              >
                <option value="">{ctx.office || 'All offices'}</option>
                {!ctx.office && offices.map((o) => <option key={o}>{o}</option>)}
              </select>
            </label>
            <button className="btn primary" type="submit">
              <Search />
              Find records
            </button>
          </form>
          {show && (
            <>
              <div className="cash-result-heading">
                <span aria-live="polite">
                  {results.length
                    ? count(results.length) + ' with an open balance'
                    : 'No matching open invoices'}
                </span>
                {visible.some((b) => !selected.has(b.invoice.id)) && visible.length > 1 && (
                  <button
                    className="text-link"
                    disabled={new Set([...selected, ...visible.map((b) => b.invoice.id)]).size > 500}
                    onClick={() => add(visible)}
                  >
                    <Plus size={14} />
                    Add page
                  </button>
                )}
                {results.length > pageSize && (
                  <div className="cash-pages">
                    <button
                      className="icon-btn"
                      disabled={!index}
                      aria-label="Previous invoices"
                      onClick={() => setPage(index - 1)}
                    >
                      <ChevronLeft />
                    </button>
                    {index + 1} / {Math.ceil(results.length / pageSize)}
                    <button
                      className="icon-btn"
                      disabled={(index + 1) * pageSize >= results.length}
                      aria-label="Next invoices"
                      onClick={() => setPage(index + 1)}
                    >
                      <ChevronRight />
                    </button>
                  </div>
                )}
                {rows.length > 0 && (
                  <button className="btn small" onClick={() => setShow(false)}>
                    Done
                  </button>
                )}
              </div>
              <div className="cash-options">
                {visible.map((b) => {
                  const id = b.invoice.id,
                    included = selected.has(id)
                  return (
                    <button
                      key={id}
                      aria-pressed={included}
                      disabled={!included && rows.length >= 500}
                      onClick={() => (included ? remove(id) : add([b]))}
                    >
                      {included ? <Check /> : <Plus />}
                      <span>
                        <strong>{b.invoice.number}</strong> · {b.bond.number || b.bond.caseNumber}
                        <small>
                          {[b.principal?.name, b.bond.office, b.bond.caseNumber].filter(Boolean).join(' · ')}
                        </small>
                        {b.invoice.termSnapshot && (
                          <small>Effective term · {effectiveTerm(b.invoice.termSnapshot)}</small>
                        )}
                      </span>
                      <span>
                        {usd(b.balance)}
                        <small>Due {date(b.invoice.due)}</small>
                      </span>
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </section>
      )}
      <section className="panel cash-allocation">
        {review ? (
          <dl className="cash-details cash-review">
            <div>
              <dt>C/R amount</dt>
              <dd>{usd(total ?? 0)}</dd>
            </div>
            <div>
              <dt>C/R date</dt>
              <dd>{date(when)}</dd>
            </div>
            <div>
              <dt>Bank deposit date</dt>
              <dd>{date(bank)}</dd>
            </div>
            <div>
              <dt>Paid by</dt>
              <dd>{method}</dd>
            </div>
            <div>
              <dt>{check ? 'Check #' : 'Reference'}</dt>
              <dd>{ref.trim() || '—'}</dd>
            </div>
          </dl>
        ) : (
          <div className="cash-details" onChange={change}>
            <label className="field">
              C/R amount ($)
              <input
                type="text"
                inputMode="decimal"
                maxLength={16}
                placeholder="0.00"
                value={receipt}
                onChange={(e) => {
                  const input = e.target.value
                  setAmount(input)
                  if (rows.length === 1) {
                    const cents = parseAmount(input)
                    const { bill } = rows[0]
                    update(bill.invoice.id, {
                      amount: cents !== null && cents > bill.balance ? dollars(bill.balance) : input,
                    })
                  }
                }}
              />
            </label>
            <label className="field">
              C/R date
              <input type="date" value={when} onChange={(e) => setWhen(e.target.value)} />
            </label>
            <label className="field">
              Bank deposit date
              <input type="date" value={bank} onChange={(e) => setBank(e.target.value)} />
            </label>
            <label className="field">
              Paid by
              <select value={method} onChange={(e) => setMethod(e.target.value)}>
                {methods.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <label className="field">
              {check ? 'Check #' : 'Reference'}
              <input
                value={ref}
                maxLength={120}
                required={check}
                placeholder={check ? 'Required' : 'Optional'}
                onChange={(e) => setRef(e.target.value)}
              />
            </label>
          </div>
        )}
        <div className="cash-tools">
          <label>
            <input
              type="checkbox"
              disabled={review}
              checked={short}
              onChange={(e) => {
                change()
                setShort(e.target.checked)
              }}
            />{' '}
            Check for subagent short pay
          </label>
          {!review && rows.length > 0 && (
            <>
              <button
                className="btn small"
                disabled={!total || stale}
                onClick={() => {
                  if (!total) return
                  change()
                  setRows(splitOldest(rows, total))
                  void log('Allocated cash receipt by due date', count(rows.length))
                }}
              >
                Apply oldest first
              </button>
              <button
                className="btn small"
                disabled={!applied || hasInvalid || !remainder}
                onClick={() => {
                  change()
                  setAmount(dollars(applied))
                }}
              >
                Use applied total
              </button>
            </>
          )}
        </div>
        {flagged > 0 && (
          <p className="cash-note">
            {count(flagged)} with a remaining balance and a subagent. Verify the payment split. No automatic
            adjustment will be made.
          </p>
        )}
        {rows.length > 0 && (
          <div className="table-scroll">
            <table aria-label="Receipt allocations">
              <thead>
                <tr>
                  <th>Invoice / Bond</th>
                  <th>Due / Effective term</th>
                  <th className="fin-money">Outstanding</th>
                  <th className="fin-money">Amount to apply</th>
                  <th className="fin-money">New balance</th>
                  <th>Adjustment code</th>
                  {!review && <th aria-label="Remove invoice" />}
                </tr>
              </thead>
              <tbody>
                {(review ? items : lines).map(
                  ({ bill: b, amount: value, remaining, invalid, flag, code, cents }) => {
                    const id = b.invoice.id
                    return (
                      <tr key={id}>
                        <td data-caption="Invoice / Bond">
                          <strong>{b.invoice.number}</strong> · {b.bond.number || b.bond.caseNumber}
                          <small>
                            {b.principal?.name} · {b.bond.office}
                          </small>
                          {flag && <small className="cash-note">Check short pay</small>}
                        </td>
                        <td data-caption="Due / Effective term">
                          {date(b.invoice.due)}
                          <small>{effectiveTerm(b.invoice.termSnapshot)}</small>
                        </td>
                        <td data-caption="Outstanding" className="fin-money">
                          {usd(b.balance)}
                        </td>
                        <td data-caption="Amount to apply" className="fin-money">
                          {review ? (
                            usd(cents!)
                          ) : (
                            <input
                              aria-label={'Apply to ' + b.invoice.number}
                              className="cash-input"
                              aria-invalid={invalid}
                              inputMode="decimal"
                              value={value}
                              maxLength={16}
                              onChange={(event) => update(id, { amount: event.target.value })}
                            />
                          )}
                        </td>
                        <td data-caption="New balance" className="fin-money">
                          {remaining === null ? (
                            <span className="fin-error">Check amount</span>
                          ) : (
                            usd(remaining)
                          )}
                        </td>
                        <td data-caption="Adjustment code">
                          {review ? (
                            <small>
                              {code} · {codeName(code)}
                            </small>
                          ) : (
                            <select
                              aria-label={'Adjustment code for ' + b.invoice.number}
                              value={code}
                              onChange={(e) => update(id, { code: e.target.value })}
                            >
                              {!codeName(code) && <option value={code}>Choose code</option>}
                              {codes.map((c) => (
                                <option value={c.code} key={c.id}>
                                  {c.code} · {c.name}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                        {!review && (
                          <td>
                            <button
                              className="icon-btn"
                              aria-label={'Remove ' + b.invoice.number}
                              onClick={() => remove(id)}
                            >
                              <X />
                            </button>
                          </td>
                        )}
                      </tr>
                    )
                  },
                )}
              </tbody>
            </table>
          </div>
        )}
        <div className="cash-totals">
          <div>
            <small>Outstanding</small>
            <strong>{usd(review ? items.reduce((s, r) => s + r.bill.balance, 0) : outstanding)}</strong>
          </div>
          <div>
            <small>Total to apply · {count(items.length)}</small>
            <strong>{usd(applied)}</strong>
          </div>
          <div>
            <small>{remainder < 0 ? 'Overapplied' : 'Unapplied'}</small>
            <strong className={remainder ? 'cash-note' : 'cash-balanced'}>{usd(Math.abs(remainder))}</strong>
          </div>
        </div>
        <div className="cash-footer">
          <small aria-live="polite">
            {problem ||
              (review
                ? 'Only these allocations will post.'
                : items.length !== lines.length
                  ? 'Zero-dollar rows will be skipped.'
                  : 'The receipt is fully allocated.')}
          </small>
          {review ? (
            <>
              <button className="btn" disabled={busy} onClick={() => changeStep(false)}>
                Back to edit
              </button>
              <button className="btn primary" disabled={busy || !!problem} onClick={post}>
                <Check />
                {busy ? 'Posting…' : 'Post and new'}
              </button>
            </>
          ) : (
            <>
              <button className="btn" onClick={() => leave(false)}>
                Clear
              </button>
              <button className="btn primary" disabled={!!problem} onClick={() => changeStep(true)}>
                Review receipt
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  )
}
