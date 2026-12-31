import { useRef, useState } from 'react'
import { Archive, ArrowRight, Calculator, Pencil, RotateCcw, Sparkles } from 'lucide-react'
import { can } from './common'
import { Layer, Close, discard, useUnsaved } from './RecordUi'
import { LinkedBonds } from './LinkedBonds'
import { RecordActivity } from './RecordActivity'
import { ReferenceFields, ReferenceInfo } from './ReferenceFields'
import { SuretyEstimate } from './SuretyEstimate.tsx'
import { SuretyRules } from './SuretyRules'
import { exampleRates, usedBy } from './maintenanceData'
import type { Context, Bond, Reference } from './types'

const tabs = {
  general: 'General information',
  commissions: 'Commission details',
  rateCards: 'Surety rate card',
  agencyCodes: 'Agency codes',
  discounts: 'Multi-year discounts',
  estimate: 'Estimate',
  bonds: 'Linked bonds',
  history: 'History',
}
type Tab = keyof typeof tabs
type Props = {
  initial: Reference
  ctx: Context
  start: 'bonds' | 'details' | 'edit'
  editable: boolean
  pricing: boolean
  bonds: Bond[]
  saved: (action: 'save' | 'archive' | 'restore') => void
  close: () => void
}
export function ReferencePanel({ ctx, initial, start, editable, pricing, bonds, close, saved }: Props) {
  const { data, log } = ctx
  const [r, set] = useState(initial)
  const [busy, wait] = useState(false)
  const [uploading, busyLogo] = useState(false)
  const [editing, edit] = useState(start === 'edit')
  const [tab, switchTab] = useState<Tab>(start === 'bonds' ? 'bonds' : 'general')
  const [review, confirmArchive] = useState(false)
  const [reason, explain] = useState('')
  const [error, fail] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const demo = data.demo && !data.staging
  const surety = demo && r.kind === 'Surety'
  const name = r.kind.toLowerCase()
  const title = (r.id ? 'Edit ' : 'New ') + name
  const archiveTitle = (r.archive ? 'Restore ' : 'Archive ') + name
  const label = editing ? title : r.name
  const linked = bonds.length
    ? bonds.length + ' linked ' + (bonds.length === 1 ? 'bond' : 'bonds')
    : r.id && demo
      ? usedBy(data, initial)
      : ''
  const availability: Tab[] = ['general']
  if (surety) {
    if (pricing) availability.push('commissions', 'rateCards')
    if (editable) availability.push('agencyCodes')
    if (pricing) availability.push('discounts', 'estimate')
  }
  if (!editing && !r.archive) availability.push('bonds')
  if (
    !editing &&
    demo &&
    can(data, 'audit.read') &&
    data.user.role !== 'Viewer' &&
    (!data.access || can(data, 'system.manage'))
  )
    availability.push('history')
  const dirty = JSON.stringify(r) !== JSON.stringify(initial)
  const blocked = busy || uploading
  useUnsaved(dirty || !!reason)
  const cancel = () => {
    if (blocked || ((dirty || reason) && !discard())) return
    if (editing || review) void log('Cancelled maintenance changes', r.kind + ' · ' + (r.id || 'New'))
    if (review) {
      confirmArchive(false)
      explain('')
    } else close()
  }
  function go(t: Tab) {
    switchTab(t)
    void log('Viewed maintenance section', r.kind + ' · ' + (r.id || 'New') + ' · ' + tabs[t])
  }
  function begin() {
    edit(true)
    if (tab === 'bonds' || tab === 'history') switchTab('general')
    void log('Opened maintenance editor', r.kind + ' · ' + r.id)
  }
  const starter =
    surety && !r.archive && editable && !r.rateCards?.length && !r.discounts?.length && !r.commissions?.length
  function loadExample() {
    if (!editing) begin()
    set(exampleRates(r))
    switchTab('rateCards')
    void log('Loaded fictional surety rules', r.id || 'New surety')
  }
  async function save() {
    if (blocked || !dirty || !editing || !editable) return
    const invalid = form.current?.querySelector<HTMLElement>(':invalid')
    if (
      invalid ||
      !r.name.trim() ||
      !r.code.trim() ||
      (!r.id && demo && ((surety && !r.address?.trim()) || (r.kind === 'Court' && !r.courtType?.trim())))
    ) {
      switchTab('general')
      fail('Complete the required fields in General information.')
      requestAnimationFrame(() => {
        invalid?.focus()
        form.current?.reportValidity()
      })
      return
    }
    fail('')
    wait(true)
    try {
      const id = await ctx.save('reference', r, 'Saved ' + name)
      if (id) saved('save')
    } finally {
      wait(false)
    }
  }
  async function toggle() {
    if (blocked || !reason.trim() || !editable || !demo || (!r.archive && linked)) return
    wait(true)
    try {
      const result = await ctx.save(
        'referencearchive',
        { id: r.id, updatedAt: r.updatedAt || '', restore: !!r.archive, reason: reason.trim() },
        r.archive ? 'Record restored' : 'Record archived',
      )
      if (result) saved(r.archive ? 'restore' : 'archive')
    } finally {
      wait(false)
    }
  }
  if (review)
    return (
      <Layer label={archiveTitle} close={cancel}>
        <div className="bs-top">
          <h2>{archiveTitle}</h2>
          <Close onClick={cancel} />
        </div>
        <div className="bs-pad">
          <p>
            <strong>{r.name}</strong> · {r.code}
          </p>
          <p className="bs-info">
            {r.archive
              ? 'Return this record to the directory, keeping its previous settings and status.'
              : 'Remove this unlinked record from the directory and selectors. You can restore it from Archived. The audit history is retained.'}
          </p>
          <label className="field">
            Reason *
            <input value={reason} disabled={busy} maxLength={240} onChange={(e) => explain(e.target.value)} />
          </label>
        </div>
        <div className="bs-foot">
          <button className="btn" onClick={cancel}>
            Cancel
          </button>
          <button className="btn primary" disabled={!reason.trim() || busy} onClick={toggle}>
            {busy ? 'Saving…' : archiveTitle}
          </button>
        </div>
      </Layer>
    )
  return (
    <Layer label={label} close={cancel} drawer>
      <div className="bs-top">
        <div>
          <h2>{label}</h2>
          <div className="muted">
            {editing
              ? (initial.name || 'New record') + ' · * Required fields'
              : [r.kind, r.code, r.archive ? 'Archived' : r.inactive ? 'Inactive' : '']
                  .filter(Boolean)
                  .join(' · ')}
          </div>
        </div>
        <Close onClick={cancel} />
      </div>
      {availability.length > 1 && (
        <nav className="mt-tabs" aria-label="Record sections">
          {availability.map((t) => (
            <button
              key={t}
              disabled={blocked}
              aria-current={tab === t ? 'page' : undefined}
              onClick={() => go(t)}
            >
              {t === 'estimate' && <Calculator size={14} />}
              {t === 'general' && !surety ? 'Details' : tabs[t]}
              {t === 'bonds' ? (
                <span>{bonds.length}</span>
              ) : ['rateCards', 'agencyCodes', 'discounts', 'commissions'].includes(t) ? (
                <span>{r[t as 'rateCards' | 'commissions' | 'discounts' | 'agencyCodes']?.length || 0}</span>
              ) : null}
            </button>
          ))}
        </nav>
      )}
      <div className="bs-pad mt-panel" inert={blocked}>
        {editing && (
          <form
            ref={form}
            hidden={tab !== 'general'}
            className="mt-form"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
            autoComplete="off"
          >
            <ReferenceFields
              ctx={ctx}
              record={r}
              locked={linked}
              change={set}
              uploading={uploading}
              busyLogo={busyLogo}
            />
          </form>
        )}
        {!editing && tab === 'general' && (
          <>
            <ReferenceInfo record={r} demo={!!demo} pricing={pricing} manager={editable} />
            {!r.archive && (
              <button className="mt-related" onClick={() => go('bonds')}>
                <span>Linked bonds · {bonds.length}</span>
                <ArrowRight size={16} />
              </button>
            )}
            {editable && demo && !!linked && (
              <p className="muted">Archiving is unavailable while this record is used by {linked}.</p>
            )}
          </>
        )}
        {tab === 'bonds' && <LinkedBonds ctx={ctx} record={r} bonds={bonds} close={close} />}
        {tab === 'history' && <RecordActivity entity="reference" record={r} />}
        {tab === 'estimate' && <SuretyEstimate ctx={ctx} surety={r} />}
        {(tab === 'commissions' || tab === 'rateCards' || tab === 'agencyCodes' || tab === 'discounts') && (
          <SuretyRules key={tab} ctx={ctx} record={r} section={tab} change={editing ? set : undefined} />
        )}
        {starter && (tab === 'estimate' || tab === 'general' || tab === 'rateCards') && (
          <div className="mt-starter">
            <Sparkles size={18} />
            <div>
              <strong>Try a sample rate card</strong>
              <p>
                Preview two fictional probate rates, a commission and multi-year discounts. Save the surety to
                keep them.
              </p>
            </div>
            <button className="btn small" onClick={loadExample}>
              Load example
            </button>
          </div>
        )}
      </div>
      <div className="bs-foot mt-foot">
        {editing ? (
          <>
            <small role="status" className={error ? 'bs-error' : ''}>
              {error || (uploading ? 'Processing image…' : dirty ? 'Unsaved changes' : '')}
            </small>
            <button className="btn" disabled={blocked} onClick={cancel}>
              Cancel
            </button>
            <button className="btn primary" disabled={blocked || !dirty} onClick={save}>
              {busy ? 'Saving…' : 'Save ' + name}
            </button>
          </>
        ) : (
          <>
            {editable && demo && (
              <button
                className={'btn ' + (r.archive ? 'primary' : '')}
                disabled={!r.archive && !!linked}
                title={!r.archive && linked ? 'Used by ' + linked : archiveTitle}
                onClick={() => {
                  confirmArchive(true)
                  void log('Reviewed ' + archiveTitle.toLowerCase(), r.id)
                }}
              >
                {r.archive ? <RotateCcw size={16} /> : <Archive size={16} />}
                {r.archive ? 'Restore' : 'Archive'}
              </button>
            )}
            {editable && !r.archive ? (
              <button className="btn primary" onClick={begin}>
                <Pencil size={15} />
                Edit {name}
              </button>
            ) : (
              <button className="btn" onClick={close}>
                Done
              </button>
            )}
          </>
        )}
      </div>
    </Layer>
  )
}
