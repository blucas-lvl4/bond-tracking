import { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  ChevronLeft,
  ChevronRight,
  Search,
  UserPlus,
} from 'lucide-react'
import { canEditParty, initials } from './common'
import type { Context, Party } from './types'
import {
  addressLine,
  delivery,
  matchesParty,
  partyGroups,
  partyIndex,
  type PartyGroup,
} from './partyDirectory'
import { emptyParty, PartyEditor } from './PartyContact'
import { Choices, Empty } from './RecordUi'
import { PartyDetail } from './PartyDetail'
import './parties.css'

const groups = Object.keys(partyGroups) as PartyGroup[]
const initialFilters = { role: '', search: '', assignment: '', attorney: '', status: '', links: '' }
const columns = ['Name', 'Role', 'Company / branch', 'Address', 'Contact', 'Bonds'] as const
type Sort = (typeof columns)[number] | 'Attorneys' | 'Commission' | 'Archived'
const compare = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' })
const nameCompare = (a: Party, b: Party) => compare.compare(a.name, b.name) || compare.compare(a.id, b.id)
const size = 20
export function Parties(ctx: Context) {
  const { data, office, log } = ctx
  const demo = data.demo && !data.staging
  const [group, setGroup] = useState<PartyGroup>('All parties')
  const [archived, showArchived] = useState(false)
  const [filters, filter] = useState(initialFilters)
  const [sort, order] = useState<Sort>('Name')
  const [descending, reverse] = useState(false)
  const [page, go] = useState(0)
  const [selected, select] = useState('')
  const [editing, edit] = useState<Party | null>(null)
  const [fixed, fix] = useState(false)
  const index = useMemo(
    () => partyIndex(data.parties, data.bonds, office),
    [data.parties, data.bonds, office],
  )
  const { role, search, assignment, attorney, status, links } = filters
  const unassigned = links === 'Unassigned'
  const list = useMemo(
    () =>
      archived
        ? data.archivedParties || []
        : data.parties.filter((p) => (unassigned ? !index.assigned.has(p.id) : index.visible(p))),
    [index, data, archived, unassigned],
  )
  const roles = partyGroups[group]
  const legal = group === 'Law firms & attorneys'
  const agents = group === 'Subagents' || role === 'Subagent'
  const permitted = roles.filter((r) => canEditParty(data, r) && (!role || r === role))
  const current = index.people.get(selected) || data.archivedParties?.find((p) => p.id === selected)
  const lawyerCount = (p: Party) => index.contacts.get(p.id)?.filter((c) => c.role === 'Attorney').length || 0
  const count = (p: Party) => index.related.get(p.id)?.length || 0
  const values: Record<Sort, (p: Party) => string | number> = {
    Name: (p) => p.name,
    Role: (p) => p.role,
    'Company / branch': (p) => p.branch || p.company,
    Address: addressLine,
    Contact: (p) => p.email || p.phone,
    Bonds: count,
    Attorneys: lawyerCount,
    Commission: (p) => p.defaultCommission ?? -1,
    Archived: (p) => p.archive?.at || '',
  }
  const headers: Sort[] = archived ? ['Name', 'Role', 'Contact', 'Archived'] : [...columns]
  if (!archived && legal) headers.splice(5, 0, 'Attorneys')
  if (!archived && agents) headers.splice(5, 0, 'Commission')
  const filtered = list
    .filter((p) => {
      if (!roles.includes(p.role) || (role && role !== p.role)) return false
      if (status && !!p.inactive !== (status === 'Inactive')) return false
      if (links === 'Assigned' && !count(p)) return false
      return matchesParty(p, index, search, assignment, attorney)
    })
    .sort((a, b) => {
      const left = values[sort](a),
        right = values[sort](b)
      const delta =
        typeof left === 'number' && typeof right === 'number'
          ? left - right
          : compare.compare(String(left), String(right))
      return (descending ? -delta : delta) || nameCompare(a, b)
    })
  const pages = Math.ceil(filtered.length / size)
  const currentPage = Math.max(0, Math.min(pages - 1, page))
  const start = currentPage * size
  const rows = filtered.slice(start, start + size)
  useEffect(() => {
    go(0)
    select('')
  }, [office])
  function reset() {
    filter(initialFilters)
    go(0)
    order('Name')
    reverse(false)
  }
  function category(next: PartyGroup, archive = false) {
    setGroup(next)
    showArchived(archive)
    reset()
    void log('Viewed party directory', archive ? 'Archived parties' : next)
  }
  function apply(k: keyof typeof filters, v: string) {
    const next = { ...filters, [k]: v }
    if (k === 'role') {
      next.status = ''
      if (sort === 'Commission') order('Name')
    }
    if (k === 'links' && v === 'Unassigned') next.assignment = ''
    filter(next)
    go(0)
    if (['role', 'status', 'links'].includes(k)) void log('Filtered parties', k + ' · ' + (v || 'All'))
  }
  function selectParty(id: string) {
    select(id)
    const p = index.people.get(id) || data.archivedParties?.find((p) => p.id === id)
    if (p) void log('Viewed party', p.name + ' · ' + p.id)
  }
  function startEdit(p: Party, lock = false) {
    edit(p)
    fix(lock || index.locked(p))
    void log(p.id ? 'Opened party editor' : 'Started party', p.id ? p.name : p.role)
  }
  function changePage(next: number) {
    go(next)
    void log('Viewed parties', group + ' · Page ' + (next + 1))
  }
  function sortBy(column: Sort) {
    const flip =
      sort === column ? !descending : ['Bonds', 'Commission', 'Attorneys', 'Archived'].includes(column)
    order(column)
    reverse(flip)
    go(0)
    void log('Sorted parties', column + (flip ? ' descending' : ' ascending'))
  }
  function find(k: 'search' | 'assignment' | 'attorney', hint: string, label: string) {
    return (
      <label className="bs-search">
        <Search size={16} />
        <input
          type="search"
          aria-label={label}
          placeholder={hint}
          value={filters[k]}
          onChange={(e) => apply(k, e.target.value)}
          onBlur={() => {
            if (filters[k].trim()) void log('Searched parties', label + ' · ' + filtered.length + ' results')
          }}
        />
      </label>
    )
  }
  function cell(column: Sort, p: Party) {
    switch (column) {
      case 'Name':
        return (
          <button className="bs-person" aria-label={'View ' + p.name}>
            <span aria-hidden="true" className={'bs-monogram pt-' + p.role.split(' ')[0]}>
              {p.role === 'Law firm' ? <Building2 size={16} /> : initials(p.name)}
            </span>
            <span>
              {p.name}
              {p.barNumber && <small>Bar #{p.barNumber}</small>}
              {p.fiduciary && <small>Fiduciary</small>}
            </span>
          </button>
        )
      case 'Role':
        return (
          <>
            <span className="badge">{p.role}</span>
            {p.role === 'Subagent' && (
              <small className={p.inactive ? 'pt-quiet' : 'pt-active'}>
                {p.inactive ? 'Inactive' : 'Active'}
              </small>
            )}
          </>
        )
      case 'Company / branch':
        return (
          <>
            {p.branch || p.company || '—'}
            {p.role === 'Law firm' && !legal && (
              <small>{index.contacts.get(p.id)?.length || 0} contacts</small>
            )}
          </>
        )
      case 'Contact':
        return (
          <>
            {p.email || p.phone || p.mobile || '—'}
            {p.email && <small>{p.phone || p.mobile}</small>}
            {delivery(p) && <small>{delivery(p)}</small>}
          </>
        )
      case 'Bonds':
        return <span className="pt-total">{count(p)}</span>
      case 'Attorneys':
        return p.role === 'Law firm' ? lawyerCount(p) : '—'
      case 'Commission':
        return p.defaultCommission == null ? '—' : p.defaultCommission + '%'
      case 'Archived':
        return (
          p.archive && (
            <>
              {new Date(p.archive.at).toLocaleDateString()}
              <small>{p.archive.reason}</small>
            </>
          )
        )
      default:
        return values[column](p) || '—'
    }
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Bond parties</h1>
          <div className="muted" aria-live="polite">
            {filtered.length.toLocaleString()} {archived ? 'archived ' : ''}
            {filtered.length === 1 ? 'contact' : 'contacts'} ·{' '}
            {archived || unassigned ? 'All permitted offices' : office || 'All offices'}
          </div>
        </div>
        <div className="pt-actions">
          {demo && (!!data.archivedParties?.length || archived) && (
            <button className="btn" onClick={() => category('All parties', !archived)}>
              <Archive size={16} />
              {archived ? 'Current parties' : 'Archived (' + (data.archivedParties?.length || 0) + ')'}
            </button>
          )}
          {!archived &&
            permitted.map((r, i) => {
              if (!legal && i > 0) return null
              const label =
                legal || role || roles.length === 1
                  ? 'Add ' + r.toLowerCase()
                  : group === 'Entities'
                    ? 'Add entity'
                    : 'Add party'
              return (
                <button
                  key={r}
                  className={'btn ' + (!i ? 'primary' : '')}
                  onClick={() => startEdit(emptyParty(r), legal || roles.length === 1 || !!role)}
                >
                  <UserPlus size={17} />
                  {label}
                </button>
              )
            })}
        </div>
      </div>
      <section className="panel bs-directory pt-directory">
        <nav className="bs-tabs pt-groups" aria-label="Party directories">
          {groups.map((g) => (
            <button
              key={g}
              aria-current={group === g ? 'page' : undefined}
              onClick={() => category(g, archived)}
            >
              {g}
              <span>{list.filter((p) => partyGroups[g].includes(p.role)).length.toLocaleString()}</span>
            </button>
          ))}
        </nav>
        <div className="bs-toolbar">
          {find(
            'search',
            legal
              ? 'Name, firm, branch or bar #'
              : agents
                ? 'Name, company or phone'
                : 'Name, company, email, phone or address',
            'Search parties',
          )}
          {legal && !archived && find('attorney', 'Attorney name or bar #', 'Search by attorney')}
          {!archived && !unassigned && find('assignment', 'Bond or case #', 'Search by bond or case')}
          {roles.length > 1 && (
            <select value={role} aria-label="Party role" onChange={(e) => apply('role', e.target.value)}>
              <option value="">All roles</option>
              <Choices values={roles} />
            </select>
          )}
          {agents && !archived && (
            <select
              value={status}
              aria-label="Subagent status"
              onChange={(e) => apply('status', e.target.value)}
            >
              <option value="">All statuses</option>
              <Choices values={['Active', 'Inactive']} />
            </select>
          )}
          {!archived && (
            <select value={links} aria-label="Assignments" onChange={(e) => apply('links', e.target.value)}>
              <option value="">All assignments</option>
              <option>Assigned</option>
              <option>Unassigned</option>
            </select>
          )}
          {Object.values(filters).some(Boolean) && (
            <button
              className="bs-link"
              onClick={() => {
                reset()
                void log('Cleared party filters', group)
              }}
            >
              Reset
            </button>
          )}
        </div>
        {(archived || unassigned) && office && (
          <p className="pt-explain">Unassigned parties are listed across your permitted offices.</p>
        )}
        <div className="pt-sort">
          Sort by
          <select value={sort} aria-label="Sort parties" onChange={(e) => sortBy(e.target.value as Sort)}>
            <Choices values={headers} />
          </select>
          <button
            className="icon-btn"
            aria-label={descending ? 'Sort ascending' : 'Sort descending'}
            onClick={() => sortBy(sort)}
          >
            {descending ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
          </button>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {headers.map((column) => (
                  <th
                    key={column}
                    aria-sort={column === sort ? (descending ? 'descending' : 'ascending') : undefined}
                  >
                    <button onClick={() => sortBy(column)}>
                      {column}
                      {column !== sort ? <ArrowUpDown /> : descending ? <ArrowDown /> : <ArrowUp />}
                    </button>
                  </th>
                ))}
                <th aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} onClick={() => selectParty(p.id)}>
                  {headers.map((column) => (
                    <td
                      data-column={column}
                      key={column}
                      data-empty={
                        (column === 'Company / branch' && !p.branch && !p.company && p.role !== 'Law firm') ||
                        (column === 'Address' && !addressLine(p)) ||
                        (column === 'Attorneys' && p.role !== 'Law firm') ||
                        (column === 'Commission' && p.defaultCommission == null) ||
                        undefined
                      }
                    >
                      {cell(column, p)}
                    </td>
                  ))}
                  <td>
                    <ChevronRight size={16} className="muted" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!filtered.length && (
          <Empty>
            No matching {archived ? 'archived ' : ''}parties.{' '}
            {office && !unassigned && !archived && 'Select Unassigned to find contacts without bonds.'}
          </Empty>
        )}
        <div className="bs-pager">
          <span>
            {filtered.length
              ? start + 1 + '–' + (start + rows.length) + ' of ' + filtered.length.toLocaleString()
              : '0 results'}
          </span>
          <button
            className="icon-btn"
            disabled={!currentPage}
            aria-label="Previous page"
            onClick={() => changePage(currentPage - 1)}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            className="icon-btn"
            disabled={currentPage + 1 >= pages}
            aria-label="Next page"
            onClick={() => changePage(currentPage + 1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </section>
      {current && !editing && (
        <PartyDetail
          key={current.id}
          ctx={ctx}
          party={current}
          index={index}
          select={selectParty}
          edit={startEdit}
          close={() => select('')}
          afterChange={(id, action) => {
            if (action === 'restore' || action === 'archive') {
              showArchived(false)
              setGroup('All parties')
              reset()
            }
            select(id)
          }}
        />
      )}
      {editing && canEditParty(data, editing.role) && !editing.readOnly && (
        <PartyEditor
          ctx={ctx}
          initial={editing}
          lockRole={fixed}
          close={() => edit(null)}
          onSaved={(id) => {
            edit(null)
            select(id)
          }}
        />
      )}
    </>
  )
}
