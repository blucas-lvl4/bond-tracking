import { useMemo, useState } from 'react'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  ChevronRight,
  FileBadge,
  Landmark,
  Plus,
  Search,
} from 'lucide-react'
import { classes, type Context, type Reference } from './types'
import { can } from './common'
import { Choices, Empty } from './RecordUi'
import { Pager } from './Directory'
import {
  kindNames,
  locationText,
  matchesReference,
  newReference,
  referenceBonds,
  referenceKinds,
  type Kind,
} from './maintenanceData'
import { ReferencePanel } from './ReferencePanel'
import './maintenance.css'

const icons = { 'Bond type': FileBadge, Court: Landmark, Surety: Building2 }
const grants = {
  'Bond type': 'maintenance.edit',
  Court: 'maintenance.courts',
  Surety: 'maintenance.sureties',
}
const columns = {
  'Bond type': ['Code', 'Description', 'Bond class', 'Default term', 'Lead time', 'Auto renew'],
  Court: ['Code', 'Short name', 'Court type', 'County / branch', 'Address', 'Contact'],
  Surety: ['Code', 'Company name', 'Address', 'Contact', 'Rate cards'],
}
const initialFilter = { search: '', classification: '', status: '', assignment: '' }
const compare = new Intl.Collator('en-US', { sensitivity: 'base', numeric: true })
export function Maintenance(ctx: Context) {
  const { data, log } = ctx
  const demo = !!data.demo && !data.staging
  const [kind, choose] = useState<Kind>('Bond type')
  const [archived, archive] = useState(false)
  const [filters, set] = useState(initialFilter)
  const [page, go] = useState(0)
  const [sort, order] = useState({ column: '', desc: false })
  const [panel, open] = useState<{ record: Reference; bonds?: boolean; edit?: boolean } | null>(null)
  const editable = can(data, grants[kind])
  const pricing = demo && (editable || can(data, 'bonds.share'))
  const list = archived ? data.archivedReferences || [] : data.references
  const records = list.filter((r) => r.kind === kind)
  const classification = kind === 'Court' ? 'courtType' : 'category'
  const choices =
    kind === 'Court' ? [...new Set(records.map((r) => r.courtType || '').filter(Boolean))].sort() : classes
  const linked = useMemo(() => referenceBonds(kind, data.bonds), [kind, data.bonds])
  const headers = columns[kind].filter(
    (c) =>
      (demo ||
        [
          'Code',
          'Description',
          'Bond class',
          'Default term',
          'Lead time',
          'Short name',
          'Company name',
        ].includes(c)) &&
      (c !== 'Rate cards' || pricing),
  )
  if (demo) headers.push(archived ? 'Archived' : 'Status')
  if (!archived) headers.push('Bonds')
  const field = sort.column || headers[1]
  const { search, assignment, status } = filters
  function val(r: Reference, c: string): string | number {
    switch (c) {
      case 'Code':
        return r.code
      case 'Default term':
        return r.term
      case 'Lead time':
        return r.lead
      case 'Bond class':
        return r.category
      case 'Court type':
        return r.courtType || ''
      case 'County / branch':
        return r.county || r.branch || ''
      case 'Contact':
        return r.email || r.phone || r.fax || ''
      case 'Address':
        return locationText(r)
      case 'Status':
        return r.inactive ? 'Inactive' : 'Active'
      case 'Archived':
        return r.archive?.at || ''
      case 'Auto renew':
        return r.autoRenew == null ? '' : r.autoRenew ? 'Yes' : 'No'
      case 'Rate cards':
        return r.rateCards?.length || 0
      case 'Bonds':
        return linked(r).length
      default:
        return r.name
    }
  }
  const rows = records
    .filter((r) => {
      if (filters.classification && filters.classification !== r[classification]) return false
      if (status && status !== val(r, 'Status')) return false
      if (assignment && !!linked(r).length !== (assignment === 'Linked')) return false
      return matchesReference(r, search)
    })
    .sort((a, b) => {
      const x = val(a, field),
        y = val(b, field)
      const delta =
        typeof x === 'number' && typeof y === 'number' ? x - y : compare.compare(String(x), String(y))
      return (sort.desc ? -delta : delta) || compare.compare(a.name, b.name)
    })
  const position = Math.max(0, Math.min(page, Math.ceil(rows.length / 20) - 1))
  function reset() {
    set(initialFilter)
    go(0)
    order({ column: '', desc: false })
  }
  function change(k: keyof typeof filters, value: string) {
    set({ ...filters, [k]: value })
    go(0)
    if (k !== 'search') void log('Filtered maintenance', kind + ' · ' + k + ' · ' + (value || 'All'))
  }
  function sortBy(column: string) {
    const desc = field === column ? !sort.desc : ['Bonds', 'Rate cards', 'Archived'].includes(column)
    order({ column, desc })
    go(0)
    void log('Sorted maintenance', kind + ' · ' + column + (desc ? ' descending' : ' ascending'))
  }
  function view(record: Reference, bonds = false) {
    open({ record, bonds })
    void log(bonds ? 'Viewed maintenance bonds' : 'Viewed maintenance record', kind + ' · ' + record.id)
  }
  function cell(r: Reference, c: string) {
    const value = val(r, c)
    if (c === headers[1])
      return (
        <button className="mt-record" aria-label={'View ' + r.name}>
          {r.kind === 'Surety' && r.logoImage && <img src={r.logoImage} alt="" />}
          <span>
            {r.name}
            {r.underwriter && <small>{r.underwriter}</small>}
            {r.principalLabel && <small>Invoice · {r.principalLabel}</small>}
          </span>
        </button>
      )
    switch (c) {
      case 'Bonds':
        return (
          <button
            className="mt-count"
            aria-label={'Bonds for ' + r.name + ' · ' + value}
            onClick={(e) => {
              e.stopPropagation()
              view(r, true)
            }}
          >
            {Number(value).toLocaleString()}
            <ChevronRight size={13} />
          </button>
        )
      case 'Status':
        return (
          <span className="mt-status" data-inactive={!!r.inactive}>
            {value}
          </span>
        )
      case 'Archived':
        return (
          r.archive && (
            <>
              {new Date(r.archive.at).toLocaleDateString()}
              <small>{r.archive.reason}</small>
            </>
          )
        )
      case 'Contact':
        return (
          <>
            {r.email || r.phone || '—'}
            {r.email && r.phone && <small>{r.phone}</small>}
            {r.fax && <small>Fax · {r.fax}</small>}
          </>
        )
      case 'County / branch':
        return (
          <>
            {r.county || '—'}
            {r.branch && <small>{r.branch}</small>}
          </>
        )
      case 'Code':
        return <span className="mt-code">{value || '—'}</span>
      case 'Default term':
        return value + (value === 1 ? ' year' : ' years')
      case 'Lead time':
        return value + (value === 1 ? ' day' : ' days')
      default:
        return value === '' ? '—' : value
    }
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Maintenance</h1>
          <p className="muted">
            {archived
              ? 'Archived records'
              : editable
                ? 'Manage settings for all offices'
                : 'Reference directory'}{' '}
            · Bond counts reflect your permitted offices
          </p>
        </div>
        <div className="mt-actions">
          {demo && (archived || !!data.archivedReferences?.length) && (
            <button
              className="btn"
              onClick={() => {
                const next = !archived
                archive(next)
                reset()
                if (next && !data.archivedReferences?.some((r) => r.kind === kind))
                  choose(data.archivedReferences![0].kind)
                void log('Viewed maintenance', next ? 'Archived records' : 'Active directory')
              }}
            >
              <Archive size={16} />
              {archived ? 'Back to directory' : 'Archived (' + (data.archivedReferences?.length || 0) + ')'}
            </button>
          )}
          {editable && !archived && (
            <button
              className="btn primary"
              onClick={() => {
                open({
                  record: newReference([...data.references, ...(data.archivedReferences || [])], kind),
                  edit: true,
                })
                void log('Started maintenance record', kind)
              }}
            >
              <Plus />
              New {kind.toLowerCase()}
            </button>
          )}
        </div>
      </div>
      <section className="panel mt-directory">
        <nav className="bs-tabs mt-groups" aria-label="Maintenance sections">
          {referenceKinds.map((k) => {
            const Icon = icons[k]
            return (
              <button
                key={k}
                aria-current={kind === k ? 'page' : undefined}
                onClick={() => {
                  reset()
                  choose(k)
                  void log('Viewed maintenance', kindNames[k])
                }}
              >
                <Icon size={16} />
                {kindNames[k]} <span>{list.filter((r) => r.kind === k).length.toLocaleString()}</span>
              </button>
            )
          })}
        </nav>
        <div className="mt-filters">
          <label className="bs-search">
            <Search size={16} />
            <input
              type="search"
              aria-label={'Search ' + kindNames[kind].toLowerCase()}
              value={search}
              placeholder={
                kind === 'Bond type'
                  ? 'Description, code or invoice label'
                  : kind === 'Court'
                    ? 'Short name, county, branch or underwriter'
                    : 'Company name, code, email or address'
              }
              onChange={(e) => change('search', e.target.value)}
              onBlur={() => {
                if (search.trim()) void log('Searched maintenance', kind + ' · ' + rows.length + ' results')
              }}
            />
          </label>
          {kind !== 'Surety' && !!choices.length && (
            <select
              aria-label={kind === 'Court' ? 'Filter court type' : 'Filter bond class'}
              value={filters.classification}
              onChange={(e) => change('classification', e.target.value)}
            >
              <option value="">{kind === 'Court' ? 'All court types' : 'All classes'}</option>
              <Choices values={choices} />
            </select>
          )}
          {demo && !archived && (
            <select
              aria-label="Filter status"
              value={status}
              onChange={(e) => change('status', e.target.value)}
            >
              <option value="">All statuses</option>
              <option>Active</option>
              <option>Inactive</option>
            </select>
          )}
          {!archived && (
            <select
              aria-label="Bond assignments"
              value={assignment}
              onChange={(e) => change('assignment', e.target.value)}
            >
              <option value="">All assignments</option>
              <option>Linked</option>
              <option>Unlinked</option>
            </select>
          )}
          {Object.values(filters).some(Boolean) && (
            <button
              className="bs-link"
              onClick={() => {
                reset()
                void log('Cleared maintenance filters', kind)
              }}
            >
              Reset
            </button>
          )}
        </div>
        <div className="mt-mobile-sort">
          Sort by{' '}
          <select value={field} aria-label="Sort by" onChange={(e) => sortBy(e.target.value)}>
            <Choices values={headers} />
          </select>
          <button className="icon-btn" aria-label="Reverse order" onClick={() => sortBy(field)}>
            {sort.desc ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
          </button>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {headers.map((c) => (
                  <th key={c} aria-sort={field === c ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                    <button onClick={() => sortBy(c)}>
                      {c}
                      {field !== c ? <ArrowUpDown /> : sort.desc ? <ArrowDown /> : <ArrowUp />}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(position * 20, position * 20 + 20).map((r) => (
                <tr key={r.id} onClick={() => view(r)}>
                  {headers.map((c) => (
                    <td
                      data-column={c}
                      key={c}
                      data-title={c === headers[1] || undefined}
                      data-empty={(!val(r, c) && val(r, c) !== 0) || undefined}
                    >
                      {cell(r, c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <Empty>No matching {kindNames[kind].toLowerCase()}.</Empty>}
        <Pager
          count={rows.length}
          page={position}
          move={(n) => {
            go(n)
            void log('Viewed maintenance results', kind + ' · Page ' + (n + 1))
          }}
        />
      </section>
      {panel && (
        <ReferencePanel
          ctx={ctx}
          initial={panel.record}
          start={panel.bonds ? 'bonds' : panel.edit ? 'edit' : 'details'}
          bonds={linked(panel.record)}
          editable={editable}
          pricing={pricing}
          close={() => open(null)}
          saved={(action) => {
            open(null)
            if (action === 'archive' || action === 'restore' || !panel.record.id) reset()
            if (action === 'restore') archive(false)
          }}
        />
      )}
    </>
  )
}
