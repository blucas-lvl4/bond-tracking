import { useMemo, useState } from 'react'
import { ArrowRight, CheckCircle2, Mail, Printer, Search } from 'lucide-react'
import { Modal, useBooks, usePrint } from './Finance'
import { can, date, iso } from './common'
import { emailGroups, invoicePlan, sampleResults, type ResultInvoice } from './bondResults.ts'
import type { Bond, Context } from './types'
import './bond-results.css'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const dollars = (cents: number) => usd.format(cents / 100)
const count = (n: number, noun: string) => n.toLocaleString('en-US') + ' ' + noun + (n === 1 ? '' : 's')
const subtotal = (items: ResultInvoice[]) => dollars(items.reduce((n, b) => n + b.balance, 0))

type Props = { ctx: Context; rows: Bond[] }
export function BondResultActions({ ctx, rows }: Props) {
  const [mode, show] = useState<'print' | 'email'>()
  const { layout, print } = usePrint(ctx.log)
  if (!ctx.data.demo || ctx.data.staging) return null
  const billing = can(ctx.data, 'billing.read')
  const results = sampleResults(rows, ctx.office)
  const scope = [ctx.office || 'All offices', count(results.length, 'matching bond')].join(' · ')
  const close = () => show(undefined)
  function open(action: 'print' | 'email') {
    show(action)
    void ctx.log(
      action === 'print' ? 'Previewed bond search printout' : 'Opened outstanding invoice emails',
      scope,
    )
  }
  function closePrint() {
    void ctx.log('Closed bond search print preview', scope)
    close()
  }
  return (
    <>
      <button className="btn br-print-trigger" disabled={!results.length} onClick={() => open('print')}>
        <Printer />
        Print results
      </button>
      {billing && (
        <button className="btn br-email-trigger" disabled={!results.length} onClick={() => open('email')}>
          <Mail />
          Email outstanding invoices
        </button>
      )}
      {mode === 'print' && (
        <Modal title="Print bond search results" subtitle={scope} close={closePrint}>
          <div className="dialog-body br-results">
            <p className="br-info">
              Includes every page in the current sort order. The printout contains sample data.
            </p>
            <div className="table-scroll br-table">
              <ResultsTable ctx={ctx} rows={results} />
            </div>
          </div>
          <div className="dialog-foot">
            <button className="btn" onClick={closePrint}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={!results.length}
              onClick={() =>
                void print(
                  <section className="br-paper">
                    <header>
                      <strong>Bond Services · Sample data</strong>
                      <b>{date(iso())}</b>
                    </header>
                    <h1>Bond search results</h1>
                    <p>{scope}</p>
                    <ResultsTable ctx={ctx} rows={results} />
                  </section>,
                  'Bond search results · ' + scope,
                )
              }
            >
              <Printer />
              Print all results
            </button>
          </div>
        </Modal>
      )}
      {mode === 'email' && billing && <Emails ctx={ctx} rows={results} scope={scope} close={close} />}
      {layout}
    </>
  )
}
function ResultsTable({ ctx, rows }: Props) {
  const parties = new Map(ctx.data.parties.map((p) => [p.id, p.name || p.company]))
  const total = rows.reduce((n, b) => n + Math.round(b.amount * 100), 0)
  return (
    <table aria-label="Bond search results">
      <thead>
        <tr>
          {[
            'Bond #',
            'Case #',
            'Status',
            'Bond type',
            'Class',
            'Principal',
            'Obligee',
            'Office',
            'Bond amount',
          ].map((t) => (
            <th scope="col" key={t}>
              {t}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((b) => (
          <tr key={b.id}>
            <td>{b.number || 'Unassigned'}</td>
            <td>{b.caseNumber || '—'}</td>
            <td>{b.status}</td>
            <td>{b.type}</td>
            <td>{b.category}</td>
            <td>{parties.get(b.principal) || '—'}</td>
            <td>{parties.get(b.obligee) || '—'}</td>
            <td>{b.office}</td>
            <td>{usd.format(b.amount)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={8}>Total · {count(rows.length, 'bond')}</td>
          <td>{dollars(total)}</td>
        </tr>
      </tfoot>
    </table>
  )
}

function Emails({ ctx, rows, scope, close }: Props & { scope: string; close: () => void }) {
  const { bills } = useBooks(ctx)
  const plan = useMemo(
    () => invoicePlan(rows, bills, ctx.data.officePrint),
    [rows, bills, ctx.data.officePrint],
  )
  const [step, setStep] = useState<'select' | 'review' | 'done'>('select')
  const [skipped, showSkipped] = useState(!plan.eligible.length && !!plan.skipped.length)
  const [query, search] = useState('')
  const [selected, select] = useState(new Set<string>())
  const [busy, setBusy] = useState(false)
  const groups = emailGroups(plan.eligible, selected)
  const chosen = groups.flat()
  const amount = subtotal(chosen)
  const ready = chosen.length > 0 && chosen.length === selected.size
  const summary = count(chosen.length, 'invoice') + ' · ' + count(groups.length, 'email') + ' · ' + amount
  const target = scope + ' · ' + summary + ' · ' + plan.skipped.length + ' skipped'
  const needle = query.trim().toLowerCase()
  const matches = (skipped ? plan.skipped : plan.eligible).filter(
    ({ bond, invoice, name, email, reason }) =>
      !needle ||
      [bond.number, bond.caseNumber, invoice.number, name, email, reason]
        .join(' ')
        .toLowerCase()
        .includes(needle),
  )
  const all = matches.length > 0 && matches.every((r) => selected.has(r.invoice.id))
  function toggle(lines: ResultInvoice[], checked: boolean) {
    const next = new Set(selected)
    for (const { invoice } of lines)
      if (checked) next.add(invoice.id)
      else next.delete(invoice.id)
    select(next)
  }
  function dismiss() {
    if (busy) return
    if (step !== 'done') void ctx.log('Canceled outstanding invoice emails', target)
    close()
  }
  async function proceed() {
    if (!ready || busy) return
    if (step === 'select') {
      void ctx.log('Reviewed outstanding invoice emails', target)
      setStep('review')
    } else if (step === 'review') {
      setBusy(true)
      try {
        await ctx.log('Simulated outstanding invoice emails', target)
        setStep('done')
      } finally {
        setBusy(false)
      }
    }
  }
  return (
    <Modal title="Email outstanding invoices" subtitle={scope} close={dismiss}>
      <div className="dialog-body br-emails" key={step}>
        {step === 'done' ? (
          <div className="br-done" role="status">
            <CheckCircle2 size={30} />
            <h2>Simulation complete</h2>
            <strong>{summary}</strong>
            <p>No email was sent. The ledger is unchanged.</p>
          </div>
        ) : (
          <>
            <p className="br-info">
              <Mail size={18} />
              {step === 'select'
                ? 'Demo only. Select unpaid posted invoices across all matching bonds. Use addresses at example.com, example.org, example.net or example.invalid.'
                : 'Review each sample message and its invoice attachments. No email will be sent.'}
            </p>
            {step === 'select' ? (
              <>
                <div className="br-filters">
                  <div className="windows" role="group" aria-label="Invoice eligibility">
                    {[false, true].map((v) => (
                      <button
                        key={String(v)}
                        className={skipped === v ? 'chosen' : ''}
                        aria-pressed={skipped === v}
                        onClick={() => {
                          showSkipped(v)
                          search('')
                        }}
                      >
                        {v ? 'Skipped' : 'Eligible'} ({v ? plan.skipped.length : plan.eligible.length})
                      </button>
                    ))}
                  </div>
                  <label className="search-box">
                    <Search size={16} />
                    <input
                      type="search"
                      aria-label="Search invoice recipients"
                      placeholder="Invoice, bond or recipient…"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                  </label>
                </div>
                {plan.noInvoices > 0 && <small>{count(plan.noInvoices, 'bond')} without invoices</small>}
                {!skipped && (
                  <div className="br-pick">
                    <label>
                      <input
                        type="checkbox"
                        disabled={!matches.length}
                        checked={all}
                        onChange={(e) => toggle(matches, e.target.checked)}
                      />
                      Select all {matches.length} matching
                    </label>
                    <button className="fin-link" disabled={!selected.size} onClick={() => select(new Set())}>
                      Clear selection
                    </button>
                  </div>
                )}
                <div
                  className="br-items"
                  role="group"
                  aria-label={skipped ? 'Skipped invoices' : 'Eligible invoices'}
                >
                  {matches.map((r) => (
                    <label key={r.invoice.id} className="br-row">
                      {!skipped && (
                        <input
                          aria-label={'Select ' + r.invoice.number}
                          type="checkbox"
                          checked={selected.has(r.invoice.id)}
                          onChange={(e) => toggle([r], e.target.checked)}
                        />
                      )}
                      <span>
                        <strong>{r.invoice.number}</strong>
                        <small>
                          {r.bond.number || r.bond.caseNumber} · Due {date(r.invoice.due)}
                        </small>
                      </span>
                      <span>
                        {r.name}
                        <small>
                          {r.bond.mailTo || 'Principal'}
                          {!r.reason && ' · ' + r.email}
                        </small>
                      </span>
                      <span className="br-money">
                        <strong>{dollars(r.balance)}</strong>
                        {r.reason && <small>{r.reason}</small>}
                      </span>
                    </label>
                  ))}
                  {!matches.length && (
                    <div className="empty">
                      {needle
                        ? 'No invoices match this search.'
                        : skipped
                          ? 'No invoices skipped.'
                          : 'No eligible invoices in these results.'}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="br-items">
                {groups.map((group) => {
                  const first = group[0]
                  return (
                    <article className="br-review" key={first.invoice.id}>
                      <div>
                        <strong>{first.name}</strong>
                        <small>
                          {first.email} · {first.bond.office}
                        </small>
                      </div>
                      <strong className="br-money">{subtotal(group)}</strong>
                      <div>
                        <strong>Outstanding invoices · Bond Services</strong>
                        <p>{first.message}</p>
                      </div>
                      {group.map((r) => (
                        <small key={r.invoice.id}>
                          {r.invoice.number}.pdf · {r.bond.number || r.bond.caseNumber} · Due{' '}
                          {date(r.invoice.due)} · {dollars(r.balance)}
                        </small>
                      ))}
                    </article>
                  )
                })}
              </div>
            )}
            {chosen.length !== selected.size && (
              <p className="fin-error" role="alert">
                A selected invoice is no longer eligible. Close and reopen this list to review.
              </p>
            )}
          </>
        )}
      </div>
      <div className="dialog-foot br-footer">
        {step === 'done' ? (
          <button className="btn primary" onClick={dismiss}>
            Done
          </button>
        ) : (
          <>
            <strong role="status">{summary}</strong>
            <button
              className="btn"
              disabled={busy}
              onClick={() => (step === 'select' ? dismiss() : setStep('select'))}
            >
              {step === 'select' ? 'Cancel' : 'Back'}
            </button>
            <button className="btn primary" disabled={busy || !ready} onClick={proceed}>
              {step === 'select' ? (
                <>
                  Review emails
                  <ArrowRight />
                </>
              ) : (
                <>
                  <Mail />
                  Simulate send
                </>
              )}
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}
