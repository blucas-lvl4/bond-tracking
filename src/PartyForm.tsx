import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { ContactRound, Files, Mail, MapPin, Plus, ReceiptText, TriangleAlert, X } from 'lucide-react'
import { tableCodes } from './codeTables'
import { canEditParty } from './common'
import { Close, discard, Layer, Section, useUnsaved } from './RecordUi'
import { roles, type Context, type Party } from './types'
import './party-form.css'

const trimRows = (rows: string[] = []) => rows.map((row) => row.trim()).filter(Boolean)
const normalized = (value?: string) => value?.trim().replace(/\s+/g, ' ').toLowerCase()
const isEntity = (role: string) => role === 'Principal' || role === 'Obligee'
const isLegal = (role: string) => role === 'Attorney' || role === 'Paralegal'

// Preserve a manually chosen display name, including older records with no split name.
function suggestedName(p: Party) {
  if (p.role === 'Law firm') return ''
  return (
    trimRows([p.firstName || '', p.middleName || '', p.lastName || '']).join(' ') ||
    (isLegal(p.role) ? '' : p.company.trim())
  )
}

export function partyLabel(p: Party, alternate?: string) {
  const locality = [p.city?.trim(), p.state?.trim()].filter(Boolean).join(', ')
  const cityLine = [locality, p.zip?.trim()].filter(Boolean).join(' ')
  const company = normalized(p.company) !== normalized(p.name) ? p.company : ''
  const address = alternate?.trim() || trimRows([p.address, p.address2 || '', cityLine]).join('\n')
  return trimRows([p.name, company, address]).join('\n')
}

function ExtraRows({
  kind,
  rows,
  change,
}: {
  kind: 'recipient' | 'alternate address'
  rows: string[]
  change: (rows: string[]) => void
}) {
  const email = kind === 'recipient'
  return (
    <div className="pf-rows bs-wide">
      {rows.map((row, i) => {
        const label = (email ? 'Recipient email ' : 'Alternate address ') + (i + 1)
        const update = (value: string) => change(rows.with(i, value))
        return (
          <div key={i} className="pf-row">
            <label className="field">
              {label}
              {email ? (
                <input
                  type="email"
                  maxLength={250}
                  pattern="[^@\s]+@[^@\s]+\.[^@\s]+"
                  title="Enter an email address with a domain such as example.com"
                  value={row}
                  onChange={(e) => update(e.target.value)}
                />
              ) : (
                <textarea
                  rows={3}
                  maxLength={500}
                  placeholder="Street, city, state and ZIP code"
                  value={row}
                  onChange={(e) => update(e.target.value)}
                />
              )}
            </label>
            <button
              type="button"
              className="icon-btn"
              aria-label={'Remove ' + label.toLowerCase()}
              onClick={() => change(rows.filter((_, j) => i !== j))}
            >
              <X size={16} />
            </button>
          </div>
        )
      })}
      {rows.length < 10 && (
        <button className="bs-link" type="button" onClick={() => change([...rows, ''])}>
          <Plus size={15} /> Add {kind}
        </button>
      )}
    </div>
  )
}

type TextKey =
  | 'firstName'
  | 'middleName'
  | 'lastName'
  | 'company'
  | 'phone'
  | 'email'
  | 'mobile'
  | 'extension'
  | 'fax'
  | 'title'
  | 'branch'
  | 'barNumber'
  | 'referralSource'
  | 'address2'
  | 'city'
  | 'state'
  | 'zip'

export function PartyForm({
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
  const { data, log } = ctx
  const [p, setParty] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [alternate, setAlternate] = useState('')
  const titleList = useId()
  const contact = useRef<HTMLDivElement>(null)
  const mailing = useRef<HTMLDivElement>(null)
  const billing = useRef<HTMLDivElement>(null)
  const dirty = JSON.stringify(p) !== JSON.stringify(initial)
  useUnsaved(dirty)

  const title = initial.id ? 'Edit party' : 'Add party'
  const firm = p.role === 'Law firm'
  const legal = isLegal(p.role)
  const entity = isEntity(p.role)
  const agent = p.role === 'Subagent'
  const allowed = roles.filter((role) => canEditParty(data, role))
  const firms = useMemo(
    () =>
      data.parties
        .filter((f) => f.role === 'Law firm' && f.id !== initial.id)
        .sort((a, b) => a.name.localeCompare(b.name) || (a.branch || '').localeCompare(b.branch || '')),
    [data.parties, initial.id],
  )
  const suggested = suggestedName(p)
  const recipients = trimRows(p.invoiceRecipients)
  const repeatedEmail = new Set(recipients.map(normalized)).size !== recipients.length
  const alternateAddresses = trimRows(p.alternateAddresses)
  const label = partyLabel(p, firm && alternate ? alternateAddresses[Number(alternate)] : undefined)
  const duplicate = useMemo(() => {
    const name = normalized(p.name),
      email = normalized(p.email),
      bar = normalized(p.barNumber)
    return data.parties.find(
      (other) =>
        other.id !== p.id &&
        other.role === p.role &&
        ((name && normalized(other.name) === name) ||
          (email && normalized(other.email) === email) ||
          (p.role === 'Attorney' && bar && normalized(other.barNumber) === bar)),
    )
  }, [data.parties, p.id, p.role, p.name, p.email, p.barNumber])

  function patch(changes: Partial<Party>) {
    const next = { ...p, ...changes }
    if (!('name' in changes) && (!p.name || p.name === suggested) && !firm && next.role !== 'Law firm')
      next.name = suggestedName(next)
    setParty(next)
  }
  function cancel() {
    if (busy || (dirty && !discard())) return
    void log('Cancelled party form', initial.name || initial.role)
    close()
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (busy || repeatedEmail || !p.name.trim() || !dirty || !allowed.includes(p.role)) return
    const record: Party = {
      ...p,
      name: p.name.trim(),
      invoiceRecipients: recipients,
      alternateAddresses: firm ? alternateAddresses : undefined,
      mobile: entity ? p.mobile : undefined,
      fiduciary: entity ? p.fiduciary : undefined,
      extension: p.role === 'Paralegal' ? p.extension : undefined,
      barNumber: p.role === 'Attorney' ? p.barNumber : undefined,
      inactive: agent && !!p.inactive,
      defaultCommission: agent ? p.defaultCommission : undefined,
      referralSource: agent ? p.referralSource : undefined,
    }
    setBusy(true)
    try {
      const id = await ctx.save('party', record, initial.id ? 'Party updated' : 'Party added')
      if (id) onSaved(id, { ...record, id })
    } finally {
      setBusy(false)
    }
  }
  function field(key: TextKey, label: string, limit = 120, type = 'text') {
    return (
      <label className="field" key={key}>
        {label}
        <input
          type={type}
          maxLength={limit}
          value={p[key] || ''}
          list={key === 'title' ? titleList : undefined}
          onChange={(e) => patch({ [key]: e.target.value })}
        />
      </label>
    )
  }
  function generateLabel() {
    if (
      p.labelText?.trim() &&
      p.labelText !== label &&
      !window.confirm('Replace the current label with the selected mailing address?')
    )
      return
    patch({ labelText: label })
    void log('Generated address label', initial.name || p.role)
  }

  return (
    <Layer label={title} close={cancel} drawer>
      <form onSubmit={save} className="bs-form pf-form" autoComplete="off">
        <div className="bs-top">
          <div>
            <h2>{title}</h2>
            <span className="muted">{initial.name || 'Add a contact to the sample directory'}</span>
          </div>
          <Close onClick={cancel} />
        </div>
        <nav className="pf-jump" aria-label="Jump to party section">
          {(
            [
              ['Contact', contact, ContactRound],
              ['Mailing', mailing, Mail],
              ['Invoices', billing, ReceiptText],
            ] as const
          ).map(([text, ref, Icon]) => (
            <button
              type="button"
              key={text}
              className="bs-link"
              onClick={() => {
                ref.current?.focus({ preventScroll: true })
                ref.current?.scrollIntoView({ block: 'start' })
                void log('Viewed party form section', p.role + ' · ' + text)
              }}
            >
              <Icon size={15} />
              {text}
            </button>
          ))}
        </nav>
        <div className="bs-pad" inert={busy}>
          <div ref={contact} className="pf-group" tabIndex={-1}>
            <Section title="Identity" icon={<ContactRound />}>
              <div className="bs-grid">
                <label className="field">
                  Role *
                  <select
                    value={p.role}
                    disabled={lockRole}
                    onChange={(e) => {
                      const role = e.target.value
                      setAlternate('')
                      patch({
                        role,
                        firmId: isLegal(role) ? p.firmId : '',
                        company: role === 'Law firm' || (!isLegal(role) && p.firmId) ? '' : p.company,
                        title: isLegal(role) || role === 'Law firm' ? p.title : '',
                        branch: '',
                        ...(role === 'Law firm' ? { firstName: '', middleName: '', lastName: '' } : {}),
                      })
                    }}
                  >
                    {allowed.map((role) => (
                      <option key={role}>{role}</option>
                    ))}
                  </select>
                </label>
                {agent && (
                  <label className="field">
                    Status
                    <select
                      value={p.inactive ? 'Inactive' : 'Active'}
                      onChange={(e) => patch({ inactive: e.target.value === 'Inactive' })}
                    >
                      <option>Active</option>
                      <option>Inactive</option>
                    </select>
                  </label>
                )}
                {entity && (
                  <div className="bs-flags">
                    <label>
                      <input
                        type="checkbox"
                        checked={!!p.fiduciary}
                        onChange={(e) => patch({ fiduciary: e.target.checked })}
                      />{' '}
                      Fiduciary
                    </label>
                  </div>
                )}
                {(legal || firm) && (
                  <>
                    {field('title', 'Title')}
                    <datalist id={titleList}>
                      {tableCodes(data)
                        .filter((c) => c.kind === 'title' && c.active)
                        .map((c) => (
                          <option key={c.id} value={c.name}>
                            {c.code}
                          </option>
                        ))}
                    </datalist>
                  </>
                )}
                {!firm && (
                  <div className="bs-wide pf-names">
                    {field('firstName', 'First name', 80)}
                    {field('middleName', 'Middle name', 80)}
                    {field('lastName', 'Last name', 80)}
                  </div>
                )}
                {legal && (
                  <label className="field bs-wide">
                    Linked law firm
                    <select
                      value={p.firmId || ''}
                      onChange={(e) =>
                        patch({
                          firmId: e.target.value,
                          company: firms.find((f) => f.id === e.target.value)?.name || '',
                        })
                      }
                    >
                      <option value="">Use company name only</option>
                      {firms.map((f) => (
                        <option value={f.id} key={f.id}>
                          {[f.name, f.branch, f.city].filter(Boolean).join(' · ')}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {(!firm || p.company) &&
                  !p.firmId &&
                  field('company', entity ? 'Company name / trust' : 'Company name', 160)}
                <div className={!firm && p.firmId && p.role !== 'Attorney' ? 'bs-wide' : ''}>
                  <label className="field">
                    {firm ? 'Firm name *' : 'Display name *'}
                    <input
                      required
                      maxLength={firm ? 160 : 250}
                      value={p.name}
                      placeholder={firm ? 'Law firm name' : 'Name shown on bonds'}
                      onChange={(e) => patch({ name: e.target.value })}
                    />
                  </label>
                  {suggested && suggested !== p.name && (
                    <button
                      type="button"
                      className="bs-link pf-suggestion"
                      onClick={() => patch({ name: suggested })}
                    >
                      Use {suggested}
                    </button>
                  )}
                </div>
                {firm && field('branch', 'Branch')}
                {p.role === 'Attorney' && field('barNumber', 'Bar number', 40)}
                {agent && (
                  <>
                    {field('referralSource', 'Referral source', 160)}
                    <label className="field">
                      Default commission (%)
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.01"
                        value={p.defaultCommission ?? ''}
                        onChange={(e) =>
                          patch({ defaultCommission: e.target.value === '' ? null : Number(e.target.value) })
                        }
                      />
                    </label>
                  </>
                )}
              </div>
              {duplicate && (
                <div className="pf-alert" role="status">
                  <TriangleAlert size={17} />
                  <div>
                    <strong>Possible duplicate</strong>
                    <p>
                      {[duplicate.name, duplicate.branch, duplicate.company, duplicate.email]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                </div>
              )}
              {initial.id && lockRole && <p className="muted">Changes apply to all linked records.</p>}
              {initial.id && initial.role === 'Law firm' && initial.name !== p.name && (
                <p className="muted">Reassign linked contacts before renaming a firm.</p>
              )}
            </Section>
            <Section title="Contact details" icon={<Mail />}>
              <div className="bs-grid">
                {field('email', 'Email address', 250, 'email')}
                {field('phone', 'Phone number', 40, 'tel')}
                {entity && field('mobile', 'Mobile', 40, 'tel')}
                {p.role === 'Paralegal' && field('extension', 'Extension', 12, 'tel')}
                {field('fax', 'Fax', 120, 'tel')}
                <label className="field bs-wide">
                  Notes
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={p.notes || ''}
                    onChange={(e) => patch({ notes: e.target.value })}
                  />
                </label>
              </div>
            </Section>
          </div>
          <div ref={mailing} className="pf-group" tabIndex={-1}>
            <Section title="Mailing address" icon={<MapPin />}>
              <div className="bs-grid">
                <label className="field bs-wide">
                  Address line 1
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={p.address}
                    onChange={(e) => patch({ address: e.target.value })}
                  />
                </label>
                {field('address2', 'Address line 2', 250)}
                {field('city', 'City')}
                {field('state', 'State')}
                {field('zip', 'ZIP code')}
                {firm && (
                  <ExtraRows
                    kind="alternate address"
                    rows={p.alternateAddresses || []}
                    change={(rows) => {
                      setAlternate('')
                      patch({ alternateAddresses: rows })
                    }}
                  />
                )}
              </div>
            </Section>
            <Section title="Address label" icon={<Files />}>
              {firm && !!alternateAddresses.length && (
                <label className="field">
                  Mailing address for label
                  <select value={alternate} onChange={(e) => setAlternate(e.target.value)}>
                    <option value="">Primary address</option>
                    {alternateAddresses.map((address, i) => (
                      <option key={i} value={i}>
                        Alternate {i + 1} · {address.split('\n')[0]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="field">
                Label text
                <textarea
                  rows={4}
                  maxLength={1000}
                  value={p.labelText || ''}
                  placeholder={label || 'Recipient and delivery address'}
                  onChange={(e) => patch({ labelText: e.target.value })}
                />
              </label>
              <div className="pf-actions">
                <button
                  type="button"
                  className="btn small"
                  disabled={!label || label.length > 1000 || label === p.labelText}
                  onClick={generateLabel}
                >
                  Generate label text
                </button>
                <small>
                  {label.length > 1000
                    ? 'Shorten the label to 1,000 characters.'
                    : 'Leave blank to use the primary address automatically.'}
                </small>
              </div>
            </Section>
          </div>
          <div ref={billing} className="pf-group" tabIndex={-1}>
            <Section title="Invoice preferences" icon={<ReceiptText />}>
              <div className="bs-grid">
                <label className="field">
                  Frequency
                  <select
                    value={p.invoiceFrequency || ''}
                    onChange={(e) => patch({ invoiceFrequency: e.target.value as Party['invoiceFrequency'] })}
                  >
                    <option value="">No preference</option>
                    <option>Daily</option>
                    <option value="Bi-Monthly">Bi-monthly (1st and 15th)</option>
                    <option>Monthly</option>
                  </select>
                </label>
                <div className="field">
                  Send via
                  <div className="bs-flags" role="group" aria-label="Send via">
                    <label>
                      <input
                        type="checkbox"
                        checked={!!p.invoiceEmail}
                        onChange={(e) => patch({ invoiceEmail: e.target.checked })}
                      />{' '}
                      Email
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={!!p.invoiceMail}
                        onChange={(e) => patch({ invoiceMail: e.target.checked })}
                      />{' '}
                      Mail
                    </label>
                  </div>
                </div>
                <ExtraRows
                  kind="recipient"
                  rows={p.invoiceRecipients || []}
                  change={(rows) => patch({ invoiceRecipients: rows })}
                />
                {repeatedEmail && (
                  <p className="bs-wide bs-error" role="alert">
                    Enter each recipient only once.
                  </p>
                )}
                <small className="bs-wide">
                  Invoice previews use these recipients. The demo never sends or schedules email.
                </small>
              </div>
            </Section>
          </div>
        </div>
        <div className="bs-foot">
          {repeatedEmail && <small className="bs-error">Remove duplicate invoice recipients.</small>}
          <button type="button" className="btn" onClick={cancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn primary"
            disabled={busy || !dirty || !p.name.trim() || repeatedEmail || !allowed.includes(p.role)}
          >
            {busy ? 'Saving…' : 'Save party'}
          </button>
        </div>
      </form>
    </Layer>
  )
}
