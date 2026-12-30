import { useState } from 'react'
import { Mail, Printer } from 'lucide-react'
import type { Bill } from './Finance'
import type { Context } from './types'
import { date, iso } from './common'

const countLabel = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's')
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
  printInvoices: (bills: Bill[]) => void
  print: (node: React.ReactNode, target: string) => Promise<void>
  close: () => void
}
export function InvoiceBatch({ ctx, bills, scope, printInvoices, print, close }: Props) {
  const [recipient, choose] = useState('')
  const [month, period] = useState('')
  const [unpaid, filter] = useState(true)
  const [sent, setSent] = useState('')
  const [busy, setBusy] = useState(false)
  const names = new Map(
    bills.map((b) => [
      b.recipient?.id || b.bond.otherRecipient || 'other',
      b.recipient?.name || b.bond.otherRecipient || 'Unassigned',
    ]),
  )
  const rows = bills.filter(
    (b) =>
      (!unpaid || b.balance > 0) &&
      (!month || b.invoice.issued.startsWith(month)) &&
      (!recipient || recipient === (b.recipient?.id || b.bond.otherRecipient || 'other')),
  )
  const groups = new Map<string, Bill[]>()
  let skipped = 0
  for (const b of rows) {
    const to = b.recipient?.email
    if (!to || !/^[-a-z\d._+]+@example\.(com|net|org|invalid)$/i.test(to) || b.balance <= 0) {
      skipped++
      continue
    }
    if (!groups.has(to)) groups.set(to, [])
    groups.get(to)!.push(b)
  }
  const title = [scope, month, names.get(recipient), unpaid ? 'Outstanding' : 'All posted']
    .filter(Boolean)
    .join(' · ')
  async function simulate() {
    if (busy || !groups.size) return
    setBusy(true)
    try {
      const all = Array.from(groups.values()).flat()
      for (let i = 0; i < all.length; i += 8) {
        await ctx.log(
          'Simulated batch invoice email',
          all
            .slice(i, i + 8)
            .map((b) => b.invoice.number)
            .join(', ')
            .slice(0, 4000),
        )
      }
      setSent(
        'Simulated ' +
          countLabel(groups.size, 'email') +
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
                      <small>{b.recipient?.email}</small>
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
              'Email simulation groups outstanding invoices by example email address. ' +
                countLabel(groups.size, 'recipient') +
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
        <button className="btn small" disabled={!rows.length || busy} onClick={() => printInvoices(rows)}>
          <Printer /> Print invoices
        </button>
        <button className="btn primary small" disabled={busy || !groups.size} onClick={() => void simulate()}>
          <Mail />
          {busy ? 'Simulating…' : sent ? 'Simulate resend' : 'Simulate email'}
        </button>
      </footer>
    </>
  )
}
