import { lazy, Suspense, useRef, useCallback, useEffect, useMemo, useState } from 'react'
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
  ShieldCheck,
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
import { type Context, type Data, type Log, type Save } from './types'
import {
  can,
  officeNames,
  previewId,
  setPreview,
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
import { AuditLog, Dialog, Directory, useLogFilter, type DirectoryResults } from './Directory'
import { Finance } from './Finance'
import { ArchivedBonds } from './BondArchive'
import { availableReports } from './reportCatalog'
import { BondPanel } from './Records'
import { SampleMigration } from './SampleMigration'
import { Phone } from './Phone'

const Maintenance = lazy(async () => ({ default: (await import('./Maintenance')).Maintenance }))
const Parties = lazy(async () => ({ default: (await import('./Parties')).Parties }))
const Imports = lazy(async () => ({ default: (await import('./Imports')).Imports }))
const Reports = lazy(async () => ({ default: (await import('./Reports')).Reports }))
const Administration = lazy(async () => ({ default: (await import('./Administration')).Administration }))
const nav = {
  Workspace: { Overview: LayoutDashboard, Bonds: FileBadge, Renewals: CalendarClock, 'Bond parties': Users },
  Finance: { Invoices: ReceiptText, Accounting: BookOpenText, Reports: ChartNoAxesCombined },
  System: {
    'Migration progress': ArrowLeftRight,
    'Audit log': History,
    Maintenance: Settings2,
    Administration: ShieldCheck,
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
  | 'Administration'
  | 'Imports'
  | 'Migration progress'
const pages = Object.values(nav).flatMap((group) => Object.keys(group)) as Page[]
const route = () => location.hash.slice(1).replaceAll('-', ' ')
const current = () => pages.find((p) => p.toLowerCase() === route()) || 'Overview'
function canVisit(data: Data | undefined, page: Page) {
  if (!data) return false
  switch (page) {
    case 'Administration':
      return !!data.admin
    case 'Audit log':
      return can(data, 'audit.read')
    case 'Reports':
      return availableReports(!!data.demo && !data.staging, (permission) => can(data, permission)).length > 0
    case 'Invoices':
    case 'Accounting':
      return can(data, 'billing.read')
    case 'Imports':
      return data.staging && data.user.role === 'Administrator'
    case 'Migration progress':
      return (
        data.demo &&
        !data.staging &&
        ['Viewer', 'Staff'].includes(data.user.role) &&
        can(data, 'files.read') &&
        can(data, 'billing.read')
      )
    default:
      return true
  }
}
function switchProfile(id: string) {
  setPreview(id)
  history.replaceState(null, '', id ? '#overview' : '#administration')
  location.reload()
}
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
              placeholder={[
                'Search by bond',
                'party',
                'case',
                can(data, 'billing.read') && 'invoice',
                can(data, 'files.read') && 'filename',
              ]
                .filter(Boolean)
                .join(', ')}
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
    [requestedPage, setPage] = useState<Page>(current),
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
  const page = canVisit(data, requestedPage) ? requestedPage : 'Overview'
  const firstLoad = useRef(true)
  const load = useCallback(async () => {
    const d = await request<Data>('data')
    const home = firstLoad.current ? d.access?.homeOffice : undefined
    firstLoad.current = false
    scope((previous) => home ?? (officeNames(d).includes(previous) ? previous : ''))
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
      setData((previous) => (previewId() || previous?.access ? undefined : previous))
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
      } catch (e) {
        setData((previous) => (previewId() || previous?.access ? undefined : previous))
        fail((e as Error).message)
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
            {previewId() && (
              <button className="btn primary" onClick={() => switchProfile('')}>
                Exit preview
              </button>
            )}
            <button className="btn" onClick={refresh}>
              Try again
            </button>
          </>
        ) : (
          <p>Loading workspace…</p>
        )}
      </div>
    )
  function navigate(p: Page, s?: Segment, accessHistory = false) {
    if (page !== p)
      history.pushState(
        accessHistory ? { accessHistory } : null,
        '',
        '#' + p.toLowerCase().replaceAll(' ', '-'),
      )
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
  async function preview(id: string) {
    const person = data?.admin?.users.find((u) => u.id === id) || data?.access
    if (person)
      await log(
        id ? 'Started demo access preview' : 'Exited demo access preview',
        person.name + ' (' + person.id + ')',
      )
    switchProfile(id)
  }
  const canImport = canVisit(data, 'Imports')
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
        billing={(id, receipt) => {
          setBond('')
          navigate(receipt ? 'Accounting' : 'Invoices')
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
        <option value="">
          {data.access && !data.access.allOffices ? 'All assigned offices' : 'All offices'}
        </option>
        {officeNames(data).map((n) => (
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
                .filter(([p]) => canVisit(data, p))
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
            <span className="avatar">{initials(data.access?.name || data.user.name)}</span>
            <div>
              <strong>{data.access?.name || data.user.name}</strong>
              {data.demo && <span className="demo-tag">Demo</span>}
              <small>
                {data.access
                  ? data.access.preview
                    ? 'Access preview'
                    : 'Demo profile'
                  : editingDemo
                    ? 'Demo editor'
                    : data.user.role}
              </small>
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
            <span>
              {can(data, 'billing.read') ? 'Search bonds, parties, invoices…' : 'Search bonds and parties…'}
            </span>
            <kbd>⌘ K</kbd>
          </button>
          <div className="utilities">
            {editingDemo && !data.access && (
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
            {page !== 'Overview' &&
              !['Maintenance', 'Audit log', 'Imports', 'Administration'].includes(page) &&
              officePicker}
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
          {data.access && (
            <div className="access-banner" role="status">
              <ShieldCheck size={21} />
              <div>
                <strong>
                  {data.access.preview ? 'Previewing access for ' : 'Signed in as '}
                  {data.access.name}
                </strong>
                <p>
                  {data.access.roles.join(' + ')} ·{' '}
                  {data.access.allOffices ? 'All offices' : data.access.offices.join(', ')} ·{' '}
                  {data.access.permissions.some((p) => !p.endsWith('.read'))
                    ? 'Changes save to sample data.'
                    : 'Read-only access'}
                </p>
              </div>
              {data.access.preview && (
                <button className="btn" onClick={() => preview('')}>
                  Exit preview
                </button>
              )}
            </div>
          )}
          {page === 'Administration' && data.admin && (
            <Suspense fallback={<p>Loading administration…</p>}>
              <Administration
                ctx={ctx}
                preview={preview}
                viewChanges={() => {
                  void log('Opened access history', 'Administration')
                  navigate('Audit log', undefined, true)
                }}
              />
            </Suspense>
          )}
          {error && <p className="danger">Refresh failed. {error}</p>}
          {page === 'Imports' && canImport && (
            <Suspense fallback={<p>Loading imports…</p>}>
              <Imports {...ctx} reload={load} />
            </Suspense>
          )}
          {page === 'Migration progress' && hostedDemo && (
            <SampleMigration {...ctx} index={index} key={office} />
          )}
          {page === 'Overview' && (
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
                  {can(data, 'bonds.edit') && (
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
          {page === 'Bonds' && <ArchivedBonds key={office} {...ctx} />}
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
          {page === 'Bond parties' && (
            <Suspense fallback={<p>Loading bond parties…</p>}>
              <Parties {...ctx} />
            </Suspense>
          )}
          {(page === 'Invoices' || page === 'Accounting') && (
            <Finance key={page} {...ctx} page={page} bondId={invoiceId} clearBond={() => selectBilling('')} />
          )}
          {page === 'Reports' && (
            <Suspense fallback={<p>Loading reports…</p>}>
              <Reports {...ctx} />
            </Suspense>
          )}
          {page === 'Audit log' && <AuditLog {...ctx} accessHistory={!!history.state?.accessHistory} />}
          {page === 'Maintenance' && (
            <Suspense fallback={<p>Loading maintenance…</p>}>
              <Maintenance {...ctx} office="" />
            </Suspense>
          )}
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
                {data.access
                  ? 'Only records and actions permitted by this profile are available. Use fictional data only.'
                  : data.user.role === 'Viewer'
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
            {can(data, 'bonds.edit') && can(data, 'bonds.issue') && can(data, 'bonds.renew') && (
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
                {data.admin && (
                  <>
                    <h3>Manage access</h3>
                    <p>
                      Open Administration to set up sample users, roles and offices. Preview a user to check
                      their access. The protected demo login stays the same.
                    </p>
                  </>
                )}
                {can(data, 'files.read') && (
                  <>
                    <h3>Review scanned files</h3>
                    <p>
                      {editingDemo &&
                        can(data, 'files.upload') &&
                        'Save a bond, then upload sample PDFs, PNGs or JPEGs up to 32 MiB each from Files. '}
                      Open Files on a bond to inspect individual pages, download a PDF package or simulate an
                      email. Use sample files only.
                    </p>
                  </>
                )}
                {can(data, 'billing.invoice') && (
                  <>
                    <h3>Try QuickBooks Online</h3>
                    <p>
                      Open Invoices and connect the demo. Match a customer, sync a posted invoice, simulate
                      sending it and reconcile a payment. The QuickBooks simulation clears on refresh. No
                      email or payment is sent.
                    </p>
                  </>
                )}
                {canVisit(data, 'Migration progress') && (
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
            {can(data, 'audit.read') && (
              <>
                <h3>Check changes</h3>
                <p>
                  Open Audit log for actor, timestamp, source and field changes. Look under History for one
                  bond.
                </p>
              </>
            )}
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
