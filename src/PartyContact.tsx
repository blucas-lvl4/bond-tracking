import { useId, useState, type FormEvent } from 'react'
import { Mail, MapPin, Phone } from 'lucide-react'
import { canEditParty, initials } from './common'
import { roles, type Party, type Context } from './types'
import { Layer, Close, Choices, discard, useUnsaved } from './RecordUi'
import { PartyForm } from './PartyForm'

export const emptyParty = (role = 'Principal'): Party => ({
  name: '',
  id: '',
  role,
  company: '',
  phone: '',
  email: '',
  address: '',
})
export function PartyCard({ party }: { party: Party }) {
  return (
    <div className="bs-card">
      <div className="bs-monogram" aria-hidden="true">
        {initials(party.name)}
      </div>
      <div>
        <h3>{party.name}</h3>
        <div className="muted">
          {[
            party.role,
            party.title,
            party.company !== party.name ? party.company : '',
            party.branch,
            party.inactive ? 'Inactive' : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>
    </div>
  )
}
export function PartyContact({ party, demo, bondId }: { party: Party; demo: boolean; bondId?: string }) {
  return (
    <div className="bs-contact">
      {party.phone && (
        <span>
          <Phone />
          {party.phone}
          {party.extension && ' ext. ' + party.extension}
          {demo && (
            <button
              type="button"
              className="bs-link"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('sample-dial', { detail: { partyId: party.id, bondId } }),
                )
              }
            >
              Simulate call
            </button>
          )}
        </span>
      )}
      {party.mobile && (
        <span>
          <Phone />
          Mobile · {party.mobile}
          {demo && (
            <button
              type="button"
              className="bs-link"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('sample-dial', { detail: { partyId: party.id, bondId, mobile: true } }),
                )
              }
            >
              Simulate mobile call
            </button>
          )}
        </span>
      )}
      {party.email && (
        <span>
          <Mail />
          {party.email}
        </span>
      )}
      {party.fax && <span>Fax · {party.fax}</span>}
      {(party.address || party.address2 || party.city || party.state || party.zip) && (
        <span>
          <MapPin />
          {[party.address, party.address2, party.city, party.state, party.zip].filter(Boolean).join(', ')}
        </span>
      )}
    </div>
  )
}
export function PartyEditor(props: Parameters<typeof BasicPartyEditor>[0]) {
  return props.ctx.data.demo && !props.ctx.data.staging ? (
    <PartyForm {...props} />
  ) : (
    <BasicPartyEditor {...props} />
  )
}
function BasicPartyEditor({
  ctx,
  initial,
  lockRole,
  onSaved,
  close,
}: {
  ctx: Context
  initial: Party
  lockRole: boolean
  onSaved: (id: string, party?: Party) => void
  close: () => void
}) {
  const [party, setParty] = useState(initial)
  const firmList = useId()
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(party) !== JSON.stringify(initial)
  useUnsaved(dirty)
  const cancel = () => {
    if (!busy && (!dirty || discard())) close()
  }
  const title = initial.id ? 'Edit party' : 'Add party'
  async function save(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const id = await ctx.save('party', party, initial.id ? 'Party updated' : 'Party added')
      if (id) onSaved(id)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Layer label={title} close={cancel}>
      <form onSubmit={save} className="bs-form">
        <div className="bs-top">
          <h2>{title}</h2>
          <Close onClick={cancel} />
        </div>
        <div className="bs-pad">
          <div className="bs-grid">
            <label className="field bs-wide">
              Name *
              <input
                value={party.name}
                required
                maxLength={160}
                onChange={(e) => setParty({ ...party, name: e.target.value })}
                placeholder="Person or business name"
              />
            </label>
            <label className="field">
              Role *
              <select
                value={party.role}
                disabled={lockRole}
                onChange={(e) =>
                  setParty({
                    ...party,
                    role: e.target.value,
                    firmId: '',
                    inactive: false,
                    title: '',
                    branch: '',
                  })
                }
              >
                <Choices values={roles.filter((r) => canEditParty(ctx.data, r))} />
              </select>
            </label>
            <label className="field">
              Company or law firm
              <input
                list={firmList}
                disabled={!!party.firmId}
                value={party.company}
                maxLength={160}
                onChange={(e) => setParty({ ...party, company: e.target.value })}
              />
              <datalist id={firmList}>
                {ctx.data.parties
                  .filter((p) => p.role === 'Law firm' && p.id !== party.id)
                  .map((p) => (
                    <option key={p.id} value={p.name} />
                  ))}
              </datalist>
            </label>
            <label className="field">
              Phone
              <input
                value={party.phone}
                type="tel"
                maxLength={40}
                onChange={(e) => setParty({ ...party, phone: e.target.value })}
              />
            </label>
            <label className="field">
              Email
              <input
                value={party.email}
                type="email"
                maxLength={250}
                onChange={(e) => setParty({ ...party, email: e.target.value })}
              />
            </label>
            <label className="field bs-wide">
              Address
              <textarea
                rows={2}
                value={party.address}
                maxLength={500}
                onChange={(e) => setParty({ ...party, address: e.target.value })}
              />
            </label>
          </div>
          {initial.id && lockRole && (
            <p className="muted">This contact is linked to bonds. Changes apply to all linked records.</p>
          )}
        </div>
        <div className="bs-foot">
          <button type="button" className="btn" onClick={cancel}>
            Cancel
          </button>
          <button type="submit" disabled={busy || !dirty || !party.name.trim()} className="btn primary">
            {busy ? 'Saving…' : 'Save party'}
          </button>
        </div>
      </form>
    </Layer>
  )
}
