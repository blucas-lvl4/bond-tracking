import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUpRight,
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
}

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
  const parties = phone ? data.parties.filter((p) => normalized(p.phone) === phone) : []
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
  const callers = data.parties.filter(result)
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
  const samples = useMemo(() => findCallers(data, query), [data, query])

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
    const id = setTimeout(() => void context.current.log('Searched test callers', query.trim()), 500)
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
  function incoming(number: string, session?: Session) {
    const ctx = context.current
    const { parties, bonds } = matches(ctx.data, number)
    const selected =
      !ctx.busy && !formOpen() && parties.length === 1 && bonds.length === 1 ? bonds[0].id : undefined
    const current: Call = {
      session,
      number,
      muted: false,
      selected,
      partyIds: parties.map((p) => p.id),
      bondIds: bonds.map((b) => b.id),
    }
    update(current)
    setAudioBlocked(false)
    setError('')
    show(true)
    audit('Incoming call', current)
    if (selected) ctx.openBond(selected)
  }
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
  function ended() {
    if (live.current) audit(live.current.answeredAt ? 'Ended call' : 'Call unanswered', live.current)
    update()
    setSending(false)
    show(false)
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
  const lineState = call ? (call.answeredAt ? 'In call' : 'Incoming call') : data.demo ? 'Test mode' : status
  const Icon = call ? PhoneIncoming : Handset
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
        <i className={call ? 'calling' : status === 'Available' ? 'available' : ''} aria-hidden />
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
            className={'phone-panel' + (busy && call ? ' phone-side' : '')}
            style={{ right }}
            ref={panel}
            role="dialog"
            aria-label="Softphone"
          >
            <div className="phone-row">
              <h3>
                <Icon size={17} /> Softphone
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
                    {!call.session ? 'Test · ' : ''}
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
                  {call.number !== 'Unknown caller' && <small>{call.number}</small>}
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
                  <button className="btn" disabled={sending} onClick={() => control('hangup')}>
                    <PhoneOff size={16} />
                    {call.answeredAt ? 'End call' : 'Decline'}
                  </button>
                </div>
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
                <div className="phone-list">
                  {bonds.map((b) => (
                    <button key={b.id} disabled={busy} onClick={() => selectBond(b)}>
                      <span>
                        <strong>{b.number || b.caseNumber}</strong>
                        <small>
                          {b.type} · {b.office}
                        </small>
                      </span>
                      {call.selected === b.id ? <em>Selected</em> : <ArrowUpRight size={16} />}
                    </button>
                  ))}
                </div>
              </>
            ) : data.demo ? (
              <>
                <div className="phone-copy">
                  <strong>Test an incoming call</strong>
                  <p>Choose a caller to find their bonds. No call is placed.</p>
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
                    <button key={p.id} onClick={() => incoming(p.phone)}>
                      <span>
                        <strong>{p.name}</strong>
                        <small>
                          {p.role} · {p.phone}
                        </small>
                      </span>
                      <em>
                        <PhoneIncoming size={14} /> Test call
                      </em>
                    </button>
                  ))}
                  {!samples.length && <p>No callers found. Try another name or number.</p>}
                </div>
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
