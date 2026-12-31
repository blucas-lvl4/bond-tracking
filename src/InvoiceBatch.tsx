import { invoicePlan, emailGroups } from './bondResults'
import { rememberRun, reviewRuns, type InvoiceRun } from './invoiceRuns'
import { delivery } from './partyDirectory'
import { useState } from 'react'
import { Mail, Printer } from 'lucide-react'
import type { Bill } from './Finance'
import type { Context } from './types'
import { date, iso } from './common'

const countLabel = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's')
let tabRuns: InvoiceRun[] = []
function runLabel(run: ReturnType<typeof reviewRuns>[number]) {
  return [
    '#' + run.id,
    new Date(run.at).toLocaleString(),
    run.batch,
    run.kind,
    countLabel(run.rows.length, 'invoice'),
  ].join(' · ')
}
const money = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
function Summary({ bills, scope }: { bills: Bill[]; scope: string }) {
  return (
    <section>
      <header>
        <strong>Bond Services · Sample invoice summary</strong>
        <b>{date(iso())}</b>
      </header>
      <h1>{scope}</h1>
      <table>
        <thead>
          <tr>
            <th>Invoice</th>
            <th>Bond</th>
            <th>Recipient</th>
            <th>Due</th>
            <th>Amount</th>
            <th>Balance</th>
          </tr>
        </thead>
        <tbody>
          {bills.map((b) => (
            <tr key={b.invoice.id}>
              <td>{b.invoice.number}</td>
              <td>{b.bond.number || b.bond.caseNumber}</td>
              <td>{b.recipient?.name || b.bond.otherRecipient || 'Unassigned'}</td>
              <td>{date(b.invoice.due)}</td>
              <td>{money(Math.round(b.invoice.amount * 100))}</td>
              <td>{money(b.balance)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4}>{countLabel(bills.length, 'invoice')}</td>
            <td>{money(bills.reduce((n, b) => n + Math.round(b.invoice.amount * 100), 0))}</td>
            <td>{money(bills.reduce((n, b) => n + b.balance, 0))}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  )
}
type Props = {
  ctx: Context
  bills: Bill[]
  scope: string
  printInvoices: (bills: Bill[]) => boolean
  print: (node: React.ReactNode, target: string) => Promise<void>
  close: () => void
}
export function InvoiceBatch({ ctx, bills, scope, printInvoices, print, close }: Props) {
  const [recipient, choose] = useState('')
  const [month, period] = useState('')
  const [unpaid, filter] = useState(true)
  const [sent, setSent] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(tabRuns)
  const [runId, selectRun] = useState(0)
  const previous = reviewRuns(history, ctx, bills)
  const run = previous.find((item) => item.id === runId)
  const source = runId ? (run?.rows ?? []) : bills
  function review(id: number) {
    const selected = previous.find((item) => item.id === id)
    selectRun(id)
    choose('')
    period('')
    filter(selected?.outstanding ?? true)
    if (selected) void ctx.log('Reviewed previous invoice batch', runLabel(selected))
    else void ctx.log('Returned to current invoice batch', scope)
  }
  function remember(kind: InvoiceRun['kind'], invoices: Bill[]) {
    tabRuns = rememberRun(tabRuns, ctx, kind, invoices, unpaid)
    setHistory(tabRuns)
    if (runId && !tabRuns.some((item) => item.id === runId)) selectRun(tabRuns[0].id)
  }
  const names = new Map(
    source.map((b) => [
      b.recipient?.id || b.bond.otherRecipient || 'other',
      b.recipient?.name || b.bond.otherRecipient || 'Unassigned',
    ]),
  )
  const rows = source.filter(
    (b) =>
      (!unpaid || b.balance > 0) &&
      (!month || b.invoice.issued.startsWith(month)) &&
      (!recipient || recipient === (b.recipient?.id || b.bond.otherRecipient || 'other')),
  )
  const addresses = invoicePlan(
    rows.map((b) => b.bond),
    rows,
    ctx.data.officePrint,
  )
  const targets = new Set(addresses.eligible.map((b) => b.invoice.id))
  const groups = emailGroups(addresses.eligible, targets)
  const skipped = rows.length - targets.size
  const details = new Map(
    [...addresses.eligible, ...addresses.skipped].map((b) => [b.invoice.id, b.reason || b.email]),
  )
  const title = [
    scope,
    run && 'Run #' + run.id,
    month,
    names.get(recipient),
    unpaid ? 'Outstanding' : 'All posted',
  ]
    .filter(Boolean)
    .join(' · ')
  function requestPrint() {
    if (!printInvoices(rows)) return
    remember('Print request', rows)
    if (run)
      void ctx.log('Requested invoice batch reprint', runLabel(run) + ' · ' + rows.length + ' selected')
  }
  async function simulate() {
    if (busy || !groups.length) return
    setBusy(true)
    try {
      const all = addresses.eligible
      for (let i = 0; i < all.length; i += 8) {
        await ctx.log(
          run ? 'Simulated batch invoice resend' : 'Simulated batch invoice email',
          (
            (run ? 'Run #' + run.id + ' · ' : '') +
            all
              .slice(i, i + 8)
              .map((b) => b.invoice.number)
              .join(', ')
          ).slice(0, 4000),
        )
      }
      remember('Simulated email', all)
      setSent(
        'Simulated ' +
          countLabel(groups.length, 'email') +
          ' covering ' +
          countLabel(all.length, 'invoice') +
          '. No email left the demo.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="dialog-body">
        <div className="fin-form" onChange={() => setSent('')}>
          <label className="field fin-wide">
            Previous runs
            <select
              disabled={busy || (!runId && !previous.length)}
              value={runId}
              onChange={(e) => review(Number(e.target.value))}
            >
              <option value={0}>Current invoices</option>
              {runId > 0 && !run && <option value={runId}>Run unavailable in this view</option>}
              {previous.map((item) => (
                <option key={item.id} value={item.id}>
                  {runLabel(item)}
                </option>
              ))}
            </select>
            <small className="muted">
              Print requests and simulated emails stay in this tab and clear on refresh. Only invoices
              matching the current filters appear.
              {run && ' Review current recipients and balances before continuing.'}
            </small>
          </label>
          <label className="field">
            Billing recipient
            <select disabled={busy} value={recipient} onChange={(e) => choose(e.target.value)}>
              <option value="">All recipients</option>
              {[...names.entries()]
                .sort((a, b) => a[1].localeCompare(b[1]))
                .map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            Issue month
            <input disabled={busy} type="month" value={month} onChange={(e) => period(e.target.value)} />
          </label>
          <label className="fin-wide">
            <input
              type="checkbox"
              disabled={busy}
              checked={unpaid}
              onChange={(e) => filter(e.target.checked)}
            />{' '}
            Outstanding invoices only
          </label>
          <strong className="fin-wide">
            {countLabel(rows.length, 'invoice')} · {money(rows.reduce((n, b) => n + b.balance, 0))} balance
          </strong>
          <div className="fin-wide table-scroll" style={{ maxHeight: '30vh' }}>
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Bill to</th>
                  <th>Balance</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.invoice.id}>
                    <td>
                      {b.invoice.number}
                      <small>{b.invoice.batch}</small>
                    </td>
                    <td>
                      {b.recipient?.name || b.bond.otherRecipient || 'Unassigned'}
                      <small>{b.recipient && delivery(b.recipient)}</small>
                      <small>{details.get(b.invoice.id)}</small>
                    </td>
                    <td>{money(b.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && (
              <p className="empty">No posted invoices match. Check the month and recipient.</p>
            )}
          </div>
          <p className="muted fin-wide" role="status">
            {sent ||
              'Email simulation uses example addresses only and skips mail-only contacts. ' +
                countLabel(groups.length, 'email') +
                ' · ' +
                skipped +
                ' skipped. No messages are delivered.'}
          </p>
        </div>
      </div>
      <footer className="dialog-foot">
        <button className="btn small" disabled={busy} onClick={close}>
          Done
        </button>
        <button
          className="btn small"
          disabled={!rows.length || busy}
          onClick={() =>
            void print(
              <Summary bills={rows} scope={title} />,
              ('Summary · ' + title + ' · ' + rows.length).slice(0, 4000),
            )
          }
        >
          <Printer /> Summary
        </button>
        <button className="btn small" disabled={!rows.length || busy} onClick={requestPrint}>
          <Printer /> {run ? 'Reprint invoices' : 'Print invoices'}
        </button>
        <button
          className="btn primary small"
          disabled={busy || !groups.length}
          onClick={() => void simulate()}
        >
          <Mail />
          {busy ? 'Simulating…' : sent || run ? 'Simulate resend' : 'Simulate email'}
        </button>
      </footer>
    </>
  )
}
