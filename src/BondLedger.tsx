import { useMemo, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { BookOpen, ChevronRight, Download, Mail, Printer, ReceiptText } from 'lucide-react'
import type { Bond, Context } from './types'
import { can, date, downloadCSV, iso } from './common'
import { entryLabel } from './ledgerLabels'
import { effectiveTerm } from './termHistory'
import {
  detailCsv,
  ledgerCsv,
  paymentInfo,
  postedLedger,
  type Detail,
  type LedgerLine as Line,
} from './ledgerDetail'
import './bond-ledger.css'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const usd = (cents: number) => currency.format(cents / 100)
type Props = { ctx: Context; b: Bond }

function Totals({ rows }: { rows: Line[] }) {
  const debit = rows.reduce((n, r) => n + Math.max(r.amount, 0), 0)
  const credit = rows.reduce((n, r) => n + Math.max(-r.amount, 0), 0)
  return (
    <div className="bl-totals">
      <span>
        Debit <b>{usd(debit)}</b>
      </span>
      <span>
        Credit <b>{usd(credit)}</b>
      </span>
      <span>
        Net <b>{usd(debit - credit)}</b>
      </span>
    </div>
  )
}

function Lines({
  bond,
  rows,
  selected,
  choose,
}: {
  bond: Bond
  rows: Line[]
  selected?: Set<string>
  choose?: (key: string) => void
}) {
  return (
    <table className="bl-lines" aria-label={choose ? 'Posted ledger transactions' : 'Ledger report'}>
      <thead>
        <tr>
          {choose && <th aria-label="Select" />}
          <th>Date</th>
          <th>Invoice · Type / Description</th>
          <th>Debit</th>
          <th>Credit</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, day, entry: e, invoice: i, amount, outstanding }) => {
          const info = e && paymentInfo(bond, e)
          return (
            <tr key={key} data-checked={selected?.has(key)}>
              {choose && (
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Select ${e?.kind || 'invoice'} ${i.number} ${e?.reference || ''} ${date(day)} ${usd(Math.abs(amount))}`}
                    checked={selected?.has(key)}
                    onChange={() => choose(key)}
                  />
                </td>
              )}
              <td>{date(day)}</td>
              <td>
                <strong>{e ? entryLabel(e) : 'Invoice'}</strong> · {i.number}
                {i.termSnapshot && (
                  <small>
                    {i.termSnapshot.kind} term · {effectiveTerm(i.termSnapshot)}
                  </small>
                )}
                {e ? (
                  <>
                    <small>{[e.reference, e.paidBy].filter(Boolean).join(' · ') || i.description}</small>
                    {e.returnCheck && (
                      <small>
                        Check {e.returnCheck} · {date(e.returnCheckDate || '')}
                      </small>
                    )}
                    {e.ledgerCode && <small>Ledger code · {e.ledgerCode}</small>}
                    {e.reversalReason && <small>Reversal · {e.reversalReason}</small>}
                    {e.shortPayReview && !e.reversedBy && (
                      <small>Possible subagent short pay at posting</small>
                    )}
                    {e.kind === 'Receipt' && (
                      <>
                        <small>Bank date {date(e.depositDate)}</small>
                        {info && (
                          <small>
                            {info.payee} · {info.rate}% · Est. share {usd(info.estimate)}
                          </small>
                        )}
                        {e.originalDepositDate !== undefined && e.originalDepositDate !== e.depositDate && (
                          <small>Original bank date {date(e.originalDepositDate)}</small>
                        )}
                        <small>
                          Paid surety {date(e.suretyDate || '')} · Check {e.suretyCheck || '—'}
                        </small>
                      </>
                    )}
                    {e.originalDate && e.originalDate !== day && (
                      <small>Originally posted {date(e.originalDate)}</small>
                    )}
                  </>
                ) : (
                  <>
                    <small>{i.description || 'Bond premium'}</small>
                    {i.ledgerCode && <small>Ledger code · {i.ledgerCode}</small>}
                    <small>
                      Due {date(i.due)} · Outstanding {usd(outstanding)}
                    </small>
                  </>
                )}
              </td>
              <td>{amount > 0 ? usd(amount) : '—'}</td>
              <td>{amount < 0 ? usd(-amount) : '—'}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

type OpenDetail = Pick<ReturnType<typeof postedLedger>, 'open' | 'current' | 'future'>
function Outstanding({ data, inspect }: { data: OpenDetail; inspect?: (row: Detail) => void }) {
  const { open, current, future } = data
  return (
    <>
      <div className="bl-summary">
        <b>
          {open.length} open {open.length === 1 ? 'invoice' : 'invoices'}
        </b>
        <div className="bl-totals">
          <span>
            Current <b>{usd(current)}</b>
          </span>
          <span>
            Future <b>{usd(future)}</b>
          </span>
          <span>
            Net <b>{usd(current + future)}</b>
          </span>
        </div>
      </div>
      {!open.length ? (
        <p className="bs-empty">All posted invoices have a zero balance.</p>
      ) : (
        <div className="table-scroll">
          <table className="bl-detail" aria-label="Outstanding invoice detail">
            <thead>
              <tr>
                <th>Invoice / Due / Effective term</th>
                <th>Charge</th>
                <th>Receipts</th>
                <th>Adj.</th>
                <th>Returns</th>
                <th>Balance</th>
              </tr>
            </thead>
            <tbody>
              {open.map((row) => (
                <tr key={row.invoice.id}>
                  <td>
                    {inspect ? (
                      <button
                        type="button"
                        className="bs-link"
                        aria-label={'View activity for ' + row.invoice.number}
                        onClick={() => inspect(row)}
                      >
                        {row.invoice.number}
                        <ChevronRight size={13} />
                      </button>
                    ) : (
                      row.invoice.number
                    )}
                    <small>{date(row.invoice.due)}</small>
                    <small>{effectiveTerm(row.invoice.termSnapshot)}</small>
                  </td>
                  <td>{usd(row.charge)}</td>
                  <td>{usd(row.receipts)}</td>
                  <td>{usd(row.adjustments)}</td>
                  <td>{usd(row.returns)}</td>
                  <td>
                    <b>{usd(row.balance)}</b>
                    <small>
                      {row.balance < 0 ? 'Credit · ' : ''}
                      {row.bucket}
                    </small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <small>
        Posted balances include credits. Receipts include reversals. Future balances fall due after{' '}
        {date(iso())}.
      </small>
    </>
  )
}

export function BondLedger({ ctx, b }: Props) {
  if (!ctx.data.demo || ctx.data.staging || b.legacy || !can(ctx.data, 'billing.read')) return null
  return <PostedLedger key={b.id} ctx={ctx} b={b} />
}

function PostedLedger({ ctx, b }: Props) {
  const today = iso()
  const data = useMemo(
    () => postedLedger(ctx.data.invoices, ctx.data.entries, b.id, today),
    [ctx.data.invoices, ctx.data.entries, b.id, today],
  )
  const [view, setView] = useState<'all' | 'open' | 'activity'>('all')
  const [invoiceId, setInvoice] = useState('')
  const [keys, setKeys] = useState(new Set<string>())
  const [email, setEmail] = useState<'preview' | 'simulated' | ''>('')
  type Print = 'ledger' | 'invoices' | 'detail'
  const [print, setPrint] = useState<Print | ''>('')
  if (!data.rows.length) return null
  const focus = view === 'activity' ? data.rows.find((r) => r.invoice.id === invoiceId)?.invoice : undefined
  const rows = focus ? data.rows.filter((r) => r.invoice.id === invoiceId) : data.rows
  const selected = rows.filter((r) => keys.has(r.key))
  const items = selected.length ? selected : rows
  const invoices = [...new Set(selected.map((r) => r.invoice))]
  const all = selected.length === rows.length
  const summary = view === 'open'
  const term = focus
    ? 'Effective term · ' + effectiveTerm(focus.termSnapshot)
    : 'Bond effective date · ' + date(b.effective) + ' · Current anniversary · ' + date(b.anniversary)
  const name = b.number || 'Case ' + b.caseNumber
  const principal = ctx.data.parties.find((p) => p.id === b.principal)
  const label = [
    focus ? 'Invoice ' + focus.number : 'Posted ledger',
    selected.length && !all ? 'Selected entries' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const detailLabel = 'Outstanding invoice detail'
  function audit(action: string, lines = items) {
    const details = summary
      ? [detailLabel, data.open.length + ' invoices', ...data.open.map((r) => r.invoice.number)]
      : [
          focus ? 'Invoice ' + focus.number : 'Posted ledger',
          lines.length + ' entries',
          ...[...new Set(lines.map((r) => r.invoice.number))],
          ...lines.map((r) => r.key),
        ]
    void ctx.log(action, [name, ...details].join(' · ').slice(0, 4000), b.id)
  }
  function navigate(next: typeof view, row?: Detail) {
    setView(next)
    setInvoice(row?.invoice.id || '')
    setKeys(new Set())
    setEmail('')
    void ctx.log(
      row
        ? 'Viewed invoice activity'
        : next === 'open'
          ? 'Viewed outstanding invoice detail'
          : 'Viewed posted ledger',
      row ? name + ' · ' + row.invoice.number : name,
      b.id,
    )
  }
  function select(next: Set<string>) {
    audit(
      'Changed ledger selection',
      rows.filter((r) => next.has(r.key)),
    )
    setKeys(next)
    setEmail('')
  }
  function printRows(mode: Print) {
    if (mode === 'invoices' && !invoices.length) return
    audit(
      mode === 'detail'
        ? 'Requested outstanding invoice print'
        : mode === 'invoices'
          ? 'Requested selected invoice report'
          : selected.length
            ? 'Requested selected ledger print'
            : 'Requested ledger print',
    )
    flushSync(() => setPrint(mode))
    try {
      window.print()
    } finally {
      setPrint('')
    }
  }
  function exportRows() {
    audit(summary ? 'Exported outstanding invoice detail CSV' : 'Exported ledger CSV')
    downloadCSV(
      'sample-' +
        (summary ? 'outstanding' : 'ledger') +
        '-' +
        name.replace(/[^a-z0-9_-]+/gi, '-') +
        '-' +
        today,
      summary ? detailCsv(b, data.open) : ledgerCsv(b, items),
    )
  }
  const reportHeader = (
    <header>
      <strong>Bond Services · Sample report</strong>
      <b>{date(today)}</b>
    </header>
  )
  const context = (
    <>
      <p>
        Bond {name} · {b.type} · {b.office}
      </p>
      <p>
        {principal?.name} · {b.surety}
      </p>
      <p>{term}</p>
    </>
  )
  return (
    <section className="bs-section bl">
      <div className="bs-strip">
        <h3>
          <BookOpen />
          {summary ? detailLabel : 'Posted transactions'}
        </h3>
        <button
          type="button"
          className="btn small"
          title={summary ? 'Show all posted transactions' : detailLabel}
          aria-pressed={summary}
          onClick={() => navigate(summary ? 'all' : 'open')}
        >
          <ReceiptText />
          {summary ? 'All transactions' : 'Invoice O/S detail'}
        </button>
      </div>
      <small>{term}</small>
      {!summary && !focus && rows.some((r) => !r.invoice.termSnapshot) && (
        <small>Effective terms appear only for invoices with recorded dates.</small>
      )}
      {summary ? (
        <>
          <Outstanding data={data} inspect={(row) => navigate('activity', row)} />
          <div className="bl-actions">
            <button
              type="button"
              className="btn small"
              disabled={!data.open.length}
              onClick={() => printRows('detail')}
            >
              <Printer />
              Print outstanding
            </button>
            <button type="button" className="btn small" disabled={!data.open.length} onClick={exportRows}>
              <Download />
              Export CSV
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="bl-summary">
            {focus ? (
              <>
                <b>Activity · {focus.number}</b>
                <button type="button" className="bs-link" onClick={() => navigate('all')}>
                  All transactions
                </button>
              </>
            ) : (
              <b>
                {rows.length} posted {rows.length === 1 ? 'entry' : 'entries'}
              </b>
            )}
            <label>
              <input
                type="checkbox"
                checked={all}
                ref={(el) => {
                  if (el) el.indeterminate = !all && !!selected.length
                }}
                onChange={() => select(new Set(all ? [] : rows.map((r) => r.key)))}
              />
              Select all
            </label>
          </div>
          <div className="table-scroll">
            <Lines
              bond={b}
              rows={rows}
              selected={keys}
              choose={(key) => {
                const next = new Set(keys)
                if (next.has(key)) next.delete(key)
                else next.add(key)
                select(next)
              }}
            />
          </div>
          <div className="bl-summary" role="status">
            <b>
              {selected.length
                ? selected.length + ' of ' + rows.length + ' selected'
                : 'All displayed entries'}
            </b>
            <Totals rows={items} />
          </div>
          <div className="bl-actions">
            <button type="button" className="btn small" onClick={() => printRows('ledger')}>
              <Printer />
              {selected.length ? 'Print selection' : 'Print ledger'}
            </button>
            <button
              type="button"
              className="btn small"
              disabled={!invoices.length}
              onClick={() => printRows('invoices')}
            >
              <Printer />
              Print invoices ({invoices.length})
            </button>
            <button type="button" className="btn small" onClick={exportRows}>
              <Download />
              Export CSV
            </button>
            <button
              type="button"
              className="btn small"
              aria-expanded={!!email}
              onClick={() => {
                audit(email ? 'Closed ledger email' : 'Previewed ledger email')
                setEmail(email ? '' : 'preview')
              }}
            >
              <Mail />
              Email ledger · Demo
            </button>
          </div>
          <small>
            Print, export and email use the selected rows or all displayed entries if none are selected.
            Invoice reports include all activity for each selected invoice.
          </small>
          {email && (
            <div className="bl-email">
              <strong>Sample email · ledger@example.invalid</strong>
              <p>
                Bond {name} · {label}
              </p>
              <p>
                Attached is the ledger for {name} with {items.length}{' '}
                {items.length === 1 ? 'transaction' : 'transactions'}.
              </p>
              <Totals rows={items} />
              <details
                onToggle={(e) => {
                  if (e.currentTarget.open) audit('Previewed ledger attachment')
                }}
              >
                <summary>Preview attached ledger</summary>
                <div className="table-scroll">
                  <Lines rows={items} bond={b} />
                </div>
              </details>
              {email === 'preview' ? (
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    audit('Simulated ledger email')
                    setEmail('simulated')
                  }}
                >
                  Simulate send
                </button>
              ) : (
                <strong role="status">Simulation complete. No email was sent.</strong>
              )}
            </div>
          )}
        </>
      )}
      {print &&
        createPortal(
          <div className="fin-print bl-print">
            {print === 'detail' ? (
              <section>
                {reportHeader}
                <h1>{detailLabel}</h1>
                {context}
                <Outstanding data={data} />
              </section>
            ) : (
              (print === 'ledger' ? [null] : invoices).map((invoice) => {
                const transactions = invoice ? rows.filter((r) => r.invoice.id === invoice.id) : items
                return (
                  <section key={invoice?.id || 'ledger'}>
                    {reportHeader}
                    <h1>{invoice ? 'Invoice ' + invoice.number : label}</h1>
                    {context}
                    <Lines rows={transactions} bond={b} />
                    <Totals rows={transactions} />
                    {invoice && <h3>Invoice outstanding {usd(transactions[0].outstanding)}</h3>}
                  </section>
                )
              })
            )}
          </div>,
          document.body,
        )}
    </section>
  )
}
