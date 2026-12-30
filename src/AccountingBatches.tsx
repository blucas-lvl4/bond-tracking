import { useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronsUpDown, RotateCcw, Search } from 'lucide-react'
import type { Context, Entry } from './types'
import type { Bill } from './Finance'
import { can, date, iso } from './common'
import { ledgerOptions } from './codeTables'
import { Pager, useLogFilter } from './Directory'
import './batch-tools.css'

const permissions = {
  'CR post dates': 'billing.dates',
  'CR bank dates': 'billing.bankDates',
  'Reverse receipts': 'billing.reverse',
  'Surety checks': 'billing.checks',
  Adjustments: 'billing.adjust',
  'Return premiums': 'billing.return',
  'Refund checks': 'billing.return',
}
export type Mode = keyof typeof permissions
const modes = Object.keys(permissions) as Mode[]
const available = (ctx: Context) => modes.filter((mode) => can(ctx.data, permissions[mode]))
const tips: Record<Mode, string> = {
  'CR post dates': 'Correct the reporting date of selected cash receipts. Bank dates stay the same.',
  'CR bank dates': 'Set or correct the deposit date on selected cash receipts. Post dates stay the same.',
  'Reverse receipts':
    'A reversal restores the invoice balance with an offsetting entry. The original payment stays in the ledger. Receipts with surety checks are excluded.',
  'Surety checks':
    'Link receipts from one surety to a sample check. Changes appear in the surety payments report. No money moves.',
  Adjustments:
    'Enter a decrease or an increase on each invoice. Use a shared reason or enter one for each row.',
  'Return premiums':
    'Reduce outstanding charges for returned premiums. Each invoice can use its own check number and date. No money moves.',
  'Refund checks':
    'Offset invoice credits with sample refunds. Enter a check number for each invoice or use a shared number. No check is issued.',
}
type Row = { id: string; bill: Bill; entry?: Entry }
type Draft = { amount: string; decrease?: boolean; code?: string; reference?: string; checkDate?: string }
const dollars = (amount: number) =>
  (amount / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
type Props = { ctx: Context; posted: Bill[]; close: () => void; initialMode?: Mode }

const payee = (r: Row) => r.entry?.checkPayee || r.bill.bond.surety
const share = (r: Row) => r.entry?.checkPercent ?? r.bill.bond.suretyPercent
const compare = new Intl.Collator('en', { numeric: true }).compare
const dateLabels: Record<Mode, string> = {
  'CR post dates': 'New post date',
  'CR bank dates': 'New bank date',
  'Reverse receipts': 'Reversal date',
  'Surety checks': 'Check date',
  Adjustments: 'Adjustment date',
  'Return premiums': 'Default check date',
  'Refund checks': 'Default check date',
}
const sortKeys = {
  'Post date': (r: Row) => r.entry?.date || r.bill.invoice.issued,
  'Bank date': (r: Row) => r.entry?.depositDate || '',
  'Bond #': (r: Row) => r.bill.bond.number,
  'Invoice #': (r: Row) => r.bill.invoice.number,
  Amount: (r: Row) => (r.entry ? Math.round(r.entry.amount * 100) : r.bill.balance),
}
type Sort = keyof typeof sortKeys
const noFilters = {
  query: '',
  bond: '',
  invoice: '',
  office: '',
  postDate: '',
  bankDate: '',
  mine: false,
  carrier: '',
}
const match = (raw: string, wanted: string) => raw.toLowerCase().includes(wanted.trim().toLowerCase())

export function AccountingBatches(props: Props) {
  const options = available(props.ctx)
  const [picked, setMode] = useState<Mode>(props.initialMode ?? options[0])
  const mode = options.includes(picked) ? picked : options[0]
  if (!mode) return null
  return (
    <div className="finance bt-batch">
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

function BatchForm({
  ctx,
  posted,
  mode,
  change,
  close,
}: Props & { mode: Mode; change: (mode: Mode) => void }) {
  const [filters, setFilters] = useState(noFilters)
  const { query, bond, invoice, office, postDate, bankDate, mine, carrier } = filters
  const [page, move] = useState(0)
  const [selected, setSelected] = useState<Record<string, Draft>>({})
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [check, setCheck] = useState('')
  const [when, setWhen] = useState(iso())
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState<Row[] | null>(null)
  const [result, setResult] = useState('')
  const [order, setOrder] = useState<Sort>('Post date')
  const [descending, setDescending] = useState(true)
  const table = useRef<HTMLDivElement>(null)
  const bank = mode === 'CR bank dates'
  const reverse = mode === 'Reverse receipts'
  const surety = mode === 'Surety checks'
  const adjustment = mode === 'Adjustments'
  const refund = mode === 'Refund checks'
  const checks = refund || mode === 'Return premiums'
  const receipts = !adjustment && !checks
  const codes = ledgerOptions(ctx.data, 'Adjustment').filter((row) => row.category === 'Adjustments')
  const defaultCode = codes.find((row) => row.code === '6')?.code || codes[0]?.code || ''
  const source: Row[] = receipts
    ? posted.flatMap((bill) =>
        bill.entries
          .filter(
            (e) =>
              e.kind === 'Receipt' &&
              e.amount > 0 &&
              !e.reversedBy &&
              !e.reversalOf &&
              !(reverse && (e.suretyCheck || e.suretyDate)),
          )
          .map((entry) => ({ bill, id: entry.id, entry })),
      )
    : posted
        .filter((b) => adjustment || (refund ? b.balance < 0 : b.balance > 0))
        .map((bill) => ({ id: bill.invoice.id, bill }))
  const currentRows = source.filter((r) => Object.hasOwn(selected, r.id))
  const rows = selectedOnly
    ? [...currentRows]
    : source.filter(
        ({ bill: b, entry: e }) =>
          (!carrier || carrier === (e?.checkPayee || b.bond.surety)) &&
          (!mine ||
            (e?.postedById === ctx.data.user.id &&
              (e.postedProfileId || '') === (ctx.data.access?.id || ''))) &&
          (!office || b.bond.office === office) &&
          (!postDate || e?.date === postDate) &&
          (!bankDate || e?.depositDate === bankDate) &&
          match(b.bond.number, bond) &&
          match(b.invoice.number, invoice) &&
          match(
            [
              b.invoice.number,
              b.bond.number,
              b.bond.caseNumber,
              b.bond.surety,
              b.principal?.name,
              e?.reference,
              e?.suretyCheck,
              e?.postedBy,
            ].join(' '),
            query,
          ),
      )
  function sort(a: Row, b: Row) {
    const left = sortKeys[order](a),
      right = sortKeys[order](b)
    const delta =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : compare(String(left), String(right))
    return descending ? -delta : delta
  }
  rows.sort(sort)
  useLogFilter(
    ctx.log,
    'Filtered ' + mode,
    [
      query ? 'Search' : '',
      bond ? 'Bond' : '',
      invoice ? 'Invoice' : '',
      office,
      carrier,
      postDate,
      bankDate,
      mine ? 'Mine' : '',
      selectedOnly ? 'Selection' : '',
      order,
      descending ? 'Descending' : 'Ascending',
      rows.length,
    ]
      .filter(Boolean)
      .join(' · '),
  )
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
  function amount(r: Row) {
    if (r.entry) return Math.round(r.entry.amount * 100)
    const draft = selected[r.id]
    const n = Number(draft?.amount)
    if (!Number.isFinite(n) || n < 0) return 0
    return Math.round(n * 100) * (draft?.decrease ? -1 : 1)
  }
  const reference = (r: Row) => selected[r.id]?.reference?.trim() || reason.trim()
  const checkDate = (r: Row) => selected[r.id]?.checkDate || when
  const code = (r: Row) => selected[r.id]?.code ?? defaultCode
  const total = chosen.reduce((n, r) => n + amount(r), 0)
  const balances = new Map<string, number>()
  if (reverse) {
    for (const r of chosen) {
      const id = r.bill.invoice.id
      balances.set(id, (balances.get(id) ?? r.bill.balance) + amount(r))
    }
  }
  const totalText = surety
    ? dollars(total) +
      ' gross · ' +
      dollars(chosen.reduce((n, r) => n + Math.round((amount(r) * Math.round(share(r) * 100)) / 10000), 0)) +
      ' estimated share'
    : dollars(total) + (adjustment ? ' net change' : reverse ? ' restored' : '')
  const list = review || rows
  const index = Math.min(page, Math.max(0, Math.ceil(list.length / 20) - 1))
  const all = !!rows.length && rows.every((r) => Object.hasOwn(selected, r.id))
  const initialDraft = (r: Row): Draft => ({
    amount: checks ? (Math.abs(r.bill.balance) / 100).toFixed(2) : '',
    ...(adjustment ? { code: defaultCode } : {}),
  })
  function goTo(nextPage: number) {
    move(nextPage)
    table.current?.scrollTo(0, 0)
  }
  function filter(values: Partial<typeof noFilters>) {
    setSelectedOnly(false)
    setFilters({ ...filters, ...values })
    goTo(0)
  }
  function select(next: Record<string, Draft>) {
    setSelected(next)
    if (!Object.keys(next).length) setSelectedOnly(false)
    setResult('')
  }
  function pick(list: Row[], checked: boolean) {
    const next = { ...selected }
    for (const r of list) {
      if (checked) next[r.id] ??= initialDraft(r)
      else delete next[r.id]
    }
    select(next)
  }
  function edit(r: Row, patch: Partial<Draft>) {
    select({ ...selected, [r.id]: { ...(selected[r.id] || initialDraft(r)), ...patch } })
  }

  const earliest = reverse
    ? chosen.reduce((latest, r) => [latest, r.entry?.depositDate || '', r.entry?.date || ''].sort()[2], '')
    : ''
  function problemFor(r: Row) {
    if (r.entry) {
      if (reverse)
        return when < r.entry.date || when < r.entry.depositDate
          ? 'Choose a reversal date on or after ' + date(earliest) + '.'
          : ''
      if (surety) {
        if (!payee(r) || payee(r) !== payee(chosen[0])) return 'Select receipts for a single named surety.'
        return r.entry.suretyDate === when && r.entry.suretyCheck === check.trim()
          ? 'This check has already been recorded.'
          : ''
      }
      return (bank ? r.entry.depositDate : r.entry.date) === when
        ? 'Choose a different date or deselect unchanged receipts.'
        : ''
    }
    const draft = selected[r.id]
    const cents = Math.abs(amount(r))
    if (!cents || !Number.isSafeInteger(cents) || cents / 100 !== Number(draft.amount))
      return 'Enter a positive amount with up to two decimals.'
    if (checks && cents > Math.abs(r.bill.balance)) return 'The amount exceeds the available balance.'
    if (adjustment && !codes.some((c) => c.code === code(r))) return 'Select an active adjustment code.'
    if (!reference(r))
      return checks ? 'Enter a check number or set a default.' : 'Enter a reason or set a default.'
    if (checks && !/^\d{4}-\d{2}-\d{2}$/.test(checkDate(r))) return 'Choose a valid check date.'
    return ''
  }
  const invalid = chosen.find((r) => problemFor(r))
  const problem =
    changed || Object.keys(selected).length !== currentRows.length
      ? 'The selection changed. Clear it and review the entries again.'
      : chosen.length > 500
        ? 'Choose at most 500 entries.'
        : invalid
          ? invalid.bill.invoice.number + ' · ' + problemFor(invalid)
          : ''
  const allowed =
    !busy &&
    chosen.length > 0 &&
    !problem &&
    /^\d{4}-\d{2}-\d{2}$/.test(when) &&
    (!receipts || !!reason.trim()) &&
    (!surety || !!check.trim())
  async function apply() {
    if (!allowed || !review) return
    setBusy(true)
    try {
      const id = receipts
        ? await ctx.save(
            'receiptupdate',
            {
              field: surety ? 'surety' : bank ? 'bank' : reverse ? 'reverse' : 'date',
              date: when,
              reason,
              check,
              rows: chosen.map((r) => ({
                id: r.id,
                revision: r.entry?.revision || '',
                ...(surety ? { payee: payee(r), share: share(r) } : {}),
              })),
            },
            reverse ? 'Receipt reversals recorded' : 'Receipt updates recorded',
          )
        : await ctx.save(
            'ledgerbatch',
            {
              kind: adjustment ? 'Adjustment' : refund ? 'Refund check' : 'Return premium',
              date: when,
              reference: reason.trim(),
              rows: chosen.map((r) => ({
                invoiceId: r.id,
                balance: r.bill.balance,
                amount: amount(r) / 100,
                ...(adjustment
                  ? { ledgerCode: code(r), reason: reference(r) }
                  : { check: reference(r), checkDate: checkDate(r) }),
              })),
            },
            'Sample batch posted',
          )
      if (id) {
        setResult(mode + ' · ' + chosen.length + ' saved · ' + totalText)
        setSelected({})
        setSelectedOnly(false)
        setReason('')
        setCheck('')
        setReview(null)
        goTo(0)
      }
    } finally {
      setBusy(false)
    }
  }
  function reviewBatch() {
    if (!allowed) return
    setReview([...currentRows].sort(sort))
    goTo(0)
    void ctx.log('Reviewed ' + mode, chosen.length + ' selected · ' + totalText)
    window.scrollTo(0, 0)
  }
  function canLeave() {
    return !busy && (!chosen.length || window.confirm('Discard this unposted batch selection?'))
  }
  const confirmLabel =
    (reverse ? 'Reverse ' : 'Confirm ') +
    chosen.length +
    (reverse ? ' receipt' : ' update') +
    (chosen.length === 1 ? '' : 's')
  const sortLabel = order === 'Post date' && !receipts ? 'Invoice date' : order
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Batch tools</h1>
          <p className="muted">{ctx.office || 'All offices'} · Sample ledger</p>
        </div>
        <button
          className="btn"
          disabled={busy}
          onClick={() => {
            if (canLeave()) close()
          }}
        >
          <ArrowLeft />
          Accounting
        </button>
      </div>
      <section className="panel fin-list">
        <nav aria-label="Batch tools" className="fin-toolbar batch-tabs">
          {available(ctx).map((m) => (
            <button
              key={m}
              className={'btn small ' + (mode === m ? 'primary' : '')}
              disabled={busy}
              aria-pressed={mode === m}
              onClick={() => {
                if (mode !== m && canLeave()) change(m)
              }}
            >
              {m}
            </button>
          ))}
        </nav>
        <p className="muted batch-tip">{tips[mode]}</p>
        {!review && !selectedOnly && (
          <div className="batch-filters">
            <label className="field">
              Quick search
              <span className="fin-search">
                <Search size={16} />
                <input
                  type="search"
                  aria-label="Find batch records"
                  placeholder={receipts ? 'Case, name, surety or check' : 'Case, principal or surety'}
                  value={query}
                  onChange={(e) => filter({ query: e.target.value })}
                />
              </span>
            </label>
            <label className="field">
              Bond #
              <input
                type="search"
                value={bond}
                placeholder="Any bond"
                onChange={(e) => filter({ bond: e.target.value })}
              />
            </label>
            <label className="field">
              Invoice #
              <input
                type="search"
                value={invoice}
                placeholder="Any invoice"
                onChange={(e) => filter({ invoice: e.target.value })}
              />
            </label>
            <label className="field">
              Office
              <select value={office} onChange={(e) => filter({ office: e.target.value })}>
                <option value="">{ctx.office || 'All offices'}</option>
                {!ctx.office &&
                  [...new Set(source.map((r) => r.bill.bond.office).filter(Boolean))]
                    .sort()
                    .map((name) => <option key={name}>{name}</option>)}
              </select>
            </label>
            {receipts && (
              <>
                <label className="field">
                  Post date
                  <input
                    type="date"
                    value={postDate}
                    onChange={(e) => filter({ postDate: e.target.value })}
                  />
                </label>
                <label className="field">
                  Bank date
                  <input
                    type="date"
                    value={bankDate}
                    onChange={(e) => filter({ bankDate: e.target.value })}
                  />
                </label>
                {surety && (
                  <label className="field">
                    Surety
                    <select value={carrier} onChange={(e) => filter({ carrier: e.target.value })}>
                      <option value="">All sureties</option>
                      {[...new Set(source.map(payee).filter(Boolean))].sort().map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="batch-inline">
                  <input
                    type="checkbox"
                    checked={mine}
                    onChange={(e) => filter({ mine: e.target.checked })}
                  />{' '}
                  Only my entries
                </label>
              </>
            )}
            <button className="text-link" onClick={() => filter(noFilters)}>
              Clear filters
            </button>
          </div>
        )}
        <div className="fin-toolbar batch-config">
          <label className="field">
            {dateLabels[mode]}
            <input
              type="date"
              value={when}
              min={earliest || undefined}
              disabled={!!review}
              onChange={(e) => setWhen(e.target.value)}
            />
          </label>
          {surety && (
            <label className="field">
              Surety check #
              <input
                value={check}
                disabled={!!review}
                required
                maxLength={80}
                onChange={(e) => setCheck(e.target.value)}
              />
            </label>
          )}
          <label className="field batch-fill">
            {checks ? 'Default check #' : adjustment ? 'Default reason' : 'Reason'}
            <input
              maxLength={checks ? 80 : adjustment ? 120 : 220}
              disabled={!!review}
              required={receipts}
              placeholder={receipts ? 'Required for the audit log' : 'Optional when entered on each row'}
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
                goTo(0)
              }}
            >
              Back to selection
            </button>
          )}
          <button
            className={'btn primary' + (review && reverse ? ' batch-reverse' : '')}
            disabled={!allowed}
            onClick={() => {
              if (review) void apply()
              else reviewBatch()
            }}
          >
            {busy ? 'Saving…' : review ? confirmLabel : 'Review batch'}
          </button>
        </div>
        {problem && (
          <p className="fin-error batch-tip" role="alert">
            {problem}
          </p>
        )}
        {review && reverse && (
          <p className="batch-tip batch-warning">
            Confirming creates {chosen.length} permanent {chosen.length === 1 ? 'entry' : 'entries'} in the
            sample ledger. This action cannot be undone.
          </p>
        )}
        <div className="fin-toolbar batch-summary">
          <strong role="status">
            {review
              ? 'Review batch · '
              : selectedOnly
                ? 'Selection · '
                : rows.length === 1
                  ? '1 match · '
                  : rows.length + ' matches · '}
            {chosen.length} selected · {totalText}
          </strong>
          {!review && !!Object.keys(selected).length && (
            <>
              <button
                className="btn small"
                aria-pressed={selectedOnly}
                onClick={() => {
                  setSelectedOnly(!selectedOnly)
                  goTo(0)
                }}
              >
                {selectedOnly ? 'Show matches' : 'Show selected'}
              </button>
              <button
                className="text-link"
                onClick={() => {
                  select({})
                  goTo(0)
                }}
              >
                Clear selection
              </button>
            </>
          )}
          {result && (
            <span role="status">
              <Check size={14} /> {result}
            </span>
          )}
          {!review && (
            <div className="batch-sort">
              <label>
                Sort by
                <select
                  aria-label="Sort by"
                  value={order}
                  onChange={(e) => {
                    setOrder(e.target.value as Sort)
                    goTo(0)
                  }}
                >
                  {(Object.keys(sortKeys) as Sort[])
                    .filter((k) => receipts || k !== 'Bank date')
                    .map((k) => (
                      <option key={k} value={k}>
                        {k === 'Post date' && !receipts ? 'Invoice date' : k}
                      </option>
                    ))}
                </select>
              </label>
              <button
                className="icon-btn"
                aria-label={'Sort ' + sortLabel + (descending ? ' ascending' : ' descending')}
                onClick={() => {
                  setDescending(!descending)
                  goTo(0)
                }}
              >
                <ChevronsUpDown size={16} />
                <span>{descending ? 'Desc' : 'Asc'}</span>
              </button>
            </div>
          )}
        </div>
        <div className="table-scroll" ref={table}>
          <table aria-label={mode + (review ? ' review' : ' selection')}>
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
                    <th className="fin-money">Amount</th>
                    {reverse && <th className="fin-money">Invoice after batch</th>}
                  </>
                ) : (
                  <>
                    <th className="fin-money">Open balance</th>
                    {adjustment ? (
                      <>
                        <th>Decrease ($)</th>
                        <th>Increase ($)</th>
                      </>
                    ) : (
                      <th>Apply ($)</th>
                    )}
                    <th className="fin-money">New balance</th>
                    {adjustment ? (
                      <th>Type of adjustment / Reason</th>
                    ) : (
                      <>
                        <th>Check #</th>
                        <th>Check date</th>
                      </>
                    )}
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {list.slice(index * 20, index * 20 + 20).map((r) => {
                const { bill: b, entry: e, id } = r
                const draft = selected[id]
                const checked = !!draft
                const issue = checked ? problemFor(r) : ''
                function amountCell(decrease: boolean) {
                  const active = checked && !!draft.decrease === decrease
                  const caption = adjustment ? (decrease ? 'Decrease ' : 'Increase ') : 'Apply to '
                  return (
                    <td key={caption}>
                      {review ? (
                        active ? (
                          dollars(Math.abs(amount(r)))
                        ) : (
                          '—'
                        )
                      ) : (
                        <input
                          aria-label={caption + b.invoice.number}
                          className="batch-amount"
                          type="number"
                          min="0.01"
                          step=".01"
                          placeholder="0.00"
                          value={active ? draft.amount : ''}
                          onChange={(ev) => edit(r, { decrease, amount: ev.target.value })}
                        />
                      )}
                    </td>
                  )
                }
                return (
                  <tr key={id} data-selected={checked && !review}>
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
                      <small>
                        {b.invoice.number} · {b.bond.office}
                      </small>
                      {!receipts && <small>{b.principal?.name}</small>}
                      {issue && <small className="fin-error">{issue}</small>}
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
                            <small>Original post · {date(e.originalDate)}</small>
                          )}
                          {e.originalDepositDate !== undefined && e.originalDepositDate !== e.depositDate && (
                            <small>Original bank · {date(e.originalDepositDate)}</small>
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
                        <td className="fin-money">{dollars(amount(r))}</td>
                        {reverse && (
                          <td className="fin-money">
                            {checked ? dollars(balances.get(b.invoice.id)!) : '—'}
                            <small>Now · {dollars(b.balance)}</small>
                          </td>
                        )}
                      </>
                    ) : (
                      <>
                        <td className="fin-money">{dollars(b.balance)}</td>
                        {adjustment && amountCell(true)}
                        {amountCell(false)}
                        <td className="fin-money">
                          {checked && amount(r)
                            ? dollars(b.balance + (adjustment || refund ? 1 : -1) * amount(r))
                            : '—'}
                        </td>
                        {adjustment ? (
                          <td className="batch-reason">
                            {review ? (
                              <>
                                <span>
                                  {code(r)} · {codes.find((c) => c.code === code(r))?.name}
                                </span>
                                <small>{reference(r)}</small>
                              </>
                            ) : (
                              <>
                                <select
                                  aria-label={'Type of adjustment for ' + b.invoice.number}
                                  value={code(r)}
                                  onChange={(ev) => edit(r, { code: ev.target.value })}
                                >
                                  {!codes.length && <option value="">No active codes</option>}
                                  {codes.map((c) => (
                                    <option key={c.code} value={c.code}>
                                      {c.code} · {c.name}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  aria-label={'Reason for adjustment on ' + b.invoice.number}
                                  placeholder={reason.trim() || 'Reason for adjustment'}
                                  maxLength={120}
                                  value={draft?.reference || ''}
                                  onChange={(ev) => edit(r, { reference: ev.target.value })}
                                />
                              </>
                            )}
                          </td>
                        ) : (
                          <>
                            <td>
                              {review ? (
                                reference(r)
                              ) : (
                                <input
                                  className="batch-check"
                                  aria-label={'Check number for ' + b.invoice.number}
                                  maxLength={80}
                                  placeholder={reason.trim() || 'Check #'}
                                  value={draft?.reference || ''}
                                  onChange={(ev) => edit(r, { reference: ev.target.value })}
                                />
                              )}
                            </td>
                            <td>
                              {review ? (
                                date(checkDate(r))
                              ) : (
                                <div className="batch-date">
                                  <input
                                    type="date"
                                    aria-label={'Check date for ' + b.invoice.number}
                                    value={checkDate(r)}
                                    onChange={(ev) => edit(r, { checkDate: ev.target.value })}
                                  />
                                  {draft?.checkDate && (
                                    <button
                                      className="icon-btn"
                                      aria-label={'Use default date for ' + b.invoice.number}
                                      onClick={() => edit(r, { checkDate: '' })}
                                    >
                                      <RotateCcw size={13} />
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                          </>
                        )}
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
        <Pager count={list.length} page={index} move={goTo} />
      </section>
    </>
  )
}
