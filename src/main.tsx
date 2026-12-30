import { useCallback, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeftRight,
  Bell,
  BookOpenText,
  Building2,
  CalendarClock,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Database,
  FileInput,
  FileBadge,
  History,
  LayoutDashboard,
  Menu,
  Moon,
  PanelLeft,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Settings2,
  Sun,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import './styles.css'
import { offices, type Context, type Data, type Log, type Save } from './types'
import {
  date,
  daysLeft,
  indexData,
  initials,
  renewal,
  renewalWindow,
  request,
  type Index,
  type Segment,
} from './common'
import { Dashboard } from './Dashboard'
import { AuditLog, Dialog, Directory, Maintenance, useLogFilter, type DirectoryResults } from './Directory'
import { Finance, Reports } from './Finance'
import { BondPanel, Parties } from './Records'
import { Imports } from './Imports'
import { SampleMigration } from './SampleMigration'
import { Phone } from './Phone'

const nav = {
  Workspace: { Overview: LayoutDashboard, Bonds: FileBadge, Renewals: CalendarClock, 'Bond parties': Users },
  Finance: { Invoices: ReceiptText, Accounting: BookOpenText, Reports: ChartNoAxesCombined },
  System: {
    'Migration progress': ArrowLeftRight,
    'Audit log': History,
    Maintenance: Settings2,
    Imports: FileInput,
  },
} as const
type Page =
  | 'Overview'
  | 'Bonds'
  | 'Renewals'
  | 'Bond parties'
  | 'Invoices'
  | 'Accounting'
  | 'Reports'
  | 'Audit log'
  | 'Maintenance'
  | 'Imports'
  | 'Migration progress'
const pages = Object.values(nav).flatMap((group) => Object.keys(group)) as Page[]
const route = () => location.hash.slice(1).replaceAll('-', ' ')
const current = () => pages.find((p) => p.toLowerCase() === route()) || 'Overview'
function Finder({
  data,
  openBond,
  log,
  index,
  close,
  alerts,
  office,
  all,
}: {
  data: Data
  openBond: Context['openBond']
  log: Log
  index: Index
  close: () => void
  alerts: boolean
  office: string
  all: (q: string) => void
}) {
  const [q, query] = useState(''),
    [pos, choose] = useState(0)
  useLogFilter(log, 'Quick search', q)
  const text = q.toLowerCase().trim()
  const matches = alerts
    ? data.bonds
        .filter((b) => renewal(b, renewalWindow(data)) && (!office || office === b.office))
        .sort((a, b) => a.anniversary.localeCompare(b.anniversary))
    : data.bonds
        .filter((b) => text.split(/\s+/).every((t) => index.keywords.get(b.id)?.includes(t)))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const results = matches.slice(0, 8)
  function open(id: string) {
    close()
    openBond(id)
  }
  return (
    <Dialog title={alerts ? 'Renewal alerts' : 'Quick search'} close={close}>
      <div className="dialog-body finder">
        {!alerts && (
          <label className="search-box">
            <Search />
            <input
              autoFocus
              type="search"
              value={q}
              placeholder="Search by bond, party, invoice, case or filename"
              onChange={(e) => {
                query(e.target.value)
                choose(0)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  choose(Math.min(results.length - 1, pos + 1))
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  choose(Math.max(0, pos - 1))
                }
                if (e.key === 'Enter' && results[pos]) open(results[pos].id)
              }}
            />
          </label>
        )}
        <p className="muted">
          {alerts
            ? matches.length + ' renewals due within ' + renewalWindow(data) + ' days, including overdue'
            : text
              ? matches.length + (matches.length === 1 ? ' matching bond' : ' matching bonds')
              : 'Recently updated bonds'}
        </p>
        {results.map((b, i) => (
          <button
            key={b.id}
            className={'result ' + (!alerts && pos === i ? 'selected' : '')}
            onClick={() => open(b.id)}
          >
            <span className={'initials tone-' + (i % 4)}>
              <FileBadge size={17} />
            </span>
            <span>
              {index.parties.get(b.principal)?.name}
              <small>
                {b.number || b.caseNumber} · {b.type} · {b.office}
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
        {matches.length > 0 && (
          <button
            className="text-link"
            onClick={() => {
              close()
              all(text)
            }}
          >
            {alerts ? 'View all renewals' : 'View all results'} <ChevronRight size={15} />
          </button>
        )}
      </div>
    </Dialog>
  )
}

function App() {
  const [data, setData] = useState<Data>(),
    [page, setPage] = useState<Page>(current),
    [office, scope] = useState('')
  const [toast, tell] = useState<{ text: string; error?: boolean }>(),
    [error, fail] = useState(''),
    [working, spin] = useState(false)
  const [bond, setBond] = useState(''),
    [invoiceId, selectBilling] = useState(''),
    [segment, filter] = useState<Segment>()
  const [dialog, show] = useState(''),
    [light, theme] = useState(() => localStorage.getItem('bond-theme') === 'light')
  const [collapsed, collapse] = useState(false),
    [menu, toggleMenu] = useState(false)
  const load = useCallback(async () => {
    const d = await request<Data>('data')
    setData(d)
    fail('')
  }, [])
  const log: Log = useCallback(async (action, target, bondId = '') => {
    try {
      await request('action', { action: 'log', payload: { action, target, bondId } })
    } catch {
      tell({ text: 'Activity could not be logged. Check your connection.', error: true })
    }
  }, [])
  const refresh = useCallback(async () => {
    spin(true)
    try {
      await load()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      spin(false)
    }
  }, [load])
  const save: Save = useCallback(
    async (action, payload, success) => {
      let id: string
      try {
        ;({ id } = await request<{ id: string }>('action', { action, payload }))
      } catch (e) {
        tell({ text: (e as Error).message, error: true })
        return ''
      }
      try {
        await load()
        tell({ text: success || 'Changes saved' })
      } catch {
        tell({ text: 'Saved. Refresh to see the latest records.', error: true })
      }
      return id
    },
    [load],
  )
  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
    localStorage.setItem('bond-theme', light ? 'light' : 'dark')
  }, [light])
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => tell(undefined), toast.error ? 7000 : 3200)
      return () => clearTimeout(t)
    }
  }, [toast])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggleMenu(false)
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('[role="dialog"]')
      ) {
        e.preventDefault()
        show('search')
        log('Opened quick search', 'All offices')
      }
    }
    const back = () => {
      setPage(current())
      selectBilling('')
      filter(undefined)
      show('')
      toggleMenu(false)
      window.scrollTo(0, 0)
    }
    window.addEventListener('popstate', back)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('popstate', back)
      window.removeEventListener('keydown', key)
    }
  }, [log])
  useEffect(() => {
    document.title = page + ' · Bond Services'
    if (data) void log('Viewed page', page)
  }, [page, !!data, log])
  const index = useMemo(() => (data ? indexData(data) : undefined), [data])
  if (!data || !index)
    return (
      <div className="loading">
        <img src="/shield.svg" width="42" alt="" />
        <h2>Bond Services</h2>
        {error ? (
          <>
            <p>{error}</p>
            <button className="btn" onClick={refresh}>
              Try again
            </button>
          </>
        ) : (
          <p>Loading workspace…</p>
        )}
      </div>
    )
  function navigate(p: Page, s?: Segment) {
    if (page !== p) history.pushState(null, '', '#' + p.toLowerCase().replaceAll(' ', '-'))
    setPage(p)
    selectBilling('')
    filter(s)
    toggleMenu(false)
    show('')
    window.scrollTo(0, 0)
  }
  function changeOffice(name: string) {
    scope(name)
    log('Changed office', name || 'All offices')
  }
  function drill(s: Segment) {
    navigate('Bonds', s)
    log('Opened dashboard results', s.label)
  }
  function openBond(id: string) {
    setBond(id)
    show('')
    toggleMenu(false)
  }
  function newBond() {
    openBond('new')
  }
  const canImport = data.staging && data.user.role === 'Administrator'
  const hostedDemo = data.demo && !data.staging && ['Viewer', 'Staff'].includes(data.user.role)
  const editingDemo = hostedDemo && data.user.role === 'Staff'
  const ctx: Context = { data, save, log, openBond, office }
  const browseResults = data.demo && !data.staging && (page === 'Bonds' || page === 'Renewals')
  const renderBond = (results?: DirectoryResults) =>
    bond && (
      <BondPanel
        {...ctx}
        key={bond}
        id={bond}
        results={results}
        close={() => setBond('')}
        billing={(id) => {
          setBond('')
          navigate('Invoices')
          changeOffice('')
          selectBilling(id)
        }}
      />
    )
  const renewals = data.bonds.filter(
    (b) => (!office || b.office === office) && renewal(b, renewalWindow(data)),
  )
  const officePicker = (
    <label className="office">
      <Building2 size={16} />
      <select aria-label="Office" value={office} onChange={(e) => changeOffice(e.target.value)}>
        <option value="">All offices</option>
        {offices.map((n) => (
          <option key={n}>{n}</option>
        ))}
      </select>
    </label>
  )
  const open = (d: string) => {
    show(d)
    toggleMenu(false)
    log('Opened ' + d, page)
  }
  return (
    <div className={'shell ' + (collapsed ? 'compact ' : '') + (menu ? 'nav-open' : '')}>
      {menu && <button aria-label="Close menu" className="scrim" onClick={() => toggleMenu(false)} />}
      <aside className="side">
        <button className="brand" onClick={() => navigate('Overview')} title="Bond Services">
          <img src="/shield.svg" alt="" width="32" />
          <span>Bond Services</span>
        </button>
        <nav>
          {Object.entries(nav).map(([group, items]) => (
            <div key={group} className="nav-block">
              <h3>{group}</h3>
              {(Object.entries(items) as [Page, LucideIcon][])
                .filter(([p]) => p !== 'Imports' || canImport)
                .filter(([p]) => p !== 'Migration progress' || hostedDemo)
                .map(([p, Icon]) => (
                  <button
                    key={p}
                    title={p}
                    aria-label={p}
                    aria-current={p === page ? 'page' : undefined}
                    onClick={() => navigate(p)}
                  >
                    <Icon />
                    <span>{p}</span>
                    {p === 'Renewals' && renewals.length > 0 && <small>{renewals.length}</small>}
                  </button>
                ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <button className="side-help" onClick={() => open('help')} title="Help and shortcuts">
            <CircleHelp size={17} />
            <span>Help & shortcuts</span>
          </button>
          {data.staging && (
            <button
              className="side-help"
              title="Sign out of staging"
              onClick={async () => {
                const response = await fetch('/api/signout', { method: 'POST' })
                if (response.ok || response.status === 401) location.replace('/')
                else tell({ text: 'Unable to sign out.', error: true })
              }}
            >
              <X size={17} />
              <span>Sign out of staging</span>
            </button>
          )}
          <div className="account">
            <span className="avatar">{initials(data.user.name)}</span>
            <div>
              <strong>{data.user.name}</strong>
              {data.demo && <span className="demo-tag">Demo</span>}
              <small>{editingDemo ? 'Demo editor' : data.user.role}</small>
            </div>
          </div>
        </div>
      </aside>
      <div className="stage">
        <header className="topbar">
          <button
            className="icon-btn desktop-nav"
            title="Toggle sidebar"
            aria-label="Toggle sidebar"
            onClick={() => collapse(!collapsed)}
          >
            <PanelLeft />
          </button>
          <button className="icon-btn mobile-nav" aria-label="Open menu" onClick={() => toggleMenu(true)}>
            <Menu />
          </button>
          <span className="divider" />
          <button className="global-search" aria-label="Quick search" onClick={() => open('search')}>
            <Search size={17} />
            <span>Search bonds, parties, invoices…</span>
            <kbd>⌘ K</kbd>
          </button>
          <div className="utilities">
            {editingDemo && (
              <button
                type="button"
                className="demo-mode"
                onClick={() => open('help')}
                title="Editable demo · Use fictional data and files only"
              >
                <Database size={14} />
                <span>Editable demo</span>
              </button>
            )}
            {page !== 'Overview' && !['Maintenance', 'Audit log', 'Imports'].includes(page) && officePicker}
            {data.staging ? (
              <span className="stage-tag" title="Isolated workspace · No outbound calling or billing">
                Staging
              </span>
            ) : (
              <Phone {...ctx} busy={!!bond || !!dialog} />
            )}
            <span className="divider" />
            <button
              className="icon-btn refresh"
              onClick={refresh}
              aria-label="Refresh workspace"
              title="Refresh workspace"
            >
              <RefreshCw className={working ? 'spinning' : ''} />
            </button>
            <button
              className="icon-btn bell"
              aria-label="Renewal alerts"
              title="Renewal alerts"
              onClick={() => open('alerts')}
            >
              <Bell />
              {!!renewals.length && <i />}
            </button>
            <button
              className="icon-btn"
              aria-label={light ? 'Dark mode' : 'Light mode'}
              title={light ? 'Dark mode' : 'Light mode'}
              onClick={() => {
                theme(!light)
                log('Changed theme', light ? 'Dark' : 'Light')
              }}
            >
              {light ? <Moon /> : <Sun />}
            </button>
          </div>
        </header>
        <main>
          {error && <p className="danger">Refresh failed. {error}</p>}
          {page === 'Imports' && canImport && <Imports {...ctx} reload={load} />}
          {page === 'Migration progress' && hostedDemo && (
            <SampleMigration {...ctx} index={index} key={office} />
          )}
          {(page === 'Overview' ||
            (page === 'Imports' && !canImport) ||
            (page === 'Migration progress' && !hostedDemo)) && (
            <>
              <div className="page-head">
                <div>
                  <h1>Overview</h1>
                  <p className="muted">
                    {new Date().toLocaleDateString('en-US', {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </p>
                </div>
                <div className="actions">
                  {officePicker}
                  {data.user.role !== 'Viewer' && (
                    <button className="btn primary" onClick={newBond}>
                      <Plus />
                      New bond
                    </button>
                  )}
                </div>
              </div>
              <Dashboard {...ctx} index={index} drill={drill} navigate={navigate} />
            </>
          )}
          {(page === 'Bonds' || page === 'Renewals') && (
            <Directory
              key={page + (segment?.label || '')}
              {...ctx}
              index={index}
              renewals={page === 'Renewals'}
              segment={segment}
              clearSegment={() => filter(undefined)}
              newBond={newBond}
              changeOffice={changeOffice}
              renderBond={browseResults && bond ? renderBond : undefined}
            />
          )}
          {page === 'Bond parties' && <Parties {...ctx} />}
          {(page === 'Invoices' || page === 'Accounting') && (
            <Finance key={page} {...ctx} page={page} bondId={invoiceId} clearBond={() => selectBilling('')} />
          )}
          {page === 'Reports' && <Reports {...ctx} />}
          {page === 'Audit log' && <AuditLog {...ctx} />}
          {page === 'Maintenance' && <Maintenance {...ctx} />}
          {data.demo && (
            <p className="demo-foot">
              <Database size={13} /> Demo workspace · Sample data only
            </p>
          )}
        </main>
      </div>
      {!browseResults && renderBond()}
      {(dialog === 'search' || dialog === 'alerts') && (
        <Finder
          {...ctx}
          alerts={dialog === 'alerts'}
          close={() => show('')}
          index={index}
          all={(q) => {
            if (dialog === 'alerts') navigate('Renewals')
            else {
              changeOffice('')
              navigate(
                'Bonds',
                q
                  ? {
                      label: 'Search · ' + q,
                      test: (b) => q.split(/\s+/).every((s) => index.keywords.get(b.id)?.includes(s)),
                    }
                  : undefined,
              )
            }
          }}
        />
      )}
      {dialog === 'help' && (
        <Dialog title="Help & shortcuts" close={() => show('')}>
          <div className="dialog-body help">
            {data.demo && (
              <p className="demo-note">
                {data.user.role === 'Viewer'
                  ? 'This read-only preview uses fictional records. Your viewer access is temporary.'
                  : editingDemo
                    ? 'Your changes and uploaded files persist in an encrypted demo workspace shared by demo editors. Use fictional data only. The read-only viewer stays separate.'
                    : 'This is a local demo with fictional data and a shared administrator account. Only use sample records.'}
              </p>
            )}
            <h3>Find a record</h3>
            <p>
              Press ⌘ K or Ctrl K to search across offices. Use the arrow keys and Enter to open a bond.
              Select a chart bar to see its records.
            </p>
            {data.user.role !== 'Viewer' && (
              <>
                <h3>Issue and renew</h3>
                <p>
                  {editingDemo
                    ? 'Choose New bond and Fill sample details, or enter your own fictional details. Save with Create bond. '
                    : 'Start a new bond and link its principal. '}
                  Choose Issue bond from an unissued record or Renew bond from an open record. Review the
                  draft under Invoices before posting.
                </p>
              </>
            )}
            {data.demo && (
              <>
                <h3>Review scanned files</h3>
                <p>
                  {editingDemo &&
                    'Save a bond, then upload sample PDFs, PNGs or JPEGs up to 32 MiB each from Files. '}
                  Open Files on a bond to inspect individual pages, download a PDF package or simulate an
                  email. Use sample files only.
                </p>
                <h3>Try QuickBooks Online</h3>
                <p>
                  Open Invoices and connect the demo. Match a customer, sync a posted invoice, simulate
                  sending it and reconcile a payment. The QuickBooks simulation clears on refresh. No email or
                  payment is sent.
                </p>
                {hostedDemo && (
                  <>
                    <h3>Trace imported records</h3>
                    <p>
                      Use Migration progress to check file and history counts by office, then open a sample
                      bond to review its details. All counts here are fictional.
                    </p>
                  </>
                )}
              </>
            )}
            {!data.staging && (
              <>
                <h3>{data.demo ? 'Test the softphone' : 'Use the softphone'}</h3>
                <p>
                  {data.demo && 'Choose a sample caller in Softphone or simulate a call from Parties. '}A
                  single matching bond opens automatically for an incoming call. Multiple matches let you
                  choose the right record.
                </p>
              </>
            )}
            <h3>Check changes</h3>
            <p>
              Open Audit log for actor, timestamp, source and field changes. Look under History for one bond.
            </p>
          </div>
        </Dialog>
      )}
      {toast && (
        <button
          onClick={() => tell(undefined)}
          className={'toast ' + (toast.error ? 'error' : '')}
          role="status"
        >
          {toast.error ? <CircleAlert /> : <Check />}
          {toast.text}
          <X />
        </button>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
