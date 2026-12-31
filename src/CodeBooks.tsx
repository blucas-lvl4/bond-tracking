import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowDownUp, ArrowUp, Info, LockKeyhole, Pencil, Plus, Search } from 'lucide-react'
import { Dialog, Pager, useLogFilter } from './Directory'
import { discard, useUnsaved } from './RecordUi'
import { codeUsage, fixedStatus, ledgerCategories } from './codeTables'
import type { AdminCode, Context } from './types'
import './code-books.css'

type Kind = AdminCode['kind']
type Column = 'code' | 'name' | 'category' | 'usage' | 'active'
const books = {
  status: {
    title: 'Bond status codes',
    item: 'bond status code',
    name: 'Status name',
    links: 'Linked bonds',
  },
  court: { title: 'Court types', item: 'court type', name: 'Name', links: 'Linked courts' },
  title: { title: 'Law firm titles', item: 'law firm title', name: 'Description', links: 'Linked parties' },
  ledger: { title: 'Ledger codes', item: 'ledger code', name: 'Description', links: 'Linked entries' },
}
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const statusOptions = (
  <>
    <option value="active">Active</option>
    <option value="inactive">Inactive</option>
  </>
)

function CodeEditor({
  ctx,
  original,
  usage,
  close,
}: {
  ctx: Context
  original: AdminCode
  usage: number
  close: (saved?: string) => void
}) {
  const admin = ctx.data.admin!
  const [version] = useState(admin.version)
  const [draft, change] = useState(original)
  const [saving, busy] = useState(false)
  const [error, warn] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const { item, name, links } = books[original.kind]
  const fixed = fixedStatus(original)
  const locked = usage > 0 && original.kind !== 'status'
  const dirty = JSON.stringify(draft) !== JSON.stringify(original)
  useUnsaved(dirty)
  const cancel = () => {
    if (saving || (dirty && !discard())) return
    if (dirty) void ctx.log('Discarded code changes', original.id || 'New ' + item)
    close()
  }

  useEffect(() => {
    const trigger = document.activeElement
    const root = document.getElementById('root')!
    const inert = root.inert
    const overflow = document.body.style.overflow
    root.inert = true
    document.body.style.overflow = 'hidden'
    form.current?.querySelector<HTMLElement>('input:not([readonly]), select:enabled')?.focus()
    return () => {
      root.inert = inert
      document.body.style.overflow = overflow
      if (trigger instanceof HTMLElement) trigger.focus()
    }
  }, [])

  async function submit() {
    if (saving) return
    const record = { ...draft, name: draft.name.trim() }
    if (!record.name) return warn('Enter a ' + name.toLowerCase() + '.')
    const others = admin.codes.filter((r) => r.kind === record.kind && r.id !== record.id)
    if (others.some((r) => r.code.toUpperCase() === record.code.toUpperCase()))
      return warn('This code already exists in this table. Choose another code.')
    if (others.some((r) => r.name.toLowerCase() === record.name.toLowerCase()))
      return warn('This ' + name.toLowerCase() + ' already exists in this table.')
    busy(true)
    try {
      const saved = await ctx.save('admincode', { version, record }, 'Saved ' + item)
      if (saved) close(saved)
      else warn('Changes were not saved. Review the error and try again.')
    } finally {
      busy(false)
    }
  }
  return createPortal(
    <Dialog title={(original.id ? 'Edit ' : 'New ') + item} close={cancel}>
      <form
        className="admin-form code-form"
        ref={form}
        autoComplete="off"
        onChange={() => warn('')}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="dialog-body">
          <div className="admin-pair">
            <label className="field">
              Code
              <input
                required
                readOnly={locked}
                maxLength={12}
                pattern="[A-Za-z0-9]+(-[A-Za-z0-9]+)*"
                title="Use letters, numbers and internal hyphens"
                value={draft.code}
                onChange={(e) => change({ ...draft, code: e.target.value.toUpperCase() })}
              />
            </label>
            <label className="field">
              Status
              <select
                disabled={fixed}
                value={draft.active ? 'active' : 'inactive'}
                onChange={(e) => change({ ...draft, active: e.target.value === 'active' })}
              >
                {statusOptions}
              </select>
            </label>
            <label className="field admin-wide">
              {name}
              <input
                required
                readOnly={fixed || usage > 0}
                maxLength={120}
                value={draft.name}
                onChange={(e) => change({ ...draft, name: e.target.value })}
              />
            </label>
            {draft.kind === 'ledger' && (
              <label className="field admin-wide">
                Category
                <select
                  required
                  disabled={locked}
                  value={draft.category}
                  onChange={(e) => change({ ...draft, category: e.target.value })}
                >
                  <option value="">Choose a category</option>
                  {ledgerCategories.map((category) => (
                    <option key={category}>{category}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {(fixed || usage > 0) && (
            <p className="admin-note">
              <LockKeyhole size={15} />
              <span>
                {usage > 0 && (
                  <strong>
                    {links} · {usage.toLocaleString()}.{' '}
                  </strong>
                )}
                {fixed
                  ? 'This status is required for bond processing. Only its code can change.'
                  : locked
                    ? 'This code is in use. You can change its active status only.'
                    : 'The status name is locked because bonds use it.'}
              </span>
            </p>
          )}
          {!draft.active && (
            <p className="admin-note">
              <Info size={15} />
              Inactive codes stay on existing records and are hidden from new selections.
            </p>
          )}
        </div>
        <footer className="dialog-foot">
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <button type="button" className="btn" disabled={saving} onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? 'Saving…' : (original.id ? 'Save ' : 'Create ') + item}
          </button>
        </footer>
      </form>
    </Dialog>,
    document.body,
  )
}

function CodeTable({ ctx, kind }: { ctx: Context; kind: Kind }) {
  const [query, search] = useState('')
  const [status, filter] = useState('')
  const [category, choose] = useState('')
  // After a save, find the record in the refreshed, sorted list.
  const [position, move] = useState<number | string>(0)
  const [sort, order] = useState<Column>('code')
  const [ascending, ascend] = useState(true)
  const [edit, show] = useState<{ record: AdminCode; usage: number }>()
  const { title, name, links, item } = books[kind]
  const ledger = kind === 'ledger'
  const columns: [Column, string][] = [
    ['code', 'Code'],
    ['name', name],
  ]
  if (ledger) columns.push(['category', 'Category'])
  columns.push(['usage', links], ['active', 'Status'])
  const needle = query.trim().toLowerCase()
  const data = ctx.data
  const records = useMemo(
    () =>
      data
        .admin!.codes.filter((r) => r.kind === kind)
        .map((record) => ({ record, usage: codeUsage(data, record) })),
    [data, kind],
  )
  const rows = records
    .filter(
      ({ record: r }) =>
        (!category || category === r.category) &&
        (!status || (status === 'active') === r.active) &&
        [r.code, r.name, r.category].join(' ').toLowerCase().includes(needle),
    )
    .sort((a, b) => {
      const diff =
        sort === 'usage'
          ? a.usage - b.usage
          : sort === 'active'
            ? Number(b.record.active) - Number(a.record.active)
            : collator.compare(a.record[sort], b.record[sort])
      return (ascending ? diff : -diff) || collator.compare(a.record.code, b.record.code)
    })
  const page =
    typeof position === 'number'
      ? position
      : Math.floor(rows.findIndex((row) => row.record.id === position) / 20)
  const current = Math.max(0, Math.min(page, Math.ceil(rows.length / 20) - 1))
  const label = title.toLowerCase()
  useLogFilter(
    ctx.log,
    'Filtered ' + label,
    [needle && 'Search', category, status].filter(Boolean).join(' · '),
  )

  function reset() {
    search('')
    filter('')
    choose('')
    move(0)
  }
  function open(record: AdminCode, usage = 0) {
    show({ record, usage })
    void ctx.log('Opened ' + item, record.code || 'New')
  }
  function sortBy(key: Column) {
    const up = key !== sort || !ascending
    order(key)
    ascend(up)
    move(0)
    void ctx.log(
      'Sorted ' + label,
      columns.find(([field]) => field === key)![1] + (up ? ' ascending' : ' descending'),
    )
  }
  const Direction = ascending ? ArrowUp : ArrowDown
  return (
    <>
      <div className="list-tools code-tools">
        <label className="search-box">
          <Search />
          <input
            type="search"
            aria-label={'Search ' + label}
            placeholder={'Search ' + label}
            value={query}
            onChange={(e) => {
              search(e.target.value)
              move(0)
            }}
          />
        </label>
        {ledger && (
          <select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => {
              choose(e.target.value)
              move(0)
            }}
          >
            <option value="">All categories</option>
            {ledgerCategories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => {
            filter(e.target.value)
            move(0)
          }}
        >
          <option value="">All statuses</option>
          {statusOptions}
        </select>
        <div className="code-sort">
          <select aria-label="Sort by" value={sort} onChange={(e) => sortBy(e.target.value as Column)}>
            {columns.map(([key, heading]) => (
              <option key={key} value={key}>
                Sort by {heading.toLowerCase()}
              </option>
            ))}
          </select>
          <button
            className="icon-btn"
            aria-label={ascending ? 'Sort descending' : 'Sort ascending'}
            onClick={() => sortBy(sort)}
          >
            <Direction />
          </button>
        </div>
        {(query || status || category) && (
          <button className="text-link" onClick={reset}>
            Clear filters
          </button>
        )}
        <button
          className="btn primary"
          onClick={() => open({ id: '', kind, code: '', name: '', category, active: true })}
        >
          <Plus /> New {item}
        </button>
      </div>
      <div className="table-scroll">
        <table className="code-list" aria-label={title}>
          <thead>
            <tr>
              {columns.map(([key, heading]) => (
                <th
                  key={key}
                  scope="col"
                  aria-sort={sort !== key ? undefined : ascending ? 'ascending' : 'descending'}
                >
                  <button className="sort-btn" onClick={() => sortBy(key)}>
                    {heading}
                    {sort === key ? <Direction size={13} /> : <ArrowDownUp size={12} />}
                  </button>
                </th>
              ))}
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(current * 20, current * 20 + 20).map(({ record: r, usage }) => (
              <tr key={r.id}>
                <td className="code-value">
                  <button className="admin-name" onClick={() => open(r, usage)}>
                    {r.code}
                  </button>
                </td>
                <td className="code-name">{r.name}</td>
                {ledger && <td className="code-category">{r.category}</td>}
                <td className="code-links">
                  <span>{links} · </span>
                  {usage.toLocaleString()}
                </td>
                <td>
                  <span className={'badge ' + (r.active ? 'status-open' : '')}>
                    {r.active ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td>
                  <button
                    className="icon-btn"
                    title={'Edit ' + r.name}
                    aria-label={'Edit ' + r.name}
                    onClick={() => open(r, usage)}
                  >
                    <Pencil />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="empty">No matching {label}.</p>}
      </div>
      {rows.length > 20 && (
        <Pager
          count={rows.length}
          page={current}
          move={(index) => {
            move(index)
            void ctx.log('Viewed ' + label + ' page', String(index + 1))
          }}
        />
      )}
      {edit && (
        <CodeEditor
          ctx={ctx}
          original={edit.record}
          usage={edit.usage}
          close={(id) => {
            show(undefined)
            if (id) {
              if (!edit.record.id) reset()
              move(id)
            }
          }}
        />
      )}
    </>
  )
}

export function CodeBooks({ ctx }: { ctx: Context }) {
  const kinds = (Object.keys(books) as Kind[]).filter(
    (key) => !ctx.data.access || ctx.data.access.permissions.includes('admin.' + key),
  )
  const [picked, select] = useState<Kind>(kinds[0])
  const kind = kinds.includes(picked) ? picked : kinds[0]
  return (
    <>
      <nav className="list-tools windows code-nav" aria-label="Code tables">
        {kinds.map((key) => (
          <button
            key={key}
            className={key === kind ? 'chosen' : undefined}
            aria-current={key === kind ? 'page' : undefined}
            onClick={() => {
              select(key)
              void ctx.log('Viewed code table', books[key].title)
            }}
          >
            {books[key].title}
            <span aria-hidden="true">{ctx.data.admin!.codes.filter((r) => r.kind === key).length}</span>
          </button>
        ))}
      </nav>
      <CodeTable key={kind} ctx={ctx} kind={kind} />
    </>
  )
}
