import { useEffect, useState, type FormEvent } from 'react'
import {
  Archive,
  ArrowRightLeft,
  Building2,
  ChevronRight,
  ContactRound,
  History,
  Mail,
  Merge,
  Pencil,
  Plus,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Users,
} from 'lucide-react'
import type { Audit, Context, Party } from './types'
import { can, canEditParty, request } from './common'
import { delivery, firmName, matchesContact, type PartyIndex } from './partyDirectory'
import { Close, Details, Empty, Layer, Section, discard, useUnsaved } from './RecordUi'
import { emptyParty, PartyCard, PartyContact } from './PartyContact'
import { PartyAssignments } from './PartyAssignments'
import { PartyMailing } from './PartyMailing'

type Change = 'merge' | 'transfer' | 'archive' | 'restore'
type DetailProps = {
  party: Party
  ctx: Context
  index: PartyIndex
  close: () => void
  afterChange: (id: string, action: Change) => void
  select: (id: string) => void
  edit: (party: Party, fixed?: boolean) => void
}
const time = (iso: string) => new Date(iso).toLocaleString()
const format = (s: unknown) =>
  s == null || s === '' ? '—' : typeof s === 'object' ? JSON.stringify(s) : String(s)
function Activity({ party }: { party: Party }) {
  const [events, load] = useState<Audit[]>()
  const [error, fail] = useState('')
  useEffect(() => {
    let current = true
    request<Audit[]>('audit?partyId=' + encodeURIComponent(party.id))
      .then((rows) => {
        if (current) load(rows.filter((e) => e.entity === 'party' && e.entityId === party.id))
      })
      .catch((e) => {
        if (current) fail(e.message)
      })
    return () => {
      current = false
    }
  }, [party.id, party.updatedAt])
  if (error) return <p className="bs-error">{error}</p>
  if (!events) return <p>Loading changes…</p>
  if (!events.length) return <Empty>No changes recorded for this party.</Empty>
  return (
    <Section title="Party history" icon={<History />}>
      {events.map((e) => (
        <details className="pt-event" key={e.id}>
          <summary>
            {e.action} · {e.actor}
            <small>{time(e.at)}</small>
          </summary>
          <p>{e.target}</p>
          {Object.entries(e.changes)
            .filter(([k]) => !['id', 'updatedAt', 'createdByProfile'].includes(k))
            .map(([k, [before, after]]) => (
              <p key={k}>
                <b>{k.replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase())}</b> · {format(before)} →{' '}
                {format(after)}
              </p>
            ))}
        </details>
      ))}
    </Section>
  )
}

function Review({
  party: p,
  ctx,
  index,
  action,
  afterChange,
  close,
}: Pick<DetailProps, 'party' | 'ctx' | 'index' | 'afterChange' | 'close'> & { action: Change }) {
  const [targetId, choose] = useState('')
  const [reason, note] = useState('')
  const [busy, setBusy] = useState(false)
  const moving = action === 'merge' || action === 'transfer'
  const merge = action === 'merge'
  const roster = index.members.get(p.id) || []
  const current = index.parent.get(p.id)
  const firms = index.firms.filter(
    (f) => f.id !== p.id && f.id !== current?.id && (!merge || !index.hasAmbiguous(f)),
  )
  const target = firms.find((f) => f.id === targetId)
  const title = {
    merge: 'Merge law firms',
    transfer: 'Transfer ' + p.role.toLowerCase(),
    archive: 'Archive party',
    restore: 'Restore party',
  }[action]
  const dirty = !!(targetId || reason)
  useUnsaved(dirty)
  const cancel = () => {
    if (!busy && (!dirty || discard())) close()
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy || (!reason.trim() && action !== 'transfer') || (moving && !target)) return
    setBusy(true)
    try {
      const base = { id: p.id, updatedAt: p.updatedAt || '', reason: reason.trim() }
      let id
      if (action === 'transfer' && target) {
        id = await ctx.save(
          'party',
          { ...p, firmId: target.id, company: target.name },
          p.role + ' transferred',
        )
      } else if (merge && target) {
        id = await ctx.save(
          'partymerge',
          { ...base, targetId, targetUpdatedAt: target.updatedAt || '', contactIds: roster.map((c) => c.id) },
          'Law firms merged',
        )
      } else {
        id = await ctx.save(
          'partyarchive',
          { ...base, restore: action === 'restore' },
          action === 'restore' ? 'Party restored' : 'Party archived',
        )
      }
      if (id) afterChange(action === 'archive' ? '' : id, action)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Layer label={title} close={cancel}>
      <form className="bs-form" onSubmit={save}>
        <div className="bs-top">
          <h2>{title}</h2>
          <Close onClick={cancel} />
        </div>
        <div className="bs-pad" inert={busy}>
          <PartyCard party={p} />
          {moving && (
            <label className="field">
              Destination law firm
              <select required value={targetId} onChange={(e) => choose(e.target.value)}>
                <option value="">Choose law firm and branch</option>
                {firms.map((f) => (
                  <option value={f.id} key={f.id}>
                    {firmName(f)} · {f.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {merge && (
            <>
              <p className="bs-info">
                Move all {roster.length} contacts across all offices and archive the source firm. The
                destination keeps its own address and billing preferences. Restoring the source firm later
                leaves the contacts at their new firm.
              </p>
              <ul className="pt-roster">
                {roster.map((c) => (
                  <li key={c.id}>
                    {c.name} · {c.role} · {c.email || c.id}
                  </li>
                ))}
              </ul>
            </>
          )}
          {action === 'transfer' && (
            <p className="bs-info">
              This changes the firm on the contact across all assignments. Existing bonds keep the same{' '}
              {p.role.toLowerCase()}.
            </p>
          )}
          {action === 'archive' && (
            <p className="bs-info">
              Archiving hides this party from the directory and bond selectors. You can restore it from
              Archived.
            </p>
          )}
          {action === 'restore' && (
            <p className="bs-info">
              Restore this record to the directory with its existing details and change history.
            </p>
          )}
          {action !== 'transfer' && (
            <label className="field">
              Reason *<input required maxLength={240} value={reason} onChange={(e) => note(e.target.value)} />
            </label>
          )}
        </div>
        <div className="bs-foot">
          <button className="btn" type="button" onClick={cancel}>
            Cancel
          </button>
          <button
            className="btn primary"
            type="submit"
            disabled={busy || (moving && !target) || (action !== 'transfer' && !reason.trim())}
          >
            {busy ? 'Saving…' : title}
          </button>
        </div>
      </form>
    </Layer>
  )
}

export function PartyDetail(props: DetailProps) {
  const { ctx, index, party: p, select, edit, close, afterChange } = props
  const { data, log, office } = ctx
  const [tab, view] = useState('Details')
  const [action, review] = useState<Change>()
  const [label, show] = useState(false)
  const [search, find] = useState('')
  const firm = p.role === 'Law firm'
  const parent = index.parent.get(p.id)
  const members = index.contacts.get(p.id) || []
  const contacts = members.filter((c) => matchesContact(c, search))
  const bonds = index.related.get(p.id) || []
  const demo = data.demo && !data.staging
  const editable = canEditParty(data, p.role) && !p.readOnly
  const active = editable && !p.archive
  const canMerge =
    active &&
    demo &&
    firm &&
    (!data.access || data.access.allOffices) &&
    index.firms.length > 1 &&
    !index.hasAmbiguous(p) &&
    (index.members.get(p.id) || []).every((c) => canEditParty(data, c.role))
  const transfer =
    active &&
    demo &&
    ['Attorney', 'Paralegal'].includes(p.role) &&
    index.firms.some((f) => f.id !== parent?.id)
  const history =
    demo &&
    data.user.role !== 'Viewer' &&
    can(data, 'audit.read') &&
    (!data.access || can(data, 'system.manage'))
  const locked = index.locked(p)
  const pages = [
    'Details',
    ...(firm && !p.archive ? ['Contacts'] : []),
    ...(!p.archive ? ['Assigned bonds'] : []),
    ...(history ? ['History'] : []),
  ]
  const add = (role: string) => edit({ ...emptyParty(role), firmId: p.id, company: p.name }, true)
  function open(action: Change) {
    void log('Opened party ' + action, p.id)
    review(action)
  }
  function goto(name: string) {
    void log('Viewed party ' + name.toLowerCase(), p.id)
    view(name)
  }
  if (label) return <PartyMailing party={p} ctx={ctx} close={() => show(false)} />
  if (action)
    return (
      <Review
        {...props}
        action={action}
        afterChange={(id, change) => {
          review(undefined)
          afterChange(id, change)
        }}
        close={() => review(undefined)}
      />
    )
  return (
    <Layer label="Party details" close={close} drawer>
      <div className="bs-top">
        <div>
          <h2>{p.name}</h2>
          <div className="muted">
            {[p.role, p.branch, p.archive ? 'Archived' : p.inactive ? 'Inactive' : '', office]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
        <Close onClick={close} />
      </div>
      <nav className="bs-tabs pt-pages" aria-label="Party details">
        {pages.map((name) => (
          <button aria-current={name === tab ? 'page' : undefined} key={name} onClick={() => goto(name)}>
            {name}
            {name === 'Contacts' && <span>{members.length}</span>}
            {name === 'Assigned bonds' && <span>{bonds.length}</span>}
          </button>
        ))}
      </nav>
      <div className="bs-pad pt-detail" key={tab}>
        {tab === 'Details' && (
          <>
            {p.archive && (
              <p className="bs-info">
                Archived by {p.archive.by} · {time(p.archive.at)}
                <br />
                {p.archive.reason}
              </p>
            )}
            {p.readOnly && (
              <p className="bs-info">
                Shared across offices. Your profile has read-only access to this party.
              </p>
            )}
            {index.hasAmbiguous(p) && (
              <p className="bs-info">
                Multiple branches match a contact’s company name. Link each contact to the correct branch
                before merging or archiving.
              </p>
            )}
            <Section title="Contact details" icon={<ContactRound />}>
              <PartyContact party={p} demo={demo && !p.archive} />
              <Details
                rows={
                  [
                    ['Party code', p.id],
                    ...(p.firstName || p.middleName || p.lastName
                      ? [
                          [
                            'Full name',
                            [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '),
                          ] as [string, string],
                        ]
                      : []),
                    [
                      ['Attorney', 'Paralegal'].includes(p.role) ? 'Law firm' : 'Company / trust',
                      parent ? (
                        <button className="bs-link" onClick={() => select(parent.id)}>
                          {firmName(parent)} <ChevronRight size={14} />
                        </button>
                      ) : (
                        p.company
                      ),
                    ],
                    ['Title', p.title],
                    ['Bar number', p.barNumber],
                    ['Fiduciary', p.fiduciary ? 'Yes' : ''],
                    ['Referral source', p.referralSource],
                    ['Default commission', p.defaultCommission == null ? '' : p.defaultCommission + '%'],
                  ].filter(([, value]) => !!value) as [string, React.ReactNode][]
                }
              />
              {p.alternateAddresses?.map((a, i) => (
                <p className="pt-note" key={i}>
                  Alternate {i + 1} · {a}
                </p>
              ))}
              {p.notes && <p className="pt-note">{p.notes}</p>}
            </Section>
            {demo && (
              <Section title="Invoice preferences" icon={<ReceiptText />}>
                <p>{delivery(p) || 'No preference set'}</p>
                {!!p.invoiceRecipients?.length && <p className="muted">{p.invoiceRecipients.join(', ')}</p>}
              </Section>
            )}
            {!p.archive && (
              <div className="pt-shortcuts">
                {firm && (
                  <button onClick={() => goto('Contacts')}>
                    <span>
                      <Users size={18} />
                      Firm contacts
                    </span>
                    <b>
                      {members.length} <ChevronRight size={16} />
                    </b>
                  </button>
                )}
                <button onClick={() => goto('Assigned bonds')}>
                  <span>
                    <ShieldCheck size={18} />
                    Assigned bonds
                  </span>
                  <b>
                    {bonds.length} <ChevronRight size={16} />
                  </b>
                </button>
              </div>
            )}
            {active && demo && locked && (
              <p className="muted">Archiving is unavailable while bonds or firm contacts are linked.</p>
            )}
          </>
        )}
        {tab === 'Contacts' && (
          <>
            <Section title="Firm contacts" icon={<Building2 />}>
              {demo && (
                <div className="pt-actions">
                  {['Attorney', 'Paralegal']
                    .filter((r) => canEditParty(data, r))
                    .map((r) => (
                      <button className="btn small" key={r} onClick={() => add(r)}>
                        <Plus size={14} />
                        Add {r.toLowerCase()}
                      </button>
                    ))}
                </div>
              )}
              <label className="field">
                Find a contact
                <input
                  type="search"
                  placeholder="Name, bar number, phone or email"
                  value={search}
                  onChange={(e) => find(e.target.value)}
                  onBlur={() => {
                    if (search)
                      void log('Searched firm contacts', p.id + ' · ' + contacts.length + ' results')
                  }}
                />
              </label>
              {office && (
                <p className="muted">
                  Showing contacts assigned to bonds in {office}. Choose all offices to include unassigned
                  contacts.
                </p>
              )}
              {contacts.map((c) => (
                <button className="bs-list-button" key={c.id} onClick={() => select(c.id)}>
                  <div>
                    <strong>{c.name}</strong>
                    <span>
                      {[c.role, c.barNumber && 'Bar #' + c.barNumber, c.email, c.phone]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  <span className="badge">{index.related.get(c.id)?.length || 0} bonds</span>
                  <ChevronRight size={16} />
                </button>
              ))}
              {!contacts.length && <Empty>No matching contacts.</Empty>}
            </Section>
          </>
        )}
        {tab === 'Assigned bonds' && <PartyAssignments ctx={ctx} bonds={bonds} party={p} close={close} />}
        {tab === 'History' && history && <Activity party={p} />}
      </div>
      {(editable || demo) && (
        <div className="bs-foot pt-footer">
          {demo &&
            editable &&
            (p.archive ? (
              <button className="btn primary" onClick={() => open('restore')}>
                <RotateCcw size={16} />
                Restore party
              </button>
            ) : (
              <button
                className="btn small"
                title={locked ? 'Remove all assignments first' : 'Archive unassigned contact'}
                disabled={locked}
                onClick={() => open('archive')}
              >
                <Archive size={15} />
                Archive
              </button>
            ))}
          {canMerge && (
            <button
              className="btn small"
              disabled={!!office}
              title={office ? 'Choose all offices to review all contacts' : 'Merge this firm into another'}
              onClick={() => open('merge')}
            >
              <Merge size={16} />
              Merge law firm
            </button>
          )}
          {transfer && (
            <button className="btn small" onClick={() => open('transfer')}>
              <ArrowRightLeft size={16} />
              Transfer {p.role.toLowerCase()}
            </button>
          )}
          {demo && !p.archive && (
            <button
              className="btn small"
              onClick={() => {
                void log('Previewed address label', p.id)
                show(true)
              }}
            >
              <Mail size={15} />
              Labels &amp; envelopes
            </button>
          )}
          {active && (
            <button className="btn primary small" onClick={() => edit(p)}>
              <Pencil size={15} />
              Edit party
            </button>
          )}
        </div>
      )}
    </Layer>
  )
}
