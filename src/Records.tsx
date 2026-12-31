import { matchesContact } from './partyDirectory'
import { DeskDialog } from './DeskTools'
import { billingDestination } from './bondResults'
import { invoicePartyId } from './invoiceDefaults.mjs'
import { findBondType, sameName, kindFields } from './maintenanceData'
import { canEditParty } from './common'
import { bondStatuses } from './codeTables'
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Archive,
  Calculator,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Clock3,
  Copy,
  DollarSign,
  Download,
  FileText,
  History,
  Mail,
  NotebookPen,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  Printer,
  RefreshCw,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react'
import {
  classes,
  type Audit,
  type Bond,
  type Context,
  type Legacy,
  type Note,
  type Party,
  type Reference,
} from './types'
import { Choices, Layer, Close, Section, Details, Empty, discard, useUnsaved } from './RecordUi'
import { PartyEditor, PartyCard, PartyContact, emptyParty } from './PartyContact'
import { SuretyEstimate } from './SuretyEstimate.tsx'
import { CollectionFields } from './RecordFields'
import type { DirectoryResults } from './Directory'
import { accessHeaders, accountStatusFor, can, hasValue, mailTargets, officeNames } from './common'
import { PrintPackage } from './PrintPackage'
import { BondLedger } from './BondLedger'
import { NoteBrowser, NoteRevisions } from './BondNotes'
import { effectiveTerm, termTimeline } from './termHistory'
import { SampleFiles } from './SampleFiles'
import { downloadDocument, StaffScans, useStaffUploads } from './StaffScans'
import { SampleTransaction } from './SampleTransaction'
import { sampleDocumentCount } from './sampleDocuments'
import { DraftForm, Modal } from './Finance'
import { ArchiveReview } from './BondArchive'
import { ReportEmail } from './ReportActions'
import { EWheel } from './EWheel'
import { premiumInvoices, wheelCodes } from './wheelRules'

const links = [
  ['principal', 'Principal'],
  ['obligee', 'Obligee'],
  ['attorney', 'Attorney'],
  ['paralegal', 'Paralegal'],
  ['subagent', 'Subagent'],
] as const
type LinkField = (typeof links)[number][0]
const flags = ['Qualified', 'Collateral', 'JC', 'In claim', 'Up front', 'No invoice', 'No credit', 'NNP']
const recipients = ['Principal', 'Attorney', 'Obligee', 'Subagent']
const tags = ['Cash receipt', 'eWheel']
const tabs = ['Overview', 'Parties', 'Ledger', 'Notes', 'Files', 'Source', 'History'] as const
type Tab = (typeof tabs)[number]
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const money = (value: number) => usd.format(value)
const date = (s: string) =>
  s
    ? new Date(s + 'T12:00:00').toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '—'
const stamp = (s: string) =>
  new Date(s).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
function today() {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
function addYears(s: string, years: number) {
  const d = new Date((s || today()) + 'T12:00:00Z')
  const month = d.getUTCMonth()
  d.setUTCFullYear(d.getUTCFullYear() + years)
  if (month !== d.getUTCMonth()) d.setUTCDate(0)
  return d.toISOString().slice(0, 10)
}
function newBondOffice(ctx: Context, preferred = ctx.office) {
  const active = officeNames(ctx.data, true)
  const home = ctx.data.access?.homeOffice
  return active.includes(preferred) ? preferred : home && active.includes(home) ? home : active[0] || ''
}
const emptyBond = (office: string): Bond => ({
  id: '',
  number: '',
  caseNumber: '',
  status: 'Unissued',
  category: classes[0],
  type: '',
  office,
  surety: '',
  court: '',
  agent: '',
  underwriter: '',
  amount: 0,
  premium: 0,
  issued: '',
  effective: '',
  anniversary: '',
  exonerated: '',
  closed: '',
  specialNotice: '',
  principal: '',
  obligee: '',
  attorney: '',
  paralegal: '',
  subagent: '',
  flags: [],
  mailTo: 'Principal',
  description: '',
  dayFile: '',
  suretyPercent: 0,
  updatedAt: '',
})
const nameOf = (b: Bond) =>
  b.number ||
  (b.caseNumber ? 'Case ' + b.caseNumber : b.legacy ? 'Source ' + b.legacy.legacyId : 'Unassigned')
const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase()
const byName = (a: Party, b: Party) => a.name.localeCompare(b.name)
function PartyPicker({
  id,
  parties,
  role,
  value,
  onChange,
}: {
  id: string
  parties: Party[]
  role: string
  value: string
  onChange: (id: string) => void
}) {
  const [query, setQuery] = useState<string | null>(null)
  const [index, setIndex] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const selected = parties.find((p) => p.id === value)
  const term = query?.trim().toLowerCase() || ''
  const matches = parties.filter(
    (p) => p.role === role && (!p.inactive || value === p.id) && matchesContact(p, term),
  )
  const options = matches.slice(0, 50)
  const active = query !== null
  const choose = (id: string) => {
    onChange(id)
    setQuery(null)
    input.current?.blur()
  }
  function move(delta: number) {
    const next = Math.max(0, Math.min(index + delta, options.length - 1))
    setIndex(next)
    document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <div className="bs-picker">
      <input
        ref={input}
        id={id}
        role="combobox"
        required={role === 'Principal'}
        aria-expanded={active}
        aria-controls={id + '-list'}
        aria-autocomplete="list"
        autoComplete="off"
        aria-activedescendant={active && options[index] ? id + '-' + index : undefined}
        value={query ?? selected?.name ?? ''}
        placeholder={'Find ' + role.toLowerCase()}
        onFocus={() => {
          setQuery('')
          setIndex(0)
        }}
        onBlur={() => setQuery(null)}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
        }}
        onKeyDown={(e) => {
          if (!active) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            input.current?.blur()
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            move(e.key === 'ArrowDown' ? 1 : -1)
          }
          if (e.key === 'Enter') {
            e.preventDefault()
            if (options[index]) choose(options[index].id)
          }
        }}
      />
      {selected && !active && (
        <button type="button" className="icon-btn" aria-label={'Clear ' + role} onClick={() => choose('')}>
          <X size={14} />
        </button>
      )}
      {active && (
        <div id={id + '-list'} role="listbox" aria-label={role + ' matches'} className="bs-results">
          {options.map((p, i) => (
            <div
              role="option"
              key={p.id}
              id={id + '-' + i}
              aria-selected={i === index}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(p.id)}
            >
              <strong>{p.name}</strong>
              <small>
                {[p.company !== p.name ? p.company : '', p.email || p.phone || p.mobile || p.address]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </div>
          ))}
          {!matches.length && <p>No matches. Use + to add a contact.</p>}
          {matches.length > options.length && <p>Showing 50 of {matches.length}. Type to narrow the list.</p>}
        </div>
      )}
    </div>
  )
}
function BondTypeSummary({ reference: r }: { reference: Reference }) {
  return (
    <p className="se-type">
      {[
        r.principalLabel && 'Principal label · ' + r.principalLabel,
        r.autoRenew === undefined
          ? ''
          : r.autoRenew
            ? 'Auto-renew preference on'
            : 'Auto-renew preference off',
        'Lead time · ' + r.lead + (r.lead === 1 ? ' day' : ' days'),
        r.minEarnedPremium != null ? 'Minimum earned premium ' + money(r.minEarnedPremium) : '',
        r.inactive ? 'Inactive type retained on this bond' : '',
      ]
        .filter(Boolean)
        .join(' · ')}
      {r.autoRenew && <small> Renewals still require confirmation.</small>}
    </p>
  )
}
function BondEditor({
  ctx,
  initial,
  duplicate,
  close,
  onSaved,
}: {
  ctx: Context
  initial: Bond
  duplicate: boolean
  close: () => void
  onSaved: (id: string) => void
}) {
  const [b, setBond] = useState(initial)
  const duplicateNumber =
    ctx.data.demo &&
    !ctx.data.staging &&
    b.number.trim() &&
    [...ctx.data.bonds, ...(ctx.data.archivedBonds || [])].some(
      (other) => other.id !== b.id && other.number.trim().toUpperCase() === b.number.trim().toUpperCase(),
    )
  const [cycle, nextCycle] = useState(0)
  const [base, resetBase] = useState(initial)
  const [filled, setFilled] = useState(false)
  const [estimateRevision, refreshAmounts] = useState(0)
  const [newContact, setNewContact] = useState<LinkField | null>(null)
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(b) !== JSON.stringify(base)
  const refs = ctx.data.references
  const demo = ctx.data.demo && !ctx.data.staging
  const inactiveType =
    demo && refs.find((r) => r.kind === 'Bond type' && r.inactive && sameName(r.name, b.type))
  const blockedType = !!inactiveType && !(base.id && base.type === b.type && base.category === b.category)
  const currentSurety =
    demo &&
    can(ctx.data, 'bonds.share') &&
    refs.find((r) => r.kind === 'Surety' && !r.inactive && sameName(r.name, b.surety))

  const activeOffices = officeNames(ctx.data, true)
  const canIssue = can(ctx.data, 'bonds.issue')
  const id = useId()
  useUnsaved(dirty)
  const cancel = () => {
    if (!busy && (!dirty || discard())) {
      void ctx.log('Cancelled bond form', nameOf(base), base.id)
      close()
    }
  }
  const title = cycle ? 'New bond' : duplicate ? 'Duplicate bond' : b.id ? 'Edit bond' : 'New bond'
  const starter =
    ctx.data.demo &&
    !ctx.data.staging &&
    !b.id &&
    (!duplicate || cycle > 0) &&
    ctx.data.bonds.find(
      (row) =>
        /^b-\d+$/.test(row.id) &&
        row.status === 'Open' &&
        !row.legacy &&
        (!base.office || row.office === base.office) &&
        row.category === base.category &&
        !refs.some((r) => r.inactive && sameName(r.name, row[kindFields[r.kind]])) &&
        row.amount > 0 &&
        row.premium > 0,
    )
  function fillSample() {
    if (!starter || dirty || busy) return
    const codes = new Set(
      ctx.data.bonds
        .flatMap((row) => [row.number, row.caseNumber, row.dayFile])
        .concat((ctx.data.archivedBonds || []).flatMap((row) => [row.number, row.caseNumber]))
        .map((code) => code.toUpperCase()),
    )
    let n = 1001
    while (['DEMO-', 'CASE-', 'FILE-'].some((prefix) => codes.has(prefix + n))) n++
    const {
      office,
      type,
      category,
      surety,
      court,
      agent,
      underwriter,
      principal,
      attorney,
      obligee,
      paralegal,
      amount,
      premium,
      suretyPercent,
    } = starter
    const effective = today()
    const years = findBondType(refs, starter)?.term || 1
    setBond({
      ...base,
      office,
      type,
      category,
      surety,
      court,
      agent,
      underwriter,
      principal,
      attorney,
      obligee,
      paralegal,
      amount,
      premium,
      suretyPercent,
      number: 'DEMO-' + n,
      caseNumber: 'CASE-' + n,
      dayFile: 'FILE-' + n,
      effective,
      anniversary: addYears(effective, years),
      description: type + ' bond premium',
    })
    setFilled(true)
    void ctx.log('Filled sample bond details', 'New bond')
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    if (busy || duplicateNumber || blockedType) return
    setBusy(true)
    try {
      const { legacy: _source, ...fields } = b
      const result = await ctx.save('bond', fields, b.id ? 'Bond updated' : 'Bond created')
      if (result) {
        if ((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'another') {
          void ctx.log('Saved and started another bond', nameOf(b), result)
          const blank = emptyBond(newBondOffice(ctx, b.office))
          resetBase(blank)
          setBond(blank)
          setFilled(false)
          refreshAmounts(0)
          nextCycle((n) => n + 1)
        } else onSaved(result)
      }
    } finally {
      setBusy(false)
    }
  }
  const parties = useMemo(() => [...ctx.data.parties].sort(byName), [ctx.data.parties])
  function assignParty(field: LinkField, value: string, created?: Party) {
    const next = { ...b, [field]: value }
    if (field === 'subagent' && b.subagent !== value && ctx.data.demo && !ctx.data.staging) {
      const agent = created ?? parties.find((p) => p.id === value)
      next.subagentCommission =
        value === base.subagent ? base.subagentCommission : (agent?.defaultCommission ?? undefined)
    }
    setBond(next)
  }
  const types = refs.filter(
    (r) =>
      r.kind === 'Bond type' &&
      r.category === b.category &&
      (!r.inactive || !demo || (base.id && sameName(r.name, base.type) && r.category === base.category)),
  )
  const selectedType = findBondType(types, b)
  const term = selectedType?.term
  const statusOptions = bondStatuses(ctx.data, base.status).filter(
    (s) => s !== 'Open' || base.status === 'Open' || (base.status !== 'Unissued' && canIssue),
  )
  const dates = [
    ['effective', 'Hearing / effective'],
    ['anniversary', 'Anniversary'],
    ['issued', 'Issued'],
    ['specialNotice', 'Special notice'],
    ['exonerated', 'Exoneration'],
    ['closed', 'Closed in system'],
  ] as const
  return (
    <Layer label={title} close={cancel} drawer>
      <form className="bs-form" onSubmit={save}>
        <div className="bs-top">
          <div>
            <h2>{title}</h2>
            <div className="muted">{base.id ? nameOf(base) + ' · ' : ''}* Required fields</div>
          </div>
          <Close onClick={cancel} />
        </div>
        <div className="bs-pad" key={cycle}>
          {starter && (
            <div className="bs-info demo-starter">
              <span>
                {filled
                  ? canIssue
                    ? 'Review the details, then create the bond to try issuing it.'
                    : 'Review the details, then create the bond.'
                  : 'Use fictional details and files only. Changes are saved in this demo.'}
              </span>
              {!dirty && (
                <button className="btn small" type="button" onClick={fillSample} disabled={busy}>
                  Fill sample details
                </button>
              )}
            </div>
          )}
          {duplicate && !cycle && (
            <div className="bs-info">
              The copy starts with blank numbers and dates. Notes, files and ledger entries stay with the
              original bond.
            </div>
          )}
          <Section title="Bond information" icon={<ShieldCheck />}>
            <div className="bs-grid">
              <label className="field">
                Bond number{b.status !== 'Unissued' ? ' *' : ''}
                <input
                  value={b.number}
                  required={b.status !== 'Unissued'}
                  maxLength={80}
                  onChange={(e) => setBond({ ...b, number: e.target.value })}
                  placeholder="Assign before issue"
                  aria-invalid={!!duplicateNumber}
                />
                {duplicateNumber && (
                  <small className="bp-duplicate" role="alert">
                    That number is already assigned or reserved by an archived bond.
                  </small>
                )}
              </label>
              <label className="field">
                Case number *
                <input
                  value={b.caseNumber}
                  required
                  maxLength={100}
                  onChange={(e) => setBond({ ...b, caseNumber: e.target.value })}
                />
              </label>
              <label className="field">
                Office *
                <select
                  value={b.office}
                  disabled={!!b.id && !can(ctx.data, 'bonds.move')}
                  required
                  onChange={(e) => setBond({ ...b, office: e.target.value })}
                >
                  <Choices values={activeOffices} current={base.id ? base.office : undefined} />
                </select>
              </label>
              <label className="field">
                Status *
                <select value={b.status} required onChange={(e) => setBond({ ...b, status: e.target.value })}>
                  <Choices values={statusOptions} />
                </select>
              </label>
              <label className="field">
                Bond class *
                <select
                  value={b.category}
                  required
                  onChange={(e) => setBond({ ...b, category: e.target.value, type: '' })}
                >
                  {b.legacy && !b.category && <option value="">Choose a class</option>}
                  <Choices values={classes} current={b.category} />
                </select>
              </label>
              <label className="field">
                Bond type *
                <input
                  required
                  list={id + 'type'}
                  placeholder="Select or enter type"
                  value={b.type}
                  maxLength={200}
                  onChange={(e) => setBond({ ...b, type: e.target.value })}
                />
                <datalist id={id + 'type'}>
                  {types.map((t) => (
                    <option key={t.id} value={t.name}>
                      {t.term ? t.term + ' yr' : 'Single term'}
                    </option>
                  ))}
                </datalist>
                {blockedType && <small className="bs-error">Choose an active bond type.</small>}
              </label>
              {(
                [
                  ['surety', 'Surety'],
                  ['court', 'Court'],
                ] as const
              ).map(([field, kind]) => (
                <label className="field" key={field}>
                  {kind}
                  <input
                    list={id + field}
                    readOnly={field === 'surety' && !!b.id && !can(ctx.data, 'bonds.share')}
                    value={b[field]}
                    maxLength={200}
                    onChange={(e) => setBond({ ...b, [field]: e.target.value })}
                  />
                  <datalist id={id + field}>
                    {refs
                      .filter((r) => r.kind === kind && !r.inactive)
                      .map((r) => (
                        <option key={r.id} value={r.name} />
                      ))}
                  </datalist>
                </label>
              ))}
              <label className="field">
                Agent
                <input
                  value={b.agent}
                  list={id + '-agents'}
                  maxLength={120}
                  onChange={(e) => setBond({ ...b, agent: e.target.value })}
                />
              </label>
              <label className="field">
                Underwriter
                <input
                  value={b.underwriter}
                  list={id + '-underwriters'}
                  readOnly={!!b.id && !can(ctx.data, 'bonds.writer')}
                  maxLength={120}
                  onChange={(e) => setBond({ ...b, underwriter: e.target.value })}
                />
              </label>
            </div>
            {demo && selectedType && <BondTypeSummary reference={selectedType} />}
            <datalist id={id + '-agents'}>
              {ctx.data.staffNames?.map((p) => (
                <option key={p.code} value={p.name}>
                  {p.code}
                </option>
              ))}
            </datalist>
            <datalist id={id + '-underwriters'}>
              {ctx.data.staffNames
                ?.filter((p) => p.underwriter)
                .map((p) => (
                  <option key={p.code} value={p.name}>
                    {p.code}
                  </option>
                ))}
            </datalist>
            <div className="bs-flags">
              {[...new Set([...flags, ...b.flags])].map((f) => (
                <label key={f}>
                  <input
                    type="checkbox"
                    checked={b.flags.includes(f)}
                    onChange={(e) =>
                      setBond({
                        ...b,
                        flags: e.target.checked ? [...b.flags, f] : b.flags.filter((x) => x !== f),
                        ...(f === 'No credit' && e.target.checked && { creditScore: '' }),
                      })
                    }
                  />{' '}
                  {f === 'NNP' ? 'NNP · Notice of non-payment' : f}
                </label>
              ))}
            </div>
            {ctx.data.demo && !ctx.data.staging && (
              <details className="bp-more" open={!!base.additionalInfo}>
                <summary className="bs-link">Additional bond information</summary>
                <label className="field">
                  Processing instructions
                  <textarea
                    rows={3}
                    value={b.additionalInfo || ''}
                    maxLength={2000}
                    placeholder="Filing requirements, delivery instructions or other sample details"
                    onChange={(e) => setBond({ ...b, additionalInfo: e.target.value })}
                  />
                </label>
              </details>
            )}
          </Section>
          <Section title="Bond parties" icon={<Users />}>
            <div className="bs-grid">
              {links.map(([field, role]) => (
                <div key={field} className="field">
                  <label htmlFor={id + field}>
                    {role}
                    {field === 'principal' ? ' *' : ''}
                  </label>
                  <div className="bs-inline">
                    <PartyPicker
                      id={id + field}
                      parties={parties}
                      role={role}
                      value={b[field]}
                      onChange={(value) => assignParty(field, value)}
                    />
                    {canEditParty(ctx.data, role) && (
                      <button
                        type="button"
                        className="btn"
                        title={'Add ' + role.toLowerCase()}
                        aria-label={'Add ' + role.toLowerCase()}
                        onClick={() => {
                          setNewContact(field)
                          void ctx.log('Started party', role, b.id)
                        }}
                      >
                        <Plus size={16} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <label className="field">
                Mail invoices to
                <select value={b.mailTo} onChange={(e) => setBond({ ...b, mailTo: e.target.value })}>
                  {b.legacy && <option value="">Unknown</option>}
                  <Choices
                    values={ctx.data.demo && !ctx.data.staging ? mailTargets : recipients}
                    current={b.mailTo}
                  />
                </select>
              </label>
              {ctx.data.demo && !ctx.data.staging && b.subagent && (
                <label className="field">
                  Subagent commission (%)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    key={b.subagent}
                    defaultValue={b.subagentCommission ?? ''}
                    placeholder="No rate set"
                    onChange={(e) =>
                      setBond({
                        ...b,
                        subagentCommission: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                  />
                  <small>Applies to this bond only.</small>
                </label>
              )}
              {ctx.data.demo && b.mailTo === 'Other' && (
                <label className="field bs-wide">
                  Other invoice recipient
                  <input
                    required
                    maxLength={250}
                    value={b.otherRecipient || ''}
                    onChange={(e) => setBond({ ...b, otherRecipient: e.target.value })}
                  />
                </label>
              )}
            </div>
          </Section>
          <Section title="Financial information" icon={<DollarSign />}>
            <div className="bs-grid">
              {(
                [
                  ['amount', 'Bond amount ($)'],
                  ['premium', 'Premium ($)'],
                  ['suretyPercent', 'Surety (%)'],
                ] as const
              ).map(([field, label]) => (
                <label
                  key={field + String(filled) + (field === 'amount' ? '' : estimateRevision)}
                  className="field"
                >
                  {label}
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max={field === 'suretyPercent' ? 100 : undefined}
                    readOnly={field === 'suretyPercent' && !!b.id && !can(ctx.data, 'bonds.share')}
                    step="0.01"
                    defaultValue={
                      b[field] ||
                      ((b.legacy && hasValue(b, field)) || (estimateRevision > 0 && field !== 'amount')
                        ? 0
                        : '')
                    }
                    placeholder={hasValue(b, field) ? '0.00' : 'Unknown'}
                    onChange={(e) => setBond({ ...b, [field]: Number(e.target.value) })}
                  />
                </label>
              ))}
              <label className="field">
                Day file
                <input
                  value={b.dayFile}
                  maxLength={100}
                  onChange={(e) => setBond({ ...b, dayFile: e.target.value })}
                />
              </label>
              <label className="field bs-wide">
                Invoice description
                <textarea
                  rows={2}
                  value={b.description}
                  maxLength={1000}
                  onChange={(e) => setBond({ ...b, description: e.target.value })}
                />
              </label>
              {ctx.data.demo && !ctx.data.staging && (
                <CollectionFields key={estimateRevision} b={b} data={ctx.data} change={setBond} />
              )}
            </div>
            {currentSurety && !blockedType && (
              <details
                className="se-review"
                key={currentSurety.id}
                onToggle={(e) => {
                  if (e.currentTarget.open) void ctx.log('Opened surety estimate', currentSurety.id, b.id)
                }}
              >
                <summary className="bs-link">Preview surety estimate</summary>
                <SuretyEstimate
                  ctx={ctx}
                  surety={currentSurety}
                  bond={b}
                  apply={(next) => {
                    setBond(next)
                    refreshAmounts((n) => n + 1)
                  }}
                />
              </details>
            )}
          </Section>
          <Section title="Important dates" icon={<CalendarDays />}>
            <div className="bs-grid">
              {dates.map(([field, label]) => (
                <label className="field" key={field}>
                  {label}
                  <input
                    type="date"
                    value={b[field]}
                    onChange={(e) => setBond({ ...b, [field]: e.target.value })}
                  />
                </label>
              ))}
              {ctx.data.demo && !ctx.data.staging && (
                <>
                  <label className="field">
                    Additional date description
                    <input
                      maxLength={150}
                      required={!!b.additionalDate}
                      value={b.additionalLabel || ''}
                      onChange={(e) => setBond({ ...b, additionalLabel: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    Additional date
                    <input
                      type="date"
                      required={!!b.additionalLabel}
                      value={b.additionalDate || ''}
                      onChange={(e) => setBond({ ...b, additionalDate: e.target.value })}
                    />
                  </label>
                </>
              )}
            </div>
            {!!term && !!b.effective && (
              <button
                className="bs-link"
                type="button"
                onClick={() => setBond({ ...b, anniversary: addYears(b.effective, term * (b.terms || 1)) })}
              >
                Use {term * (b.terms || 1)}-year anniversary ·{' '}
                {date(addYears(b.effective, term * (b.terms || 1)))}
              </button>
            )}
          </Section>
        </div>
        <div className="bs-foot">
          {b.status === 'Unissued' && (!ctx.data.demo || ctx.data.staging) && (
            <small>Issue from the saved record.</small>
          )}
          <button type="button" className="btn" onClick={cancel}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy || !!duplicateNumber || blockedType || (!dirty && !!b.id)}
            type="submit"
          >
            {busy ? 'Saving…' : b.id ? 'Save changes' : 'Create bond'}
          </button>
          {ctx.data.demo && !ctx.data.staging && activeOffices.length > 0 && (
            <button
              type="submit"
              value="another"
              disabled={busy || !!duplicateNumber || blockedType || !dirty}
              className="btn"
            >
              Save &amp; new
            </button>
          )}
        </div>
      </form>
      {newContact && canEditParty(ctx.data, links.find(([field]) => field === newContact)![1]) && (
        <PartyEditor
          initial={emptyParty(links.find(([field]) => field === newContact)![1])}
          ctx={ctx}
          lockRole
          close={() => setNewContact(null)}
          onSaved={(partyId, party) => {
            assignParty(newContact, partyId, party)
            setNewContact(null)
          }}
        />
      )}
    </Layer>
  )
}
function Lifecycle({
  ctx,
  b,
  close,
  saved,
}: {
  ctx: Context
  b: Bond
  close: () => void
  saved: () => void
}) {
  const renew = b.status === 'Open'
  const noInvoice = b.flags.includes('No invoice')
  const selectedType = findBondType(ctx.data.references, b)
  const term = selectedType?.term || 1
  const title = renew ? 'Renew bond' : 'Issue bond'
  const [busy, setBusy] = useState(false)
  const start = renew ? addYears(b.anniversary || today(), term * (b.terms || 1)) : today()
  const [when, setWhen] = useState(start)
  const [premium, setPremium] = useState(b.premium)
  const dirty = when !== start || premium !== b.premium
  useUnsaved(dirty)
  const cancel = () => {
    if (!busy && (!dirty || discard())) close()
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const { id, updatedAt } = b
    const payload = renew ? { id, updatedAt, anniversary: when, premium } : { id, updatedAt, issued: when }
    setBusy(true)
    try {
      const result = await ctx.save(
        renew ? 'renew' : 'issue',
        payload,
        renew ? 'Bond renewed' : 'Bond issued',
      )
      if (result) saved()
    } finally {
      setBusy(false)
    }
  }
  const blocked = !b.number || (!renew && !noInvoice && !b.premium)
  return (
    <Layer label={title} close={cancel}>
      <form className="bs-form" onSubmit={submit}>
        <div className="bs-top">
          <h2>{title}</h2>
          <Close onClick={cancel} />
        </div>
        <div className="bs-pad">
          <Details
            rows={[
              ['Bond', nameOf(b)],
              [
                renew ? 'Current anniversary' : 'Premium',
                renew ? date(b.anniversary) : hasValue(b, 'premium') ? money(b.premium) : 'Unknown',
              ],
            ]}
          />
          {ctx.data.demo && !ctx.data.staging && selectedType && <BondTypeSummary reference={selectedType} />}
          {blocked ? (
            <div className="bs-info">
              Edit this record to add {!b.number ? 'a bond number' : 'a premium'} before continuing.
            </div>
          ) : (
            <>
              <div className="bs-grid">
                <label className="field">
                  {renew ? 'New anniversary' : 'Issue date'}
                  <input required type="date" value={when} onChange={(e) => setWhen(e.target.value)} />
                </label>
                {renew && (
                  <label className="field">
                    Renewal premium ($)
                    <input
                      required
                      type="number"
                      min={noInvoice ? 0 : 0.01}
                      step="0.01"
                      inputMode="decimal"
                      defaultValue={hasValue(b, 'premium') ? premium : ''}
                      onChange={(e) => setPremium(Number(e.target.value))}
                    />
                  </label>
                )}
              </div>
              {renew && b.anniversary && when <= b.anniversary && (
                <p className="bs-error">Choose a date after the current anniversary.</p>
              )}
              <div className="bs-info">
                {noInvoice
                  ? 'This bond is marked “No invoice”. No invoice will be created.'
                  : !premium
                    ? 'Enter the renewal premium to create a draft invoice.'
                    : 'This creates a ' + money(premium) + ' draft invoice for review. Nothing will be sent.'}
              </div>
            </>
          )}
        </div>
        <div className="bs-foot">
          <button className="btn" type="button" onClick={cancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn primary"
            disabled={busy || blocked || (renew && when <= b.anniversary)}
          >
            {busy ? 'Saving…' : title}
          </button>
        </div>
      </form>
    </Layer>
  )
}

function expectedNote({ pinned, text, tag }: Note) {
  return { pinned, text, tag }
}
function NoteEditor({ ctx, initial, close }: { ctx: Context; initial: Note; close: () => void }) {
  const [note, setNote] = useState(initial)
  const [busy, setBusy] = useState(false)
  const title = initial.id ? 'Edit note' : 'Add note'
  const dirty = JSON.stringify(initial) !== JSON.stringify(note)
  useUnsaved(dirty)
  const cancel = () => {
    if (!busy && (!dirty || discard())) close()
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const id = await ctx.save(
        'note',
        initial.id ? { ...note, expected: expectedNote(initial) } : note,
        initial.id ? 'Note updated' : 'Note added',
      )
      if (id) close()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Layer label={title} close={cancel}>
      <form onSubmit={submit} className="bs-form">
        <div className="bs-top">
          <h2>{title}</h2>
          <Close onClick={cancel} />
        </div>
        <div className="bs-pad">
          <label className="field">
            Note
            <textarea
              required
              maxLength={20000}
              rows={6}
              placeholder="Record a conversation or follow-up…"
              value={note.text}
              onChange={(e) => setNote({ ...note, text: e.target.value })}
            />
          </label>
          <div className="bs-grid">
            <label className="field">
              Tag
              <select value={note.tag} onChange={(e) => setNote({ ...note, tag: e.target.value })}>
                <option value="">General</option>
                <Choices values={tags} current={note.tag} />
              </select>
            </label>
            <div className="bs-flags">
              <label>
                <input
                  type="checkbox"
                  checked={note.pinned}
                  onChange={(e) => setNote({ ...note, pinned: e.target.checked })}
                />{' '}
                Pin to top
              </label>
            </div>
          </div>
        </div>
        <div className="bs-foot">
          <button className="btn" type="button" onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !dirty || !note.text.trim()}>
            {busy ? 'Saving…' : 'Save note'}
          </button>
        </div>
      </form>
    </Layer>
  )
}

function HistoryList({ bondId, ctx }: { bondId: string; ctx: Context }) {
  const [events, setEvents] = useState<Audit[] | null>(null)
  const [error, setError] = useState(false)
  const [revision, setRevision] = useState(0)
  const [limit, setLimit] = useState(40)
  const bond = ctx.data.bonds.find((b) => b.id === bondId)
  const demo = ctx.data.demo && !ctx.data.staging && !bond?.legacy
  const timeline =
    bond && events && demo ? termTimeline(bond, ctx.data.renewals, ctx.data.invoices, events) : []
  const renewals = !demo
    ? ctx.data.renewals.filter((r) => r.bondId === bondId).sort((a, b) => b.date.localeCompare(a.date))
    : []
  useEffect(() => {
    const controller = new AbortController()
    setError(false)
    fetch('/api/audit?bondId=' + encodeURIComponent(bondId), {
      signal: controller.signal,
      headers: accessHeaders(),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setEvents)
      .catch(() => {
        if (!controller.signal.aborted) setError(true)
      })
    return () => controller.abort()
  }, [bondId, revision])
  const value = (v: unknown) => {
    if (v === null || v === '' || v === undefined) return '—'
    return typeof v === 'object' ? JSON.stringify(v) : String(v)
  }
  return (
    <>
      {!!timeline.length && (
        <Section title="Effective term history" icon={<CalendarDays />}>
          {timeline.map((term) => (
            <div key={term.id} className="bs-transaction">
              <div>
                <strong>
                  {term.kind} · {date(term.date)}
                </strong>
                <small>Effective term · {effectiveTerm(term)}</small>
                {term.invoice && (
                  <small>
                    Invoice {term.invoice.number} · {term.invoice.status}
                  </small>
                )}
              </div>
              {term.premium !== undefined && <strong>{money(term.premium)}</strong>}
            </div>
          ))}
        </Section>
      )}
      {!!renewals.length && (
        <Section title="Renewals" icon={<CalendarDays />}>
          {renewals.map((r) => (
            <div key={r.id} className="bs-transaction">
              <div>
                <strong>{date(r.date)}</strong>
                <small>New anniversary · {date(r.anniversary)}</small>
              </div>
              <strong>{money(r.premium)}</strong>
            </div>
          ))}
        </Section>
      )}
      <Section
        title="Record history"
        icon={<History />}
        action={
          <button className="icon-btn" aria-label="Refresh history" onClick={() => setRevision((n) => n + 1)}>
            <RefreshCw size={16} />
          </button>
        }
      >
        {error ? (
          <p role="alert" className="bs-error">
            Could not load history. Refresh to try again.
          </p>
        ) : events === null ? (
          <Empty>Loading history…</Empty>
        ) : !events.length ? (
          <Empty>No activity on this bond yet.</Empty>
        ) : (
          events.slice(0, limit).map((a) => {
            const changes = Object.entries(a.changes)
            return (
              <article key={a.id} className="bs-event">
                <span className="bs-monogram">{initials(a.actor)}</span>
                <div>
                  <strong>{a.action}</strong> <span className="muted">{a.target}</span>
                  <small>
                    {a.actor} · {stamp(a.at)}
                  </small>
                  {!!changes.length && (
                    <details
                      onToggle={(e) => {
                        if (e.currentTarget.open)
                          void ctx.log('Viewed change details', 'Event ' + a.id, bondId)
                      }}
                    >
                      <summary>
                        {changes.length} {changes.length === 1 ? 'change' : 'changes'}
                      </summary>
                      {changes.map(([field, [before, after]]) => (
                        <div className="bs-change" key={field}>
                          <strong>{field}</strong>
                          <span>{value(before)}</span>
                          <ArrowRight size={13} />
                          <span>{value(after)}</span>
                        </div>
                      ))}
                    </details>
                  )}
                </div>
              </article>
            )
          })
        )}
        {events && limit < events.length && (
          <button className="bs-link" onClick={() => setLimit((n) => n + 40)}>
            Show more
          </button>
        )}
      </Section>
    </>
  )
}

function SourceFiles({ files }: Pick<Legacy, 'files'>) {
  return (
    <Section title="Source file references" icon={<Paperclip />}>
      {files?.length ? (
        <>
          <p className="muted">
            These paths identify files in the original system. The import copies only the references.
          </p>
          <ul className="bs-paths">
            {files.map((path, index) => (
              <li key={index}>
                <FileText size={16} />
                {path || '—'}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <Empty>No file references in this import.</Empty>
      )}
    </Section>
  )
}

function SourceNotes({ notes }: Pick<Legacy, 'notes'>) {
  return (
    <Section title="Source notes" icon={<NotebookPen />}>
      {!notes?.length && <Empty>No notes in this import.</Empty>}
      {notes?.map(({ text, author, date }, i) => (
        <article key={i} className="bs-note">
          <div className="bs-author">
            <strong>{author || 'Unknown author'}</strong>
            <small>{date || 'Date unknown'}</small>
          </div>
          <p>{text || '—'}</p>
        </article>
      ))}
    </Section>
  )
}

function SourceParties({ parties }: Pick<Legacy, 'parties'>) {
  return (
    <Section title="Source parties" icon={<Users />}>
      {!parties?.length && <Empty>No separate contact details in this import.</Empty>}
      {parties?.map((party, i) => (
        <article className="bs-source-party" key={i}>
          <strong>{party.name || 'Name unknown'}</strong>
          <small>{party.role || 'Role unknown'}</small>
          <Details
            rows={[
              ['Company', party.company],
              ['Email', party.email],
              ['Phone', party.phone],
              ['Address', party.address],
            ]}
          />
        </article>
      ))}
    </Section>
  )
}

function SourceTable({ title, rows }: { title: string; rows?: string[][] }) {
  const [header, ...entries] = rows || []
  return (
    <Section title={title} icon={<FileText />}>
      {header && (
        <div className="table-scroll bs-source-table" tabIndex={0} role="region" aria-label={title}>
          <table aria-label={title}>
            <thead>
              <tr>
                {header.map((label, i) => (
                  <th scope="col" key={i}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entries.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!entries.length && <Empty>No rows in this import.</Empty>}
    </Section>
  )
}

function SourceLedger({ source }: { source: Legacy }) {
  return (
    <>
      <p className="bs-info">Historical entries are read-only and excluded from posted balances.</p>
      <SourceTable title="Source ledger" rows={source.ledger} />
      <SourceTable title="Source invoices" rows={source.invoices} />
    </>
  )
}

function SourceRecord({ source, ctx }: { source: Legacy; ctx: Context }) {
  const { legacyId, scenario, parties, files, notes, ledger, invoices, extra, ...fields } = source
  const labels: Record<string, string> = {
    batchId: 'Import batch ID',
    number: 'Bond number',
    caseNumber: 'Case number',
    category: 'Bond class',
    amount: 'Bond amount',
    suretyPercent: 'Surety share (%)',
    effective: 'Hearing / effective',
  }
  const fieldRows: [string, string][] = Object.entries(fields).map(([key, value]) => [
    labels[key] ??
      key.charAt(0).toUpperCase() + key.slice(1).replace(/[A-Z]/g, (letter) => ' ' + letter.toLowerCase()),
    Array.isArray(value) ? value.join(' · ') : String(value ?? ''),
  ])
  return (
    <>
      <Section title="Original record" icon={<Archive />} action={<span className="badge">Read only</span>}>
        <p className="muted">
          Values as captured at import. A dash means the field was blank or unavailable.
        </p>
        <Details rows={[['Source ID', legacyId], ['Scenario', scenario], ...fieldRows]} />
      </Section>
      {can(ctx.data, 'billing.read') && extra && Object.keys(extra).length > 0 && (
        <Section title="Additional source fields">
          <Details rows={Object.entries(extra)} />
        </Section>
      )}
      <SourceParties parties={parties} />
      <SourceNotes notes={notes} />
      {can(ctx.data, 'billing.read') && <SourceLedger source={source} />}
      {can(ctx.data, 'files.read') && <SourceFiles files={files} />}
    </>
  )
}

function AttachmentList({
  ctx,
  bondId,
  busy,
  setBusy,
}: {
  ctx: Context
  bondId: string
  busy: boolean
  setBusy: (busy: boolean) => void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const files = ctx.data.documents.filter((d) => d.bondId === bondId).sort((a, b) => b.at.localeCompare(a.at))
  const canUpload = can(ctx.data, 'files.upload')
  async function upload(file: File) {
    if (!canUpload || busy) return
    setError('')
    if (!file.size || file.size > 32 * 1024 * 1024) {
      setError('Choose a nonempty file up to 32 MiB.')
      void ctx.log('Rejected file size', file.name, bondId)
      return
    }
    setBusy(true)
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })
      await ctx.save('document', { bondId, name: file.name, base64 }, 'File uploaded')
    } catch {
      setError('Could not upload that file. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section
      title={ctx.data.demo ? 'Local demo storage' : 'Scanned Files'}
      icon={<Paperclip />}
      action={
        canUpload && (
          <button className="btn small" onClick={() => fileInput.current?.click()} disabled={busy}>
            <Upload size={15} />
            {busy ? 'Uploading…' : 'Upload file'}
          </button>
        )
      }
    >
      <input
        type="file"
        hidden
        ref={fileInput}
        aria-label="Choose file"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void upload(file)
          e.target.value = ''
        }}
      />
      <p className="muted">
        Files are encrypted and linked to this bond. {ctx.data.demo ? 'Use sample files only.' : ''}
      </p>
      {error && (
        <p className="bs-error" role="alert">
          {error}
        </p>
      )}
      {!files.length && <Empty>No files attached.{canUpload ? ' Upload a file up to 32 MiB.' : ''}</Empty>}
      {files.map((file) => (
        <button
          key={file.id}
          className="bs-list-button"
          onClick={() => void downloadDocument(file, setError)}
        >
          <FileText size={19} />
          <div>
            <strong>{file.name}</strong>
            <span>
              {Math.max(1, Math.round(file.size / 1024))} KiB · {file.author} · {stamp(file.at)}
            </span>
          </div>
          <Download size={16} />
        </button>
      ))}
    </Section>
  )
}
type PanelProps = Context & {
  id: string
  close: () => void
  billing: (bondId: string, receipt?: boolean) => void
  results?: DirectoryResults
}
export function BondPanel(props: PanelProps) {
  const { data, id, office, close, openBond, log } = props
  const bond = data.bonds.find((b) => b.id === id)
  const canEdit = can(data, 'bonds.edit')
  const newOffice = newBondOffice(props)
  const [editor, setEditor] = useState<Bond | null>(() =>
    id === 'new' && canEdit && newOffice ? emptyBond(newOffice) : null,
  )
  const opened = useRef('')
  useEffect(() => {
    if (opened.current === id) return
    opened.current = id
    if (bond) void log('Viewed bond', nameOf(bond), bond.id)
    else if (id === 'new') void log('Started bond', office || 'All offices')
  }, [id, bond, office, log])
  if (canEdit && editor)
    return (
      <BondEditor
        ctx={props}
        initial={editor}
        duplicate={!!bond && !editor.id}
        close={() => (bond ? setEditor(null) : close())}
        onSaved={(result) => {
          setEditor(null)
          if (result !== id) openBond(result)
        }}
      />
    )
  if (!bond)
    return (
      <Layer label="Bond unavailable" drawer close={close}>
        <div className="bs-top">
          <h2>Bond unavailable</h2>
          <Close onClick={close} />
        </div>
      </Layer>
    )
  return (
    <BondDetails
      ctx={props}
      b={bond}
      edit={(duplicate) => {
        void log(duplicate ? 'Started duplicate' : 'Opened bond editor', nameOf(bond), bond.id)
        setEditor(
          duplicate
            ? {
                ...bond,
                office: newBondOffice(props, bond.office),
                legacy: undefined,
                creditScore: '',
                additionalInfo: '',
                flags: bond.flags.filter((value) => !['NNP', 'No credit', 'In claim'].includes(value)),
                id: '',
                updatedAt: '',
                status: 'Unissued',
                number: '',
                caseNumber: '',
                issued: '',
                effective: '',
                anniversary: '',
                exonerated: '',
                closed: '',
                specialNotice: '',
                additionalDate: '',
                additionalLabel: '',
                accountStatus: '',
                invoiceNote: '',
                dayFile: '',
              }
            : bond,
        )
      }}
    />
  )
}

function SampleActions({
  opened,
  commands,
}: {
  opened: () => void
  commands: (false | [string, ReactNode, () => void, string?])[]
}) {
  const menu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const dismiss = (e: PointerEvent) => {
      if (menu.current && !menu.current.contains(e.target as Node)) menu.current.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [])
  const close = () => {
    if (!menu.current) return
    menu.current.open = false
    menu.current.querySelector('summary')?.focus()
  }
  return (
    <details
      className="bs-actions"
      ref={menu}
      onToggle={(e) => {
        if (e.currentTarget.open) opened()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && menu.current?.open) {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
      }}
    >
      <summary className="btn small">
        Actions <ChevronDown />
      </summary>
      <div role="group" aria-label="Bond actions">
        {commands
          .filter((command) => command !== false)
          .map(([label, icon, action, disabledReason]) => (
            <button
              key={label}
              disabled={!!disabledReason}
              onClick={() => {
                close()
                action()
              }}
            >
              {icon}
              <span>
                {label}
                {disabledReason && <small>{disabledReason}</small>}
              </span>
            </button>
          ))}
      </div>
    </details>
  )
}

function ResultNavigation({ results, id, busy }: { results: DirectoryResults; id: string; busy: boolean }) {
  const current = results.ids.indexOf(id)
  const total = results.ids.length
  if (current < 0) return null
  return (
    <form
      className="bond-result-nav"
      aria-label="Search result navigation"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy) results.goTo(Number(new FormData(event.currentTarget).get('position')) - 1)
      }}
    >
      <button
        type="button"
        className="btn small"
        aria-label="Previous bond"
        disabled={busy || current === 0}
        onClick={() => results.goTo(current - 1)}
      >
        <ChevronLeft /> <span>Previous</span>
      </button>
      <label>
        Go to
        <input
          key={current}
          name="position"
          aria-label="Go to result"
          type="number"
          min={1}
          max={total}
          required
          disabled={busy}
          defaultValue={current + 1}
        />
        of {total.toLocaleString()}
      </label>
      <button className="btn small" type="submit" disabled={busy}>
        Go
      </button>
      <button
        type="button"
        className="btn small"
        aria-label="Next bond"
        disabled={busy || current === total - 1}
        onClick={() => results.goTo(current + 1)}
      >
        <span>Next</span> <ChevronRight />
      </button>
    </form>
  )
}

function BondDetails({ ctx, b, edit }: { ctx: PanelProps; b: Bond; edit: (duplicate: boolean) => void }) {
  const { data, billing, close, log, results } = ctx
  const canEdit = can(data, 'bonds.edit')
  const canEditNotes = can(data, 'notes.edit')
  const canAddNotes = can(data, 'notes.add')

  const canViewBilling = can(data, 'billing.read')
  const canViewFiles = can(data, 'files.read')
  const canViewHistory = can(data, 'audit.read')
  const canProcess =
    (b.status === 'Open' && can(data, 'bonds.renew')) || (b.status === 'Unissued' && can(data, 'bonds.issue'))
  const uploads = useStaffUploads(ctx, b)
  const [uploading, setUploading] = useState(false)
  const [tab, setTab] = useState<Tab>('Overview')
  const [flow, setFlow] = useState<Bond | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [contact, setContact] = useState<Party | null>(null)
  const [copy, setCopy] = useState('')
  const [pinning, setPinning] = useState(false)
  const [emailRequested, setEmailRequested] = useState(false)
  const [packet, setPacket] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [tool, setTool] = useState<'wheel' | 'invoice' | 'statement' | 'archive' | 'proration'>()
  const closeTool = () => setTool(undefined)
  const openTool = (key: NonNullable<typeof tool>, title: string) => {
    void log('Opened ' + title, nameOf(b), b.id)
    setTool(key)
  }
  const members = links.map(([field, role]) => ({ role, p: data.parties.find((p) => p.id === b[field]) }))
  const notes = data.notes
    .filter((n) => n.bondId === b.id)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at.localeCompare(a.at))
  const invoices = data.invoices
    .filter((i) => i.bondId === b.id)
    .sort((a, b) => b.issued.localeCompare(a.issued))
  const bills = invoices.map((i) => {
    const entries = data.entries.filter((e) => e.invoiceId === i.id)
    const total = entries.reduce(
      (n, e) => n + (e.kind === 'Adjustment' ? 1 : -1) * Math.round(e.amount * 100),
      Math.round(i.amount * 100),
    )
    return { invoice: i, entries, balance: i.status === 'Posted' ? total : 0 }
  })
  const outstanding = bills.reduce((n, bill) => n + bill.balance, 0)
  const future = bills.filter((bill) => bill.invoice.due > today()).reduce((n, bill) => n + bill.balance, 0)
  const source = b.legacy
  const noPostedBalance = !!source && !invoices.some((i) => i.status === 'Posted')
  const premium = hasValue(b, 'premium') ? money(b.premium) : 'Unknown'
  const importedNotes = new Set(notes.map((n) => n.legacyIndex))
  const archivedOnly = source?.notes?.filter((_, i) => !importedNotes.has(i))
  const noteCount = notes.length + (archivedOnly?.length || 0)
  const samples = canViewFiles && data.demo && !data.staging ? sampleDocumentCount(b) : 0
  const stored =
    data.demo && data.user.role === 'Viewer' ? 0 : data.documents.filter((d) => d.bondId === b.id).length
  const fileCount = uploads.enabled ? stored : samples + stored
  const visibleTabs = tabs.filter((t) => {
    if (t === 'Ledger') return canViewBilling
    if (t === 'Files') return canViewFiles
    if (t === 'History') return canViewHistory
    return t !== 'Source' || !!source
  })
  const show = (t: Tab) => {
    setTab(t)
    void log('Viewed bond ' + t.toLowerCase(), nameOf(b), b.id)
  }
  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(b.number || b.caseNumber)
      setCopy('Copied')
      void log('Copied ' + (b.number ? 'bond' : 'case') + ' number', nameOf(b), b.id)
    } catch {
      setCopy('Copy unavailable')
    }
    setTimeout(() => setCopy(''), 1800)
  }
  async function pinNote(n: Note) {
    if (pinning) return
    setPinning(true)
    try {
      await ctx.save(
        'note',
        { ...n, expected: expectedNote(n), pinned: !n.pinned },
        n.pinned ? 'Note unpinned' : 'Note pinned',
      )
    } finally {
      setPinning(false)
    }
  }
  const viewLedger = () => {
    void log('Opened bond invoices', nameOf(b), b.id)
    billing(b.id)
  }
  const canReceive =
    data.demo && !data.staging && can(data, 'billing.ledger') && bills.some((row) => row.balance > 0)
  const receivePayment = () => {
    void log('Opened cash receipts from bond', nameOf(b), b.id)
    billing(b.id, true)
  }
  const sampleActions = data.demo && !data.staging && !b.legacy
  const unissued = b.status === 'Unissued'
  const posted = bills.filter(({ invoice }) => invoice.status === 'Posted')
  const canDraft = sampleActions && canViewBilling && can(data, 'billing.invoice') && !unissued
  const canArchive = sampleActions && canEdit && unissued && !b.issued
  const canStart = canEdit && !!newBondOffice(ctx)
  const wheelReason =
    (sampleActions &&
      canViewBilling &&
      (!premiumInvoices(data, b).length
        ? 'Needs a posted premium invoice'
        : !wheelCodes(data).length
          ? 'No active E-Wheel codes'
          : '')) ||
    ''
  const billingId = invoicePartyId(b)
  const delivery = billingDestination(b, members.find((m) => m.p?.id === billingId)?.p)
  function startLifecycle() {
    setFlow(b)
    void log(b.status === 'Open' ? 'Started renewal' : 'Started issue', nameOf(b), b.id)
  }
  async function toggleNoteTag(n: Note, tag: string) {
    if (pinning || !canEditNotes) return
    setPinning(true)
    const remove = n.tag === tag
    try {
      await ctx.save(
        'note',
        { ...n, expected: expectedNote(n), tag: remove ? '' : tag },
        remove ? 'Removed note tag' : 'Marked as ' + tag,
      )
    } finally {
      setPinning(false)
    }
  }
  function printStatement() {
    void log('Previewed sample bond statement', nameOf(b), b.id)
    setPrinting(true)
  }
  const statement = sampleActions && canViewBilling && (printing || tool === 'statement') && (
    <div className="bs-statement">
      <header>
        <strong>Bond Services</strong>
        <b>Sample statement · {date(today())}</b>
      </header>
      <h1>Bond {nameOf(b)}</h1>
      <p>{[b.type, b.office, b.status].filter(Boolean).join(' · ')}</p>
      <Details
        rows={[
          ['Principal', members[0].p?.name],
          ['Obligee', members[1].p?.name],
          ['Case number', b.caseNumber],
          ['Court', b.court],
          ['Surety', b.surety],
          ['Bond amount', money(b.amount)],
          ['Effective', date(b.effective)],
          ['Anniversary', date(b.anniversary)],
        ]}
      />
      <div className="bs-statement-totals">
        <div>
          Current due<strong>{money((outstanding - future) / 100)}</strong>
        </div>
        <div>
          Future due<strong>{money(future / 100)}</strong>
        </div>
        <div>
          Balance<strong>{money(outstanding / 100)}</strong>
        </div>
      </div>
      <h3>Invoices</h3>
      {posted.length ? (
        <table>
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Issued</th>
              <th>Due</th>
              <th>Status</th>
              <th>Amount</th>
              <th>Balance</th>
            </tr>
          </thead>
          <tbody>
            {posted.map(({ invoice, balance }) => (
              <tr key={invoice.id}>
                <td>{invoice.number}</td>
                <td>{date(invoice.issued)}</td>
                <td>{date(invoice.due)}</td>
                <td>{invoice.status}</td>
                <td>{money(invoice.amount)}</td>
                <td>{invoice.status === 'Posted' ? money(balance / 100) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>No posted invoices for this bond.</p>
      )}
      <footer>Fictional record for demonstration only. Balances include posted invoices only.</footer>
    </div>
  )
  const noteList = (
    <Section
      title="Notes"
      icon={<NotebookPen />}
      action={
        canAddNotes && (
          <button
            className="btn small"
            onClick={() => {
              void log('Started note', nameOf(b), b.id)
              setNote({ id: '', bondId: b.id, text: '', pinned: false, author: '', at: '', tag: '' })
            }}
          >
            <Plus size={15} />
            Add note
          </button>
        )
      }
    >
      {!noteCount && <Empty>{source ? 'No notes here or in this import.' : 'No notes on this bond.'}</Empty>}
      <NoteBrowser
        key={b.id}
        ctx={ctx}
        notes={tab === 'Overview' ? notes.slice(0, 1) : notes}
        enabled={sampleActions && tab === 'Notes'}
      >
        {(n) => (
          <article key={n.id} className="bs-note">
            <div className="bs-author">
              {n.pinned && <Pin size={14} fill="currentColor" />}
              <strong>{n.author || 'Unknown author'}</strong>
              <small>{/^\d{4}-\d{2}-\d{2}$/.test(n.at) ? date(n.at) : stamp(n.at)}</small>
              {n.legacyIndex !== undefined && !n.tag && <span className="badge">Imported</span>}
              {n.tag && <span className="badge">{n.tag === 'eWheel' ? 'E-Wheel' : n.tag}</span>}
              {canEditNotes && (
                <div>
                  <button
                    className="icon-btn"
                    disabled={pinning}
                    aria-label={n.pinned ? 'Unpin note' : 'Pin note'}
                    title={n.pinned ? 'Unpin note' : 'Pin note'}
                    onClick={() => pinNote(n)}
                  >
                    <Pin size={15} fill={n.pinned ? 'currentColor' : 'none'} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label="Edit note"
                    title="Edit note"
                    onClick={() => {
                      void log('Opened note editor', nameOf(b), b.id)
                      setNote(n)
                    }}
                  >
                    <Pencil size={15} />
                  </button>
                </div>
              )}
            </div>
            <p className={tab === 'Overview' ? 'bs-clamp' : ''}>{n.text}</p>
            {sampleActions && canEditNotes && tab === 'Notes' && (
              <div className="bp-tag-actions">
                {tags.map((tag) => (
                  <button
                    key={tag}
                    className="btn small"
                    disabled={pinning}
                    aria-pressed={n.tag === tag}
                    onClick={() => toggleNoteTag(n, tag)}
                  >
                    {n.tag === tag ? 'Remove ' : 'Mark as '}
                    {tag === 'eWheel' ? 'E-Wheel' : 'cash receipt'}
                  </button>
                ))}
              </div>
            )}
            {sampleActions && canViewHistory && tab === 'Notes' && <NoteRevisions ctx={ctx} note={n} />}
          </article>
        )}
      </NoteBrowser>
      {noteCount > 0 && tab === 'Overview' && (
        <button className="bs-link" onClick={() => show('Notes')}>
          View notes ({noteCount}) <ArrowRight size={14} />
        </button>
      )}
    </Section>
  )
  return (
    <Layer label={'Bond ' + nameOf(b)} drawer close={close}>
      {uploads.input}
      <div className="bs-top">
        <div>
          <div className="bs-id">
            <h2>{nameOf(b)}</h2>
            {(b.number || b.caseNumber) && (
              <button title="Copy number" aria-label="Copy number" className="icon-btn" onClick={copyNumber}>
                {copy === 'Copied' ? <Check size={16} /> : <ClipboardCopy size={16} />}
              </button>
            )}
            <span className="badge" data-status={b.status}>
              {b.status}
            </span>
            {copy && <small role="status">{copy}</small>}
          </div>
          <span className="muted">{[b.type, b.office].filter(Boolean).join(' · ')}</span>
        </div>
        {sampleActions && (canStart || canProcess || canViewFiles || canViewBilling || canViewHistory) && (
          <SampleActions
            opened={() => void log('Opened bond actions', nameOf(b), b.id)}
            commands={[
              canStart && ['Add new bond', <Plus />, () => ctx.openBond('new')],
              canStart && ['Duplicate bond', <Copy />, () => edit(true)],
              canProcess && [
                unissued ? 'Issue bond' : 'Renew bond',
                unissued ? <CheckCircle2 /> : <RefreshCw />,
                startLifecycle,
              ],
              canDraft && [
                'Create invoice',
                <FileText />,
                () => openTool('invoice', 'invoice draft from bond'),
                b.flags.includes('No invoice') ? 'Invoicing is disabled' : '',
              ],
              canViewFiles && ['Scanned Files', <Paperclip />, () => show('Files')],
              samples > 0 && [
                'Email Files',
                <Mail />,
                () => {
                  show('Files')
                  setEmailRequested(true)
                },
              ],
              canViewBilling && [
                'Print statement',
                <Printer />,
                printStatement,
                !posted.length ? 'Needs a posted invoice' : '',
              ],
              canViewBilling && [
                'Email statement',
                <Mail />,
                () => openTool('statement', 'statement email'),
                !posted.length ? 'Needs a posted invoice' : delivery.reason,
              ],
              canViewBilling && ['E-Wheel', <RefreshCw />, () => openTool('wheel', 'E-Wheel'), wheelReason],
              canViewBilling && [
                'Proration calculator',
                <Calculator />,
                () => openTool('proration', 'proration calculator'),
              ],
              samples > 0 && [
                'Print package',
                <FileText />,
                () => {
                  setPacket(true)
                  void log('Previewed sample package', nameOf(b), b.id)
                },
              ],
              canViewBilling && ['View invoices', <DollarSign />, viewLedger],
              canReceive && ['Record cash receipt', <DollarSign />, receivePayment],
              canViewHistory && ['View history', <History />, () => show('History')],
              canArchive && [
                'Archive bond',
                <Archive />,
                () => openTool('archive', 'bond archive review'),
                invoices.length || data.renewals.some((r) => r.bondId === b.id)
                  ? 'Has invoice or renewal history'
                  : '',
              ],
            ]}
          />
        )}
        <Close onClick={close} />
      </div>
      {results && (
        <ResultNavigation results={results} id={b.id} busy={uploading || !!uploads.progress || pinning} />
      )}
      {packet && canViewFiles && (
        <Layer label="Print package" close={() => setPacket(false)}>
          <div className="bs-top">
            <h2>Print package</h2>
            <Close onClick={() => setPacket(false)} />
          </div>
          <PrintPackage ctx={ctx} b={b} />
        </Layer>
      )}
      {tool === 'invoice' && canDraft && (
        <DraftForm
          ctx={ctx}
          bonds={[b]}
          close={closeTool}
          done={() => {
            closeTool()
            show('Ledger')
          }}
        />
      )}
      {tool === 'archive' && canArchive && (
        <ArchiveReview ctx={ctx} bond={b} close={closeTool} done={close} />
      )}
      {tool === 'proration' && sampleActions && canViewBilling && (
        <DeskDialog ctx={ctx} mode="proration" bond={b} close={closeTool} />
      )}
      {tool === 'wheel' && sampleActions && canViewBilling && (
        <Layer label="E-Wheel" close={closeTool}>
          <div className="bs-top">
            <div>
              <h2>E-Wheel</h2>
              <span className="muted">
                {nameOf(b)} · {b.office}
              </span>
            </div>
            <Close onClick={closeTool} />
          </div>
          <EWheel ctx={ctx} b={b} close={closeTool} />
        </Layer>
      )}
      {tool === 'statement' && statement && !delivery.reason && (
        <Modal
          title="Email statement"
          subtitle={nameOf(b) + ' · ' + delivery.name + ' · Demo only'}
          close={closeTool}
        >
          <ReportEmail
            ctx={ctx}
            name={'statement for bond ' + nameOf(b)}
            scope={b.office + ' · ' + date(today())}
            count={posted.length}
            total={money(outstanding / 100) + ' balance'}
            statement={{ bondId: b.id, recipient: delivery.email, preview: statement }}
            close={closeTool}
          />
        </Modal>
      )}
      {printing && statement && (
        <Layer label="Statement preview" close={() => setPrinting(false)}>
          <div className="bs-top">
            <h2>Statement preview</h2>
            <button
              className="btn primary small"
              onClick={() => {
                void log('Requested sample bond statement print', nameOf(b), b.id)
                window.print()
              }}
            >
              <Printer size={15} /> Print
            </button>
            <Close onClick={() => setPrinting(false)} />
          </div>
          <div className="bs-pad">{statement}</div>
          {createPortal(<div className="fin-print">{statement}</div>, document.body)}
        </Layer>
      )}
      <div className="bs-tabs">
        {visibleTabs.map((t) => (
          <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => show(t)}>
            {t}
            {t === 'Notes' && noteCount > 0 && <span>{noteCount}</span>}
            {t === 'Files' && fileCount > 0 && <span>{fileCount}</span>}
          </button>
        ))}
      </div>
      <div className="bs-pad" key={tab}>
        {tab === 'Overview' && (
          <>
            {source && (
              <div className="bs-info bs-source-summary">
                <Archive size={18} />
                <div>
                  <strong>{source.scenario || 'Imported bond'}</strong>
                  <p>
                    Source ID {source.legacyId}
                    {canViewBilling && noPostedBalance ? ' · No posted balance' : ''}
                  </p>
                  {canViewBilling && source.extra?.['Account status'] && (
                    <p>
                      Source account · {source.extra['Account status']}
                      {source.extra['Current due'] && ' · Current due ' + source.extra['Current due']}
                    </p>
                  )}
                </div>
                <button className="bs-link" onClick={() => show('Source')}>
                  View source <ArrowRight size={14} />
                </button>
              </div>
            )}
            <div className="bs-totals">
              <div>
                <span>Bond amount</span>
                <strong>{hasValue(b, 'amount') ? money(b.amount) : 'Unknown'}</strong>
              </div>
              <div>
                <span>Premium</span>
                <strong>{premium}</strong>
              </div>
              {canViewBilling && (
                <button onClick={() => show('Ledger')}>
                  <span>
                    {source ? 'Posted balance' : 'Balance'} <ArrowUpRight size={13} />
                  </span>
                  <strong>{noPostedBalance ? '—' : money(outstanding / 100)}</strong>
                </button>
              )}
            </div>
            {sampleActions && canViewBilling && (
              <div className="bp-dues">
                <span>
                  Current due <strong>{money((outstanding - future) / 100)}</strong>
                </span>
                <span>
                  Future due <strong>{money(future / 100)}</strong>
                </span>
                {b.flags.includes('NNP') && <span className="bp-alert">Active notice of non-payment</span>}
              </div>
            )}
            {uploads.enabled && (
              <div className="sf-overview">
                <button className="bs-link" onClick={() => show('Files')}>
                  <Paperclip size={16} /> Scanned Files ({stored}) <ArrowUpRight size={14} />
                </button>
                {uploads.canUpload && (
                  <button
                    className="btn primary small"
                    disabled={!!uploads.progress}
                    onClick={() => {
                      show('Files')
                      uploads.choose()
                    }}
                  >
                    <Upload /> {uploads.progress ? 'Uploading…' : 'Upload files'}
                  </button>
                )}
                {uploads.canUpload && <small>Encrypted demo storage. Use fictional documents only.</small>}
              </div>
            )}
            <SampleTransaction ctx={ctx} bond={b} />
            <Section title="Bond information" icon={<ShieldCheck />}>
              <Details
                rows={[
                  ['Case number', b.caseNumber],
                  ['Bond class', b.category],
                  ['Surety', b.surety],
                  ['Court', b.court],
                  ['Agent', b.agent],
                  ['Underwriter', b.underwriter],
                  ['Day file', b.dayFile],
                  ...(data.demo
                    ? ([
                        ...(canViewBilling
                          ? [
                              [
                                'Account status',
                                accountStatusFor(b, data) + (b.accountStatus ? '' : ' · Auto'),
                              ],
                            ]
                          : []),
                        ...(b.creditScore ? [['Sample credit score', b.creditScore]] : []),
                        ['Number of terms', b.terms || 1],
                        ['Multi-year discount', (b.discount || 0) + '%'],
                      ] as [string, ReactNode][])
                    : []),
                  ['Surety share', hasValue(b, 'suretyPercent') ? b.suretyPercent + '%' : 'Unknown'],
                ]}
              />
              {sampleActions && b.additionalInfo && (
                <p className="bp-info">
                  <strong>Processing instructions</strong>
                  <br />
                  {b.additionalInfo}
                </p>
              )}
              {!!b.flags.length && (
                <div className="bs-flags">
                  {b.flags.map((f) => (
                    <span key={f} className="badge">
                      {f}
                    </span>
                  ))}
                </div>
              )}
            </Section>
            <Section
              title="Bond parties"
              icon={<Users />}
              action={
                <button className="bs-link" onClick={() => show('Parties')}>
                  All parties <ArrowRight size={14} />
                </button>
              }
            >
              <Details rows={members.slice(0, 2).map(({ p, role }) => [role, p?.name])} />
            </Section>
            <Section title="Important dates" icon={<CalendarDays />}>
              <Details
                rows={[
                  ['Issued', date(b.issued)],
                  ['Hearing / effective', date(b.effective)],
                  ['Anniversary', date(b.anniversary)],
                  ['Special notice', date(b.specialNotice)],
                  ['Exonerated', date(b.exonerated)],
                  ['Closed in system', date(b.closed)],
                  ...(b.additionalDate
                    ? [[b.additionalLabel || 'Additional date', date(b.additionalDate)] as [string, string]]
                    : []),
                ]}
              />
            </Section>
            {noteList}
            {canViewHistory && (
              <button className="bs-link" onClick={() => show('History')}>
                <Clock3 size={14} /> Updated {stamp(b.updatedAt)}
              </button>
            )}
          </>
        )}
        {tab === 'Parties' && (
          <>
            {source && (
              <button className="bs-link" onClick={() => show('Source')}>
                View original parties <ArrowRight size={14} />
              </button>
            )}
            {members.map(({ role, p }) => (
              <Section
                key={role}
                title={role}
                action={
                  p &&
                  canEditParty(data, p.role) &&
                  !p.readOnly && (
                    <button
                      className="bs-link"
                      onClick={() => {
                        void log('Opened party editor', p.name, b.id)
                        setContact(p)
                      }}
                    >
                      <Pencil size={14} />
                      Edit contact
                    </button>
                  )
                }
              >
                {p ? (
                  <>
                    <PartyCard party={p} />
                    <PartyContact party={p} demo={data.demo} bondId={b.id} />
                    {p.role === 'Subagent' && b.subagentCommission != null && (
                      <span className="muted">Commission on this bond · {b.subagentCommission}%</span>
                    )}
                  </>
                ) : (
                  <span className="muted">Not assigned</span>
                )}
              </Section>
            ))}
          </>
        )}
        {canViewBilling && tab === 'Ledger' && (
          <>
            {noPostedBalance ? (
              <p className="bs-info">No invoice has been posted for this bond in this workspace.</p>
            ) : (
              <div className="bs-totals">
                <div>
                  <span>Current due</span>
                  <strong>{money((outstanding - future) / 100)}</strong>
                </div>
                <div>
                  <span>Future due</span>
                  <strong>{money(future / 100)}</strong>
                </div>
                <div>
                  <span>Total balance</span>
                  <strong>{money(outstanding / 100)}</strong>
                </div>
              </div>
            )}
            <Section
              title="Invoicing"
              icon={<DollarSign />}
              action={
                <button onClick={viewLedger} className="bs-link">
                  Open invoices <ArrowRight size={14} />
                </button>
              }
            >
              <Details
                rows={[
                  ['Mail to', b.mailTo === 'Other' ? b.otherRecipient : b.mailTo],
                  ...(data.demo
                    ? ([
                        ['Account status', accountStatusFor(b, data)],
                        ['Special invoice note', b.invoiceNote || '—'],
                      ] as [string, string][])
                    : []),
                  ['Description', b.description],
                  ['Premium', premium],
                  ['Invoicing', b.flags.includes('No invoice') ? 'Disabled' : 'Enabled'],
                ]}
              />
            </Section>
            <Section
              title="Ledger entries"
              icon={<FileText />}
              action={
                canReceive ? (
                  <button className="bs-link" onClick={receivePayment}>
                    Record cash receipt <ArrowRight size={14} />
                  </button>
                ) : undefined
              }
            >
              {!bills.length ? (
                <Empty>{source ? 'No invoices created here.' : 'No invoices on this bond.'}</Empty>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Invoice</th>
                        <th>Due date</th>
                        <th>Amount</th>
                        <th>Receipts</th>
                        <th>Adj. / returns</th>
                        <th>Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bills.map(({ invoice: i, entries, balance }) => {
                        const received = entries
                          .filter((e) => e.kind === 'Receipt')
                          .reduce((n, e) => n + Math.round(e.amount * 100), 0)
                        return (
                          <tr key={i.id}>
                            <td>
                              {i.number}
                              {i.termSnapshot && (
                                <small>
                                  {i.termSnapshot.kind} term · {effectiveTerm(i.termSnapshot)}
                                </small>
                              )}
                            </td>
                            <td>{date(i.due)}</td>
                            <td>{money(i.amount)}</td>
                            {i.status === 'Draft' ? (
                              <td colSpan={3}>
                                <span className="badge">Draft</span>
                              </td>
                            ) : (
                              <>
                                <td>{money(received / 100)}</td>
                                <td>{money((balance + received - Math.round(i.amount * 100)) / 100)}</td>
                                <td>{money(balance / 100)}</td>
                              </>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
            {data.demo && !data.staging && !b.legacy ? (
              <BondLedger ctx={ctx} b={b} />
            ) : (
              bills.flatMap(({ invoice: i, entries }) =>
                entries.map((e) => (
                  <div key={e.id} className="bs-transaction">
                    <div>
                      <strong>
                        {e.kind} · {i.number}
                      </strong>
                      <small>{[date(e.date), e.paidBy, e.reference].filter(Boolean).join(' · ')}</small>
                    </div>
                    <strong>{money(e.kind === 'Adjustment' ? e.amount : -e.amount)}</strong>
                  </div>
                )),
              )
            )}
            {source && <SourceLedger source={source} />}
          </>
        )}
        {tab === 'Notes' && (
          <>
            {noteList}
            {!!archivedOnly?.length && <SourceNotes notes={archivedOnly} />}
          </>
        )}
        {canViewFiles && tab === 'Files' && (
          <>
            {source && <SourceFiles files={source.files} />}
            {uploads.enabled && <StaffScans ctx={ctx} bond={b} queue={uploads} />}
            {!!samples && (
              <SampleFiles
                key={b.id}
                ctx={ctx}
                bond={b}
                emailRequested={emailRequested}
                saveExamples={uploads.canUpload ? uploads.upload : undefined}
                saving={!!uploads.progress}
                onEmailReady={() => setEmailRequested(false)}
              />
            )}
            {!uploads.enabled && (!data.demo || data.user.role !== 'Viewer') && (
              <AttachmentList ctx={ctx} bondId={b.id} busy={uploading} setBusy={setUploading} />
            )}
          </>
        )}
        {tab === 'Source' && source && <SourceRecord source={source} ctx={ctx} />}
        {canViewHistory && tab === 'History' && <HistoryList ctx={ctx} bondId={b.id} />}
      </div>
      {(canEdit || canProcess) && (
        <div className="bs-foot">
          {canEdit && officeNames(data, true).length > 0 && (
            <button className="btn" onClick={() => edit(true)}>
              <Copy size={15} />
              Duplicate
            </button>
          )}
          {canEdit && (
            <button className="btn" onClick={() => edit(false)}>
              <Pencil size={15} />
              Edit bond
            </button>
          )}
          {canProcess && (
            <button className="btn primary" onClick={startLifecycle}>
              {b.status === 'Open' ? (
                <>
                  <RefreshCw size={15} /> Renew bond
                </>
              ) : (
                <>
                  <CheckCircle2 size={15} /> Issue bond
                </>
              )}
            </button>
          )}
        </div>
      )}
      {flow && (
        <Lifecycle
          ctx={ctx}
          b={flow}
          close={() => setFlow(null)}
          saved={() => {
            setFlow(null)
            show(!canViewBilling || flow.flags.includes('No invoice') ? 'Overview' : 'Ledger')
          }}
        />
      )}
      {note && (note.id ? canEditNotes : canAddNotes) && (
        <NoteEditor ctx={ctx} initial={note} close={() => setNote(null)} />
      )}
      {contact && canEditParty(data, contact.role) && !contact.readOnly && (
        <PartyEditor
          ctx={ctx}
          initial={contact}
          lockRole
          onSaved={() => setContact(null)}
          close={() => setContact(null)}
        />
      )}
    </Layer>
  )
}
