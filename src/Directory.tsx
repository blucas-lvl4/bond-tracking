import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  Download,
  ListFilter,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { classes, statuses, type Audit, type Bond, type Context, type Reference } from './types'
import {
  active,
  daysLeft,
  date,
  downloadCSV,
  hasValue,
  iso,
  money,
  request,
  renewalWindow,
  type Index,
  type Segment,
} from './common'
import './directory.css'

export function Dialog({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close: () => void
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [close])
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div role="dialog" className="dialog" aria-label={title} aria-modal="true">
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
export function Pager({ count, page, move }: { count: number; page: number; move: (n: number) => void }) {
  return (
    <footer className="pager">
      <span>
        {count ? page * 20 + 1 : 0}–{Math.min((page + 1) * 20, count)} of {count}
      </span>
      <button
        className="icon-btn"
        aria-label="Previous page"
        disabled={page === 0}
        onClick={() => move(page - 1)}
      >
        <ChevronLeft />
      </button>
      <button
        className="icon-btn"
        aria-label="Next page"
        disabled={(page + 1) * 20 >= count}
        onClick={() => move(page + 1)}
      >
        <ChevronRight />
      </button>
    </footer>
  )
}
export function useLogFilter(log: Context['log'], label: string, value: string) {
  useEffect(() => {
    if (!value) return
    const t = setTimeout(() => log(label, value.slice(0, 1024)), 550)
    return () => clearTimeout(t)
  }, [value, label, log])
}
type DirectoryProps = Context & {
  renewals: boolean
  index: Index
  segment?: Segment
  clearSegment: () => void
  newBond: () => void
}
const scenarioOf = (b: Bond) => (b.legacy ? b.legacy.scenario || 'Imported' : '')
export function Directory({
  data,
  office,
  log,
  index,
  renewals,
  segment,
  clearSegment,
  openBond,
  newBond,
}: DirectoryProps) {
  const [filter, set] = useState<Record<string, string>>({})
  const [more, toggle] = useState(false),
    [page, setPage] = useState(0)
  const [sort, order] = useState<keyof Bond>(renewals ? 'anniversary' : 'updatedAt'),
    [dir, setDir] = useState(renewals ? 1 : -1)
  const [term, changeTerm] = useState<number>(renewalWindow(data))
  const update = (field: string, v: string) => {
    set({ ...filter, [field]: v })
    setPage(0)
  }
  const clear = () => {
    set({})
    setPage(0)
    clearSegment()
    log('Cleared filters', renewals ? 'Renewals' : 'Bonds')
  }
  const select = (key: string, label: string, list: string[]) => (
    <select aria-label={label} value={filter[key] || ''} onChange={(e) => update(key, e.target.value)}>
      <option value="">{label}</option>
      {list.map((s) => (
        <option key={s}>{s}</option>
      ))}
    </select>
  )
  const keys = Object.keys(filter).filter((k) => filter[k])
  const scenarios = [...new Set(data.bonds.map(scenarioOf).filter(Boolean))].sort()
  useLogFilter(
    log,
    'Filtered ' + (renewals ? 'renewals' : 'bonds'),
    keys.map((k) => k + '=' + filter[k]).join(', '),
  )
  const rows = data.bonds
    .filter((b) => {
      if (office && b.office !== office) return false
      if (segment && !segment.test(b)) return false
      if (
        renewals &&
        (!active(b) ||
          !b.anniversary ||
          (term === -1 ? daysLeft(b.anniversary) >= 0 : daysLeft(b.anniversary) > term))
      )
        return false
      const bal = index.balance.get(b.id) ?? (b.legacy ? undefined : 0)
      return keys.every((k) => {
        const v = filter[k]
        if (k === 'query')
          return v
            .trim()
            .toLowerCase()
            .split(/\s+/)
            .every((s) => index.keywords.get(b.id)?.includes(s))
        if (k === 'from' || k === 'to') {
          const day = b[(filter.when || 'issued') as keyof Bond]
          return typeof day === 'string' && !!day && (k === 'from' ? day >= v : day <= v)
        }
        if (k === 'when') return true
        if (k === 'flag') return b.flags.includes(v)
        if (k === 'scenario') return scenarioOf(b) === v
        if (k === 'min') return hasValue(b, 'amount') && b.amount >= Number(v)
        if (k === 'max') return hasValue(b, 'amount') && b.amount <= Number(v)
        if (k === 'balance')
          return bal !== undefined && (v === 'Amount due' ? bal > 0 : v === 'Credit' ? bal < 0 : bal === 0)
        return b[k as keyof Bond] === v
      })
    })
    .sort((a, b) => dir * String(a[sort]).localeCompare(String(b[sort]), 'en', { numeric: true }))
  const pageNo = Math.min(page, Math.max(0, Math.ceil(rows.length / 20) - 1))
  const valued = rows.filter((b) => hasValue(b, 'amount'))
  const principal = (b: Bond) => index.parties.get(b.principal)?.name || '—'
  const column = (name: string, field: keyof Bond) => (
    <th>
      <button
        className="sort-btn"
        onClick={() => {
          order(field)
          setDir(field === sort ? -dir : 1)
          setPage(0)
          log('Sorted bonds', name)
        }}
      >
        {name} <ArrowDownUp size={12} />
      </button>
    </th>
  )
  const list = (k: keyof Bond) => [...new Set(data.bonds.map((b) => String(b[k])).filter(Boolean))].sort()
  function exportRows() {
    log('Exported bonds', rows.length + ' records · ' + (office || 'All offices'))
    downloadCSV('bonds-' + iso(), [
      [
        'Bond number',
        'Case',
        'Principal',
        'Status',
        'Office',
        'Class',
        'Type',
        'Surety',
        'Bond value',
        'Premium',
        'Anniversary',
        'Balance',
      ],
      ...rows.map((b) => [
        b.number,
        b.caseNumber,
        principal(b),
        b.status,
        b.office,
        b.category,
        b.type,
        b.surety,
        hasValue(b, 'amount') ? b.amount : '',
        hasValue(b, 'premium') ? b.premium : '',
        b.anniversary,
        index.balance.get(b.id) ?? (b.legacy ? '' : 0),
      ]),
    ])
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{renewals ? 'Renewals' : 'Bonds'}</h1>
          <p className="muted">
            {rows.length.toLocaleString()} {rows.length === 1 ? 'record' : 'records'} ·{' '}
            {valued.length || !rows.length
              ? money(valued.reduce((a, b) => a + b.amount, 0)) +
                (valued.length === rows.length ? ' in bond value' : ' in known bond value')
              : 'Bond value unknown'}
          </p>
        </div>
        <div className="actions">
          <button className="btn" onClick={exportRows}>
            <Download /> Export
          </button>
          {data.user.role !== 'Viewer' && (
            <button className="btn primary" onClick={newBond}>
              <Plus />
              New bond
            </button>
          )}
        </div>
      </div>
      <div className="panel directory">
        {renewals && (
          <div className="list-tools windows">
            {[
              [-1, 'Overdue'],
              [7, 'Next 7 days'],
              [30, 'Next 30 days'],
              [60, 'Next 60 days'],
              [90, 'Next 90 days'],
              [Infinity, 'All upcoming'],
            ].map(([n, title]) => (
              <button
                className={n === term ? 'chosen' : ''}
                key={title}
                onClick={() => {
                  changeTerm(+n)
                  setPage(0)
                  log('Renewal window', String(title))
                }}
              >
                {title}
              </button>
            ))}
          </div>
        )}
        <div className="list-tools">
          <label className="search-box">
            <Search />
            <input
              type="search"
              placeholder={
                scenarios.length ? 'Bond, source ID, scenario, party…' : 'Bond, case, invoice, party, notes…'
              }
              value={filter.query || ''}
              onChange={(e) => update('query', e.target.value)}
            />
          </label>
          {!renewals && select('status', 'All statuses', statuses)}
          {select('category', 'All classes', classes)}
          {scenarios.length > 0 && select('scenario', 'All scenarios', scenarios)}
          <button
            className={'btn ' + (more ? 'chosen' : '')}
            aria-expanded={more}
            onClick={() => toggle(!more)}
          >
            <ListFilter />
            Filters {keys.length || ''}
          </button>
          {(segment || !!keys.length) && (
            <button className="text-link" onClick={clear}>
              Clear all
            </button>
          )}
        </div>
        {segment && (
          <div className="segment-row">
            <button className="btn small chosen" onClick={clearSegment}>
              {segment.label} <X />
            </button>
          </div>
        )}
        {more && (
          <div className="advanced">
            {select('type', 'All types', list('type'))}
            {select('surety', 'All sureties', list('surety'))}
            {select('court', 'All courts', list('court'))}
            {select('agent', 'All agents', list('agent'))}
            {select('underwriter', 'All underwriters', list('underwriter'))}
            {select('balance', 'Any balance', ['Amount due', 'Zero balance', 'Credit'])}
            {select('flag', 'All flags', [
              ...new Set([
                'Qualified',
                'Collateral',
                'JC',
                'In claim',
                'Up front',
                'No invoice',
                'No credit',
                'NNP',
                ...data.bonds.flatMap((b) => b.flags),
              ]),
            ])}
            <label className="field">
              Date field
              <select value={filter.when || 'issued'} onChange={(e) => update('when', e.target.value)}>
                {Object.entries({
                  issued: 'Issued',
                  effective: 'Effective',
                  anniversary: 'Anniversary',
                  specialNotice: 'Special notice',
                  closed: 'Closed',
                  exonerated: 'Exonerated',
                }).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            {['from', 'to', 'min', 'max'].map((k, i) => (
              <label key={k} className="field">
                {['From', 'Through', 'Minimum bond value', 'Maximum bond value'][i]}
                <input
                  type={i < 2 ? 'date' : 'number'}
                  value={filter[k] || ''}
                  onChange={(e) => update(k, e.target.value)}
                />
              </label>
            ))}
          </div>
        )}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {column('Bond number', 'number')}
                <th>Principal</th>
                {column('Status', 'status')}
                {column('Class', 'category')}
                {column('Bond value', 'amount')}
                {column('Premium', 'premium')}
                {column('Anniversary', 'anniversary')}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.slice(pageNo * 20, (pageNo + 1) * 20).map((b) => (
                <tr key={b.id} onClick={() => openBond(b.id)}>
                  <td>
                    <button className="id-text">{b.number || 'Unassigned'}</button>
                    <small>{b.caseNumber}</small>
                    {b.legacy && <small className="import-scenario">{scenarioOf(b)}</small>}
                  </td>
                  <td>
                    {principal(b)}
                    <small>{b.office}</small>
                  </td>
                  <td>
                    <span
                      className={
                        'badge status-' +
                        (b.status === 'Open' ? 'open' : b.status === 'Unissued' ? 'new' : 'default')
                      }
                    >
                      {b.status}
                    </span>
                  </td>
                  <td>
                    {b.category}
                    <small>{b.type}</small>
                  </td>
                  <td>{hasValue(b, 'amount') ? money(b.amount) : 'Unknown'}</td>
                  <td>{hasValue(b, 'premium') ? money(b.premium) : 'Unknown'}</td>
                  <td>
                    {date(b.anniversary)}
                    {renewals && (
                      <small className={daysLeft(b.anniversary) < 0 ? 'danger' : ''}>
                        {daysLeft(b.anniversary) < 0
                          ? Math.abs(daysLeft(b.anniversary)) + ' days overdue'
                          : daysLeft(b.anniversary) === 0
                            ? 'Today'
                            : 'In ' + daysLeft(b.anniversary) + ' days'}
                      </small>
                    )}
                  </td>
                  <td>
                    <ChevronRight size={15} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <div className="empty">
            No matching bonds.{' '}
            <button className="text-link" onClick={clear}>
              Reset filters
            </button>
          </div>
        )}
        <Pager
          page={pageNo}
          count={rows.length}
          move={(n) => {
            setPage(n)
            log('Viewed results page', String(n + 1))
          }}
        />
      </div>
    </>
  )
}

type Event = Audit
const display = (v: unknown) =>
  typeof v === 'object' && v ? JSON.stringify(v) : v == null || v === '' ? '—' : String(v)
export function AuditLog({ openBond, log, data }: Context) {
  const [events, set] = useState<Event[]>([]),
    [search, query] = useState(''),
    [actor, filter] = useState(''),
    [day, setDay] = useState(''),
    [page, move] = useState(0)
  const [detail, view] = useState<Event | null>(null),
    [error, fail] = useState(false)
  const load = () =>
    request<Event[]>('audit')
      .then((d) => {
        set(d)
        fail(false)
      })
      .catch(() => fail(true))
  useEffect(() => {
    void load()
  }, [data])
  useLogFilter(log, 'Filtered audit log', [actor, day, search].filter(Boolean).join(' · '))
  const rows = events.filter(
    (e) =>
      (!actor || e.actor === actor) &&
      (!day || iso(new Date(e.at)) === day) &&
      [e.action, e.actor, e.target, e.source, e.bondId, e.entityId]
        .join(' ')
        .toLowerCase()
        .includes(search.toLowerCase()),
  )
  function exportLog() {
    log('Exported audit log', rows.length + ' events')
    downloadCSV('audit-' + iso(), [
      [
        'ID',
        'Time (UTC)',
        'User ID',
        'User',
        'Action',
        'Target',
        'Bond ID',
        'Source',
        'Entity',
        'Entity ID',
        'Changes',
      ],
      ...rows.map((e) => [
        e.id,
        e.at,
        e.actorId,
        e.actor,
        e.action,
        e.target,
        e.bondId,
        e.source,
        e.entity,
        e.entityId,
        JSON.stringify(e.changes),
      ]),
    ])
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Audit log</h1>
          <p className="muted">
            All offices · {rows.length} events · Times shown in{' '}
            {Intl.DateTimeFormat().resolvedOptions().timeZone}
          </p>
        </div>
        <div className="actions">
          <button className="btn" onClick={load}>
            <RefreshCw />
            Refresh
          </button>
          <button className="btn" onClick={exportLog}>
            <Download />
            Export CSV
          </button>
        </div>
      </div>
      <div className="panel directory">
        <div className="list-tools">
          <label className="search-box">
            <Search />
            <input
              type="search"
              placeholder="Search actions, users or records"
              value={search}
              onChange={(e) => {
                query(e.target.value)
                move(0)
              }}
            />
          </label>
          <select
            aria-label="User"
            value={actor}
            onChange={(e) => {
              filter(e.target.value)
              move(0)
            }}
          >
            <option value="">All users</option>
            {[...new Set(events.map((e) => e.actor))].sort().map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
          <input
            type="date"
            aria-label="Filter by date"
            value={day}
            onChange={(e) => {
              setDay(e.target.value)
              move(0)
            }}
          />
        </div>
        {error && <p className="empty danger">Unable to load the audit log. Please refresh.</p>}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>User</th>
                <th>Action</th>
                <th>Record</th>
                <th>Source</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.slice(page * 20, (page + 1) * 20).map((e) => (
                <tr
                  key={e.id}
                  onClick={() => {
                    view(e)
                    log('Inspected audit event', '#' + e.id)
                  }}
                >
                  <td>{new Date(e.at).toLocaleString()}</td>
                  <td>{e.actor}</td>
                  <td>{e.action}</td>
                  <td className="trim-text">{e.target}</td>
                  <td>
                    <span className="badge">{e.source}</span>
                  </td>
                  <td>
                    <button className="text-link">
                      Details <ChevronRight size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && !error && <p className="empty">No events found.</p>}
        <Pager
          count={rows.length}
          page={page}
          move={(n) => {
            move(n)
            log('Viewed audit page', String(n + 1))
          }}
        />
      </div>
      {detail && (
        <Dialog title={detail.action + ' · #' + detail.id} close={() => view(null)}>
          <div className="dialog-body audit-detail">
            <h3>{detail.target}</h3>
            <p>
              {detail.actor} ({detail.actorId}) · {new Date(detail.at).toLocaleString()}
            </p>
            <p className="muted">
              {detail.source} · {detail.entity} {detail.entityId}
            </p>
            {Object.keys(detail.changes).length > 0 ? (
              <table>
                <thead>
                  <tr>
                    <th>Field</th>
                    <th>Before</th>
                    <th>After</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(detail.changes).map(([key, [before, after]]) => (
                    <tr key={key}>
                      <td>{key}</td>
                      <td>{display(before)}</td>
                      <td>{display(after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted">No field changes.</p>
            )}
          </div>
          {detail.bondId && data.bonds.some((b) => b.id === detail.bondId) && (
            <div className="dialog-foot">
              <button
                className="btn primary"
                onClick={() => {
                  openBond(detail.bondId)
                  view(null)
                }}
              >
                Open bond
              </button>
            </div>
          )}
        </Dialog>
      )}
    </>
  )
}
export function Maintenance({ data, save, log }: Context) {
  const [kind, choose] = useState<Reference['kind']>('Bond type'),
    [edit, set] = useState<Reference | null>(null),
    [query, search] = useState('')
  const field = { 'Bond type': 'type', Court: 'court', Surety: 'surety' }[kind] as keyof Bond
  const records = data.references
    .filter(
      (r) =>
        r.kind === kind &&
        (r.code + ' ' + r.name + ' ' + r.category).toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
  useLogFilter(log, 'Searched ' + kind, query)
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Maintenance</h1>
          <p className="muted">Manage reference data for all offices</p>
        </div>
        {data.user.role !== 'Viewer' && (
          <button
            className="btn primary"
            onClick={() =>
              set({
                kind,
                id: '',
                name: '',
                code: '',
                category: kind === 'Bond type' ? classes[0] : '',
                lead: 30,
                term: 1,
              })
            }
          >
            <Plus />
            New {kind.toLowerCase()}
          </button>
        )}
      </div>
      <section className="panel directory">
        <div className="list-tools windows">
          {(['Bond type', 'Court', 'Surety'] as const).map((v, i) => (
            <button
              className={kind === v ? 'chosen' : ''}
              key={v}
              onClick={() => {
                choose(v)
                search('')
                log('Viewed reference data', v)
              }}
            >
              {['Bond types', 'Courts', 'Sureties'][i]}
            </button>
          ))}
        </div>
        <div className="list-tools">
          <label className="search-box">
            <Search />
            <input
              type="search"
              value={query}
              placeholder="Search by name or code"
              onChange={(e) => search(e.target.value)}
            />
          </label>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Description</th>
                {kind === 'Bond type' && (
                  <>
                    <th>Class</th>
                    <th>Term</th>
                    <th>Lead time</th>
                  </>
                )}
                <th>Linked bonds</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id}>
                  <td>{r.code}</td>
                  <td>{r.name}</td>
                  {kind === 'Bond type' && (
                    <>
                      <td>{r.category}</td>
                      <td>{r.term} yr</td>
                      <td>{r.lead} days</td>
                    </>
                  )}
                  <td>{data.bonds.filter((b) => b[field] === r.name).length}</td>
                  <td>
                    {data.user.role !== 'Viewer' && (
                      <button
                        className="icon-btn"
                        aria-label={'Edit ' + r.name}
                        onClick={() => {
                          set(r)
                          log('Opened ' + kind, r.name)
                        }}
                      >
                        <Pencil />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!records.length && <p className="empty">No {kind.toLowerCase()} records found.</p>}
      </section>
      {edit && (
        <Dialog title={(edit.id ? 'Edit ' : 'New ') + kind.toLowerCase()} close={() => set(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (await save('reference', edit, 'Saved ' + kind.toLowerCase())) set(null)
            }}
          >
            <div className="dialog-body form-stack">
              <label className="field">
                Name
                <input
                  required
                  autoFocus
                  value={edit.name}
                  onChange={(e) => set({ ...edit, name: e.target.value })}
                />
              </label>
              <label className="field">
                Code
                <input required value={edit.code} onChange={(e) => set({ ...edit, code: e.target.value })} />
              </label>
              {kind === 'Bond type' && (
                <>
                  <label className="field">
                    Class
                    <select
                      value={edit.category}
                      onChange={(e) => set({ ...edit, category: e.target.value })}
                    >
                      {classes.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Default term in years
                    <input
                      type="number"
                      min={0}
                      required
                      value={edit.term}
                      onChange={(e) => set({ ...edit, term: +e.target.value })}
                    />
                  </label>
                  <label className="field">
                    Lead time in days
                    <input
                      type="number"
                      min={0}
                      required
                      value={edit.lead}
                      onChange={(e) => set({ ...edit, lead: +e.target.value })}
                    />
                  </label>
                </>
              )}
            </div>
            <footer className="dialog-foot">
              <button type="button" className="btn" onClick={() => set(null)}>
                Cancel
              </button>
              <button className="btn primary">Save</button>
            </footer>
          </form>
        </Dialog>
      )}
    </>
  )
}
