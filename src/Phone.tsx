import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUpRight,
  ArrowDownLeft,
  Clock3,
  Delete,
  Grip,
  Pause,
  Play,
  PhoneOutgoing,
  UserRound,
  Mic,
  MicOff,
  Minus,
  Phone as Handset,
  PhoneIncoming,
  PhoneOff,
  Search,
  X,
} from 'lucide-react'
import type { Session, Web } from 'sip.js'
import type { Bond, Context, Data, Party } from './types'
import { initials, money, date } from './common'
import './phone.css'

type Props = Context & { busy: boolean }
type Call = {
  number: string
  session?: Session
  answeredAt?: number
  muted: boolean
  selected?: string
  partyIds: string[]
  bondIds: string[]
  outbound?: boolean
  held?: boolean
}
type Recap = {
  name: string
  number: string
  at: number
  duration: string
  bondId?: string
  outcome: string
  outbound: boolean
}
const destinations = ['Renewals', 'Accounting', 'Underwriting']
const keypad = [
  '1',
  '2 ABC',
  '3 DEF',
  '4 GHI',
  '5 JKL',
  '6 MNO',
  '7 PQRS',
  '8 TUV',
  '9 WXYZ',
  '*',
  '0 +',
  '#',
]
const phoneViews = ['Incoming', 'Dial pad', 'Recent'] as const
type PhoneView = (typeof phoneViews)[number]

// US formatting and country code differences are harmless. Don't infer identity
// from partial numbers, private caller IDs or international suffix matches.
function normalized(raw: string) {
  const n = raw
    .trim()
    .replace(/[\s().-]/g, '')
    .replace(/^\+1(?=\d{10}$)/, '')
  return /^1?\d{10}$/.test(n) ? n.slice(-10) : ''
}

const formOpen = () => !!document.querySelector('[aria-modal="true"]')

function matches(data: Data, number: string) {
  const phone = normalized(number)
  const parties = phone
    ? data.parties.filter(
        (p) => normalized(p.phone) === phone || (data.demo && normalized(p.mobile || '') === phone),
      )
    : []
  const ids = new Set(parties.map((p) => p.id))
  const bonds = data.bonds.filter((b) =>
    [b.principal, b.attorney, b.paralegal, b.obligee, b.subagent].some((id) => ids.has(id)),
  )
  return { parties, bonds }
}

function elapsed(start: number) {
  const seconds = Math.max(0, Math.floor((Date.now() - start) / 1000))
  return Math.floor(seconds / 60) + ':' + (seconds % 60).toString().padStart(2, '0')
}

function Timer({ start }: { start: number }) {
  const [time, setTime] = useState(() => elapsed(start))
  useEffect(() => {
    const id = setInterval(() => setTime(elapsed(start)), 1000)
    return () => clearInterval(id)
  }, [start])
  return <span>{time}</span>
}

function findCallers(data: Data, search: string) {
  const query = search.toLowerCase().trim()
  const digits = query.replace(/\D/g, '')
  const result = (party: Party) =>
    normalized(party.phone) &&
    (!query ||
      [party.name, party.company, party.role, party.phone].join(' ').toLowerCase().includes(query) ||
      (digits && party.phone.replace(/\D/g, '').includes(digits)))
  const callers = data.parties
    .flatMap((p) => {
      if (!data.demo || !p.mobile || normalized(p.mobile) === normalized(p.phone)) return [p]
      return [p, { ...p, phone: p.mobile, role: p.role + ' · Mobile' }]
    })
    .filter(result)
  if (query) return callers.slice(0, 8)
  // Surface both single-record callers and parties who may have several bonds.
  const examples = [callers.find((p) => p.role === 'Principal'), callers.find((p) => p.role === 'Attorney')]
  return Array.from(new Set([...examples.filter((p): p is Party => !!p), ...callers])).slice(0, 8)
}

export function Phone(props: Props) {
  const { data, log } = props
  const [formBusy, setFormBusy] = useState(false)
  const busy = props.busy || formBusy
  const [visible, show] = useState(false)
  const [query, search] = useState('')
  const [call, setCall] = useState<Call>()
  const [view, setView] = useState<PhoneView>('Incoming')
  const [dial, setDial] = useState('')
  const [recents, setRecents] = useState<Recap[]>([])
  const [outcome, setOutcome] = useState('Completed')
  const [transfer, setTransfer] = useState(false)
  const [bondSearch, setBondSearch] = useState('')
  const [status, setStatus] = useState<'Offline' | 'Connecting' | 'Available'>('Offline')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [audioBlocked, setAudioBlocked] = useState(false)
  const [right, setRight] = useState(16)
  const panel = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const line = useRef<Web.SessionManager | null>(null)
  const context = useRef(props)
  const live = useRef<Call | undefined>(undefined)
  const generation = useRef(0)
  const samples = useMemo(
    () => findCallers(data, query).map((p) => ({ ...p, count: matches(data, p.phone).bonds.length })),
    [data, query],
  )

  useEffect(() => {
    context.current = props
  }, [props])
  // Invoice, party and reference editors may be mounted independently of the
  // main record drawer. Never displace one with an incoming call.
  useEffect(() => {
    if (!call || !visible) return
    const check = () => setFormBusy(formOpen())
    check()
    const observer = new MutationObserver(check)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [call, visible])
  useEffect(() => {
    if (!data.demo || !visible || !query.trim()) return
    const id = setTimeout(() => void context.current.log('Searched test callers', 'Sample directory'), 500)
    return () => clearTimeout(id)
  }, [query, data.demo, visible])
  useEffect(
    () => () => {
      generation.current++
      void line.current?.disconnect().catch(() => {})
      line.current = null
    },
    [],
  )
  useEffect(() => {
    if (!visible) return
    const anchor = () =>
      setRight(
        Math.max(
          12,
          window.innerWidth - (button.current?.getBoundingClientRect().right ?? window.innerWidth),
        ),
      )
    const outside = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node))
        show(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        show(false)
        button.current?.focus()
      }
    }
    anchor()
    window.addEventListener('resize', anchor)
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('resize', anchor)
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', escape, true)
    }
  }, [visible])

  function update(value?: Call) {
    live.current = value
    setCall(value)
  }
  function audit(action: string, current: Call) {
    void context.current.log((current.session ? '' : 'Test · ') + action, current.number, current.selected)
  }
  function incoming(number: string, session?: Session, outbound = false, fromBond?: string) {
    const ctx = context.current
    if (live.current || (!session && !ctx.data.demo)) return
    const { parties, bonds } = matches(ctx.data, number)
    const linked = fromBond && bonds.some((b) => b.id === fromBond) ? fromBond : undefined
    const selected =
      linked ??
      (!ctx.busy && !formOpen() && parties.length === 1 && bonds.length === 1 ? bonds[0].id : undefined)
    const current: Call = {
      session,
      number,
      muted: false,
      outbound,
      answeredAt: outbound ? Date.now() : undefined,
      selected,
      partyIds: parties.map((p) => p.id),
      bondIds: bonds.map((b) => b.id),
    }
    update(current)
    setOutcome('Completed')
    setTransfer(false)
    setBondSearch('')
    setAudioBlocked(false)
    setError('')
    show(true)
    audit(outbound ? 'Started outbound call' : 'Incoming call', current)
    if (selected && !linked) ctx.openBond(selected)
  }
  // Click-to-call uses an existing demo party ID only. Never use the SIP manager in simulation.
  useEffect(() => {
    if (!data.demo) return
    const clickToCall = (e: Event) => {
      if (!(e instanceof CustomEvent)) return
      const p = context.current.data.parties.find((p) => p.id === e.detail?.partyId)
      const number = e.detail?.mobile ? p?.mobile : p?.phone
      if (!number || !normalized(number)) return
      if (live.current) {
        show(true)
        setError('End the current call before starting another.')
        return
      }
      incoming(number, undefined, true, e.detail.bondId)
    }
    window.addEventListener('sample-dial', clickToCall)
    return () => window.removeEventListener('sample-dial', clickToCall)
  }, [data.demo])
  function answered() {
    const current = live.current
    if (!current) return
    update({ ...current, answeredAt: Date.now() })
    audit('Answered call', current)
    if (current.session) void enableAudio()
  }
  async function enableAudio() {
    try {
      await audio.current?.play()
      setAudioBlocked(false)
    } catch {
      setAudioBlocked(true)
    }
  }
  function ended(disposition = outcome) {
    const finished = live.current
    if (finished?.session) audit(finished.answeredAt ? 'Ended call' : 'Call unanswered', finished)
    if (finished && !finished.session && data.demo) {
      const who = matches(data, finished.number).parties
      const result = finished.answeredAt ? disposition : 'Declined'
      const duration = finished.answeredAt ? elapsed(finished.answeredAt) : '0:00'
      setRecents((items) =>
        [
          {
            name: who.length === 1 ? who[0].name : who.length ? 'Shared line' : 'Unknown caller',
            number: finished.number,
            at: Date.now(),
            duration,
            bondId: finished.selected,
            outcome: result,
            outbound: !!finished.outbound,
          },
          ...items,
        ].slice(0, 30),
      )
      audit('Ended call · ' + result + ' · ' + duration, finished)
      setView('Recent')
      setDial('')
    }
    update()
    setSending(false)
    show(!!finished && !finished.session && data.demo)
    setError('')
    search('')
  }
  function selectBond(bond: Bond) {
    if (!call || busy || formOpen()) return
    const current = { ...call, selected: bond.id }
    update(current)
    audit('Opened caller record', current)
    props.openBond(bond.id)
  }
  async function control(action: 'answer' | 'hangup' | 'mute') {
    if (!call || sending) return
    const session = call.session
    const manager = line.current
    setError('')
    setSending(true)
    try {
      if (action === 'answer') {
        if (session && manager) await manager.answer(session)
        else if (!session) answered()
      } else if (action === 'mute') {
        if (session && manager) {
          if (call.muted) manager.unmute(session)
          else manager.mute(session)
        }
        update({ ...call, muted: !call.muted })
        audit(call.muted ? 'Unmuted call' : 'Muted call', call)
      } else {
        if (!call.answeredAt) audit('Declined call', call)
        if (session && manager) {
          if (call.answeredAt) await manager.hangup(session)
          else await manager.decline(session)
        } else ended()
      }
    } catch {
      setError(
        action === 'answer'
          ? 'Could not answer. Check microphone access.'
          : 'Call control failed. Try again.',
      )
      audit('Call control failed', call)
    } finally {
      setSending(false)
    }
  }
  function disconnect(failed = false) {
    generation.current++
    const manager = line.current
    line.current = null
    if (live.current) ended()
    void manager?.disconnect().catch(() => {})
    setStatus('Offline')
    setError(failed ? 'Could not maintain registration. Check the server, address and sign-in details.' : '')
    void context.current.log(failed ? 'Phone registration failed' : 'Disconnected phone', 'Softphone')
  }
  async function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (data.demo || status !== 'Offline') return
    const form = new FormData(e.currentTarget)
    let url: URL
    try {
      url = new URL(String(form.get('server')))
    } catch {
      setError('Enter your secure wss:// server address.')
      return
    }
    const address = String(form.get('address')).trim().replace(/^sip:/i, '')
    if (
      url.protocol !== 'wss:' ||
      url.username ||
      url.password ||
      url.hash ||
      !/^[^\s@:]+@[a-z0-9.-]+(:\d+)?$/i.test(address)
    ) {
      setError('Use a secure wss:// server and a SIP address such as 101@example.com.')
      return
    }
    const key = ++generation.current
    const active = () => key === generation.current
    setError('')
    setStatus('Connecting')
    void log('Connecting phone', 'Softphone')
    try {
      const { Web } = await import('sip.js')
      if (!active() || !audio.current) return
      const manager = new Web.SessionManager(url.href, {
        aor: 'sip:' + address,
        maxSimultaneousSessions: 1,
        media: { constraints: { audio: true, video: false }, remote: { audio: audio.current } },
        userAgentOptions: {
          authorizationUsername: String(form.get('username') || address.split('@')[0]),
          authorizationPassword: String(form.get('password')),
          logConfiguration: false,
          logBuiltinEnabled: false,
          sessionDescriptionHandlerFactoryOptions: { peerConnectionConfiguration: { iceServers: [] } },
        },
        delegate: {
          onRegistered() {
            if (active()) {
              setStatus('Available')
              void context.current.log('Registered phone', 'Softphone')
            }
          },
          onUnregistered() {
            if (active()) disconnect(true)
          },
          onServerDisconnect() {
            if (active()) disconnect(true)
          },
          onCallReceived(session) {
            // Accept incoming audio only. Reject transfers and parallel invitations.
            session.delegate = {
              ...session.delegate,
              onRefer: (referral) => {
                void referral.reject().catch(() => {})
              },
            }
            if (!active() || live.current) {
              void manager.decline(session).catch(() => {})
              if (active()) void context.current.log('Declined second call', 'Softphone')
              return
            }
            const caller = session.remoteIdentity.uri.user ?? ''
            incoming(normalized(caller) ? caller : 'Unknown caller', session)
          },
          onCallAnswered(session) {
            if (active() && session === live.current?.session) answered()
          },
          onCallHangup(session) {
            if (active() && session === live.current?.session) ended()
          },
        },
      })
      line.current = manager
      await manager.connect()
      if (active())
        await manager.register({
          requestDelegate: {
            onReject: () => {
              if (active()) disconnect(true)
            },
          },
        })
    } catch {
      if (active()) disconnect(true)
    }
  }

  // Restrict choices to the original candidates and recheck current contact links.
  const candidates = call ? matches(data, call.number) : undefined
  const parties = candidates?.parties.filter((p) => call?.partyIds.includes(p.id)) ?? []
  const bonds = candidates?.bonds.filter((b) => call?.bondIds.includes(b.id)) ?? []
  const lineState = call
    ? call.held
      ? 'On hold'
      : call.answeredAt
        ? 'In call'
        : 'Incoming call'
    : data.demo
      ? 'Simulation'
      : status
  const Icon = call ? (call.outbound ? PhoneOutgoing : PhoneIncoming) : Handset
  const dialMatch = data.demo && normalized(dial) ? matches(data, dial).parties : []
  const presentBonds = bonds.filter((b) =>
    [b.number, b.caseNumber, b.office, b.type]
      .join(' ')
      .toLowerCase()
      .includes(bondSearch.trim().toLowerCase()),
  )
  function switchView(tab: PhoneView) {
    setView(tab)
    setError('')
    void log('Viewed simulated phone', tab)
  }
  return (
    <>
      <button
        type="button"
        ref={button}
        className="btn phone-trigger"
        aria-expanded={visible}
        aria-label={'Softphone · ' + lineState}
        title={'Softphone · ' + lineState}
        onClick={() => {
          show(!visible)
          if (!visible) void log('Opened softphone', lineState)
        }}
      >
        <Icon size={16} />
        <span>Softphone</span>
        <i
          className={call ? 'calling' : status === 'Available' || data.demo ? 'available' : ''}
          aria-hidden
        />
      </button>
      <audio ref={audio} autoPlay hidden />
      {call &&
        !visible &&
        createPortal(
          <button className="btn phone-minimized" onClick={() => show(true)}>
            <PhoneIncoming size={17} /> {call.answeredAt ? <Timer start={call.answeredAt} /> : lineState}
          </button>,
          document.body,
        )}
      {visible &&
        createPortal(
          <div
            className={'phone-panel' + (busy && (call || data.demo) ? ' phone-side' : '')}
            style={{ right }}
            ref={panel}
            role="dialog"
            aria-label="Softphone"
          >
            <div className="phone-row">
              <h3>
                <Icon size={17} /> Softphone
                {data.demo && <span className="phone-demo-tag">Simulation</span>}
              </h3>
              <button
                className="icon-btn"
                aria-label={call ? 'Minimize phone' : 'Close phone'}
                onClick={() => show(false)}
              >
                {call ? <Minus size={17} /> : <X size={17} />}
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
            {call ? (
              <>
                <div className="phone-live" aria-live="polite">
                  <span>
                    {!call.session ? (call.outbound ? 'Outbound · ' : 'Inbound · ') : ''}
                    {lineState}
                    {call.answeredAt && (
                      <>
                        {' '}
                        · <Timer start={call.answeredAt} />
                      </>
                    )}
                  </span>
                  <b>
                    {parties.length === 1
                      ? parties[0].name
                      : parties.length
                        ? 'Shared number'
                        : 'Unknown caller'}
                  </b>
                  {call.number !== 'Unknown caller' && (
                    <small>
                      {[parties.length === 1 ? parties[0].role : '', call.number].filter(Boolean).join(' · ')}
                    </small>
                  )}
                </div>
                <div className="phone-controls">
                  {!call.answeredAt ? (
                    <button className="btn" disabled={sending} onClick={() => control('answer')}>
                      <Handset size={16} /> Answer
                    </button>
                  ) : (
                    <button className="btn" disabled={sending} onClick={() => control('mute')}>
                      {call.muted ? <Mic size={16} /> : <MicOff size={16} />}
                      {call.muted ? 'Unmute' : 'Mute'}
                    </button>
                  )}
                  {data.demo && call.answeredAt && (
                    <button
                      className="btn"
                      onClick={() => {
                        update({ ...call, held: !call.held })
                        audit(call.held ? 'Resumed call' : 'Placed call on hold', call)
                      }}
                    >
                      {call.held ? <Play size={15} /> : <Pause size={15} />}
                      {call.held ? 'Resume' : 'Hold'}
                    </button>
                  )}
                  <button className="btn" disabled={sending} onClick={() => control('hangup')}>
                    <PhoneOff size={16} />
                    {call.answeredAt ? 'End call' : 'Decline'}
                  </button>
                </div>
                {data.demo && call.answeredAt && (
                  <>
                    <div className="phone-row phone-disposition">
                      <select
                        aria-label="Call outcome"
                        value={outcome}
                        onChange={(e) => setOutcome(e.target.value)}
                      >
                        {[
                          'Completed',
                          'Follow-up needed',
                          'Renewal discussed',
                          'Invoice question',
                          'Left voicemail',
                        ].map((item) => (
                          <option key={item}>{item}</option>
                        ))}
                      </select>
                      <button
                        className="btn small"
                        aria-expanded={transfer}
                        onClick={() => setTransfer(!transfer)}
                      >
                        <ArrowUpRight size={15} />
                        Transfer
                      </button>
                    </div>
                    {transfer && (
                      <div className="phone-transfer">
                        <small>Simulate a handoff to</small>
                        {destinations.map((team) => (
                          <button
                            key={team}
                            className="btn small"
                            onClick={() => ended('Transferred to ' + team)}
                          >
                            {team}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
                {audioBlocked && (
                  <button className="btn small" onClick={enableAudio}>
                    Enable audio
                  </button>
                )}
                <div className="phone-row">
                  <strong>
                    {bonds.length ? 'Matching bonds (' + bonds.length + ')' : 'No matching bond'}
                  </strong>
                </div>
                {busy && !call.selected && !!bonds.length && (
                  <p>Close the open form or record before selecting a bond.</p>
                )}
                {bonds.length > 3 && (
                  <label className="phone-search">
                    <Search size={15} />
                    <input
                      aria-label="Filter matching bonds"
                      placeholder="Bond, case, office or type"
                      value={bondSearch}
                      onChange={(e) => setBondSearch(e.target.value)}
                    />
                  </label>
                )}
                <div className="phone-list">
                  {presentBonds.map((b) => (
                    <button key={b.id} disabled={busy} onClick={() => selectBond(b)}>
                      <span>
                        <strong>{b.number || b.caseNumber}</strong>
                        <small>
                          {b.type} · {b.office}
                        </small>
                        {data.demo && (
                          <small>
                            {b.status} · {money(b.amount)}
                            {b.anniversary ? ' · ' + date(b.anniversary) : ''}
                          </small>
                        )}
                      </span>
                      {call.selected === b.id ? <em>Selected</em> : <ArrowUpRight size={16} />}
                    </button>
                  ))}
                  {bonds.length > 0 && !presentBonds.length && <p>No matching records.</p>}
                </div>
              </>
            ) : data.demo ? (
              <>
                <div className="phone-mode">
                  {phoneViews.map((v, i) => {
                    const TabIcon = [PhoneIncoming, Grip, Clock3][i]
                    return (
                      <button type="button" key={v} aria-pressed={view === v} onClick={() => switchView(v)}>
                        <TabIcon size={14} />
                        {v}
                      </button>
                    )
                  })}
                </div>
                {view === 'Incoming' ? (
                  <>
                    <div className="phone-copy">
                      <strong>Simulate an incoming call</strong>
                      <p>Choose a caller. A single match opens their bond.</p>
                    </div>
                    <label className="phone-search">
                      <Search size={16} />
                      <input
                        aria-label="Find test caller"
                        autoFocus
                        maxLength={160}
                        placeholder="Search by name or number"
                        value={query}
                        onChange={(e) => search(e.target.value)}
                      />
                    </label>
                    <div className="phone-list">
                      {samples.map((p) => (
                        <button key={p.id + p.phone} onClick={() => incoming(p.phone)}>
                          <i className="phone-face">{initials(p.name)}</i>
                          <span>
                            <strong>{p.name}</strong>
                            <small>
                              {p.role} · {p.phone}
                            </small>
                          </span>
                          <em>
                            <PhoneIncoming size={14} /> {p.count} {p.count === 1 ? 'bond' : 'bonds'}
                          </em>
                        </button>
                      ))}
                      {!samples.length && <p>No callers found. Try another name or number.</p>}
                    </div>
                    <button className="btn small" onClick={() => incoming('Unknown caller')}>
                      <UserRound size={15} /> Simulate a private number
                    </button>
                  </>
                ) : view === 'Dial pad' ? (
                  <>
                    <div className="phone-number">
                      <input
                        aria-label="Sample phone number"
                        inputMode="tel"
                        placeholder="Enter sample number"
                        value={dial}
                        maxLength={18}
                        onChange={(e) => setDial(e.target.value.replace(/[^0-9()+.\-\s*#]/g, ''))}
                      />
                      <button
                        className="icon-btn"
                        disabled={!dial}
                        aria-label="Delete last digit"
                        onClick={() => setDial(dial.slice(0, -1))}
                      >
                        <Delete size={18} />
                      </button>
                    </div>
                    <div className="phone-keypad">
                      {keypad.map((label) => {
                        const [digit, letters] = label.split(' ')
                        return (
                          <button
                            aria-label={digit}
                            key={digit}
                            onClick={() => setDial((d) => (d.length < 18 ? d + digit : d))}
                          >
                            {digit}
                            <small>{letters}</small>
                          </button>
                        )
                      })}
                    </div>
                    <button
                      className="btn primary"
                      disabled={!normalized(dial)}
                      onClick={() => {
                        const sample = dialMatch.length ? dial : undefined
                        incoming(sample || 'Unknown caller', undefined, true)
                      }}
                    >
                      <PhoneOutgoing size={15} />
                      Simulate call
                    </button>
                    {dialMatch.length ? (
                      <p>
                        {dialMatch[0].name} · {dialMatch[0].role}
                      </p>
                    ) : (
                      <button
                        className="phone-example"
                        onClick={() => setDial(samples[0]?.phone || findCallers(data, '')[0]?.phone || '')}
                      >
                        Use a sample contact
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    {!recents.length ? (
                      <div className="phone-live">
                        <Clock3 size={23} />
                        <strong>No calls yet</strong>
                        <p>Simulate a call to see its outcome here.</p>
                      </div>
                    ) : (
                      <div className="phone-list phone-history">
                        {recents.map((r, i) => {
                          const DirIcon = r.outbound ? PhoneOutgoing : ArrowDownLeft
                          const linked = data.bonds.find((b) => b.id === r.bondId)
                          return (
                            <div key={r.at + '-' + i} className="phone-recap">
                              <DirIcon size={16} />
                              <div>
                                <strong>{r.name}</strong>
                                <small>
                                  {r.outcome} · {r.duration}
                                </small>
                                <small>
                                  {new Date(r.at).toLocaleTimeString('en-US', {
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                </small>
                                {linked && (
                                  <button
                                    disabled={busy || formOpen()}
                                    onClick={() => {
                                      if (formOpen()) return
                                      props.openBond(linked.id)
                                      show(false)
                                      void log('Opened record from simulated call', linked.number, linked.id)
                                    }}
                                  >
                                    {linked.number || linked.caseNumber} <ArrowUpRight size={13} />
                                  </button>
                                )}
                              </div>
                              {normalized(r.number) && (
                                <button
                                  aria-label={'Simulate callback to ' + r.name}
                                  title="Simulate callback"
                                  onClick={() => incoming(r.number, undefined, true)}
                                >
                                  <Handset size={16} />
                                </button>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </>
                )}
                <small className="phone-disclaimer">Simulation only · No microphone or external calls</small>
              </>
            ) : status === 'Offline' ? (
              <form onSubmit={connect} autoComplete="off">
                <p>
                  Register a SIP line for incoming calls. Sign-in details stay in this tab for the session.
                </p>
                <label className="field">
                  WebSocket server
                  <input type="url" name="server" required placeholder="wss://pbx.example.com/ws" />
                </label>
                <label className="field">
                  SIP address
                  <input name="address" required placeholder="101@example.com" />
                </label>
                <label className="field">
                  Authorization user
                  <input name="username" placeholder="Defaults to extension" />
                </label>
                <label className="field">
                  SIP password
                  <input type="password" autoComplete="off" name="password" required />
                </label>
                <button className="btn primary">Connect line</button>
              </form>
            ) : (
              <div className="phone-row">
                <span>{status === 'Available' ? 'Ready for incoming calls' : 'Connecting…'}</span>
                <button className="btn small" onClick={() => disconnect()}>
                  {status === 'Available' ? 'Disconnect' : 'Cancel'}
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}
