import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronRight, FileBadge, Search, SlidersHorizontal } from 'lucide-react'
import { classes, type Context } from './types'
import {
  accountStatusFor,
  accountStatuses,
  can,
  date,
  daysLeft,
  hasValue,
  officeNames,
  renewal,
  renewalWindow,
  type Index,
} from './common'
import { bondStatuses } from './codeTables'
import { Dialog, useLogFilter } from './Directory'
import { searchMatcher, type Filters } from './demoSearch'
import { quickResults } from './quickSearch'
import './finder.css'

type FinderProps = Pick<Context, 'data' | 'openBond' | 'log' | 'office'> & {
  index: Index
  close: () => void
  alerts: boolean
  all: (criteria: Filters) => void
}
export function Finder({ data, openBond, log, index, close, alerts, office, all }: FinderProps) {
  const [criteria, set] = useState<Filters>({})
  const [pos, choose] = useState(0)
  const [expanded, expand] = useState(
    () => window.matchMedia('(min-width: 620px) and (min-height: 680px)').matches,
  )
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const resultsList = useRef<HTMLDivElement>(null)
  const demo = data.demo && !data.staging
  const billing = can(data, 'billing.read')
  const assigned = data.access && !data.access.allOffices
  const fields = Object.keys(criteria).filter((k) => criteria[k].trim())
  const count = fields.filter((k) => k !== 'query').length
  const search = useMemo(
    () =>
      !alerts && demo
        ? searchMatcher(data, { parties: index.parties, accountStatusFor, hasValue })
        : undefined,
    [data, index, alerts, demo],
  )
  const matches = alerts
    ? data.bonds
        .filter((b) => renewal(b, renewalWindow(data)) && (!office || office === b.office))
        .sort((a, b) => a.anniversary.localeCompare(b.anniversary))
    : quickResults(data.bonds, criteria, index.keywords, search?.(criteria) ?? (() => true))
  const results = matches.slice(0, 8)
  const selected = Math.min(pos, results.length - 1)
  const total = matches.length.toLocaleString()
  const audit = fields.length ? fields.join(', ') + ' · ' + total + ' matches' : ''
  useLogFilter(log, 'Quick search', audit)
  useEffect(() => {
    const trigger = document.activeElement
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const dialog = resultsList.current?.closest<HTMLElement>('[role="dialog"]')
    const button = dialog?.querySelector('button')
    ;(field.current || button)?.focus()
    function trap(e: KeyboardEvent) {
      if (e.key !== 'Tab') return
      const controls = [
        ...(dialog?.querySelectorAll<HTMLElement>('button:enabled, input, select') || []),
      ].filter((el) => el.tabIndex >= 0 && el.getClientRects().length)
      const first = controls[0],
        last = controls.at(-1)
      if (first && last && document.activeElement === (e.shiftKey ? first : last)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
    dialog?.addEventListener('keydown', trap)
    return () => {
      document.body.style.overflow = previous
      dialog?.removeEventListener('keydown', trap)
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true })
    }
  }, [])
  function move(n: number) {
    if (!results.length) return
    const next = Math.max(0, Math.min(results.length - 1, n))
    choose(next)
    resultsList.current?.children[next]?.scrollIntoView({ block: 'nearest' })
  }
  function change(key: string, value: string) {
    set({ ...criteria, [key]: value })
    choose(0)
    if (resultsList.current) resultsList.current.scrollTop = 0
  }
  function open(bondId: string) {
    void log(
      alerts ? 'Opened renewal alert' : 'Opened quick search result',
      alerts ? 'Renewals' : audit || 'Recent bonds',
      bondId,
    )
    close()
    openBond(bondId)
  }
  function find(reset = false) {
    void log(
      alerts ? 'Viewed all renewal alerts' : reset ? 'Displayed all bonds' : 'Viewed quick search results',
      reset ? 'All permitted offices' : audit || total + ' bonds',
    )
    all(reset ? {} : Object.fromEntries(fields.map((k) => [k, criteria[k].trim()])))
  }
  function dropdown(key: string, name: string, list: string[], any: string) {
    return (
      <label className="field">
        {name}
        <select value={criteria[key] || ''} onChange={(e) => change(key, e.target.value)}>
          <option value="">{any}</option>
          {list.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <Dialog title={alerts ? 'Renewal alerts' : 'Quick search'} close={close}>
      <div className="dialog-body finder">
        {!alerts && (
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault()
              if (matches.length) find()
            }}
          >
            <div className="finder-query">
              <label className="search-box">
                <Search />
                <input
                  ref={field}
                  type="search"
                  role="combobox"
                  aria-label="Search permitted bonds"
                  aria-autocomplete="list"
                  aria-expanded={!!results.length}
                  aria-controls={id}
                  aria-activedescendant={results[selected] ? id + '-' + selected : undefined}
                  value={criteria.query || ''}
                  maxLength={250}
                  placeholder={
                    ['Bond, case, party', billing && 'invoice', can(data, 'files.read') && 'filename']
                      .filter(Boolean)
                      .join(', ') + '…'
                  }
                  onChange={(e) => change('query', e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      move(selected + (e.key === 'ArrowDown' ? 1 : -1))
                    }
                    if (e.key === 'Enter' && results[selected]) {
                      e.preventDefault()
                      open(results[selected].id)
                    }
                  }}
                />
              </label>
              {demo && (
                <button
                  type="button"
                  className={'btn' + (expanded ? ' chosen' : '')}
                  aria-controls={id + '-filters'}
                  aria-expanded={expanded}
                  onClick={() => {
                    expand(!expanded)
                    void log(expanded ? 'Closed quick search filters' : 'Opened quick search filters', audit)
                  }}
                >
                  <SlidersHorizontal size={15} /> Filters{count ? ' ' + count : ''}
                </button>
              )}
            </div>
            {demo && (
              <div id={id + '-filters'} className="finder-fields" hidden={!expanded}>
                {['number', 'caseNumber'].map((k) => (
                  <label className="field" key={k}>
                    {k === 'number' ? 'Bond number' : 'Case number'}
                    <input
                      value={criteria[k] || ''}
                      maxLength={100}
                      placeholder="Any"
                      onChange={(e) => change(k, e.target.value)}
                    />
                  </label>
                ))}
                {dropdown('category', 'Bond class', classes, 'All classes')}
                {dropdown(
                  'office',
                  'Office',
                  officeNames(data),
                  assigned ? 'All assigned offices' : 'All offices',
                )}
                {dropdown('status', 'Bond status', bondStatuses(data), 'All statuses')}
                {billing &&
                  dropdown('accountStatus', 'Account status', accountStatuses, 'All account statuses')}
              </div>
            )}
            <div className="finder-actions">
              <span role="status">
                {fields.length ? total + (matches.length === 1 ? ' match' : ' matches') : 'Recently updated'}
              </span>
              {fields.length > 0 && (
                <button
                  className="text-link"
                  type="button"
                  onClick={() => {
                    set({})
                    choose(0)
                    field.current?.focus()
                    if (resultsList.current) resultsList.current.scrollTop = 0
                    void log('Cleared quick search', audit)
                  }}
                >
                  Clear
                </button>
              )}
              <button className="btn small" type="button" onClick={() => find(true)}>
                Display all
              </button>
              <button
                className="btn small primary"
                disabled={!matches.length}
                aria-label="Find and view all results"
              >
                <Search />
                Find
              </button>
            </div>
          </form>
        )}
        {alerts && (
          <p className="muted">
            {total} renewals due within {renewalWindow(data)} days, including overdue
          </p>
        )}
        {!matches.length && !alerts && (
          <div className="finder-empty">
            <strong>No matching bonds</strong>
            <p>
              Check the bond or case number, or clear the filters to search{' '}
              {assigned ? 'your assigned offices' : 'all offices'}.
            </p>
            {demo && <p>This demo contains fictional bonds. Imported records stay in private staging.</p>}
          </div>
        )}
        <div
          id={id}
          ref={resultsList}
          className="finder-list"
          role={alerts ? 'group' : 'listbox'}
          aria-label={alerts ? 'Renewals' : 'Matching bonds'}
        >
          {results.map((b, i) => (
            <button
              key={b.id}
              id={id + '-' + i}
              role={alerts ? undefined : 'option'}
              aria-selected={alerts ? undefined : i === selected}
              tabIndex={alerts ? 0 : -1}
              className={'result ' + (!alerts && selected === i ? 'selected' : '')}
              onClick={() => open(b.id)}
            >
              <span className={'initials tone-' + (i % 4)}>
                <FileBadge size={17} />
              </span>
              <span>
                {index.parties.get(b.principal)?.name || 'Unassigned principal'}
                <small>
                  {[b.number || 'Unassigned', b.caseNumber && 'Case ' + b.caseNumber, b.office]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                <small>
                  {[b.type, b.status, !alerts && criteria.accountStatus].filter(Boolean).join(' · ')}
                </small>
              </span>
              {alerts && (
                <span className={daysLeft(b.anniversary) < 0 ? 'danger' : 'soon'}>
                  {date(b.anniversary, false)}
                </span>
              )}
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
        {!!matches.length && (
          <button className="text-link" onClick={() => find()}>
            {alerts ? 'View all renewals' : 'View all results (' + total + ')'} <ChevronRight size={15} />
          </button>
        )}
      </div>
    </Dialog>
  )
}
