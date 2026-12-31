import { useState } from 'react'
import { billingDestination } from './bondResults'
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Link2,
  Mail,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Unlink,
  UserRoundCheck,
} from 'lucide-react'
import { date } from './common'
import type { Bill } from './Finance'
import type { Context } from './types'
import './quickbooks.css'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const dollars = (cents: number) => currency.format(cents / 100)
const invoiceAmount = (bill: Bill) => Math.round(bill.invoice.amount * 100)
const time = (at: number) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const limit = 6

type Copy = {
  ref: string
  customer: string
  number: string
  initial: number
  remaining: number
  reconciled: number
  sent?: { at: number; address: string; amount: number }
}
function emptySession() {
  return { connected: false, customers: new Map<string, string>(), invoices: new Map<string, Copy>() }
}
// Local copies survive navigation in this tab. They are discarded on a reload.
// Only client audit events use the application API. Never mutate the actual books.
type Session = ReturnType<typeof emptySession>
const sessions = new Map<string, Session>()
function blocked(bill: Bill, session: Session) {
  if (bill.invoice.status === 'Draft')
    return 'Only posted invoices can sync. Choose a posted invoice to try the demo.'
  if (bill.bond.flags.includes('No invoice')) return 'Invoicing is disabled for this bond.'
  if (!bill.recipient) return 'This invoice needs a billing contact.'
  if (bill.balance < 0) return 'Review the credit balance before syncing.'
  const copy = session.invoices.get(bill.invoice.id)
  if (
    copy &&
    (copy.initial !== bill.balance ||
      copy.customer !== session.customers.get(bill.recipient.id) ||
      copy.number !== bill.invoice.number)
  )
    return 'The source invoice changed. Reset the simulation to use the current details.'
  return ''
}
function state(bill: Bill, session: Session) {
  if (bill.invoice.status === 'Draft') return 'Draft'
  if (blocked(bill, session)) return 'Review'
  const copy = session.invoices.get(bill.invoice.id)
  if (!copy) return session.customers.has(bill.recipient!.id) ? 'Ready' : 'Unmatched'
  if (copy.remaining !== copy.reconciled) return 'Reconcile'
  if (!copy.remaining) return 'Paid'
  if (copy.remaining < copy.initial) return 'Partial'
  return 'Synced'
}

type Props = {
  ctx: Context
  scope: string
  bills: Bill[]
  initialId: string
  back: string
  close: () => void
}
export function QuickBooks({ ctx, scope, bills, initialId, back, close }: Props) {
  const user = ctx.data.user.id
  const [session, setSession] = useState(() => sessions.get(user) ?? emptySession())
  const [tab, setTab] = useState<'Invoices' | 'Outbox'>('Invoices')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(() =>
    Math.floor(
      Math.max(
        0,
        bills.findIndex((b) => b.invoice.id === initialId),
      ) / limit,
    ),
  )
  const [selected, setSelected] = useState(initialId)
  const [amount, setAmount] = useState<string>()
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>()
  if (!ctx.data.demo || ctx.data.staging) return null

  const { connected, invoices, customers } = session
  const sent = (b: Bill) => invoices.get(b.invoice.id)?.sent
  const outbox = bills.filter(sent).sort((a, b) => sent(b)!.at - sent(a)!.at)
  const sentTab = tab === 'Outbox'
  const queue = sentTab ? outbox : bills
  const matches = queue.filter((b) =>
    [
      b.invoice.number,
      b.bond.number,
      b.recipient?.name,
      billingDestination(b.bond, b.recipient).email,
      invoices.get(b.invoice.id)?.ref,
    ]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const current = Math.min(page, Math.max(0, Math.ceil(matches.length / limit) - 1))
  const visible = matches.slice(current * limit, current * limit + limit)
  const bill =
    visible.find((b) => b.invoice.id === selected) ??
    visible.find((b) => b.invoice.status === 'Posted' && b.balance > 0 && !blocked(b, session)) ??
    visible[0]
  const copy = bill && invoices.get(bill.invoice.id)
  const payment = amount ?? ((copy?.remaining ?? 0) / 100).toFixed(2)
  const customer = bill?.recipient && customers.get(bill.recipient.id)
  const issue = bill && blocked(bill, session)
  const destination = bill && billingDestination(bill.bond, bill.recipient)
  const synced = bills.filter((b) => invoices.has(b.invoice.id)).length
  const open = bills.filter((b) => state(b, session) === 'Reconcile').length

  function persist(next: Session) {
    sessions.set(user, next)
    setSession(next)
  }
  function event(action: string, text: string, error = false) {
    setNotice({ text, error })
    void ctx.log('QuickBooks demo · ' + action, bill.invoice.number + ' · ' + text, bill.bond.id)
  }
  function change(id = '') {
    setSelected(id)
    setNotice(undefined)
    setAmount(undefined)
  }
  function choose(b: Bill) {
    change(b.invoice.id)
    void ctx.log('QuickBooks demo · Viewed invoice', b.invoice.number, b.bond.id)
  }
  function toggle() {
    persist({ ...session, connected: !connected })
    setNotice(undefined)
    void ctx.log(connected ? 'Disconnected QuickBooks demo' : 'Connected QuickBooks demo', scope)
  }
  function reset() {
    persist(emptySession())
    setTab('Invoices')
    setPage(0)
    setQuery('')
    change()
    void ctx.log('Reset QuickBooks demo', 'All sample invoices')
  }
  function match() {
    if (!connected || !bill.recipient || customer || issue) return
    const id = 'C-' + (1001 + customers.size)
    persist({ ...session, customers: new Map(customers).set(bill.recipient.id, id) })
    event('Matched customer', 'Billing contact matched to ' + id + '.')
  }
  function setCopy(next: Copy) {
    persist({ ...session, invoices: new Map(invoices).set(bill.invoice.id, next) })
  }
  function sync() {
    if (!connected || issue) return
    if (!customer)
      return event('Sync blocked', 'Match the billing contact before syncing this invoice.', true)
    if (copy) return event('Duplicate prevented', copy.ref + ' is already synced. No duplicate was created.')
    if ([...invoices.values()].some((i) => i.number === bill.invoice.number))
      return event(
        'Sync blocked',
        'Another invoice already uses that number. Review the invoice before retrying.',
        true,
      )
    const ref = 'QB-' + (10001 + invoices.size)
    setCopy({
      ref,
      customer,
      number: bill.invoice.number,
      initial: bill.balance,
      remaining: bill.balance,
      reconciled: bill.balance,
    })
    event('Synced invoice', 'Created ' + ref + ' for ' + dollars(invoiceAmount(bill)) + '.')
  }
  function send() {
    if (!copy || issue || !connected || copy.sent || !copy.remaining) return
    if (!destination || destination.reason)
      return event('Email blocked', destination?.reason || 'Missing billing recipient', true)
    const address = destination.email
    setCopy({ ...copy, sent: { at: Date.now(), address, amount: copy.remaining } })
    event('Simulated email', copy.ref + ' saved to the demo outbox. No email was sent.')
  }
  function pay() {
    if (!connected || !copy || issue || copy.remaining <= 0 || copy.remaining !== copy.reconciled) return
    const cents = Math.round(Number(payment) * 100)
    if (
      !/^\d+(?:\.\d{1,2})?$/.test(payment) ||
      !Number.isSafeInteger(cents) ||
      cents <= 0 ||
      cents > copy.remaining
    )
      return event('Payment rejected', 'Enter an amount from $0.01 to ' + dollars(copy.remaining) + '.', true)
    setCopy({ ...copy, remaining: copy.remaining - cents })
    setAmount(undefined)
    event('Simulated payment', dollars(cents) + ' received in QuickBooks. Reconcile the two demo balances.')
  }
  function reconcile() {
    if (!connected || !copy || issue || copy.remaining === copy.reconciled) return
    setCopy({ ...copy, reconciled: copy.remaining })
    event(
      'Reconciled payment',
      copy.ref + ' reconciled. Both demo balances are ' + dollars(copy.remaining) + '.',
    )
  }
  return (
    <div className="finance qb">
      <button className="text-link qb-back" onClick={close}>
        <ArrowLeft size={15} />
        Back to {back}
      </button>
      <div className="page-head">
        <div>
          <h1>
            QuickBooks Online <span className="badge">Simulation</span>
          </h1>
          <p className="muted">{scope} · Sample company · No live sync, email or ledger changes.</p>
        </div>
        <div className="fin-actions">
          {connected && (
            <span className="qb-ok">
              <CheckCircle2 size={15} /> Demo connected
            </span>
          )}
          <button className={connected ? 'btn' : 'btn primary'} onClick={toggle}>
            {connected ? <Unlink /> : <Link2 />}
            {connected ? 'Disconnect' : 'Connect demo'}
          </button>
        </div>
      </div>
      <div className="qb-layout">
        <section className="panel qb-queue">
          <div className="qb-tabs">
            {(['Invoices', 'Outbox'] as const).map((name) => (
              <button
                key={name}
                aria-pressed={name === tab}
                onClick={() => {
                  setTab(name)
                  setPage(0)
                  change()
                  setQuery('')
                  void ctx.log('QuickBooks demo · Viewed ' + name.toLowerCase(), scope)
                }}
              >
                {name === 'Invoices' ? <BookOpen size={16} /> : <Mail size={16} />}
                {name}
                <span>{name === 'Invoices' ? bills.length : outbox.length}</span>
              </button>
            ))}
          </div>
          <label className="search-box">
            <Search />
            <input
              type="search"
              placeholder="Invoice, bond or customer"
              aria-label="Search demo invoices"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(0)
                change()
              }}
            />
          </label>
          <div className="qb-list">
            {visible.map((b) => {
              const message = sent(b)
              const label = state(b, session)
              return (
                <button
                  className="qb-row"
                  key={b.invoice.id}
                  aria-pressed={b === bill}
                  onClick={() => choose(b)}
                >
                  <span>
                    <b>{b.invoice.number}</b>
                    <small>{sentTab && message ? message.address : b.recipient?.name || 'Unassigned'}</small>
                  </span>
                  <span>
                    <b>{dollars(sentTab && message ? message.amount : invoiceAmount(b))}</b>
                    {sentTab && message ? (
                      <small>{time(message.at)}</small>
                    ) : (
                      <small data-state={label}>{label}</small>
                    )}
                  </span>
                </button>
              )
            })}
            {!visible.length && (
              <p className="empty">
                {sentTab && !outbox.length
                  ? 'Simulate an invoice email to see it here.'
                  : 'No matching invoices.'}
              </p>
            )}
          </div>
          <footer className="fin-pager">
            <span>
              {matches.length
                ? current * limit + 1 + '–' + (current * limit + visible.length) + ' of ' + matches.length
                : 'No results'}
            </span>
            {[-1, 1].map((n) => (
              <button
                key={n}
                className="icon-btn"
                aria-label={n < 0 ? 'Previous demo page' : 'Next demo page'}
                disabled={n < 0 ? !current : (current + 1) * limit >= matches.length}
                onClick={() => {
                  setPage(current + n)
                  change()
                  void ctx.log('QuickBooks demo · Viewed page', tab + ' · ' + (current + n + 1))
                }}
              >
                {n < 0 ? <ChevronLeft /> : <ChevronRight />}
              </button>
            ))}
          </footer>
        </section>
        {bill ? (
          <section className="panel qb-work" aria-label="Invoice preview">
            <header>
              <div>
                <small>Invoice preview{copy ? ' · ' + copy.ref : ''}</small>
                <h2>{bill.invoice.number}</h2>
              </div>
              <button className="fin-link" onClick={() => ctx.openBond(bill.bond.id)}>
                {bill.bond.number || bill.bond.caseNumber}
                <ArrowUpRight size={14} />
              </button>
            </header>
            <div className="qb-customer">
              <div>
                <small>Bill to · {bill.bond.mailTo || 'Principal'}</small>
                <strong>{bill.recipient?.name || 'Unassigned'}</strong>
                <small>
                  {destination?.reason ? 'Email unavailable · ' + destination.reason : destination?.email}
                </small>
              </div>
              {customer ? (
                <span className="qb-ok">
                  <UserRoundCheck size={16} />
                  {customer} matched
                </span>
              ) : (
                <button className="btn" onClick={match} disabled={!connected || !!issue}>
                  <UserRoundCheck />
                  Match customer
                </button>
              )}
            </div>
            <div className="qb-line">
              <div>
                <strong>{bill.invoice.description || 'Bond premium'}</strong>
                <small>
                  Issued {date(bill.invoice.issued)} · Due {date(bill.invoice.due)}
                </small>
              </div>
              <strong>{dollars(invoiceAmount(bill))}</strong>
            </div>
            {issue && (
              <p className="qb-alert">
                <AlertCircle size={16} />
                {issue}
              </p>
            )}
            {!connected && (
              <p className="muted qb-hint">
                Connect the demo to match billing contacts and sync sample invoices.
              </p>
            )}
            <div className="fin-actions">
              <button
                className={copy || !customer ? 'btn' : 'btn primary'}
                disabled={!connected || !!issue}
                onClick={sync}
              >
                <RefreshCw />
                {copy ? 'Check sync' : 'Sync invoice'}
              </button>
              <button
                className="btn"
                disabled={!connected || !!issue || !!destination?.reason || !copy?.remaining || !!copy?.sent}
                onClick={send}
              >
                {copy?.sent ? <Check /> : <Send />}
                {copy?.sent ? 'In outbox' : 'Simulate email'}
              </button>
            </div>
            {copy?.sent && (
              <div className="qb-message">
                <Mail size={16} />
                <div>
                  <b>Demo outbox · {time(copy.sent.at)}</b>
                  <small>
                    Invoice {copy.number} for {dollars(copy.sent.amount)} · {copy.sent.address}
                  </small>
                </div>
              </div>
            )}
            <section className="qb-payment">
              <header>
                <h3>Payment reconciliation</h3>
                {copy && (
                  <span className="badge" data-state={state(bill, session)}>
                    {state(bill, session)}
                  </span>
                )}
              </header>
              <div className="qb-amounts">
                <div>
                  <small>Bond Services demo</small>
                  <b>{bill.invoice.status === 'Draft' ? '—' : dollars(copy?.reconciled ?? bill.balance)}</b>
                </div>
                <div>
                  <small>QuickBooks demo</small>
                  <b>{copy ? dollars(copy.remaining) : '—'}</b>
                </div>
                <div>
                  <small>Difference</small>
                  <b>{copy ? dollars(copy.reconciled - copy.remaining) : '—'}</b>
                </div>
              </div>
              {!copy ? (
                <small>Sync this invoice to compare balances and try a sample payment.</small>
              ) : copy.remaining !== copy.reconciled ? (
                <button className="btn primary" onClick={reconcile} disabled={!connected || !!issue}>
                  <Check />
                  Reconcile {dollars(copy.reconciled - copy.remaining)}
                </button>
              ) : copy.remaining > 0 ? (
                <form
                  className="qb-pay"
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault()
                    pay()
                  }}
                >
                  <label className="field">
                    Payment ($)
                    <input
                      type="number"
                      min=".01"
                      max={copy.remaining / 100}
                      step=".01"
                      value={payment}
                      onChange={(e) => setAmount(e.target.value)}
                      disabled={!connected || !!issue}
                    />
                  </label>
                  <button className="btn" disabled={!connected || !!issue}>
                    <CircleDollarSign />
                    Simulate payment
                  </button>
                </form>
              ) : (
                <span className="qb-ok">
                  <CheckCircle2 size={16} />
                  Paid in full · Balances match
                </span>
              )}
            </section>
            <div role="status">
              {notice && (
                <p className={notice.error ? 'qb-alert' : 'qb-ok'}>
                  {notice.error ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
                  {notice.text}
                </p>
              )}
            </div>
          </section>
        ) : (
          <section className="panel qb-empty">
            <Mail size={25} />
            <h3>{sentTab ? 'Demo outbox' : 'Invoice preview'}</h3>
            <p>
              {sentTab
                ? 'Simulated emails appear here. No email leaves this tab.'
                : 'Select an invoice to preview its details.'}
            </p>
          </section>
        )}
      </div>
      <footer className="qb-foot">
        <span>
          {synced} synced · {open} to reconcile · {outbox.length} in outbox
        </span>
        <span>All demo changes reset on reload.</span>
        <button className="text-link" onClick={reset}>
          <RotateCcw size={14} />
          Reset simulation
        </button>
      </footer>
    </div>
  )
}
