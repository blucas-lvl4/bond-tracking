import { useMemo, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { BookOpen, Mail, Printer } from 'lucide-react'
import type { Bond, Context, Entry, Invoice } from './types'
import { date, iso } from './common'
import { entryLabel } from './ledgerLabels'
import './bond-ledger.css'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const usd = (cents: number) => currency.format(cents / 100)
const cents = (amount: number) => Math.round(amount * 100)
type Line = {
  key: string
  invoice: Invoice
  entry?: Entry
  amount: number
  day: string
  outstanding: number
}
type Props = { ctx: Context; b: Bond }

function ledger(invoices: Invoice[], entries: Entry[], bondId: string) {
  const rows: Line[] = []
  for (const invoice of invoices) {
    if (invoice.bondId !== bondId || invoice.status !== 'Posted') continue
    const charge = cents(invoice.amount)
    const items = entries
      .filter((e) => e.invoiceId === invoice.id)
      .map((entry) => ({
        key: 'e-' + entry.id,
        entry,
        invoice,
        day: entry.date,
        amount: cents(entry.amount) * (entry.kind === 'Adjustment' ? 1 : -1),
      }))
    const outstanding = items.reduce((n, item) => n + item.amount, charge)
    rows.push({ key: 'i-' + invoice.id, invoice, day: invoice.issued, amount: charge, outstanding })
    for (const item of items) rows.push({ ...item, outstanding })
  }
  return rows.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      a.invoice.number.localeCompare(b.invoice.number) ||
      Number(!!a.entry) - Number(!!b.entry),
  )
}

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
  rows,
  selected,
  choose,
}: {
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
          <th>Type / Description</th>
          <th>Debit</th>
          <th>Credit</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, day, entry: e, invoice: i, amount, outstanding }) => (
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
              {e ? (
                <>
                  <small>{[e.reference, e.paidBy].filter(Boolean).join(' · ') || i.description}</small>
                  {e.ledgerCode && <small>Ledger code · {e.ledgerCode}</small>}
                  {e.reversalReason && <small>Reversal · {e.reversalReason}</small>}
                  {e.shortPayReview && !e.reversedBy && <small>Possible subagent short pay at posting</small>}
                  {e.kind === 'Receipt' && (
                    <>
                      <small>Bank date {date(e.depositDate)}</small>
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
                  <small>
                    Due {date(i.due)} · Outstanding {usd(outstanding)}
                  </small>
                </>
              )}
            </td>
            <td>{amount > 0 ? usd(amount) : '—'}</td>
            <td>{amount < 0 ? usd(-amount) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function BondLedger({ ctx, b }: Props) {
  if (!ctx.data.demo || ctx.data.staging || b.legacy) return null
  return <PostedLedger key={b.id} ctx={ctx} b={b} />
}

function PostedLedger({ ctx, b }: Props) {
  const rows = useMemo(
    () => ledger(ctx.data.invoices, ctx.data.entries, b.id),
    [ctx.data.invoices, ctx.data.entries, b.id],
  )
  const [keys, setKeys] = useState(new Set<string>())
  const [email, setEmail] = useState<'preview' | 'simulated' | ''>('')
  const [print, setPrint] = useState<'ledger' | 'invoices' | ''>('')
  if (!rows.length) return null
  const selected = rows.filter((r) => keys.has(r.key))
  const invoices = [...new Set(selected.map((r) => r.invoice))]
  const all = selected.length === rows.length
  const disabled = !selected.length
  const term = `Bond effective ${date(b.effective)} · Anniversary ${date(b.anniversary)}`
  const name = b.number || 'Case ' + b.caseNumber
  const principal = ctx.data.parties.find((p) => p.id === b.principal)
  const audit = (action: string) =>
    void ctx.log(
      action,
      [
        name,
        selected.length + ' entries',
        invoices.map((i) => i.number).join(', '),
        selected.map((r) => r.key).join(', '),
      ]
        .join(' · ')
        .slice(0, 4000),
      b.id,
    )
  function select(next: Set<string>) {
    setKeys(next)
    setEmail('')
  }
  function printSelected(mode: 'ledger' | 'invoices') {
    if (disabled) return
    audit(mode === 'ledger' ? 'Requested selected ledger print' : 'Requested selected invoice report')
    flushSync(() => setPrint(mode))
    try {
      window.print()
    } finally {
      setPrint('')
    }
  }
  return (
    <section className="bs-section bl">
      <div className="bs-strip">
        <h3>
          <BookOpen />
          Posted transactions
        </h3>
        <label>
          <input
            type="checkbox"
            checked={all}
            ref={(input) => {
              if (input) input.indeterminate = !all && !disabled
            }}
            onChange={() => select(new Set(all ? [] : rows.map((r) => r.key)))}
          />{' '}
          Select all
        </label>
      </div>
      <small>{term}</small>
      <div className="table-scroll">
        <Lines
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
          {selected.length} of {rows.length} selected
        </b>
        {!disabled && <Totals rows={selected} />}
      </div>
      <div className="bl-actions">
        <button
          type="button"
          className="btn small"
          disabled={disabled}
          onClick={() => printSelected('ledger')}
        >
          <Printer />
          Print ledger
        </button>
        <button
          type="button"
          className="btn small"
          disabled={disabled}
          onClick={() => printSelected('invoices')}
        >
          <Printer />
          Print invoices ({invoices.length})
        </button>
        <button
          type="button"
          className="btn small"
          disabled={disabled}
          aria-expanded={!!email}
          onClick={() => {
            if (!email) audit('Previewed ledger email')
            setEmail(email ? '' : 'preview')
          }}
        >
          <Mail />
          Email ledger · Demo
        </button>
      </div>
      <small>
        The ledger includes selected rows. Invoice reports include all transactions on each linked invoice.
      </small>
      {email && (
        <div className="bl-email">
          <strong>Sample email · ledger@example.invalid</strong>
          <p>Bond {name} · Ledger report</p>
          <p>
            Attached is the ledger for {name} with {selected.length} selected{' '}
            {selected.length === 1 ? 'transaction' : 'transactions'}.
          </p>
          <Totals rows={selected} />
          <details
            onToggle={(e) => {
              if (e.currentTarget.open) audit('Previewed ledger attachment')
            }}
          >
            <summary>Preview attached ledger</summary>
            <div className="table-scroll">
              <Lines rows={selected} />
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
      {print &&
        createPortal(
          <div className="fin-print bl-print">
            {(print === 'ledger' ? [null] : invoices).map((invoice) => {
              const items = invoice ? rows.filter((r) => r.invoice.id === invoice.id) : selected
              return (
                <section key={invoice?.id || 'ledger'}>
                  <header>
                    <strong>Bond Services · Sample report</strong>
                    <b>{date(iso())}</b>
                  </header>
                  <h1>{invoice ? 'Invoice ' + invoice.number : 'Selected ledger entries'}</h1>
                  <p>
                    Bond {name} · {b.type} · {b.office}
                  </p>
                  <p>
                    {principal?.name} · {b.surety}
                  </p>
                  <p>{term}</p>
                  <Lines rows={items} />
                  <Totals rows={items} />
                  {invoice && <h3>Invoice outstanding {usd(items[0].outstanding)}</h3>}
                </section>
              )
            })}
          </div>,
          document.body,
        )}
    </section>
  )
}
