import { useEffect, useId, useMemo, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  ChartColumn,
  ChartSpline,
  ChevronRight,
  CircleDollarSign,
  FileCheck2,
  Landmark,
  MessageSquareText,
  ShieldCheck,
  CalendarClock,
  FilePenLine,
  ReceiptText,
} from 'lucide-react'
import type { Audit, Bond, Context } from './types'
import {
  can,
  active,
  date,
  daysLeft,
  initials,
  iso,
  money,
  renewal,
  renewalWindow,
  request,
  type Segment,
  type Index,
} from './common'
import './dashboard.css'
import { DeskTools } from './DeskTools'

type Props = Context & {
  index: Index
  drill: (s: Segment) => void
  navigate: (p: 'Renewals' | 'Audit log' | 'Bonds') => void
}
const colors = ['#69abff', '#4ed9b7', '#ad99ff', '#ffb562']
const sum = (bonds: Bond[], value: (b: Bond) => number) => bonds.reduce((a, b) => a + value(b), 0)
function curve(points: number[][]) {
  return points
    .map(([x, y], i) => {
      if (!i) return 'M' + x + ',' + y
      const [a, b] = points[i - 1],
        d = (x - a) * 0.39
      return 'C' + (a + d) + ',' + b + ' ' + (x - d) + ',' + y + ' ' + x + ',' + y
    })
    .join(' ')
}
function Spark({ values, color }: { values: number[]; color: string }) {
  const id = useId(),
    max = Math.max(...values),
    min = Math.min(...values)
  const d = curve(
    values.map((v, i) => [(i * 94) / (values.length - 1), 32 - (27 * (v - min)) / (max - min || 1)]),
  )
  return (
    <svg className="spark" viewBox="0 0 96 40" aria-hidden="true" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={color} stopOpacity=".32" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d + ' V40 H0Z'} fill={'url(#' + id + ')'} />
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
function Metrics({
  days,
  bonds,
  drill,
  navigate,
}: {
  days: number
  bonds: Bond[]
  drill: Props['drill']
  navigate: Props['navigate']
}) {
  const now = new Date(),
    current = bonds.filter(active),
    soon = bonds.filter((b) => renewal(b, days))
  const getDay = (offset: number) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset))
  const range = (i: number) => {
    const from = getDay((i - 12) * 30),
      to = getDay((i - 11) * 30)
    return bonds.filter((b) => b.issued > from && b.issued <= to)
  }
  const periods = Array.from({ length: 12 }, (_, i) => range(i))
  const due = Array<number>(12).fill(0)
  for (const b of current) {
    const days = daysLeft(b.anniversary)
    if (days > 0 && days <= 84) due[Math.floor((days - 1) / 7)]++
  }
  const measures = [
    {
      label: 'Active bonds',
      icon: ShieldCheck,
      total: current.length.toLocaleString(),
      value: () => 1,
      detail: 'issued',
      test: active,
    },
    {
      label: 'Bond value',
      icon: Landmark,
      total: money(
        sum(current, (b) => b.amount),
        true,
      ),
      value: (b: Bond) => b.amount,
      detail: 'issued',
      test: active,
    },
    {
      label: 'Annual premium',
      icon: CircleDollarSign,
      total: money(
        sum(current, (b) => b.premium),
        true,
      ),
      value: (b: Bond) => b.premium,
      detail: 'written',
      test: active,
    },
    {
      label: 'Renewals due',
      icon: CalendarClock,
      total: soon.length.toLocaleString(),
      value: () => 1,
      detail: 'next ' + days + ' days',
      test: (b: Bond) => renewal(b, days),
    },
  ]
  return (
    <div className="metrics">
      {measures.map(({ label, icon: Icon, total, value, detail, test }, i) => {
        const vals = periods.map((p) => sum(p, value))
        const diff = vals[10] ? ((vals[11] - vals[10]) / vals[10]) * 100 : 0

        const change = i === 3 ? soon.filter((b) => daysLeft(b.anniversary) <= 7).length : vals.at(-1)!
        const sub = i === 3 ? change + ' within 7 days' : i === 0 ? String(change) : money(change, true)
        return (
          <button
            className="panel metric"
            key={label}
            onClick={() => (i === 3 ? navigate('Renewals') : drill({ label: 'Active bonds', test }))}
            title={
              i === 3
                ? 'Open bonds due within ' + days + ' days, including overdue'
                : 'Open bonds · ' +
                  (diff >= 0 ? '+' : '') +
                  diff.toFixed(1) +
                  '% ' +
                  detail +
                  ' compared with the previous 30 days'
            }
          >
            <span className="metric-label">
              <span className={'metric-ico tone-' + i}>
                <Icon size={17} />
              </span>
              {label}
            </span>
            <strong>{total}</strong>
            <span className="metric-foot">
              {i !== 3 ? (
                <>
                  <span className="rise">
                    <ArrowUpRight size={14} />
                    {sub}
                  </span>
                  {detail} · 30d
                </>
              ) : (
                <>
                  <span className="soon">{sub}</span> · {days}d window
                </>
              )}
            </span>
            <Spark color={colors[i]} values={i === 3 ? due : vals} />
          </button>
        )
      })}
    </div>
  )
}

function Activity({
  bonds,
  data,
  drill,
  log,
}: {
  bonds: Bond[]
  data: Props['data']
  drill: Props['drill']
  log: Props['log']
}) {
  const [span, setSpan] = useState(data.staging ? 24 : 12),
    [lines, setLines] = useState(false),
    [hover, setHover] = useState(-1)
  const now = new Date(),
    ids = new Set(bonds.map((b) => b.id))
  const months = Array.from({ length: span }, (_, i) => {
    const day = new Date(now.getFullYear(), now.getMonth() - span + 1 + i, 1)
    const key = iso(day).slice(0, 7)
    const issued = bonds.filter((b) => b.issued.startsWith(key))
    const renewed = new Set(
      data.renewals.filter((v) => ids.has(v.bondId) && v.date.startsWith(key)).map((v) => v.bondId),
    )
    return {
      key,
      issued,
      renewed,
      label: day.toLocaleString('en-US', { month: 'short' }),
      title: day.toLocaleString('en-US', { month: 'long', year: 'numeric' }),
    }
  })
  const series = [months.map((m) => m.issued.length), months.map((m) => m.renewed.size)]
  const peak = Math.max(...series.flat())
  const step = peak < 16 ? Math.max(1, Math.ceil(peak / 4)) : Math.ceil(peak / 20) * 5
  const top = 4 * step
  const select = (i: number, kind?: number) => {
    const m = months[i]
    drill({
      label: m.title + ' · ' + (kind === 0 ? 'Issued' : kind === 1 ? 'Renewals' : 'Bond activity'),
      test: (b) => (kind !== 1 && b.issued.startsWith(m.key)) || (kind !== 0 && m.renewed.has(b.id)),
    })
  }
  return (
    <section className="panel dash-card activity-chart">
      <div className="card-title">
        <h2>Bond activity</h2>
        <div className="tools">
          <select
            className="mini-select"
            value={span}
            aria-label="Chart period"
            onChange={(e) => {
              setSpan(+e.target.value)
              setHover(-1)
              log('Changed chart period', e.target.value + ' months')
            }}
          >
            {(data.staging ? [24, 12, 6, 3] : [12, 6, 3]).map((n) => (
              <option value={n} key={n}>
                Last {n} months
              </option>
            ))}
          </select>
          <div className="segmented">
            {[ChartColumn, ChartSpline].map((Icon, i) => (
              <button
                key={i}
                aria-pressed={lines === !!i}
                aria-label={i ? 'Line chart' : 'Bar chart'}
                onClick={() => {
                  setLines(!!i)
                  log('Changed chart type', i ? 'Line' : 'Bar')
                }}
              >
                <Icon size={16} />
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="legend">
        <span>
          <i />
          Issued
        </span>
        <span>
          <i />
          Renewed
        </span>
      </div>
      <div className="plot" onMouseLeave={() => setHover(-1)}>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="gridline" style={{ bottom: i * 25 + '%' }}>
            <span>{step * i}</span>
          </div>
        ))}
        {lines && (
          <svg viewBox="0 0 600 200" preserveAspectRatio="none" className="lineplot">
            {series.map((s, k) => {
              const pts = s.map((v, i) => [((i + 0.5) * 600) / span, 200 - (200 * v) / top])
              return (
                <g key={k}>
                  <defs>
                    <linearGradient id={'area' + k} x2="0" y2="1">
                      <stop stopColor={colors[k * 2]} stopOpacity=".25" />
                      <stop offset="100%" stopColor={colors[k * 2]} stopOpacity=".01" />
                    </linearGradient>
                  </defs>
                  <path d={curve(pts) + ' V200 H' + pts[0][0] + 'Z'} fill={'url(#area' + k + ')'} />
                  <path
                    d={curve(pts)}
                    stroke={colors[k * 2]}
                    fill="none"
                    strokeWidth="2.5"
                    vectorEffect="non-scaling-stroke"
                  />
                  {pts.map(([x, y], j) => (
                    <circle
                      key={j}
                      cx={x}
                      cy={y}
                      r="3.4"
                      strokeWidth="2"
                      stroke={colors[k * 2]}
                      fill="var(--panel)"
                    />
                  ))}
                </g>
              )
            })}
          </svg>
        )}
        {months.map((m, i) => (
          <div
            className={'bar-group ' + (hover === i ? 'over' : '')}
            key={m.key}
            onMouseEnter={() => setHover(i)}
            onClick={() => select(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(-1)}
          >
            {!lines ? (
              series.map((s, k) => (
                <button
                  key={k}
                  aria-label={m.title + ': ' + s[i] + (k ? ' renewals' : ' issued')}
                  className={'bar bar-' + k}
                  style={{ height: (s[i] / top) * 100 + '%', animationDelay: i * 0.025 + 's' }}
                  onClick={(e) => {
                    e.stopPropagation()
                    select(i, k)
                  }}
                />
              ))
            ) : (
              <button className="point-hit" aria-label={m.title} />
            )}
            <span className="tick">
              {span <= 12 ? m.label : i % 3 === 0 ? m.label + ' ’' + m.key.slice(2, 4) : ''}
            </span>
            {hover === i && (
              <div className={'tip ' + (i < span / 3 ? 'edge-l' : i >= (span * 2) / 3 ? 'edge-r' : '')}>
                <b>{m.title}</b>
                <span>
                  Issued <b>{m.issued.length}</b>
                </span>
                <span>
                  Renewed <b>{m.renewed.size}</b>
                </span>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

function Orb({ x, y, r, tone }: { x: number; y: number; r: number; tone: number }) {
  const id = useId()
  return (
    <g
      transform={'translate(' + x + ' ' + y + ')'}
      style={{ color: ['#4ed9b7', '#8bbaff', '#b398ff', '#ffae64', '#6ed6ef'][tone] }}
    >
      <defs>
        <radialGradient id={id}>
          <stop offset=".1" stopColor="currentColor" stopOpacity=".04" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".2" />
        </radialGradient>
      </defs>
      <circle r={r} fill={'url(#' + id + ')'} />
      <g className="orb-rings">
        {Array.from({ length: 19 }, (_, i) => (
          <ellipse
            key={i}
            rx={r * (0.57 + 0.12 * Math.sin(i * 0.28))}
            ry={r * (0.27 + 0.12 * Math.cos(i * 0.42))}
            cx={r * 0.14 * Math.sin(i * 0.34)}
            cy={r * 0.16 * Math.cos(i * 0.34)}
            transform={'rotate(' + (-78 + i * 5.6) + ')'}
            fill="none"
            stroke="currentColor"
            strokeWidth={r * 0.025}
            strokeOpacity={0.9 - i * 0.018}
          />
        ))}
      </g>
    </g>
  )
}
function Portfolio({ bonds, drill, log }: { bonds: Bond[]; drill: Props['drill']; log: Props['log'] }) {
  const [kind, setKind] = useState<'status' | 'category'>('status')
  const names = kind === 'status' ? ['Open', 'Unissued', 'Closed'] : ['Probate', 'Civil', 'Commercial']
  const list = [...names, 'Other'].map((label, i) => {
    const test = (b: Bond) => (i === 3 ? !names.includes(b[kind]) : b[kind] === label)
    const count = bonds.filter(test).length
    return { label, test, count, pct: bonds.length ? Math.round((count / bonds.length) * 1000) / 10 : 0 }
  })
  return (
    <section className="panel dash-card portfolio">
      <div className="card-title">
        <h2>Bond portfolio</h2>
        <select
          aria-label="Portfolio breakdown"
          className="mini-select"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as typeof kind)
            log('Grouped portfolio', e.target.value)
          }}
        >
          <option value="status">By status</option>
          <option value="category">By class</option>
        </select>
      </div>
      <div className="flow">
        <div className="orb-area">
          <svg viewBox="0 0 212 248" preserveAspectRatio="none" className="threads" key={kind}>
            {list.map((g, i) => {
              const y = 31 + i * 62,
                d = 'M69 124 C118 124 117 ' + y + ' 169 ' + y
              return (
                <g key={g.label}>
                  <defs>
                    <linearGradient id={'branch' + i}>
                      <stop stopColor="#4ed9b7" />
                      <stop offset="100%" stopColor={[colors[0], colors[2], colors[3], '#6ed6ef'][i]} />
                    </linearGradient>
                  </defs>
                  {Array.from({ length: 7 }, (_, n) => (
                    <path
                      key={n}
                      d={
                        'M69 124 C' +
                        (107 + n * 3.5) +
                        ' ' +
                        (117 + n * 2.4) +
                        ' ' +
                        (110 + n * 3) +
                        ' ' +
                        (y - 14 + n * 4.6) +
                        ' 169 ' +
                        y
                      }
                      fill="none"
                      stroke={'url(#branch' + i + ')'}
                      strokeWidth=".9"
                      strokeOpacity={n === 3 ? 0.8 : 0.5}
                      strokeDasharray={n === 3 ? '2 2' : '1 3'}
                    />
                  ))}
                  <circle r="2.1" fill="white" className="travel">
                    <animateMotion
                      dur={4 + i * 0.3 + 's'}
                      begin={'-' + i * 1.3 + 's'}
                      repeatCount="indefinite"
                      path={d}
                    />
                  </circle>
                </g>
              )
            })}
          </svg>
          <svg className="main-orb" viewBox="0 0 74 74">
            <Orb x={37} y={37} r={35} tone={0} />
          </svg>
          <button className="total-bonds" onClick={() => drill({ label: 'All bonds', test: () => true })}>
            <strong>{bonds.length.toLocaleString()}</strong>Total bonds
          </button>
          {list.map((g, i) => (
            <svg key={i} viewBox="0 0 50 50" style={{ top: (i + 0.5) * 25 + '%' }} className="end-orb">
              <Orb x={25} y={25} r={24} tone={i + 1} />
            </svg>
          ))}
        </div>
        <div className="flow-items">
          {list.map((g, i) => (
            <button key={g.label} onClick={() => drill(g)}>
              <span>
                <b>{g.label}</b>
                <small>
                  {g.count.toLocaleString()} <em className={'tone-' + [0, 2, 3, 1][i]}>{g.pct}%</em>
                </small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
function ImportSummary({ bonds, drill }: { bonds: Bond[]; drill: Props['drill'] }) {
  const imported = bonds.filter((b) => b.legacy)
  if (!imported.length) return null
  const scenarios = new Map<string, number>()
  for (const b of imported) {
    const group = b.legacy?.scenario || 'Other imports'
    scenarios.set(group, (scenarios.get(group) ?? 0) + 1)
  }
  const count = (field: 'ledger' | 'invoices' | 'files' | 'notes') =>
    sum(imported, (b) =>
      Math.max(0, (b.legacy?.[field]?.length ?? 0) - (field === 'ledger' || field === 'invoices' ? 1 : 0)),
    ).toLocaleString()
  return (
    <section className="panel pilot-summary">
      <div className="card-title">
        <h2>
          {imported.every((b) => b.legacy?.source === 'qa') ? 'QA pilot' : 'Staging imports'} ·{' '}
          {imported.length} bonds
        </h2>
        <button
          className="text-link"
          onClick={() => drill({ label: 'Imported bonds', test: (b) => !!b.legacy })}
        >
          Review bonds <ArrowRight size={14} />
        </button>
      </div>
      <p className="muted">
        {count('notes')} notes · {count('files')} scan paths · {count('invoices')} invoice rows ·{' '}
        {count('ledger')} ledger rows
      </p>
      <div className="pilot-groups">
        {[...scenarios]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([group, n]) => (
            <button
              key={group}
              onClick={() =>
                drill({
                  label: group,
                  test: (b) => !!b.legacy && (b.legacy.scenario || 'Other imports') === group,
                })
              }
            >
              {group}
              <strong>{n}</strong>
            </button>
          ))}
      </div>
      <small className="muted">
        The Source tab preserves imported history. Only invoices posted here affect local balances.
      </small>
    </section>
  )
}

export function Dashboard(props: Props) {
  const { data, office, openBond, navigate, index, drill, log } = props
  type Recent = Pick<Audit, 'id' | 'action' | 'actor' | 'at' | 'bondId'>
  const [recent, setEvents] = useState<Recent[]>([])
  const [unavailable, fail] = useState(false)
  useEffect(() => {
    let pending = true
    setEvents([])
    fail(false)
    if (!can(data, 'audit.read')) return
    request<Recent[]>('recent?office=' + encodeURIComponent(office))
      .then((rows) => {
        if (pending) setEvents(rows)
      })
      .catch(() => {
        if (pending) fail(true)
      })
    return () => {
      pending = false
    }
  }, [data, office])
  const bonds = useMemo(() => data.bonds.filter((b) => !office || b.office === office), [office, data])
  const showAudit = can(data, 'audit.read')
  const events = showAudit
    ? recent
    : [...bonds]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 6)
        .map((b) => ({
          id: b.id,
          bondId: b.id,
          action: b.number || b.type,
          actor: b.office,
          at: b.updatedAt,
        }))
  const upcoming = bonds
    .filter((b) => renewal(b, renewalWindow(data)))
    .sort((a, b) => a.anniversary.localeCompare(b.anniversary))
    .slice(0, 6)
  return (
    <div className="dashboard">
      <Metrics days={renewalWindow(data)} bonds={bonds} drill={drill} navigate={navigate} />
      {data.demo && !data.staging && <DeskTools ctx={props} index={index} search={() => navigate('Bonds')} />}
      {data.staging && <ImportSummary bonds={bonds} drill={drill} />}
      <div className="dash-row">
        <Activity {...{ bonds, data, drill, log }} />
        <Portfolio {...{ bonds, drill, log }} />
      </div>
      <div className="dash-row">
        <section className="panel dash-card upcoming">
          <div className="card-title">
            <h2>Upcoming renewals</h2>
            <button className="text-link" onClick={() => navigate('Renewals')}>
              View all <ArrowRight size={14} />
            </button>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Principal</th>
                  <th>Bond number</th>
                  <th>Bond value</th>
                  <th>Renewal date</th>
                </tr>
              </thead>
              <tbody>
                {upcoming.map((b, i) => {
                  const name = index.parties.get(b.principal)?.name || 'Unknown'
                  return (
                    <tr key={b.id} onClick={() => openBond(b.id)}>
                      <td>
                        <button className="name-btn">
                          <span className={'initials tone-' + (i % 4)}>{initials(name)}</span>
                          <span>
                            {name}
                            <small>{b.type}</small>
                          </span>
                        </button>
                      </td>
                      <td className="id-text">{b.number}</td>
                      <td>{money(b.amount)}</td>
                      <td>
                        <span
                          className={
                            'due ' +
                            (daysLeft(b.anniversary) < 0 ? 'late' : daysLeft(b.anniversary) < 8 ? 'near' : '')
                          }
                        >
                          {date(b.anniversary, false)}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {!upcoming.length && (
            <p className="empty">No renewals due in the next {renewalWindow(data)} days.</p>
          )}
        </section>
        <section className="panel dash-card recent">
          <div className="card-title">
            <h2>{showAudit ? 'Recent activity' : 'Recently updated bonds'}</h2>
            {showAudit && (
              <button className="text-link" onClick={() => navigate('Audit log')}>
                View all <ArrowRight size={14} />
              </button>
            )}
          </div>
          {events.map((e) => {
            const age = Math.max(0, (Date.now() - Date.parse(e.at)) / 60000)
            const k = /issued|renewed/i.test(e.action)
              ? 1
              : /note/i.test(e.action)
                ? 2
                : /invoice|receipt/i.test(e.action)
                  ? 3
                  : 0
            const Icon = [FilePenLine, FileCheck2, MessageSquareText, ReceiptText][k]
            return (
              <button className="event" key={e.id} onClick={() => openBond(e.bondId)}>
                <span className={'initials tone-' + k}>
                  <Icon size={16} />
                </span>
                <span>
                  <b>{e.action}</b>
                  <small>
                    {showAudit ? index.bonds.get(e.bondId)?.number : index.bonds.get(e.bondId)?.status} ·{' '}
                    {e.actor}
                  </small>
                </span>
                <time title={new Date(e.at).toLocaleString()}>
                  {age < 1
                    ? 'Just now'
                    : age < 60
                      ? Math.floor(age) + 'm ago'
                      : age < 1440
                        ? Math.floor(age / 60) + 'h ago'
                        : Math.floor(age / 1440) + 'd ago'}
                </time>
              </button>
            )
          })}
          {!events.length && (
            <p className="empty">
              {unavailable
                ? 'Could not load recent activity. Refresh to retry.'
                : 'New bond activity will appear here.'}
            </p>
          )}
        </section>
      </div>
    </div>
  )
}
