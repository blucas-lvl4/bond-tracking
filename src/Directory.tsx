import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { classes, roles, type Audit, type Bond, type Context, type Data, type Reference } from './types'
import {
  accountStatusFor,
  accountStatuses,
  active,
  can,
  daysLeft,
  date,
  downloadCSV,
  hasValue,
  iso,
  mailTargets,
  money,
  officeNames,
  request,
  renewalWindow,
  type Index,
  type Segment,
} from './common'
import {
  addressFields,
  balanceMatches,
  dateFields,
  refundBalance,
  searchMatcher,
  type Filters,
} from './demoSearch'
import { ReferenceFields } from './RecordFields'
import { BondResultActions } from './BondResults.tsx'
import permissions from './permissions.json'
import { bondStatuses } from './codeTables'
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
export type DirectoryResults = { ids: string[]; goTo: (position: number) => void }
type DirectoryProps = Context & {
  renewals: boolean
  index: Index
  segment?: Segment
  clearSegment: () => void
  changeOffice: (name: string) => void
  renderBond?: (results: DirectoryResults) => ReactNode
  newBond: () => void
}
type SearchField = {
  key: string
  label: string
  options?: string[]
  kind?: 'date' | 'amount' | 'flag'
}
const bondFlags = ['Qualified', 'Collateral', 'JC', 'In claim', 'Up front', 'No invoice', 'No credit', 'NNP']
const toolbarKeys = new Set(['query', 'status', 'category', 'scenario'])
function demoSearch(data: Data, index: Index) {
  const options = (key: keyof Bond, defaults: string[] = []) => [
    ...new Set([
      ...defaults,
      ...data.bonds
        .map((b) => String(b[key] || ''))
        .filter(Boolean)
        .sort(),
    ]),
  ]
  const flags = [...new Set([...bondFlags, ...data.bonds.flatMap((b) => b.flags)])]
  const contact = (prefix: string) =>
    addressFields.map((key, i) => ({
      key: prefix + '.' + key,
      label: ['Address', 'City', 'State', 'ZIP', 'Email'][i],
    }))
  const groups: { title: string; fields: SearchField[] }[] = [
    {
      title: 'Bond',
      fields: [
        { key: 'number', label: 'Bond #' },
        { key: 'caseNumber', label: 'Case #' },
        { key: 'office', label: 'Office', options: officeNames(data) },
        { key: 'type', label: 'Type', options: options('type') },
        { key: 'surety', label: 'Surety company', options: options('surety') },
        { key: 'court', label: 'Court', options: options('court') },
        { key: 'agent', label: 'Agent', options: options('agent') },
        { key: 'underwriter', label: 'Underwriter', options: options('underwriter') },
        { key: 'accountStatus', label: 'Account status', options: options('accountStatus', accountStatuses) },
        { key: 'notes', label: 'Notes' },
        ...flags
          .filter((flag) => flag !== 'No invoice')
          .map((label) => ({
            key: 'flag.' + label,
            label,
            kind: 'flag' as const,
          })),
      ],
    },
    {
      title: 'Entity',
      fields: [
        { key: 'entity.role', label: 'Entity role', options: roles },
        { key: 'entity.name', label: 'Entity name' },
        { key: 'entity.company', label: 'Company' },
        ...contact('entity'),
      ],
    },
    {
      title: 'Attorney',
      fields: [
        { key: 'attorney.name', label: 'Attorney name' },
        { key: 'attorney.company', label: 'Law firm' },
        ...contact('attorney'),
        { key: 'paralegal', label: 'Paralegal' },
      ],
    },
    {
      title: 'Dates',
      fields: dateFields.map(([key, label]) => ({ key, label, kind: 'date' })),
    },
    {
      title: 'Financial',
      fields: [
        { key: 'amount', label: 'Bond amount', kind: 'amount' },
        { key: 'premium', label: 'Premium', kind: 'amount' },
        { key: 'due', label: 'Amount due', kind: 'amount' },
        { key: 'dayFile', label: 'Day file' },
        { key: 'invoice', label: 'Invoice #' },
        { key: 'reference', label: 'Paid check #' },
        { key: 'suretyCheck', label: 'Surety check #' },
        { key: 'description', label: 'Invoice description' },
        { key: 'invoiceNote', label: 'Invoice special note' },
        { key: 'mailTo', label: 'Mail to', options: options('mailTo', mailTargets) },
        { key: 'balance', label: 'Balance', options: ['Amount due', 'Zero balance', refundBalance] },
        { key: 'flag.No invoice', label: 'No invoice', kind: 'flag' },
      ],
    },
  ]

  if (!can(data, 'billing.read')) {
    const billingFields = new Set([
      'accountStatus',
      'payment',
      'due',
      'invoice',
      'reference',
      'suretyCheck',
      'balance',
    ])
    for (const group of groups) group.fields = group.fields.filter((field) => !billingFields.has(field.key))
  }
  return { groups, predicate: searchMatcher(data, { parties: index.parties, accountStatusFor, hasValue }) }
}

function criterion({ key, label, kind }: SearchField, filter: Filters) {
  if (kind === 'date' || kind === 'amount') {
    const from = filter[key + '.from'],
      to = filter[key + '.to']
    if (!from && !to) return ''
    const format = (v: string) => (kind === 'date' ? date(v) : '$' + Number(v).toLocaleString('en-US'))
    return (
      label +
      ' ' +
      (from && to ? format(from) + ' – ' + format(to) : from ? '≥ ' + format(from) : '≤ ' + format(to))
    )
  }
  if (!filter[key]?.trim()) return ''
  if (kind === 'flag') return label
  const role = key.startsWith('entity.') ? 'Entity ' : key.startsWith('attorney.') ? 'Attorney ' : ''
  return (role && !label.startsWith(role) ? role + label.toLowerCase() : label) + ' · ' + filter[key].trim()
}
const scenarioOf = (b: Bond) => (b.legacy ? b.legacy.scenario || 'Imported' : '')
export function Directory(props: DirectoryProps) {
  const {
    data,
    office,
    log,
    index,
    renewals,
    segment,
    clearSegment,
    changeOffice,
    renderBond,
    openBond,
    newBond,
  } = props
  const billing = can(data, 'billing.read')
  const [filter, set] = useState<Filters>({})
  const [group, chooseGroup] = useState(0)
  const filterButton = useRef<HTMLButtonElement>(null)
  const search = useMemo(() => (data.demo && !data.staging ? demoSearch(data, index) : null), [data, index])
  const [more, toggle] = useState(false),
    [page, setPage] = useState(0)
  const [sort, order] = useState<keyof Bond>(renewals ? 'anniversary' : 'updatedAt'),
    [dir, setDir] = useState(renewals ? 1 : -1)
  const [term, changeTerm] = useState<number>(renewalWindow(data))
  const update = (field: string, v: string) => {
    if (field === 'office') changeOffice(v)
    else set({ ...filter, [field]: v })
    setPage(0)
  }
  const clear = () => {
    set({})
    setPage(0)
    clearSegment()
    log('Cleared filters', renewals ? 'Renewals' : 'Bonds')
  }
  const showResults = () => {
    toggle(false)
    setPage(0)
    filterButton.current?.focus({ preventScroll: true })
    filterButton.current?.scrollIntoView({ block: 'nearest' })
  }
  const select = (key: string, label: string, list: string[]) => (
    <select aria-label={label} value={filter[key] || ''} onChange={(e) => update(key, e.target.value)}>
      <option value="">{label}</option>
      {list.map((s) => (
        <option key={s}>{s}</option>
      ))}
    </select>
  )
  const keys = Object.keys(filter).filter((k) => filter[k].trim())
  const standard = search ? keys.filter((k) => toolbarKeys.has(k)) : keys
  const test = search && keys.length > standard.length ? search.predicate(filter) : null
  const applied = search?.groups.flatMap((g) => g.fields).filter((f) => criterion(f, filter)) ?? []
  const reversed = applied.find(({ key, kind }) => {
    const from = filter[key + '.from'],
      to = filter[key + '.to']
    return from && to && (kind === 'amount' ? Number(from) > Number(to) : from > to)
  })
  const scenarios = [...new Set(data.bonds.map(scenarioOf).filter(Boolean))].sort()
  const accountOptions = search?.groups[0].fields.find((f) => f.key === 'accountStatus')?.options
  useLogFilter(
    log,
    'Filtered ' + (renewals ? 'renewals' : 'bonds'),
    keys.map((k) => (search && !toolbarKeys.has(k) ? k : k + '=' + filter[k])).join(', '),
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
      if (test && !test(b, bal)) return false
      return standard.every((k) => {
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
        if (k === 'balance') return balanceMatches(v, bal)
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
  const fields = search?.groups[group].fields ?? []
  const renderField = ({ key, label, kind, options }: SearchField) => {
    const value = key === 'office' ? office : filter[key] || ''
    if (kind === 'flag')
      return (
        <label key={key}>
          <input
            type="checkbox"
            checked={!!value}
            onChange={(e) => update(key, e.target.checked ? 'yes' : '')}
          />
          {label}
        </label>
      )
    if (kind === 'amount' || kind === 'date')
      return (
        <fieldset key={key} className="search-range">
          <legend>
            {label}
            {kind === 'amount' && ' ($)'}
          </legend>
          <div>
            {['from', 'to'].map((end, i) => {
              const id = key + '.' + end
              const caption = kind === 'date' ? (i ? 'To' : 'From') : i ? 'Max' : 'Min'
              return (
                <label className="field" key={id}>
                  {caption}
                  <input
                    aria-label={label + ' ' + caption.toLowerCase()}
                    type={kind === 'date' ? 'date' : 'number'}
                    step={kind === 'amount' ? '0.01' : undefined}
                    min={i ? filter[key + '.from'] || undefined : undefined}
                    value={filter[id] || ''}
                    onChange={(e) => update(id, e.target.value)}
                  />
                </label>
              )
            })}
          </div>
        </fieldset>
      )
    return (
      <label key={key} className="field">
        {label}
        {options ? (
          <select
            aria-label={key === 'office' ? 'Bond office' : undefined}
            value={value}
            onChange={(e) => update(key, e.target.value)}
          >
            <option value="">{key === 'office' ? 'All offices' : 'Any'}</option>
            {options.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        ) : (
          <input value={value} onChange={(e) => update(key, e.target.value)} />
        )}
      </label>
    )
  }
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
        ...(billing ? ['Balance'] : []),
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
        ...(billing ? [index.balance.get(b.id) ?? (b.legacy ? '' : 0)] : []),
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
          {search && !renewals && <BondResultActions ctx={props} rows={rows} />}
          <button className="btn" onClick={exportRows}>
            <Download /> Export
          </button>
          {can(data, 'bonds.edit') && officeNames(data, true).length > 0 && (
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
              aria-label={renewals ? 'Search renewals' : 'Search bonds'}
              placeholder={
                scenarios.length
                  ? 'Bond, source ID, scenario, party…'
                  : billing
                    ? 'Bond, case, invoice, party, notes…'
                    : 'Bond, case, party, notes…'
              }
              value={filter.query || ''}
              onChange={(e) => update('query', e.target.value)}
            />
          </label>
          {!renewals && select('status', 'All statuses', bondStatuses(data))}
          {select('category', 'All classes', classes)}
          {!renewals &&
            billing &&
            accountOptions &&
            select('accountStatus', 'All account statuses', accountOptions)}
          {scenarios.length > 0 && select('scenario', 'All scenarios', scenarios)}
          <button
            ref={filterButton}
            className={'btn ' + (more ? 'chosen' : '')}
            aria-expanded={more}
            title={search ? 'Bond search' : undefined}
            onClick={() => toggle(!more)}
          >
            <ListFilter />
            Filters {standard.length + applied.length || ''}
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
        {!more && applied.length > 0 && (
          <div className="search-applied">
            {applied.map((field) => (
              <button
                key={field.key}
                className="btn small chosen"
                aria-label={'Remove ' + criterion(field, filter)}
                onClick={() => {
                  const key = field.key
                  set({ ...filter, [key]: '', [key + '.from']: '', [key + '.to']: '' })
                  setPage(0)
                }}
              >
                <span>{criterion(field, filter)}</span> <X />
              </button>
            ))}
          </div>
        )}
        {more && search && (
          <form
            className="bond-search"
            aria-label="Bond search"
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault()
              showResults()
            }}
          >
            <div className="windows actions" role="group" aria-label="Search fields">
              {search.groups.map(({ title, fields }, i) => {
                const count = fields.filter((f) => criterion(f, filter)).length
                return (
                  <button
                    type="button"
                    key={title}
                    className={group === i ? 'chosen' : ''}
                    aria-pressed={group === i}
                    onClick={() => chooseGroup(i)}
                  >
                    {title}
                    {count > 0 && <b>{count}</b>}
                  </button>
                )
              })}
            </div>
            {fields.some((f) => f.kind === 'date' || f.kind === 'amount') && (
              <div className="search-ranges">
                {fields.filter((f) => f.kind === 'date' || f.kind === 'amount').map(renderField)}
              </div>
            )}
            {fields.some((f) => !f.kind) && (
              <div className="search-fields">{fields.filter((f) => !f.kind).map(renderField)}</div>
            )}
            {fields.some((f) => f.kind === 'flag') && (
              <div className="search-flags">{fields.filter((f) => f.kind === 'flag').map(renderField)}</div>
            )}
            <footer className="actions">
              <span role="status">
                {reversed ? (
                  <strong className="danger">Check the {reversed.label.toLowerCase()} range.</strong>
                ) : (
                  rows.length.toLocaleString() + (rows.length === 1 ? ' match' : ' matches')
                )}
              </span>
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  set({})
                  setPage(0)
                  if (office) changeOffice('')
                  log('Cleared search form', renewals ? 'Renewals' : 'Bonds')
                }}
              >
                Clear form
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  clear()
                  if (office) changeOffice('')
                  if (renewals) changeTerm(Infinity)
                  showResults()
                }}
              >
                Display all
              </button>
              <button className="btn primary" type="submit" disabled={!!reversed}>
                <Search /> Find
              </button>
            </footer>
          </form>
        )}
        {more && !search && (
          <div className="advanced">
            {select('type', 'All types', list('type'))}
            {select('surety', 'All sureties', list('surety'))}
            {select('court', 'All courts', list('court'))}
            {select('agent', 'All agents', list('agent'))}
            {select('underwriter', 'All underwriters', list('underwriter'))}
            {billing && select('balance', 'Any balance', ['Amount due', 'Zero balance', 'Credit'])}
            {select('flag', 'All flags', [...new Set([...bondFlags, ...data.bonds.flatMap((b) => b.flags)])])}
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
            {data.demo &&
              !data.staging &&
              'This demo searches fictional records only. Imported bonds are in local staging. '}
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
      {renderBond?.({
        ids: rows.map((b) => b.id),
        goTo: (position) => {
          const target = rows[position]
          if (!target) return
          setPage(Math.floor(position / 20))
          openBond(target.id)
        },
      })}
    </>
  )
}

type Event = Audit
const display = (v: unknown) =>
  typeof v === 'object' && v ? JSON.stringify(v) : v == null || v === '' ? '—' : String(v)
const adminEvents = ['adminuser', 'adminrole', 'adminoffice', 'admincode']
const accountingEvents = ['entry', 'invoice', 'receiptInfo', 'receiptBatch', 'bulkArchive']
function matchesAuditCategory(event: Event, category: string) {
  if (!category) return true
  if (category === 'access') return adminEvents.includes(event.entity)
  if (category === 'reporting')
    return (
      /\breports?\b|special notice date|surety checks?/i.test(event.action) ||
      (event.action === 'Print requested' && event.target.startsWith('Report · '))
    )
  if (category === 'accounting') return accountingEvents.includes(event.entity)
  if (category === 'uploads')
    return event.entity === 'bulkArchive' || (event.source === 'server' && event.action === 'Posted Bulk CR')
  return event.entity === category
}
function displayChange(data: Data, event: Event, field: string, value: unknown) {
  if (!data.admin || !adminEvents.includes(event.entity) || value == null) return display(value)
  const choices =
    field === 'roleIds'
      ? data.admin.roles
      : field === 'officeIds' || field === 'homeOfficeId'
        ? data.admin.offices
        : field === 'permissions'
          ? permissions.map((p) => ({ id: p.id, name: p.label }))
          : null
  if (!choices) return display(value)
  const values = (Array.isArray(value) ? value : [value]).filter(Boolean)
  if (!values.length) return '—'
  return values.map((id) => (
    <div key={id} title={id}>
      {choices.find((item) => item.id === id)?.name || id}
    </div>
  ))
}
type AuditContext = Context & { accessHistory?: boolean }
const changeLabels: Record<string, string> = {
  roleIds: 'Roles',
  officeIds: 'Assigned offices',
  allOffices: 'All offices',
  homeOfficeId: 'Home office',
  tenantId: 'Tenant ID',
  objectId: 'Object ID',
  zip: 'ZIP code',
}
export function AuditLog(ctx: AuditContext) {
  if (!can(ctx.data, 'audit.read')) return null
  return <AuditEvents key={JSON.stringify(ctx.data.access)} {...ctx} />
}
function AuditEvents({ openBond, log, data, accessHistory }: AuditContext) {
  const [events, set] = useState<Event[]>([]),
    [search, query] = useState(''),
    [actor, filter] = useState(''),
    [category, selectCategory] = useState(can(data, 'system.manage') && accessHistory ? 'access' : ''),
    [day, setDay] = useState(''),
    [page, move] = useState(0)
  const [detail, view] = useState<Event | null>(null),
    [error, fail] = useState(false)
  const latest = useRef(0)
  const load = async () => {
    const id = ++latest.current
    try {
      const rows = await request<Event[]>('audit')
      if (id !== latest.current) return
      set(rows)
      view((current) => rows.find((e) => e.id === current?.id) ?? null)
      fail(false)
    } catch {
      if (id !== latest.current) return
      set([])
      view(null)
      fail(true)
    }
  }
  useEffect(() => {
    void load()
  }, [data])
  useLogFilter(log, 'Filtered audit log', [actor, category, day, search].filter(Boolean).join(' · '))
  const rows = events.filter(
    (e) =>
      matchesAuditCategory(e, category) &&
      (!actor || e.actor === actor) &&
      (!day || iso(new Date(e.at)) === day) &&
      [
        e.action,
        e.actor,
        e.target,
        e.source,
        e.bondId,
        e.entityId,
        ...(accountingEvents.includes(e.entity)
          ? [
              'reference',
              'returnCheck',
              'reason',
              'suretyCheck',
              'fileName',
              'reversalReason',
              'receiptGroup',
              'batchId',
            ].map((k) => e.changes[k]?.[1])
          : []),
      ]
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
            {data.access && !data.access.allOffices ? 'Assigned offices' : 'All offices'} · {rows.length}{' '}
            {rows.length === 1 ? 'event' : 'events'} · Times shown in{' '}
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
          {(can(data, 'system.manage') || can(data, 'billing.read')) && (
            <select
              aria-label="Event category"
              value={category}
              onChange={(e) => {
                selectCategory(e.target.value)
                move(0)
              }}
            >
              <option value="">All activity</option>
              {can(data, 'billing.read') && (
                <>
                  <option value="accounting">Accounting</option>
                  <option value="reporting">Reports and related updates</option>
                  <option value="entry">Ledger entries</option>
                  <option value="receiptInfo">Receipt corrections and reversals</option>
                  {can(data, 'billing.bulk') && (!data.access || data.access.allOffices) && (
                    <option value="uploads">Bulk CR history</option>
                  )}
                </>
              )}
              {can(data, 'system.manage') && (
                <>
                  <option value="access">Access changes</option>
                  <option value="adminuser">User changes</option>
                  <option value="adminrole">Role changes</option>
                  <option value="adminoffice">Office changes</option>
                  <option value="admincode">Code changes</option>
                </>
              )}
            </select>
          )}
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
            {data.admin && ['adminrole', 'adminuser'].includes(detail.entity) && (
              <p className="muted">Assignments show current names. Export CSV for the recorded IDs.</p>
            )}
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
                      <td>
                        {adminEvents.includes(detail.entity)
                          ? changeLabels[key] ||
                            key
                              .replace(/^(profile|settings)\./, '')
                              .replace(/([a-z])([A-Z])/g, '$1 $2')
                              .replace(/^./, (c) => c.toUpperCase())
                          : key}
                      </td>
                      <td>{displayChange(data, detail, key, before)}</td>
                      <td>{displayChange(data, detail, key, after)}</td>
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
  const canEdit = can(data, permissions.find((p) => p.referenceKind === kind)!.id)
  const field = { 'Bond type': 'type', Court: 'court', Surety: 'surety' }[kind] as keyof Bond
  const records = data.references
    .filter(
      (r) =>
        r.kind === kind &&
        [r.code, r.name, r.category, r.address, r.email, r.phone, r.fax, r.county, r.courtType, r.underwriter]
          .join(' ')
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
  useLogFilter(log, 'Searched ' + kind, query)
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Maintenance</h1>
          <p className="muted">
            {canEdit ? 'Manage reference data for all offices' : 'Reference data for all offices'}
          </p>
        </div>
        {canEdit && (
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
                {data.demo && kind !== 'Bond type' && (
                  <>
                    {kind === 'Court' && <th>County / assignment</th>}
                    <th>Contact</th>
                    <th>Status</th>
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
                  {data.demo && kind !== 'Bond type' && (
                    <>
                      {kind === 'Court' && (
                        <td>{[r.courtType, r.county, r.underwriter].filter(Boolean).join(' · ') || '—'}</td>
                      )}
                      <td>
                        {[r.address, r.phone, r.email, r.fax && 'Fax ' + r.fax].filter(Boolean).join(' · ') ||
                          '—'}
                      </td>
                      <td>{r.inactive ? 'Inactive' : 'Active'}</td>
                    </>
                  )}
                  <td>{data.bonds.filter((b) => b[field] === r.name).length}</td>
                  <td>
                    {canEdit && (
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
      {canEdit && edit && (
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
              {data.demo && !data.staging && kind !== 'Bond type' && (
                <ReferenceFields r={edit} change={set} data={data} />
              )}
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
