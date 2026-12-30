import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDownAZ,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  ChevronRight,
  Download,
  FileCheck2,
  ListFilter,
  Mail,
  Percent,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  SlidersHorizontal,
  WalletCards,
} from 'lucide-react'
import { can, date, downloadCSV, iso } from './common'
import { useLogFilter } from './Directory'
import { Modal, Pager, useBooks, usePrint } from './Finance'
import { CommissionFilters, CommissionSummary } from './CommissionReports'
import {
  buildCommissionReport,
  commissionCsv,
  commissionSummaryCsv,
  fields,
  isCommission,
  reportDefaults,
  reportNames,
  type Field,
} from './commissionMath'
import {
  buildStandardReport,
  countyFor,
  reportTypes,
  standardDefaults,
  type Report,
  type ReportName,
  type StandardFilters,
} from './standardReports'
import {
  availableReports,
  catalog,
  matchingReports,
  periods,
  reportPeriod,
  sections,
  type Selection,
  type Period,
} from './reportCatalog'
import { ReportEmail, CheckUpdate, NoticeUpdate } from './ReportActions'
import type { Bond, Context, Data } from './types'
import './reports.css'

const icons = {
  Accounting: BookOpen,
  'Bond processing': FileCheck2,
  Exceptions: CalendarClock,
  Commissions: Percent,
  'Surety payments': WalletCards,
}

export function Reports(ctx: Context) {
  const sample = ctx.data.demo && !ctx.data.staging
  const choices = availableReports(sample, (grant) => can(ctx.data, grant))
  const [selection, select] = useState<Selection>()
  const [query, search] = useState('')
  const [alphabetical, sort] = useState(false)
  const [expanded, expand] = useState(false)
  useLogFilter(ctx.log, 'Searched report library', query.trim())
  const name = selection && choices.includes(selection) ? selection : choices[0]
  if (!name) return null
  const matches = matchingReports(choices, query)
  const groups = alphabetical
    ? [{ title: 'A–Z', items: matches.sort((a, b) => catalog[a].title.localeCompare(catalog[b].title)) }]
    : sections.map((section) => ({
        title: section,
        items: matches.filter((n) => catalog[n].section === section),
      }))
  const order = alphabetical ? 'Group by category' : 'Sort alphabetically'
  return (
    <div className="finance reports">
      <div className="page-head">
        <div>
          <h1>Reports</h1>
          <div className="muted">
            {ctx.office || 'All offices'} · {choices.length} {choices.length === 1 ? 'report' : 'reports'} ·{' '}
            {date(iso())}
          </div>
        </div>
        <button
          className="btn report-browse"
          aria-expanded={expanded}
          aria-controls="report-library"
          onClick={() => expand(!expanded)}
        >
          <ListFilter size={16} />
          {expanded ? 'Hide library' : 'Browse reports'}
        </button>
      </div>
      <div className="report-grid">
        <aside
          id="report-library"
          aria-label="Report library"
          className={'panel report-library' + (expanded ? ' is-open' : '')}
        >
          <div className="report-search">
            <div>
              <h2>Report library</h2>
              <button
                className="icon-btn"
                aria-label={order}
                title={order}
                onClick={() => {
                  sort(!alphabetical)
                  void ctx.log('Sorted report library', order)
                }}
              >
                {alphabetical ? <ListFilter size={16} /> : <ArrowDownAZ size={16} />}
              </button>
            </div>
            <label className="search-box">
              <Search />
              <input
                type="search"
                value={query}
                placeholder="Find a report…"
                aria-label="Search reports"
                onChange={(e) => search(e.target.value)}
              />
            </label>
          </div>
          <div className="report-links">
            {!matches.length && (
              <div className="report-none">
                No reports match.{' '}
                <button className="fin-link" onClick={() => search('')}>
                  Clear search
                </button>
              </div>
            )}
            {groups.map(({ title, items }) =>
              items.length ? (
                <section key={title}>
                  <h3>
                    {title}
                    <span>{items.length}</span>
                  </h3>
                  {items.map((key) => {
                    const item = catalog[key]
                    const Icon = icons[item.section]
                    return (
                      <button
                        key={key}
                        aria-current={name === key ? 'page' : undefined}
                        title={item.title}
                        onClick={() => {
                          select(key)
                          expand(false)
                          window.scrollTo(0, 0)
                          void ctx.log('Opened report', item.title + ' · ' + (ctx.office || 'All offices'))
                        }}
                      >
                        <Icon size={16} />
                        <span>{alphabetical ? item.title : item.label}</span>
                        {name === key && <ChevronRight size={14} />}
                      </button>
                    )
                  })}
                </section>
              ) : null,
            )}
          </div>
        </aside>
        <Workspace
          key={JSON.stringify([name, ctx.office, ctx.data.access])}
          name={name}
          ctx={ctx}
          sample={sample}
        />
      </div>
    </div>
  )
}

const filterFields: Record<ReportName, Field[]> = {
  Aging: ['surety', 'court'],
  'Cash receipts': ['surety', 'category', 'underwriter', 'court'],
  'Bond renewals': ['surety', 'county', 'court'],
  'Bonds issued': ['surety', 'category', 'court'],
  'Business summary': ['category', 'surety', 'court'],
  'Ledger summary': ['surety', 'type', 'court', 'county'],
  'Renewal schedule': ['surety', 'court'],
  'Daily renewal exceptions': ['surety', 'court'],
  'Surety detail unpaid 120+': ['surety', 'court'],
  'Bond exoneration': ['surety', 'court'],
  'Special notice': ['surety', 'court'],
}
function defaults(name: Selection, today: string) {
  return {
    ...standardDefaults,
    asOf: name === 'Aging' || name === 'Surety detail unpaid 120+' ? today : '',
    format: name === 'Cash receipts' ? 'Surety company' : 'Detail',
  }
}

function bondNumber(b: Bond) {
  return b.number || 'Case ' + b.caseNumber
}
function StandardOptions({
  name,
  bonds,
  references,
  f,
  set,
}: {
  name: ReportName
  bonds: Bond[]
  references: Data['references']
  f: StandardFilters
  set: (next: StandardFilters) => void
}) {
  const options = useMemo(
    () =>
      filterFields[name].map((field) => {
        const values = bonds.map((b) => (field === 'county' ? countyFor(b, references) : b[field]))
        return { field, values: [...new Set(values.filter(Boolean))].sort() }
      }),
    [name, bonds, references],
  )
  const pick = (field: keyof StandardFilters, title: string, items: string[], empty?: string) => (
    <label key={field} className="field">
      {title}
      <select value={f[field]} onChange={(e) => set({ ...f, [field]: e.target.value })}>
        {empty && <option value="">{empty}</option>}
        {items.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
    </label>
  )
  return (
    <>
      {(name === 'Aging' || name === 'Surety detail unpaid 120+') && (
        <label className="field">
          As of
          <input type="date" required value={f.asOf} onChange={(e) => set({ ...f, asOf: e.target.value })} />
        </label>
      )}
      {name === 'Aging' && (
        <>
          {pick('agingType', 'Aging type', [
            'Summary aging',
            'Detail aging',
            'Over 60',
            'Over 90 collections',
            'All bonds in collections',
          ])}
          {pick('view', 'Aging view', ['Law firm', 'Bond number', 'Principal'])}
        </>
      )}
      {name === 'Special notice' && (
        <>
          <label className="field">
            Special notice date
            <input
              type="date"
              value={f.noticeDate}
              onChange={(e) => set({ ...f, noticeDate: e.target.value })}
            />
          </label>
          <label className="field">
            Bond number
            <select value={f.bondId} onChange={(e) => set({ ...f, bondId: e.target.value })}>
              <option value="">All bonds</option>
              {[...bonds]
                .sort((a, b) => bondNumber(a).localeCompare(bondNumber(b)))
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {bondNumber(b)} · {b.office}
                  </option>
                ))}
            </select>
          </label>
        </>
      )}
      {name === 'Cash receipts' && (
        <>
          {pick('format', 'Report type', ['Surety company', 'New/renewal', 'Detail'])}
          {pick('basis', 'Date basis', ['Bank Deposit Date', 'Post Date'])}
        </>
      )}
      {['Bonds issued', 'Bond renewals', 'Ledger summary'].includes(name) &&
        pick('format', 'Report type', ['Detail', 'Summary'])}
      {options.map(({ field, values }) => pick(field, fields[field][0], values, fields[field][1]))}
    </>
  )
}

function standardScope(name: ReportName, f: StandardFilters, bonds: Bond[], today: string) {
  const selected = bonds.find((b) => b.id === f.bondId)
  return [
    f.asOf && 'As of ' + date(f.asOf),
    name === 'Aging' && [f.agingType, f.view].join(' · '),
    name === 'Cash receipts' && f.basis,
    ['Cash receipts', 'Bonds issued', 'Bond renewals', 'Ledger summary'].includes(name) && f.format,
    f.noticeDate && 'Notice ' + date(f.noticeDate),
    selected && bondNumber(selected),
    ...filterFields[name].map((k) => f[k] && fields[k][0] + ' · ' + f[k]),
    name === 'Daily renewal exceptions' && 'Through ' + date(today),
  ]
    .filter(Boolean)
    .join(' · ')
}
const actions = { email: 'Email report', notice: 'Update special notice date', check: 'Update check number' }
type Action = keyof typeof actions
function Workspace({ name, ctx, sample }: { name: Selection; ctx: Context; sample: boolean }) {
  const books = useBooks(ctx)
  const { print, layout } = usePrint(ctx.log)
  const today = iso()
  const title = catalog[name].title
  const [filters, setFilters] = useState(() => reportDefaults(name))
  const [f, set] = useState(() => defaults(name, today))
  const [period, setPeriod] = useState<Period>('All dates')
  const [[from, to], setDates] = useState(['', ''])
  const [page, setPage] = useState(0)
  const [dialog, show] = useState<Action>()
  const report = useMemo<Report | ReturnType<typeof buildCommissionReport>>(
    () =>
      isCommission(name)
        ? buildCommissionReport(name, books, from, to, filters, ctx.data)
        : buildStandardReport(name, books, from, to, f, ctx.data, today),
    [name, books, from, to, filters, ctx.data, f, today],
  )
  const commission = 'groups' in report ? report : null
  const standard = 'groups' in report ? null : report
  const footer = standard?.footer
  const due = name === 'Aging' || name === 'Surety detail unpaid 120+'
  const range =
    from && to
      ? date(from) + ' – ' + date(to)
      : from
        ? 'From ' + date(from)
        : to
          ? 'Through ' + date(to)
          : 'All dates'
  const scope = [
    ctx.office || 'All offices',
    isCommission(name) ? commission?.scope : standardScope(name, f, books.bonds, today),
    !f.noticeDate && (due ? 'Due dates · ' : '') + range,
  ]
    .filter(Boolean)
    .join(' · ')
  const error =
    from && to && from > to
      ? 'Choose an end date on or after the start date.'
      : due && !f.asOf
        ? 'Choose an as-of date.'
        : commission?.error
  const count = error ? 0 : report.rows.length
  const target = [title, scope, error || count + ' rows'].join(' · ')
  const size = 20
  const current = Math.min(page, Math.max(0, Math.ceil(count / size) - 1))
  useEffect(() => {
    setPage(0)
    const timer = window.setTimeout(() => void ctx.log('Viewed report', target), 350)
    return () => window.clearTimeout(timer)
  }, [target, ctx.log])
  const checkAllowed =
    sample &&
    name === reportNames.payments &&
    !commission?.adjustments &&
    can(ctx.data, 'billing.checks') &&
    can(ctx.data, 'billing.ledger')
  const noticeAllowed = sample && name === 'Special notice' && can(ctx.data, 'bonds.edit')
  const eligible = commission?.eligibleIds || []
  function changePeriod(p: Period) {
    setPeriod(p)
    if (f.noticeDate) set({ ...f, noticeDate: '' })
    if (p !== 'Custom') setDates(reportPeriod(p, today))
  }
  function reset() {
    changePeriod('All dates')
    set(defaults(name, today))
    setFilters(reportDefaults(name))
    setPage(0)
    void ctx.log('Reset report filters', target)
  }
  function open(action: Action) {
    void ctx.log('Opened report tool', actions[action] + ' · ' + target)
    show(action)
  }
  const close = () => show(undefined)
  const table = (paper = false) => (
    <table aria-label={title} className={commission ? 'commission-lines' : undefined}>
      <thead>
        <tr>
          {report.columns.map((c, i) => (
            <th key={i} scope="col" className={footer && i > 0 ? 'fin-money' : undefined}>
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {!!count &&
          (paper ? report.rows : report.rows.slice(current * size, current * size + size)).map((r, i) => (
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
  async function exportCsv(summary = false) {
    if (!count) return
    await ctx.log(summary ? 'Exported report totals CSV' : 'Exported report CSV', target)
    const suffix = [
      name,
      summary ? 'totals by ' + commission?.grouping : '',
      name === 'Aging' ? f.view : '',
      f.asOf ? 'as of ' + f.asOf : today,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
    const rows = commission
      ? summary
        ? commissionSummaryCsv(commission)
        : commissionCsv(commission)
      : [
          report.columns,
          ...standard!.rows.map((r) => r.raw ?? r.cells),
          ...(footer ? [standard?.rawFooter ?? footer] : []),
        ]
    downloadCSV((sample ? 'sample-' : '') + suffix, rows)
  }
  function printReport() {
    if (!count) return
    void print(
      <section>
        <header>
          <strong>Bond Services{sample && ' · Sample report'}</strong>
          <b>{date(today)}</b>
        </header>
        <h1>{title}</h1>
        <p>{scope}</p>
        <p>{report.note}</p>
        <h3>{report.total}</h3>
        {commission && <CommissionSummary report={commission} paper />}
        {table(true)}
      </section>,
      'Report · ' + target,
    )
  }
  const dateLabel = isCommission(name)
    ? 'From'
    : name === 'Cash receipts' && f.basis === 'Bank Deposit Date'
      ? 'Deposited from'
      : reportTypes[name] + ' from'
  return (
    <div className="report-workspace">
      <section className="panel report-options">
        <div className="report-heading">
          <h2>{title}</h2>
          <div className="fin-actions">
            {sample && (
              <button className="btn" disabled={!count} onClick={() => open('email')}>
                <Mail size={16} />
                Email preview
              </button>
            )}
            <button className="btn" disabled={!count} onClick={printReport}>
              <Printer size={16} />
              Print
            </button>
            <button className="btn primary" disabled={!count} onClick={() => exportCsv()}>
              <Download size={16} />
              Export CSV
            </button>
          </div>
        </div>
        <div className="report-controls">
          <div className="report-filterbar">
            <h3>
              <SlidersHorizontal size={15} />
              Filters
            </h3>
            <button className="fin-link" onClick={reset}>
              <RotateCcw size={13} />
              Reset
            </button>
          </div>
          <div className="report-filters">
            <label className="field">
              {due ? 'Due dates' : 'Date range'}
              <select value={period} onChange={(e) => changePeriod(e.target.value as Period)}>
                {periods.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label className="field">
              {dateLabel}
              <input
                type="date"
                value={from}
                max={to || undefined}
                onChange={(e) => {
                  setDates([e.target.value, to])
                  changePeriod('Custom')
                }}
              />
            </label>
            <label className="field">
              Through
              <input
                type="date"
                value={to}
                min={from || undefined}
                onChange={(e) => {
                  setDates([from, e.target.value])
                  changePeriod('Custom')
                }}
              />
            </label>
            {isCommission(name) && commission ? (
              <CommissionFilters
                name={name}
                filters={filters}
                choices={commission.choices}
                set={setFilters}
              />
            ) : (
              !isCommission(name) && (
                <StandardOptions
                  name={name}
                  f={f}
                  set={(next) => {
                    if (next.noticeDate && next.noticeDate !== f.noticeDate) changePeriod('All dates')
                    set(next)
                  }}
                  bonds={books.bonds}
                  references={ctx.data.references}
                />
              )
            )}
          </div>
          {(noticeAllowed || checkAllowed) && (
            <div className="report-updates">
              {noticeAllowed ? (
                <button className="btn" onClick={() => open('notice')} disabled={!books.bonds.length}>
                  <CalendarClock size={16} />
                  {actions.notice}
                </button>
              ) : (
                <>
                  <button className="btn" disabled={!eligible.length || !count} onClick={() => open('check')}>
                    <ReceiptText size={16} />
                    {actions.check}
                  </button>
                  <span className="muted">
                    {count ? eligible.length : 0} eligible{' '}
                    {count && eligible.length === 1 ? 'receipt' : 'receipts'}
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      </section>
      <section className={'panel fin-list fin-report' + (commission ? ' commission-report' : '')}>
        <div className="fin-toolbar">
          <div>
            <h2>
              {count.toLocaleString('en-US')} {count === 1 ? 'result' : 'results'}
            </h2>
            <div className="muted">{report.note}</div>
          </div>
          {!error && <b aria-live="polite">{report.total}</b>}
        </div>
        {commission && !error && (
          <CommissionSummary
            report={commission}
            exportTotals={() => exportCsv(true)}
            onToggle={(shown) =>
              void ctx.log(shown ? 'Expanded report totals' : 'Collapsed report totals', target)
            }
          />
        )}
        <div className="table-scroll">{table()}</div>
        {!count && (
          <div className="fin-empty" role="status">
            {error || 'No records matched these filters.'}
          </div>
        )}
        <Pager
          count={count}
          page={current}
          setPage={(p) => {
            setPage(p)
            void ctx.log('Viewed report page', target + ' · Page ' + (p + 1))
          }}
          size={size}
        />
      </section>
      {layout}
      {dialog && (
        <Modal title={actions[dialog]} subtitle={title + ' · ' + (ctx.office || 'All offices')} close={close}>
          {dialog === 'email' && sample && (
            <ReportEmail
              ctx={ctx}
              name={title}
              scope={scope}
              count={count}
              total={report.total}
              close={close}
            />
          )}
          {dialog === 'notice' && noticeAllowed && (
            <NoticeUpdate
              ctx={ctx}
              bonds={books.bonds}
              initialId={f.bondId}
              close={close}
              done={(bondId, noticeDate) => {
                changePeriod('All dates')
                set({ ...defaults(name, today), bondId, noticeDate })
                close()
              }}
            />
          )}
          {dialog === 'check' && checkAllowed && (
            <CheckUpdate
              ctx={ctx}
              eligibleIds={eligible}
              byDeposit={filters.basis === 'Bank Deposit Date'}
              close={close}
            />
          )}
        </Modal>
      )}
    </div>
  )
}
