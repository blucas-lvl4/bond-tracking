import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import {
  ArrowUpRight,
  ArrowDownToLine,
  CalendarClock,
  SlidersHorizontal,
  Undo2,
  ReceiptText,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Plus,
  Printer,
  Search,
  Upload,
  X,
} from 'lucide-react'
import type { Bond, Context, Data, Entry, Invoice, OfficePrint, Party } from './types'
import { can, date, downloadCSV, iso } from './common'
import { ledgerOptions } from './codeTables'
import { InvoiceHeading, InvoiceInstructions, InvoicePreview } from './InvoiceSettings'
import { QuickBooks } from './QuickBooks'
import { InvoiceBatch } from './InvoiceBatch'
import type { Mode } from './AccountingBatches'
import { entryLabel } from './ledgerLabels'
import './finance.css'

const AccountingBatches = lazy(async () => ({
  default: (await import('./AccountingBatches')).AccountingBatches,
}))
const BulkReceipts = lazy(async () => ({ default: (await import('./BulkReceipts')).BulkReceipts }))
const CashReceipts = lazy(async () => ({ default: (await import('./CashReceipts')).CashReceipts }))

const batches = ['Daily', 'Bi-monthly', 'Monthly', '120+ Daily', 'Email']
const kinds: Entry['kind'][] = ['Receipt', 'Adjustment', 'Return premium']
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const usd = (cents: number) => currency.format(cents === 0 ? 0 : cents / 100)
const cents = (amount: number | string) => Math.round(Number(amount) * 100)
function localDate(shift = 0) {
  const now = new Date()
  now.setDate(now.getDate() + shift)
  return iso(now)
}
const bondName = (b: Bond) => b.number || 'Case ' + b.caseNumber
const signed = (e: Entry) => cents(e.amount) * (e.kind === 'Adjustment' ? 1 : -1)
const includes = (needle: string, ...values: (string | undefined)[]) =>
  values.join(' ').toLowerCase().includes(needle.trim().toLowerCase())
const sum = <T,>(rows: T[], get: (row: T) => number) => rows.reduce((n, r) => n + get(r), 0)
const byLatest = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date)
const byDue = (a: Bill, b: Bill) => a.invoice.due.localeCompare(b.invoice.due)

export type Bill = {
  invoice: Invoice
  bond: Bond
  principal?: Party
  recipient?: Party
  entries: Entry[]
  balance: number
  daysLate: number
}
function useBooks({ data, office }: Context, bondId = '') {
  const today = localDate()
  return useMemo(() => {
    const bonds = data.bonds.filter((b) => (!office || b.office === office) && (!bondId || b.id === bondId))
    const byId = new Map(bonds.map((b) => [b.id, b]))
    const parties = new Map(data.parties.map((p) => [p.id, p]))
    const grouped = new Map<string, Entry[]>()
    for (const e of data.entries) {
      if (!grouped.has(e.invoiceId)) grouped.set(e.invoiceId, [])
      grouped.get(e.invoiceId)!.push(e)
    }
    const bills: Bill[] = []
    for (const invoice of data.invoices) {
      const bond = byId.get(invoice.bondId)
      if (!bond) continue
      const ids: Record<string, string> = {
        Principal: bond.principal,
        Default: bond.principal,
        Paralegal: bond.paralegal,
        Attorney: bond.attorney,
        Obligee: bond.obligee,
        Subagent: bond.subagent,
      }
      const entries = (grouped.get(invoice.id) || []).sort(byLatest)
      const balance = cents(invoice.amount) + sum(entries, signed)
      const daysLate = Math.max(0, (Date.parse(today) - Date.parse(invoice.due)) / 86400000)
      bills.push({
        invoice,
        bond,
        principal: parties.get(bond.principal),
        recipient: parties.get(ids[bond.mailTo || 'Principal']),
        entries,
        balance,
        daysLate,
      })
    }
    bills.sort(
      (a, b) =>
        b.invoice.issued.localeCompare(a.invoice.issued) || b.invoice.number.localeCompare(a.invoice.number),
    )
    const posted = bills.filter((b) => b.invoice.status === 'Posted')
    return { bonds, parties, bills, posted, renewals: data.renewals.filter((r) => byId.has(r.bondId)) }
  }, [data, office, bondId, today])
}
function matches(b: Bill, query: string) {
  return includes(
    query,
    b.invoice.number,
    b.bond.number,
    b.bond.caseNumber,
    b.principal?.name,
    b.principal?.company,
    b.recipient?.name,
    b.invoice.description,
  )
}
function status(b: Bill) {
  if (b.invoice.status === 'Draft') return 'Draft'
  if (!b.balance) return 'Paid'
  if (b.balance < 0) return 'Credit'
  if (b.daysLate) return 'Past due'
  return 'Open'
}
function Status({ bill }: { bill: Bill }) {
  return (
    <span className="badge fin-status" data-status={status(bill)}>
      {status(bill)}
    </span>
  )
}
function Pager({
  count,
  page,
  setPage,
  size,
}: {
  count: number
  page: number
  setPage: (page: number) => void
  size: number
}) {
  return (
    <footer className="fin-pager">
      <span>
        {count
          ? `${page * size + 1}–${Math.min(count, page * size + size)} of ${count.toLocaleString('en-US')}`
          : 'No results'}
      </span>
      <button
        type="button"
        className="icon-btn"
        aria-label="Previous page"
        disabled={!page}
        onClick={() => setPage(page - 1)}
      >
        <ChevronLeft size={16} />
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label="Next page"
        disabled={page * size + size >= count}
        onClick={() => setPage(page + 1)}
      >
        <ChevronRight size={16} />
      </button>
    </footer>
  )
}
function SearchField({
  value,
  set,
  placeholder,
}: {
  value: string
  set: (v: string) => void
  placeholder: string
}) {
  return (
    <label className="fin-search">
      <Search size={16} />
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  )
}

function Modal({
  title,
  subtitle,
  close,
  children,
  dirty = false,
}: {
  title: string
  subtitle: string
  close: () => void
  children: ReactNode
  dirty?: boolean
}) {
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const label = useId()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const trigger = document.activeElement
    ref.current?.focus()
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
      if (trigger instanceof HTMLElement) trigger.focus()
    }
  }, [])
  return createPortal(
    <div
      className="overlay finance fin-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        className="dialog fin-modal"
        role="dialog"
        aria-labelledby={label}
        aria-modal="true"
        tabIndex={-1}
        ref={ref}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            close()
          }
          if (e.key !== 'Tab') return
          const nodes = ref.current?.querySelectorAll<HTMLElement>(
            'button:enabled, input:enabled, select:enabled, textarea:enabled',
          )
          if (!nodes?.length) return
          const first = nodes[0],
            last = nodes[nodes.length - 1]
          if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) {
            e.preventDefault()
            last.focus()
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault()
            first.focus()
          }
        }}
      >
        <header className="dialog-head">
          <div>
            <h2 id={label}>{title}</h2>
            <div className="muted">{subtitle}</div>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <X size={18} />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  )
}

// Render a standalone print layout without navigation, hidden columns or pagination.
function usePrint(log: Context['log']) {
  const [content, setContent] = useState<ReactNode>(null)
  async function print(node: ReactNode, target: string, bondId?: string) {
    await log('Print requested', target, bondId)
    flushSync(() => setContent(node))
    window.print()
    setContent(null)
  }
  const layout = content && createPortal(<div className="fin-print">{content}</div>, document.body)
  return { print, layout }
}
function LedgerCode({ code }: { code?: string }) {
  return code ? <small className="invoice-code">Ledger code · {code}</small> : null
}

function LedgerCodeField({
  data,
  kind,
  current = '',
}: {
  data: Context['data']
  kind: 'Invoice' | Entry['kind']
  current?: string
}) {
  if (!data.admin?.codes && !data.codes) return null
  const options = ledgerOptions(data, kind, current)
  return (
    <label className="field fin-wide">
      Ledger code
      <select name="ledgerCode" key={kind} defaultValue={current}>
        <option value="">No ledger code</option>
        {current && !options.some((r) => r.code === current) && (
          <option value={current}>{current} (previous code)</option>
        )}
        {options.map((r) => (
          <option key={r.id} value={r.code}>
            {r.code} · {r.name}
            {!r.active && ' (inactive)'}
          </option>
        ))}
      </select>
    </label>
  )
}

function ledgerSelection(data: Context['data'], form: FormData) {
  return data.admin?.codes || data.codes ? { ledgerCode: String(form.get('ledgerCode') ?? '') } : {}
}

function PaperInvoice({ bill, demo, office }: { bill: Bill; demo: boolean; office?: OfficePrint }) {
  const { invoice, bond, principal, recipient, entries, balance } = bill
  return (
    <section>
      <InvoiceHeading office={office} bond={bond} demo={demo} />
      <h1>Invoice {invoice.number}</h1>
      <p>
        Issued {date(invoice.issued)} · Due {date(invoice.due)}
      </p>
      <h3>Bill to</h3>
      <p>
        {recipient?.name || bond.otherRecipient || bond.mailTo || 'Recipient unavailable'}
        <br />
        {recipient?.company}
        <br />
        {[recipient?.address, recipient?.city, recipient?.state, recipient?.zip].filter(Boolean).join(', ')}
      </p>
      {bond.invoiceNote && <p>{bond.invoiceNote}</p>}
      <h3>Bond {bondName(bond)}</h3>
      <p>
        {bond.type} · Case {bond.caseNumber}
        <br />
        Principal · {principal?.name}
        <br />
        {bond.surety}
      </p>
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Description</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{date(invoice.issued)}</td>
            <td>
              {invoice.description || 'Bond premium'}
              <LedgerCode code={invoice.ledgerCode} />
            </td>
            <td>{usd(cents(invoice.amount))}</td>
          </tr>
          {[...entries].reverse().map((e) => (
            <tr key={e.id}>
              <td>{date(e.date)}</td>
              <td>
                {entryLabel(e)}
                <LedgerCode code={e.ledgerCode} />
              </td>
              <td>{usd(signed(e))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>Balance due</td>
            <td>{usd(balance)}</td>
          </tr>
        </tfoot>
      </table>
      {office && <InvoiceInstructions office={office} bond={bond} />}
    </section>
  )
}

type EditProps = { ctx: Context; close: () => void; done: (id: string) => void }
function DraftForm({ ctx, bonds, existing, close, done }: EditProps & { bonds: Bond[]; existing?: Invoice }) {
  const [query, setQuery] = useState('')
  const [bondId, setBondId] = useState(existing?.bondId || (bonds.length === 1 ? bonds[0].id : ''))
  const [busy, setBusy] = useState(false)
  const parties = useMemo(() => new Map(ctx.data.parties.map((p) => [p.id, p.name])), [ctx.data.parties])
  const eligible = bonds.filter((b) => !b.flags.includes('No invoice') || existing?.bondId === b.id)
  const selected = eligible.find((b) => b.id === bondId)
  const options = eligible.filter(
    (b) => b === selected || includes(query, b.number, b.caseNumber, parties.get(b.principal)),
  )
  const [issued, setIssued] = useState(existing?.issued || localDate())
  const [due, setDue] = useState(existing?.due || localDate(30))
  const [dirty, setDirty] = useState(false)
  function cancel() {
    if (!busy && (!dirty || window.confirm('Discard the unsaved invoice changes?'))) close()
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!selected || busy) return
    const form = new FormData(e.currentTarget)
    const invoice: Invoice = {
      id: existing?.id || '',
      number: existing?.number || '',
      status: 'Draft',
      bondId,
      amount: Number(form.get('amount')),
      issued,
      due,
      description: String(form.get('description')).trim(),
      batch: String(form.get('batch')),
      ...ledgerSelection(ctx.data, form),
    }
    setBusy(true)
    const id = await ctx.save('invoice', invoice, 'Invoice draft saved')
    setBusy(false)
    if (id) done(id)
  }
  return (
    <Modal
      title={existing ? 'Edit draft' : 'New invoice'}
      subtitle={existing?.number || 'Save a draft to review before posting.'}
      close={cancel}
      dirty={dirty}
    >
      <form onSubmit={submit} onChange={() => setDirty(true)}>
        <div className="dialog-body fin-form">
          {!existing && eligible.length > 1 && (
            <div className="fin-wide">
              <SearchField value={query} set={setQuery} placeholder="Filter by bond, case or principal" />
            </div>
          )}
          <label className="field fin-wide">
            Bond
            <select required value={bondId} disabled={!!existing} onChange={(e) => setBondId(e.target.value)}>
              <option value="">Choose a bond</option>
              {options.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.number} · {parties.get(b.principal)} · {b.caseNumber}
                </option>
              ))}
            </select>
          </label>
          {!options.length && (
            <div className="fin-wide muted">
              No eligible bonds found. Bonds marked “No invoice” are excluded.
            </div>
          )}
          <label className="field">
            Invoice date
            <input
              required
              type="date"
              readOnly={!!existing && !can(ctx.data, 'billing.invoiceDate')}
              value={issued}
              onChange={(e) => setIssued(e.target.value)}
            />
          </label>
          <label className="field">
            Due date
            <input
              required
              type="date"
              min={existing && existing.due < existing.issued ? undefined : issued}
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
          <label className="field">
            Amount ($)
            <input
              key={bondId}
              autoComplete="off"
              required
              name="amount"
              type="number"
              min=".01"
              step=".01"
              defaultValue={existing?.amount ?? selected?.premium}
            />
          </label>
          <label className="field">
            Batch
            <select name="batch" defaultValue={existing?.batch || batches[0]}>
              {[...new Set([...batches, existing?.batch])].filter(Boolean).map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
          <label className="field fin-wide">
            Description
            <input
              key={bondId}
              name="description"
              maxLength={240}
              defaultValue={existing?.description ?? (selected?.description || 'Bond premium')}
            />
          </label>
          <LedgerCodeField data={ctx.data} kind="Invoice" current={existing?.ledgerCode} />
          {selected && <InvoicePreview data={ctx.data} bond={selected} />}
          <div className="muted fin-wide">
            Posting records a charge in the local ledger. No invoice will be emailed or synced to QuickBooks
            Online.
          </div>
        </div>
        <footer className="dialog-foot">
          <button className="btn" type="button" onClick={cancel} disabled={busy}>
            Cancel
          </button>
          <button className="btn primary" disabled={!selected || busy}>
            Save draft
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function EntryForm({ ctx, bills, initial, close, done }: EditProps & { bills: Bill[]; initial?: Bill }) {
  const [busy, setBusy] = useState(false)
  const [kind, setKind] = useState<Entry['kind']>(
    initial && initial.balance <= 0 && can(ctx.data, 'billing.adjust') ? 'Adjustment' : 'Receipt',
  )
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(initial?.invoice.id || '')
  const [amount, setAmount] = useState(
    initial && initial.balance > 0 ? (initial.balance / 100).toFixed(2) : '',
  )
  const [split, setSplit] = useState(false)
  const [allocations, setAllocations] = useState<Record<string, string>>({})
  const [dateValue, setDate] = useState(localDate())
  const [dirty, setDirty] = useState(false)
  const [page, setPage] = useState(0)
  const candidates = bills.filter((b) => kind === 'Adjustment' || b.balance > 0)
  const record = candidates.find((b) => b.invoice.id === selected)
  const options = candidates.filter((b) => (b === record && !split) || matches(b, query))
  const applied = split
    ? candidates.filter((b) => cents(allocations[b.invoice.id]) > 0)
    : record
      ? [record]
      : []
  const appliedCents = (b: Bill) => cents(split ? allocations[b.invoice.id] : amount)
  const remaining = cents(amount) - sum(applied, appliedCents)
  const preview = record && record.balance + cents(amount) * (kind === 'Adjustment' ? 1 : -1)
  const over = applied.some((b) => appliedCents(b) > b.balance && kind !== 'Adjustment')
  const valid = applied.length > 0 && applied.length <= 500 && !!cents(amount) && !remaining && !over
  const pageNumber = Math.min(page, Math.max(0, Math.ceil(options.length / 5) - 1))
  function cancel() {
    if (!busy && (!dirty || window.confirm('Discard this unposted ledger entry?'))) close()
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!valid || busy) return
    const form = new FormData(e.currentTarget)
    const selection = ledgerSelection(ctx.data, form)
    const entries: Entry[] = applied.map((b) => ({
      id: '',
      invoiceId: b.invoice.id,
      kind,
      amount: appliedCents(b) / 100,
      date: dateValue,
      reference: String(form.get('reference') || '').trim(),
      paidBy: String(form.get('paidBy') || '').trim(),
      depositDate: String(form.get('depositDate') || ''),
      ...selection,
    }))
    if (
      !window.confirm(
        `Post ${usd(cents(amount))} ${split ? 'across ' + applied.length + ' invoices' : 'to ' + record?.invoice.number}? Posted entries cannot be edited.`,
      )
    )
      return
    setBusy(true)
    const id = await ctx.save(
      split ? 'receipts' : 'entry',
      split ? { entries } : entries[0],
      kind + ' posted',
    )
    setBusy(false)
    if (id) done(split ? '' : selected)
  }
  return (
    <Modal title="Post ledger entry" subtitle={ctx.office || 'All offices'} close={cancel} dirty={dirty}>
      <form onSubmit={submit} onChange={() => setDirty(true)}>
        <div className="dialog-body fin-form">
          <label className="field">
            Entry type
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as Entry['kind'])
                setSplit(false)
                setAmount('')
              }}
            >
              {kinds
                .filter(
                  (k) =>
                    k === 'Receipt' ||
                    can(ctx.data, k === 'Adjustment' ? 'billing.adjust' : 'billing.return'),
                )
                .map((k) => (
                  <option key={k}>{k}</option>
                ))}
            </select>
          </label>
          <label className="field">
            Posting date
            <input type="date" required value={dateValue} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field">
            Amount ($)
            <input
              type="number"
              step=".01"
              min={kind === 'Adjustment' ? undefined : '.01'}
              required
              value={amount}
              placeholder="0.00"
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label className="field">
            {kind === 'Receipt' ? 'Check # or reference' : 'Reason or reference'}
            <input name="reference" required={kind !== 'Receipt'} maxLength={120} />
          </label>
          <LedgerCodeField data={ctx.data} kind={kind} />
          {kind === 'Receipt' && (
            <>
              <label className="field">
                Paid by
                <input name="paidBy" maxLength={100} />
              </label>
              <label className="field">
                Bank deposit date
                <input type="date" name="depositDate" />
              </label>
              <label className="fin-check fin-wide">
                <input
                  type="checkbox"
                  checked={split}
                  onChange={(e) => {
                    setSplit(e.target.checked)
                    setPage(0)
                  }}
                />
                Apply across multiple invoices
              </label>
            </>
          )}
          {kind === 'Adjustment' && (
            <div className="fin-wide muted">
              A positive adjustment increases the balance. A negative adjustment reduces it.
            </div>
          )}
          {kind === 'Return premium' && (
            <div className="fin-wide muted">
              Return premium reduces the outstanding balance and records no cash receipt.
            </div>
          )}
          <div className="fin-wide">
            <SearchField
              value={query}
              set={(v) => {
                setQuery(v)
                setPage(0)
              }}
              placeholder="Filter by bond, invoice, case or principal"
            />
          </div>
          {split ? (
            <div className="fin-wide">
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Invoice / bond</th>
                      <th>Balance</th>
                      <th>Apply ($)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {options.slice(pageNumber * 5, pageNumber * 5 + 5).map((b) => (
                      <tr key={b.invoice.id}>
                        <td>
                          {b.invoice.number}
                          <small>{bondName(b.bond)}</small>
                        </td>
                        <td>{usd(b.balance)}</td>
                        <td>
                          <input
                            className="fin-apply"
                            type="number"
                            aria-label={'Apply to ' + b.invoice.number}
                            min="0"
                            max={b.balance / 100}
                            step=".01"
                            placeholder="0.00"
                            value={allocations[b.invoice.id] || ''}
                            onChange={(e) =>
                              setAllocations({ ...allocations, [b.invoice.id]: e.target.value })
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager count={options.length} page={pageNumber} setPage={setPage} size={5} />
              <div className="fin-summary">
                <span>{applied.length} selected</span>
                <b>Unapplied {usd(remaining)}</b>
              </div>
              {!!applied.length && (
                <div className="fin-allocations">
                  {applied.map((b) => (
                    <button
                      key={b.invoice.id}
                      className="btn small"
                      type="button"
                      onClick={() => setAllocations({ ...allocations, [b.invoice.id]: '' })}
                    >
                      {b.invoice.number} · {usd(appliedCents(b))}
                      <X size={12} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              <label className="field fin-wide">
                Posted invoice
                <select
                  required
                  value={record?.invoice.id || ''}
                  onChange={(e) => {
                    setSelected(e.target.value)
                    setAmount('')
                  }}
                >
                  <option value="">Choose an invoice</option>
                  {options.map((b) => (
                    <option value={b.invoice.id} key={b.invoice.id}>
                      {b.invoice.number} · {bondName(b.bond)} · {b.principal?.name} · {usd(b.balance)}
                    </option>
                  ))}
                </select>
              </label>
              {record && (
                <div className="fin-summary fin-wide">
                  <span>Balance {usd(record.balance)}</span>
                  <b>New balance {usd(preview!)}</b>
                </div>
              )}
            </>
          )}
          {!options.length && <div className="muted fin-wide">No eligible posted invoices found.</div>}
          {over && (
            <div className="fin-error fin-wide">The amount applied exceeds the outstanding balance.</div>
          )}
          {applied.length > 500 && (
            <div className="fin-error fin-wide">Select up to 500 invoices per receipt.</div>
          )}
        </div>
        <footer className="dialog-foot">
          <button type="button" className="btn" onClick={cancel} disabled={busy}>
            Cancel
          </button>
          <button className="btn primary" disabled={!valid || busy}>
            Post {kind.toLowerCase()}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function InvoiceDetail({
  ctx,
  bill,
  close,
  edit,
  pay,
  receive,
  print,
  simulate,
}: {
  ctx: Context
  bill: Bill
  close: () => void
  edit: () => void
  pay: () => void
  receive?: () => void
  print: () => void
  simulate?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const { invoice, bond, principal, recipient, entries, balance } = bill
  const draft = invoice.status === 'Draft'
  const canInvoice = can(ctx.data, 'billing.invoice')
  async function post() {
    if (
      busy ||
      !window.confirm(
        `Post ${invoice.number} for ${usd(cents(invoice.amount))}? The ledger charge will be final. No email will be sent.`,
      )
    )
      return
    setBusy(true)
    await ctx.save('invoice', { ...invoice, status: 'Posted' }, 'Invoice posted')
    setBusy(false)
  }
  return (
    <Modal
      title={'Invoice ' + invoice.number}
      subtitle={bond.office + ' · ' + invoice.batch + ' batch'}
      close={() => {
        if (!busy) close()
      }}
    >
      <div className="dialog-body fin-detail">
        <div className="fin-summary">
          <div>
            <small>{draft ? 'Draft amount' : 'Balance due'}</small>
            <h2>{usd(balance)}</h2>
          </div>
          <Status bill={bill} />
        </div>
        <div className="fin-detail-grid">
          <div>
            <small>Bond</small>
            <button
              type="button"
              className="fin-link"
              onClick={() => {
                close()
                ctx.openBond(bond.id)
              }}
            >
              {bondName(bond)}
              <ArrowUpRight size={14} />
            </button>
          </div>
          <div>
            <small>Principal</small>
            {principal?.name || '—'}
          </div>
          <div>
            <small>Invoice date</small>
            {date(invoice.issued)}
          </div>
          <div>
            <small>Due date</small>
            {date(invoice.due)}
          </div>
          <div>
            <small>Bill to · {bond.mailTo || 'Principal'}</small>
            {recipient?.name || bond.otherRecipient || 'Unassigned'}
            <small>
              {[recipient?.address, recipient?.city, recipient?.state, recipient?.zip]
                .filter(Boolean)
                .join(', ')}
            </small>
          </div>
          <div>
            <small>Description</small>
            {invoice.description || 'Bond premium'}
            {bond.invoiceNote && <small>Invoice note · {bond.invoiceNote}</small>}
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Activity</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{date(invoice.issued)}</td>
                <td>
                  {draft ? 'Invoice draft' : 'Invoice posted'}
                  <LedgerCode code={invoice.ledgerCode} />
                </td>
                <td>{usd(cents(invoice.amount))}</td>
              </tr>
              {[...entries].reverse().map((e) => (
                <tr key={e.id}>
                  <td>{date(e.date)}</td>
                  <td>
                    {entryLabel(e)}
                    <LedgerCode code={e.ledgerCode} />
                    <small>
                      {[e.reference, e.paidBy, e.depositDate && 'Deposit ' + date(e.depositDate)]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                    {e.reversalReason && <small>Reversal · {e.reversalReason}</small>}
                    {e.shortPayReview && !e.reversedBy && (
                      <small>Possible subagent short pay at posting</small>
                    )}
                    {e.postedBy && <small>Entered by {e.postedBy}</small>}
                    {e.originalDate && e.originalDate !== e.date && (
                      <small>Original post date {date(e.originalDate)}</small>
                    )}
                    {e.originalDepositDate !== undefined && e.originalDepositDate !== e.depositDate && (
                      <small>Original bank date {date(e.originalDepositDate)}</small>
                    )}
                  </td>
                  <td>{usd(signed(e))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <InvoicePreview data={ctx.data} bond={bond} expanded />
        {draft && bond.flags.includes('No invoice') && (
          <p className="fin-error">Invoicing is disabled for this bond.</p>
        )}
        {draft && canInvoice && !bond.flags.includes('No invoice') && (
          <p className="muted">Review the details before posting. Posted invoices cannot be edited.</p>
        )}
      </div>
      <footer className="dialog-foot">
        {simulate && (
          <button type="button" className="btn" onClick={simulate} disabled={busy}>
            <BookOpen size={16} />
            QuickBooks preview
          </button>
        )}
        {draft ? (
          canInvoice &&
          !bond.flags.includes('No invoice') && (
            <>
              <button type="button" className="btn" disabled={busy} onClick={edit}>
                Edit draft
              </button>
              <button type="button" className="btn primary" disabled={busy} onClick={post}>
                <Check size={16} />
                Post invoice
              </button>
            </>
          )
        ) : (
          <>
            <button type="button" className="btn" onClick={print}>
              <Printer size={16} />
              Print invoice
            </button>
            {can(ctx.data, 'billing.ledger') && (
              <button type="button" className={receive ? 'btn' : 'btn primary'} onClick={pay}>
                <Plus size={16} />
                Record entry
              </button>
            )}
            {receive && (
              <button type="button" className="btn primary" onClick={receive}>
                <ReceiptText size={16} /> Cash receipt
              </button>
            )}
          </>
        )}
      </footer>
    </Modal>
  )
}

type LedgerRow = { bill: Bill; date: string; amount: number; type: string; entry?: Entry }
function ReceiptDetail({
  entry,
  receipts,
  scope,
  close,
  detail,
  log,
}: {
  entry: Entry
  receipts: LedgerRow[]
  scope: string
  close: () => void
  detail: (id: string) => void
  log: Context['log']
}) {
  // Scope to the currently visible ledger. Never infer group membership from
  // the check number, which may be shared by unrelated receipts.
  const group = receipts.flatMap(({ bill, entry: e }) =>
    e &&
    (entry.receiptGroup
      ? e.receiptGroup === entry.receiptGroup
      : (e.reversalOf || e.id) === (entry.reversalOf || entry.id))
      ? [{ bill, e }]
      : [],
  )
  const applied = sum(group, ({ e }) => (e.reversalOf ? 0 : cents(e.amount)))
  const net = sum(group, ({ e }) => cents(e.amount))
  const exportLines = () => {
    void log('Exported receipt allocations', scope + ' · ' + group.length + ' entries')
    downloadCSV('cash-receipt-' + iso(), [
      [
        'Invoice',
        'Bond',
        'Office',
        'Type',
        'Posted',
        'Bank date',
        'Method or payer',
        'Reference',
        'Code',
        'Entered by',
        'Reason for reversal',
        'Amount',
      ],
      ...group.map(({ bill, e }) => [
        bill.invoice.number,
        bondName(bill.bond),
        bill.bond.office,
        entryLabel(e),
        e.date,
        e.depositDate,
        e.paidBy,
        e.reference,
        e.ledgerCode || '',
        e.postedBy || '',
        e.reversalReason || '',
        e.amount,
      ]),
    ])
  }
  return (
    <Modal
      title="Cash receipt details"
      subtitle={[entry.reference, entry.paidBy, scope].filter(Boolean).join(' · ')}
      close={close}
    >
      <div className="dialog-body fin-detail">
        <div className="fin-detail-grid fin-receipt-totals">
          <div>
            <small>Applied</small>
            <strong>{usd(applied)}</strong>
          </div>
          <div>
            <small>Reversed</small>
            <strong>{usd(applied - net)}</strong>
          </div>
          <div>
            <small>Net receipt</small>
            <strong>{usd(net)}</strong>
          </div>
        </div>
        <p className="muted">Includes linked entries within the current office and bond scope.</p>
        <div className="table-scroll">
          <table aria-label="Linked receipt entries">
            <thead>
              <tr>
                <th>Invoice / Bond</th>
                <th>Entry</th>
                <th>Posted</th>
                <th>Bank date</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {group.map(({ bill, e }) => (
                <tr key={e.id}>
                  <td>
                    <button className="fin-link" onClick={() => detail(bill.invoice.id)}>
                      {bill.invoice.number}
                    </button>
                    <small>
                      {bondName(bill.bond)} · {bill.bond.office}
                    </small>
                  </td>
                  <td>
                    {entryLabel(e)}
                    {e.postedBy && <small>{e.postedBy}</small>}
                    {e.reversalReason && <small>{e.reversalReason}</small>}
                    {e.shortPayReview && !e.reversedBy && <small>Possible short pay at posting</small>}
                  </td>
                  <td>
                    {date(e.date)}
                    {e.originalDate && e.originalDate !== e.date && <small>Was {date(e.originalDate)}</small>}
                  </td>
                  <td>
                    {date(e.depositDate)}
                    {e.originalDepositDate !== undefined && e.originalDepositDate !== e.depositDate && (
                      <small>Was {date(e.originalDepositDate)}</small>
                    )}
                  </td>
                  <td>{usd(cents(e.amount))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <footer className="dialog-foot">
        <button type="button" className="btn" onClick={exportLines}>
          <Download size={16} /> Export CSV
        </button>
        <button type="button" className="btn primary" onClick={close}>
          Done
        </button>
      </footer>
    </Modal>
  )
}
function ledger(posted: Bill[]) {
  const rows: LedgerRow[] = []
  for (const bill of posted) {
    rows.push({ bill, date: bill.invoice.issued, amount: cents(bill.invoice.amount), type: 'Invoice' })
    for (const entry of bill.entries)
      rows.push({ bill, date: entry.date, amount: signed(entry), type: entry.kind, entry })
  }
  return rows.sort(byLatest)
}
type FinanceProps = Context & { page: 'Invoices' | 'Accounting'; bondId: string; clearBond: () => void }
export function Finance(props: FinanceProps) {
  if (!can(props.data, 'billing.read')) return null
  return (
    <Suspense fallback={<p className="muted">Loading accounting tools…</p>}>
      <FinanceView key={props.page + '-' + props.bondId} {...props} />
    </Suspense>
  )
}
function FinanceView(ctx: FinanceProps) {
  const { page, bondId, clearBond, data, openBond, log } = ctx
  const { bonds, bills, posted } = useBooks(ctx, bondId)
  const canInvoice = can(data, 'billing.invoice')
  const canPost = can(data, 'billing.ledger')
  const sample = data.demo && !data.staging
  const [quickBooks, setQuickBooks] = useState<string | null>(null)
  const accounting = page === 'Accounting'
  const canBatch =
    canPost &&
    [
      'billing.adjust',
      'billing.dates',
      'billing.bankDates',
      'billing.reverse',
      'billing.return',
      'billing.checks',
    ].some((p) => can(data, p))
  const canImport =
    accounting &&
    sample &&
    canPost &&
    can(data, 'billing.bulk') &&
    (data.user.role === 'Staff' || !!data.access)
  const [batchTools, setBatchTools] = useState<Mode | 'default' | null>(null)
  const [cash, setCash] = useState<string | null>(() =>
    accounting && bondId ? (posted.filter((b) => b.balance > 0).sort(byDue)[0]?.invoice.id ?? '') : null,
  )
  const [bulk, setBulk] = useState(false)
  const { print, layout } = usePrint(log)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [batch, setBatch] = useState('')
  const [period, setPeriod] = useState('')
  const [offset, setOffset] = useState(0)
  const [modal, setModal] = useState<'draft' | 'entry' | 'detail' | 'batch' | 'receipt' | ''>('')
  const [id, setId] = useState('')
  const selected = bills.find((b) => b.invoice.id === id)
  const transactions = useMemo(() => ledger(posted), [posted])
  const open = posted.filter((b) => b.balance > 0)
  const past = open.filter((b) => b.daysLate > 0)
  const receipts = transactions.filter((t) => t.type === 'Receipt')
  const selectedReceipt = modal === 'receipt' ? receipts.find((t) => t.entry?.id === id)?.entry : undefined
  const activeReceipts = receipts.filter((t) => !t.entry?.reversalOf && !t.entry?.reversedBy)
  const flags = activeReceipts.filter((t) => t.entry?.shortPayReview && t.bill.balance > 0)
  const drafts = bills.filter((b) => b.invoice.status === 'Draft')
  const byStatus = (b: Bill) =>
    !filter ||
    (filter === '120+ days'
      ? b.daysLate >= 120 && b.balance > 0 && b.invoice.status === 'Posted'
      : status(b) === filter)
  const rows = bills.filter(
    (b) =>
      (!batch ||
        b.invoice.batch === batch ||
        (sample &&
          batch === '120+ Daily' &&
          b.invoice.status === 'Posted' &&
          b.balance > 0 &&
          b.daysLate >= 120)) &&
      byStatus(b) &&
      (matches(b, query) || includes(query, b.invoice.ledgerCode)),
  )
  const printable = rows.filter((b) => b.invoice.status === 'Posted')
  const items = transactions.filter(
    (t) =>
      (!filter ||
        t.type === filter ||
        (filter === 'Reversals' && t.entry?.reversalOf) ||
        (filter === 'Short pay review' &&
          t.entry?.shortPayReview &&
          !t.entry.reversedBy &&
          t.bill.balance > 0) ||
        (filter === 'Refund checks' && t.entry?.refund)) &&
      (!period || t.date.startsWith(period)) &&
      (matches(t.bill, query) ||
        includes(
          query,
          t.entry?.reference,
          t.entry?.paidBy,
          t.entry?.postedBy,
          t.entry?.suretyCheck,
          t.entry?.reversalReason,
          (t.entry ?? t.bill.invoice).ledgerCode,
        )),
  )
  const count = accounting ? items.length : rows.length
  const size = 20
  const current = Math.min(offset, Math.max(0, Math.ceil(count / size) - 1))
  const scopedBond = data.bonds.find((b) => b.id === bondId)
  const scope = scopedBond ? bondName(scopedBond) : ctx.office || 'All offices'
  const view = [
    scope,
    filter,
    batch,
    period,
    query.trim() && 'Search',
    count + ' results',
    'Page ' + (current + 1),
  ]
    .filter(Boolean)
    .join(' · ')
  useEffect(() => {
    if (quickBooks !== null || bulk) return
    const timer = window.setTimeout(() => {
      void log('Viewed ' + page.toLowerCase(), view, bondId)
    }, 350)
    return () => window.clearTimeout(timer)
  }, [page, view, query, bondId, quickBooks, bulk])
  useEffect(() => setOffset(0), [query, filter, period, batch, ctx.office])
  function detail(next: string) {
    setId(next)
    setModal(next ? 'detail' : '')
    const bill = bills.find((b) => b.invoice.id === next)
    if (bill) void log('Viewed invoice', bill.invoice.number, bill.bond.id)
  }
  function close() {
    if (modal === 'draft' || modal === 'entry') {
      void log(
        modal === 'draft' ? 'Cancelled invoice editor' : 'Cancelled ledger entry',
        selected?.invoice.number || scope,
        selected?.bond.id || bondId,
      )
    }
    setId('')
    setModal('')
  }
  function start(mode: 'draft' | 'entry', bill?: Bill) {
    setId(bill?.invoice.id || '')
    setModal(mode)
    void log(
      mode === 'draft' ? 'Opened invoice editor' : 'Opened entry form',
      bill?.invoice.number || scope,
      bill?.bond.id || bondId,
    )
  }
  function printInvoices(list: Bill[]) {
    if (
      list.length > 1 &&
      !window.confirm(
        'Open the print dialog for ' + list.length + ' posted invoices? Each starts on a separate page.',
      )
    )
      return
    const target =
      list.length === 1
        ? list[0].invoice.number
        : [
            scope,
            batch || 'All batches',
            filter || 'All statuses',
            list.length + ' invoices',
            list.map((b) => b.invoice.number).join(', '),
          ]
            .join(' · ')
            .slice(0, 4000)
    void print(
      list.map((b) => (
        <PaperInvoice
          key={b.invoice.id}
          bill={b}
          demo={data.demo}
          office={data.officePrint?.[b.bond.office]}
        />
      )),
      target,
      list.length === 1 ? list[0].bond.id : bondId,
    )
  }
  const link = (bill: Bill) => (
    <button className="fin-link" onClick={() => detail(bill.invoice.id)}>
      {bill.invoice.number}
    </button>
  )
  const bondLink = (b: Bond) => (
    <button className="fin-link" onClick={() => openBond(b.id)}>
      {bondName(b)}
      <ArrowUpRight size={13} />
    </button>
  )
  function simulate(bill?: Bill) {
    setModal('')
    setQuickBooks(bill?.invoice.id ?? '')
    void log('Opened QuickBooks simulation', bill?.invoice.number || scope, bill?.bond.id || bondId)
  }
  function receive(bill?: Bill) {
    close()
    setCash(bill?.invoice.id ?? '')
    void log('Opened cash receipts', bill?.invoice.number || scope, bill?.bond.id || bondId)
  }
  function launchBatch(mode: Mode | 'default') {
    setBatchTools(mode)
    void log('Opened accounting batch tools', scope + (mode === 'default' ? '' : ' · ' + mode), bondId)
  }
  if (sample && canPost && cash !== null)
    return (
      <CashReceipts
        key={ctx.office}
        ctx={ctx}
        posted={posted}
        initialId={cash}
        close={() => {
          setCash(null)
          void log('Closed cash receipts', scope, bondId)
        }}
      />
    )
  if (accounting && sample && canBatch && batchTools)
    return (
      <AccountingBatches
        key={ctx.office}
        initialMode={batchTools === 'default' ? undefined : batchTools}
        posted={posted}
        ctx={ctx}
        close={() => {
          setBatchTools(null)
          void log('Closed accounting batch tools', scope)
        }}
      />
    )
  if (canImport && bulk)
    return (
      <BulkReceipts
        key={ctx.office + '-' + data.user.id}
        ctx={ctx}
        bills={bills}
        scope={scope}
        close={() => setBulk(false)}
      />
    )
  if (sample && quickBooks !== null)
    return (
      <QuickBooks
        key={ctx.office + '-' + ctx.data.user.id}
        ctx={ctx}
        bills={bills}
        scope={scope}
        initialId={quickBooks}
        back={page}
        close={() => {
          setQuickBooks(null)
          void log('Closed QuickBooks simulation', scope, bondId)
        }}
      />
    )
  return (
    <div className="finance">
      <div className="page-head">
        <div>
          <h1>{page}</h1>
          {bondId ? (
            <button className="btn small" onClick={clearBond}>
              {scope}
              <X size={14} />
            </button>
          ) : (
            <div className="muted">
              {ctx.office || 'All offices'} ·{' '}
              {accounting ? 'Posted charges and payments' : 'Invoice drafts and posted balances'}
            </div>
          )}
        </div>
        <div className="fin-actions">
          {sample && accounting && canBatch && (
            <button
              className="btn"
              onClick={() => {
                launchBatch('default')
              }}
            >
              <FileText /> Batch tools
            </button>
          )}
          {canImport && (
            <button
              className="btn"
              onClick={() => {
                setBulk(true)
                void log('Opened Bulk CR', scope, bondId)
              }}
            >
              <Upload />
              Bulk CR
            </button>
          )}
          {sample && (
            <button className="btn qb-launch" onClick={() => simulate()}>
              <BookOpen />
              QuickBooks Online
              <span>Demo</span>
            </button>
          )}
          {!accounting && sample && (
            <button
              className="btn"
              disabled={!printable.length}
              onClick={() => {
                setModal('batch')
                void log('Opened batch invoice review', view, bondId)
              }}
            >
              <FileText /> Batch review
            </button>
          )}
          {!accounting && (
            <button
              className="btn"
              disabled={!printable.length}
              title="Print all posted invoices matching the filters"
              onClick={() => printInvoices(printable)}
            >
              <Printer size={16} />
              Print posted ({printable.length})
            </button>
          )}
          {(accounting ? canPost : canInvoice) && (
            <button
              className={accounting && sample ? 'btn' : 'btn primary'}
              disabled={accounting ? !posted.length : !bonds.some((b) => !b.flags.includes('No invoice'))}
              onClick={() => start(accounting ? 'entry' : 'draft')}
            >
              <Plus size={17} />
              {accounting ? 'Record entry' : 'New invoice'}
            </button>
          )}
          {sample && accounting && canPost && (
            <button className="btn primary" onClick={() => receive()}>
              <ReceiptText size={17} /> Cash receipts
            </button>
          )}
        </div>
      </div>
      <div className="fin-stats">
        <div className="panel">
          <span>Outstanding</span>
          <strong>{usd(sum(open, (b) => b.balance))}</strong>
          <small>{open.length} unpaid invoices</small>
        </div>
        <div className="panel">
          <span>Past due</span>
          <strong className={past.length ? 'fin-error' : ''}>{usd(sum(past, (b) => b.balance))}</strong>
          <small>{past.length} overdue invoices</small>
        </div>
        <div className="panel">
          <span>Cash receipts</span>
          <strong>{usd(-sum(receipts, (r) => r.amount))}</strong>
          <small>
            {activeReceipts.length} payments
            {activeReceipts.length !== receipts.length &&
              ' · ' + (receipts.length - activeReceipts.length) / 2 + ' reversed'}
          </small>
        </div>
        {accounting ? (
          <div className="panel">
            <span>Net adjustments</span>
            <strong>
              {usd(
                sum(
                  transactions.filter((t) => t.type === 'Adjustment'),
                  (t) => t.amount,
                ),
              )}
            </strong>
            <small>Excludes return premiums</small>
          </div>
        ) : (
          <div className="panel">
            <span>Draft invoices</span>
            <strong>{drafts.length}</strong>
            <small>{usd(sum(drafts, (b) => cents(b.invoice.amount)))} awaiting review</small>
          </div>
        )}
      </div>
      {accounting && sample && canPost && (canBatch || flags.length > 0) && (
        <nav className="fin-workflows" aria-label="Accounting shortcuts">
          {can(data, 'billing.dates') && (
            <button onClick={() => launchBatch('CR post dates')}>
              <CalendarClock /> CR post dates
            </button>
          )}
          {can(data, 'billing.bankDates') && (
            <button onClick={() => launchBatch('CR bank dates')}>
              <ArrowDownToLine /> Bank dates
            </button>
          )}
          {can(data, 'billing.adjust') && (
            <button onClick={() => launchBatch('Adjustments')}>
              <SlidersHorizontal /> Adjustments
            </button>
          )}
          {can(data, 'billing.return') && (
            <button onClick={() => launchBatch('Return premiums')}>
              <ReceiptText /> Return premiums
            </button>
          )}
          {can(data, 'billing.reverse') && (
            <button onClick={() => launchBatch('Reverse receipts')}>
              <Undo2 /> Reverse receipts
            </button>
          )}
          {flags.length > 0 && (
            <button
              className="fin-short"
              onClick={() => {
                setQuery('')
                setPeriod('')
                setFilter('Short pay review')
              }}
            >
              Short pay review · {flags.length}
            </button>
          )}
        </nav>
      )}
      <section className="panel fin-list">
        <div className="fin-toolbar">
          <SearchField
            value={query}
            set={setQuery}
            placeholder={
              accounting ? 'Invoice, bond, principal or check #' : 'Invoice, bond, case or principal'
            }
          />
          {accounting ? (
            <input
              type="month"
              aria-label="Posting month"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            />
          ) : (
            <select aria-label="Invoice batch" value={batch} onChange={(e) => setBatch(e.target.value)}>
              <option value="">All batches</option>
              {[...new Set([...batches, ...bills.map((b) => b.invoice.batch)])].filter(Boolean).map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          )}
          <select
            aria-label={accounting ? 'Entry type' : 'Invoice status'}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">{accounting ? 'All entries' : 'All statuses'}</option>
            {(accounting
              ? ['Invoice', ...kinds, ...(sample ? ['Reversals', 'Short pay review', 'Refund checks'] : [])]
              : ['Draft', 'Open', 'Paid', 'Past due', '120+ days', 'Credit']
            ).map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
          {(filter || period || query || batch) && (
            <button
              className="btn small"
              onClick={() => {
                setFilter('')
                setPeriod('')
                setQuery('')
                setBatch('')
              }}
            >
              Clear
            </button>
          )}
        </div>
        <div className="table-scroll">
          <table>
            {accounting ? (
              <>
                <thead>
                  <tr>
                    <th>Posted</th>
                    <th>Entry</th>
                    <th>Invoice</th>
                    <th>Bond</th>
                    <th>Principal</th>
                    <th>Reference</th>
                    <th className="fin-money">Ledger change</th>
                  </tr>
                </thead>
                <tbody>
                  {items.slice(current * size, current * size + size).map((t) => (
                    <tr key={t.entry?.id || t.bill.invoice.id}>
                      <td>{date(t.date)}</td>
                      <td>
                        {sample && t.entry?.kind === 'Receipt' ? (
                          <button
                            className="fin-link"
                            onClick={() => {
                              setId(t.entry!.id)
                              setModal('receipt')
                              void log('Viewed receipt allocations', t.bill.invoice.number, t.bill.bond.id)
                            }}
                          >
                            {entryLabel(t.entry)}
                          </button>
                        ) : t.entry ? (
                          entryLabel(t.entry)
                        ) : (
                          t.type
                        )}
                        {t.entry?.shortPayReview && !t.entry.reversedBy && t.bill.balance > 0 && (
                          <small className="fin-short">Review short pay</small>
                        )}
                        <LedgerCode code={(t.entry ?? t.bill.invoice).ledgerCode} />
                      </td>
                      <td>{link(t.bill)}</td>
                      <td>{bondLink(t.bill.bond)}</td>
                      <td>{t.bill.principal?.name}</td>
                      <td>
                        {t.entry?.reference || '—'}
                        {t.entry?.depositDate && <small>Bank · {date(t.entry.depositDate)}</small>}
                      </td>
                      <td className="fin-money" style={{ color: t.amount < 0 ? 'var(--green)' : undefined }}>
                        {usd(t.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </>
            ) : (
              <>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Principal</th>
                    <th>Bond</th>
                    <th>Batch</th>
                    <th>Due</th>
                    <th>Status</th>
                    <th className="fin-money">Amount</th>
                    <th className="fin-money">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(current * size, current * size + size).map((b) => (
                    <tr key={b.invoice.id}>
                      <td>
                        {link(b)}
                        <LedgerCode code={b.invoice.ledgerCode} />
                      </td>
                      <td>{b.principal?.name}</td>
                      <td>{bondLink(b.bond)}</td>
                      <td>{b.invoice.batch}</td>
                      <td>{date(b.invoice.due)}</td>
                      <td>
                        <Status bill={b} />
                      </td>
                      <td className="fin-money">{usd(cents(b.invoice.amount))}</td>
                      <td className="fin-money">{b.invoice.status === 'Draft' ? '—' : usd(b.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </>
            )}
          </table>
        </div>
        {!count && (
          <div className="fin-empty">
            <FileText size={28} />
            <h3>No {accounting ? 'ledger entries' : 'invoices'} found</h3>
            {filter || period || query || batch
              ? 'Try a different filter.'
              : !canInvoice
                ? 'No invoices available in this scope.'
                : accounting
                  ? 'Post an invoice to start recording receipts.'
                  : 'Create a draft from an eligible bond.'}
          </div>
        )}
        <Pager count={count} page={current} setPage={setOffset} size={size} />
      </section>
      <p className="muted">
        {accounting
          ? 'Negative amounts reduce the outstanding balance.'
          : sample
            ? batch === '120+ Daily'
              ? 'Includes invoices assigned to this batch and outstanding invoices at least 120 days past due.'
              : 'Use the QuickBooks Online demo to simulate invoice delivery and payments.'
            : 'Invoices stay in Bond Services. QuickBooks Online and email delivery are not connected.'}
      </p>
      {sample && selectedReceipt && (
        <ReceiptDetail
          entry={selectedReceipt}
          receipts={receipts}
          scope={scope}
          detail={detail}
          close={close}
          log={log}
        />
      )}
      {sample && !accounting && modal === 'batch' && (
        <Modal
          title="Invoice batch review"
          subtitle={[scope, batch || 'All batches', filter].filter(Boolean).join(' · ')}
          close={close}
        >
          <InvoiceBatch
            ctx={ctx}
            scope={[scope, batch || 'All batches', filter].filter(Boolean).join(' · ')}
            bills={printable}
            printInvoices={printInvoices}
            print={print}
            close={close}
          />
        </Modal>
      )}
      {canInvoice && modal === 'draft' && (
        <DraftForm ctx={ctx} bonds={bonds} existing={selected?.invoice} close={close} done={detail} />
      )}
      {canPost && modal === 'entry' && (
        <EntryForm ctx={ctx} bills={posted} initial={selected} close={close} done={detail} />
      )}
      {modal === 'detail' && selected && (
        <InvoiceDetail
          ctx={ctx}
          bill={selected}
          close={close}
          edit={() => start('draft', selected)}
          pay={() => start('entry', selected)}
          receive={sample && canPost && selected.balance > 0 ? () => receive(selected) : undefined}
          print={() => printInvoices([selected])}
          simulate={sample ? () => simulate(selected) : undefined}
        />
      )}
      {layout}
    </div>
  )
}

import { CommissionFilters, CommissionSummary } from './CommissionReports'
import { ageIndex, ageLabels, agingAt, agingSummary, agingViews, type AgingView } from './aging'
import {
  buildCommissionReport,
  commissionCsv,
  commissionDefaults,
  commissionNames,
  reportNames,
  isCommission,
} from './commissionMath'

const reportTypes = {
  Aging: 'Due',
  'Bond renewals': 'Renewed',
  'Renewal schedule': 'Anniversary',
  'Bonds issued': 'Issued',
  'Bond exoneration': 'Exonerated',
  'Special notice': 'Notice',
  'Daily renewal exceptions': 'Anniversary',
  'Cash receipts': 'Posted',
  'Ledger summary': 'Posted',
  'Business summary': 'Issued',
  'Surety detail unpaid 120+': 'Due',
} as const
type ReportName = keyof typeof reportTypes
type Selection = ReportName | (typeof commissionNames)[number]
const reportGroups: Record<ReportName, string> = {
  Aging: 'reports.read',
  'Bond renewals': 'reports.bonds',
  'Renewal schedule': 'reports.bonds',
  'Bonds issued': 'reports.bonds',
  'Bond exoneration': 'reports.bonds',
  'Special notice': 'reports.bonds',
  'Daily renewal exceptions': 'reports.exceptions',
  'Cash receipts': 'reports.read',
  'Ledger summary': 'reports.read',
  'Business summary': 'reports.read',
  'Surety detail unpaid 120+': 'reports.exceptions',
}
export function availableReports(data: Data): Selection[] {
  if (!can(data, 'billing.read')) return []
  const standard = (Object.keys(reportTypes) as ReportName[]).filter((n) => can(data, reportGroups[n]))
  const extra =
    data.demo && !data.staging
      ? commissionNames.filter((n) =>
          can(data, n === reportNames.payments ? 'reports.payments' : 'reports.read'),
        )
      : []
  return [...standard, ...extra]
}
type ReportRow = { id?: string; cells: string[] }
type Report = { columns: string[]; rows: ReportRow[]; note: string; total: string; footer?: string[] }
function buildReport(
  name: ReportName,
  books: ReturnType<typeof useBooks>,
  from: string,
  to: string,
  surety: string,
  court: string,
  asOf: string,
  view: AgingView,
  byBank: boolean,
  notices: Data['noticeSigners'],
): Report {
  const { bonds, posted, parties } = books
  const inRange = (date: string) => !!date && (!from || date >= from) && (!to || date <= to)
  const keep = (b: Bond) => (!surety || b.surety === surety) && (!court || b.court === court)
  const matching = bonds.filter(keep)
  const scope = posted.filter((b) => keep(b.bond))
  const principal = (b: Bond) => parties.get(b.principal)?.name || '—'
  if (name === 'Aging' || name === 'Surety detail unpaid 120+') {
    const unpaid = (asOf ? agingAt(scope, asOf) : scope)
      .filter((b) => inRange(b.invoice.due) && b.balance > 0 && (name === 'Aging' || b.daysLate >= 120))
      .sort(byDue)
    const note = 'Outstanding posted invoices as of ' + date(asOf || localDate())
    const total = usd(sum(unpaid, (b) => b.balance)) + ' outstanding'
    if (asOf && view !== 'Invoice detail') {
      const summary = agingSummary(unpaid, parties, view)
      const cells = (g: typeof summary.total) => [
        g.name,
        String(g.count),
        ...g.buckets.map(usd),
        usd(g.balance),
      ]
      return {
        columns: [view, 'Invoices', ...ageLabels, 'Balance'],
        rows: summary.groups.map((g) => ({ cells: cells(g) })),
        footer: cells(summary.total),
        note: note + (view === 'Law firm' ? ' · Grouped by principal when no firm is listed' : ''),
        total,
      }
    }
    return {
      columns: ['Bond', 'Principal', 'Surety', 'Invoice', 'Due', 'Age', 'Balance'],
      rows: unpaid.map((b) => ({
        id: b.bond.id,
        cells: [
          bondName(b.bond),
          principal(b.bond),
          b.bond.surety,
          b.invoice.number,
          date(b.invoice.due),
          ageLabels[ageIndex(b.daysLate)],
          usd(b.balance),
        ],
      })),
      note,
      total,
    }
  }
  if (name === 'Cash receipts' || name === 'Ledger summary') {
    const cash = name === 'Cash receipts'
    const basis = (t: LedgerRow) => (byBank ? t.entry?.depositDate || '' : t.date)
    const lines = ledger(scope).filter((t) => inRange(basis(t)) && (!cash || t.type === 'Receipt'))
    if (byBank) lines.sort((a, b) => basis(b).localeCompare(basis(a)))
    const value = (t: LedgerRow) => (cash ? -t.amount : t.amount)
    return {
      columns: [
        'Bond',
        'Invoice',
        'Posted',
        cash ? 'Paid by' : 'Entry',
        'Reference',
        byBank ? 'Bank date' : cash ? 'Deposited' : 'Principal',
        cash ? 'Receipt' : 'Ledger change',
      ],
      rows: lines.map((t) => ({
        id: t.bill.bond.id,
        cells: [
          bondName(t.bill.bond),
          t.bill.invoice.number,
          date(t.date),
          cash
            ? [t.entry?.paidBy, t.entry?.reversalOf && 'Reversal'].filter(Boolean).join(' · ') || '—'
            : t.entry
              ? entryLabel(t.entry)
              : t.type,
          t.entry?.reference || '—',
          cash ? date(t.entry?.depositDate || '') : principal(t.bill.bond),
          usd(value(t)),
        ],
      })),
      note: byBank
        ? 'By bank date · Excludes receipts without a deposit date'
        : cash
          ? 'Payments applied to posted invoices'
          : 'Invoiced amounts plus adjustments, less receipts and returned premiums',
      total: usd(sum(lines, value)) + (cash ? ' received' : ' net change'),
    }
  }
  if (name === 'Bond renewals') {
    const records = new Map(matching.map((b) => [b.id, b]))
    const renewed = books.renewals.filter((r) => records.has(r.bondId) && inRange(r.date)).sort(byLatest)
    return {
      columns: ['Bond', 'Principal', 'Renewed', 'Next anniversary', 'Surety', 'Premium'],
      rows: renewed.map((r) => {
        const b = records.get(r.bondId)!
        return {
          id: b.id,
          cells: [
            bondName(b),
            principal(b),
            date(r.date),
            date(r.anniversary),
            b.surety,
            usd(cents(r.premium)),
          ],
        }
      }),
      note: 'Completed renewals by transaction date',
      total: usd(sum(renewed, (r) => cents(r.premium))) + ' premium',
    }
  }
  if (name === 'Business summary') {
    const issued = matching.filter((b) => inRange(b.issued))
    const groups = [...new Set(issued.map((b) => b.office))].sort()
    return {
      columns: ['Office', 'Issued', 'Open', 'In claim', 'Bond amount', 'Premium'],
      rows: groups.map((office) => {
        const group = issued.filter((b) => b.office === office)
        return {
          cells: [
            office,
            String(group.length),
            String(group.filter((b) => b.status === 'Open').length),
            String(group.filter((b) => b.status === 'In Claim').length),
            usd(sum(group, (b) => cents(b.amount))),
            usd(sum(group, (b) => cents(b.premium))),
          ],
        }
      }),
      note: 'Bonds grouped by issuing office and current status',
      total: usd(sum(issued, (b) => cents(b.premium))) + ' premium',
    }
  }
  const field =
    name === 'Bond exoneration'
      ? 'exonerated'
      : name === 'Bonds issued'
        ? 'issued'
        : name === 'Special notice'
          ? 'specialNotice'
          : 'anniversary'
  const exceptions = name === 'Daily renewal exceptions'
  const showSigners = name === 'Special notice' && !!notices
  const due = matching
    .filter(
      (b) =>
        inRange(b[field]) &&
        (field !== 'anniversary' || b.status === 'Open') &&
        (!exceptions || b.anniversary <= localDate()),
    )
    .sort((a, b) => a[field].localeCompare(b[field]))
  return {
    columns: [
      'Bond',
      'Principal',
      reportTypes[name],
      'Type',
      'Status',
      'Surety',
      'Premium',
      ...(showSigners ? ['Preparer', 'Signatory'] : []),
    ],
    rows: due.map((b) => ({
      id: b.id,
      cells: [
        bondName(b),
        principal(b),
        date(b[field]),
        b.type,
        b.status,
        b.surety,
        usd(cents(b.premium)),
        ...(showSigners ? [notices[b.office]?.preparer || '—', notices[b.office]?.signatory || '—'] : []),
      ],
    })),
    note: exceptions
      ? 'Open bonds with an anniversary today or earlier'
      : field === 'anniversary'
        ? 'Open bonds by anniversary date'
        : 'Bonds by ' + reportTypes[name].toLowerCase() + ' date',
    total: usd(sum(due, (b) => cents(b.premium))) + ' premium',
  }
}
export function Reports(ctx: Context) {
  const choices = availableReports(ctx.data)
  if (!choices.length) return null
  return <ReportView {...ctx} choices={choices} />
}
function ReportView(ctx: Context & { choices: Selection[] }) {
  const books = useBooks(ctx)
  const { print, layout } = usePrint(ctx.log)
  const sample = ctx.data.demo && !ctx.data.staging
  const [selection, setSelection] = useState<Selection>(ctx.choices[0])
  const name = ctx.choices.includes(selection) ? selection : ctx.choices[0]
  const [filters, setFilters] = useState(commissionDefaults)
  const [cutoff, setCutoff] = useState('')
  const [view, setView] = useState<AgingView>('Invoice detail')
  const [bank, setBank] = useState(false)
  const asOf = sample && name === 'Aging' ? cutoff || localDate() : ''
  const cash = sample && name === 'Cash receipts'
  const byBank = cash && bank
  const [surety, setSurety] = useState('')
  const [court, setCourt] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [offset, setOffset] = useState(0)
  const report = useMemo<Report | ReturnType<typeof buildCommissionReport>>(
    () =>
      isCommission(name)
        ? buildCommissionReport(name, books, from, to, filters, ctx.data)
        : buildReport(name, books, from, to, surety, court, asOf, view, byBank, ctx.data.noticeSigners),
    [name, books, from, to, surety, court, filters, ctx.data, asOf, view, byBank],
  )
  const commission = 'groups' in report ? report : null
  const footer = 'footer' in report ? report.footer : undefined
  const options = (key: 'surety' | 'court') =>
    [...new Set(ctx.data.bonds.map((b) => b[key]).filter(Boolean))].sort()
  const count = report.rows.length
  const size = 20
  const current = Math.min(offset, Math.max(0, Math.ceil(count / size) - 1))
  const range =
    from && to
      ? date(from) + ' – ' + date(to)
      : from
        ? 'From ' + date(from)
        : to
          ? 'Through ' + date(to)
          : 'All dates'
  const basis = asOf ? view + ' · As of ' + date(asOf) : cash ? (byBank ? 'Bank date' : 'Posted date') : ''
  const scope = [
    ctx.office || 'All offices',
    ...(commission ? [commission.scope] : [surety, court]),
    basis,
    asOf ? 'Due · ' + range : range,
  ]
    .filter(Boolean)
    .join(' · ')
  const target = [name, scope, count + ' rows'].join(' · ')
  useEffect(() => {
    setOffset(0)
    const timer = window.setTimeout(() => {
      void ctx.log('Viewed report', target)
    }, 350)
    return () => window.clearTimeout(timer)
  }, [target])
  const table = (paper = false) => (
    <table className={commission ? 'commission-lines' : undefined}>
      <thead>
        <tr>
          {report.columns.map((c, i) => (
            <th key={c} className={footer && i > 0 ? 'fin-money' : undefined}>
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {(paper ? report.rows : report.rows.slice(current * size, current * size + size)).map((r, i) => (
          <tr key={i}>
            {r.cells.map((value, j) => (
              <td key={j} className={footer && j > 0 ? 'fin-money' : undefined}>
                {!paper && !j && r.id ? (
                  <button className="fin-link" onClick={() => ctx.openBond(r.id!)}>
                    {value}
                    <ArrowUpRight size={14} />
                  </button>
                ) : (
                  value
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {footer && count > 0 && (
        <tfoot>
          <tr>
            {footer.map((value, i) => (
              <th key={i} className={i > 0 ? 'fin-money' : undefined}>
                {value}
              </th>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  )
  async function exportCsv() {
    await ctx.log('Exported CSV', target)
    const suffix = asOf
      ? view.toLowerCase().replaceAll(' ', '-') + '-as-of-' + asOf
      : (byBank ? 'bank-date-' : '') + localDate()
    downloadCSV(
      (ctx.data.demo ? 'sample-' : '') + name.toLowerCase().replaceAll(' ', '-') + '-' + suffix,
      commission
        ? commissionCsv(commission)
        : [report.columns, ...report.rows.map((r) => r.cells), ...(footer ? [footer] : [])],
    )
  }
  function printReport() {
    void print(
      <section>
        <header>
          <strong>Bond Services{ctx.data.demo && ' · Sample report'}</strong>
          <b>{date(localDate())}</b>
        </header>
        <h1>{name}</h1>
        <p>{scope}</p>
        <p>{report.note}</p>
        <h3>{report.total}</h3>
        {commission && <CommissionSummary report={commission} paper />}
        {table(true)}
      </section>,
      target,
    )
  }
  return (
    <div className="finance">
      <div className="page-head">
        <div>
          <h1>Reports</h1>
          <div className="muted">
            {ctx.office || 'All offices'} · {date(localDate())}
          </div>
        </div>
        <div className="fin-actions">
          <button className="btn" onClick={printReport} disabled={!count}>
            <Printer size={16} />
            Print
          </button>
          <button className="btn primary" onClick={exportCsv} disabled={!count}>
            <Download size={16} />
            Export CSV
          </button>
        </div>
      </div>
      <div className={commission ? 'panel fin-filters commission-filters' : 'panel fin-filters'}>
        <label className="field">
          Report
          <select
            value={name}
            onChange={(e) => {
              setSelection(e.target.value as Selection)
              setFilters(commissionDefaults)
            }}
          >
            {ctx.choices
              .filter((n) => !isCommission(n))
              .map((n) => (
                <option key={n}>{n}</option>
              ))}
            {ctx.choices.some(isCommission) && (
              <optgroup label="Sample commissions and payments">
                {ctx.choices.filter(isCommission).map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {asOf && (
          <>
            <label className="field">
              As of
              <input type="date" value={asOf} onChange={(e) => setCutoff(e.target.value)} />
            </label>
            <label className="field">
              Aging view
              <select value={view} onChange={(e) => setView(e.target.value as AgingView)}>
                {agingViews.map((v) => (
                  <option key={v} value={v}>
                    {v === 'Invoice detail' ? v : v + ' summary'}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {cash && (
          <label className="field">
            Date basis
            <select value={byBank ? 'bank' : 'posted'} onChange={(e) => setBank(e.target.value === 'bank')}>
              <option value="posted">Posted date</option>
              <option value="bank">Bank date</option>
            </select>
          </label>
        )}
        <label className="field">
          {isCommission(name) ? 'From' : byBank ? 'Bank date from' : reportTypes[name] + ' from'}
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="field">
          {commission ? 'To' : 'Through'}
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
        {commission && isCommission(name) ? (
          <CommissionFilters name={name} filters={filters} set={setFilters} choices={commission.choices} />
        ) : (
          <>
            <label className="field">
              Surety
              <select value={surety} onChange={(e) => setSurety(e.target.value)}>
                <option value="">All sureties</option>
                {options('surety').map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Court
              <select value={court} onChange={(e) => setCourt(e.target.value)}>
                <option value="">All courts</option>
                {options('court').map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          </>
        )}
        <button
          className="btn"
          onClick={() => {
            setFrom('')
            setTo('')
            setCourt('')
            setSurety('')
            setFilters(commissionDefaults)
            setCutoff('')
            setView('Invoice detail')
            setBank(false)
          }}
        >
          Reset
        </button>
      </div>
      <section
        className={commission ? 'panel fin-list fin-report commission-report' : 'panel fin-list fin-report'}
      >
        <div className="fin-toolbar">
          <div>
            <h2>{name}</h2>
            <div className="muted">{report.note}</div>
          </div>
          <b aria-live="polite">{report.total}</b>
        </div>
        {commission && <CommissionSummary report={commission} />}
        <div className="table-scroll">{table()}</div>
        {!count && (
          <div className="fin-empty">
            {from && to && from > to
              ? 'Choose an end date on or after the start date.'
              : commission?.error || 'No records matched these filters.'}
          </div>
        )}
        <Pager
          count={count}
          page={current}
          setPage={(p) => {
            setOffset(p)
            void ctx.log('Viewed report page', target + ' · Page ' + (p + 1))
          }}
          size={size}
        />
      </section>
      {layout}
    </div>
  )
}
