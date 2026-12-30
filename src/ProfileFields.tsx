import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import type { AdminUser, Context, Reference } from './types'
import {
  blankProfileSettings,
  commissionTypes,
  estimateCommission,
  splitProfileName,
  type ProfileSettings,
} from './profileTypes'
import { usd } from './commissionMath'
import './profile-fields.css'

const names = [
  ['firstName', 'First name'],
  ['middleName', 'Middle name'],
  ['lastName', 'Last name'],
] as const
const contact = [
  ['address', 'Street address', 200],
  ['city', 'City', 100],
  ['state', 'State', 2, '[A-Za-z]{2}', 'Two-letter state code'],
  ['zip', 'ZIP code', 10, '[0-9]{5}(-[0-9]{4})?', 'Use 12345 or 12345-6789'],
  ['phone', 'Phone', 30],
  ['licenseNumber', 'License number', 50],
] as const
const dates = [
  ['startDate', 'Start date'],
  ['birthDate', 'Birth date'],
  ['terminationDate', 'Termination date'],
] as const
const rates = [
  ['newPercent', 'New %'],
  ['renewalPercent', 'Renewal %'],
] as const
const fullName = (p: ProfileSettings) =>
  names
    .map(([key]) => p[key].trim())
    .filter(Boolean)
    .join(' ')
const referenceName = (r?: Reference) => (r ? r.name + (r.inactive ? ' (inactive)' : '') : 'Unavailable')
type SectionProps = { profile: ProfileSettings; update: (patch: Partial<ProfileSettings>) => void }

function Percent({
  value,
  change,
  placeholder,
  label,
}: {
  value: number | null
  change: (value: number | null) => void
  placeholder?: string
  label?: string
}) {
  return (
    <input
      type="number"
      inputMode="decimal"
      min="0"
      max="100"
      step="0.01"
      aria-label={label}
      placeholder={placeholder}
      value={value ?? ''}
      onChange={(e) => change(e.target.value === '' ? null : e.target.valueAsNumber)}
    />
  )
}

function CommissionPreview({
  profile,
  courts,
}: {
  profile: ProfileSettings
  courts: Map<string, Reference>
}) {
  const [premium, setPremium] = useState('1000')
  const [retained, setRetained] = useState('300')
  const [selection, select] = useState('')
  const courtId = profile.courts.some((c) => c.courtId === selection) ? selection : ''
  const bs = profile.commissionType === '% of BS Commission'
  const amount = bs ? retained : premium
  const valid = /^(?:\d+|\d*\.\d{1,2})$/.test(amount)
  const sample = { premium: Number(premium), retained: Number(retained), courtId }
  return (
    <div className="profile-preview">
      <h3>Test commission</h3>
      <p>Sample amounts stay in this preview. A dash means no rate is set.</p>
      <div className="admin-pair">
        <label className="field">
          {bs ? 'BS retained premium ($)' : 'Bond premium ($)'}
          <input
            inputMode="decimal"
            maxLength={12}
            value={amount}
            aria-invalid={!valid}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault()
            }}
            onChange={(e) => (bs ? setRetained : setPremium)(e.target.value)}
          />
        </label>
        <label className="field">
          Test court
          <select value={courtId} onChange={(e) => select(e.target.value)}>
            <option value="">Default rates</option>
            {profile.courts.map((row) => (
              <option value={row.courtId} key={row.courtId}>
                {referenceName(courts.get(row.courtId))}
              </option>
            ))}
          </select>
        </label>
      </div>
      <output aria-live="polite">
        {valid
          ? ['New', 'Renewal'].map((label, i) => {
              const line = estimateCommission(profile, { ...sample, renewal: i === 1 })
              return (
                <span key={label}>
                  {label} {line && '· ' + line.rate + '%'}
                  <strong>{line ? usd(line.estimate) : '—'}</strong>
                </span>
              )
            })
          : 'Use a positive amount or zero with up to two decimal places.'}
      </output>
    </div>
  )
}

function CommissionFields({ profile, update, references }: SectionProps & { references: Reference[] }) {
  const available = references.filter((r) => r.kind === 'Court')
  const courts = new Map(available.map((r) => [r.id, r]))
  const selected = new Set(profile.courts.map((row) => row.courtId))
  const choices = available.filter((r) => !r.inactive && !selected.has(r.id))
  return (
    <>
      <p>
        Choose <strong>Use employee rates</strong> in a sales commission report to apply these settings.
      </p>
      <div className="profile-rates">
        <label className="field">
          Commission type
          <select
            value={profile.commissionType}
            onChange={(e) => update({ commissionType: e.target.value as ProfileSettings['commissionType'] })}
          >
            {commissionTypes.map((type) => (
              <option key={type}>{type}</option>
            ))}
          </select>
        </label>
        {rates.map(([key, label]) => (
          <label key={key} className="field">
            {label}
            <Percent value={profile[key]} change={(value) => update({ [key]: value })} />
          </label>
        ))}
      </div>
      <div>
        <h3>Assigned courts</h3>
        <p>Leave a court rate blank to use the default above. Enter 0 for no commission.</p>
      </div>
      <select
        aria-label="Add a court"
        value=""
        disabled={!choices.length}
        onChange={(e) => {
          const row = { courtId: e.target.value, newPercent: null, renewalPercent: null }
          if (row.courtId) update({ courts: [...profile.courts, row] })
        }}
      >
        <option value="">{choices.length ? 'Add a court…' : 'No additional active courts'}</option>
        {choices.map((r) => (
          <option value={r.id} key={r.id}>
            {[r.name, r.branch].filter(Boolean).join(' · ')}
          </option>
        ))}
      </select>
      {profile.courts.length > 0 && (
        <table className="profile-courts" aria-label="Assigned courts and commission rates">
          <thead>
            <tr>
              <th scope="col">Court / type</th>
              <th scope="col">County / branch</th>
              {rates.map(([key, label]) => (
                <th key={key} scope="col">
                  {label}
                </th>
              ))}
              <th scope="col" aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {profile.courts.map((row) => {
              const court = courts.get(row.courtId)
              const name = referenceName(court)
              return (
                <tr key={row.courtId}>
                  <td data-label="Court / type">
                    {name}
                    <small>{court?.courtType || '—'}</small>
                  </td>
                  <td data-label="County / branch">
                    {court?.county || '—'}
                    <small>{court?.branch || '—'}</small>
                  </td>
                  {rates.map(([key, label]) => (
                    <td key={key} data-label={label}>
                      <Percent
                        label={label + ' for ' + name}
                        placeholder={String(profile[key] ?? '—')}
                        value={row[key]}
                        change={(value) =>
                          update({
                            courts: profile.courts.map((item) =>
                              item === row ? { ...item, [key]: value } : item,
                            ),
                          })
                        }
                      />
                    </td>
                  ))}
                  <td>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={'Remove ' + name}
                      onClick={() => update({ courts: profile.courts.filter((item) => item !== row) })}
                    >
                      <Trash2 />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <CommissionPreview profile={profile} courts={courts} />
    </>
  )
}

export function ProfileFields({
  ctx,
  user,
  change,
}: {
  ctx: Context
  user: AdminUser
  change: (user: AdminUser) => void
}) {
  const current = { ...blankProfileSettings, ...user.profile }
  const profile =
    fullName(current) === user.name.trim() ? current : { ...current, ...splitProfileName(user.name) }
  const references = ctx.data.references
  const sureties = references.filter(
    (r) => r.kind === 'Surety' && (!r.inactive || r.id === profile.nonBSSuretyId),
  )
  function update(patch: Partial<ProfileSettings>) {
    const next = { ...profile, ...patch }
    const name = names.some(([key]) => key in patch) ? fullName(next) : user.name
    change({ ...user, name, profile: next })
  }
  return (
    <div className="profile-fields">
      <div className="admin-checks">
        <label>
          <input
            type="checkbox"
            checked={profile.isUnderwriter}
            onChange={(e) => update({ isUnderwriter: e.target.checked })}
          />
          Is underwriter
        </label>
      </div>
      <details
        className="admin-rights profile-section"
        onInvalidCapture={(e) => (e.currentTarget.open = true)}
      >
        <summary>Contact, employment &amp; defaults</summary>
        <div className="profile-content">
          <p>Use fictional details only. Editing these names also updates Full name.</p>
          <div className="profile-trio">
            {names.map(([key, label]) => (
              <label className="field" key={key}>
                {label}
                <input
                  maxLength={120}
                  value={profile[key]}
                  onChange={(e) => update({ [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <div className="admin-pair">
            {contact.map(([key, label, maxLength, pattern, title]) => (
              <label key={key} className="field">
                {label}
                <input
                  type={key === 'phone' ? 'tel' : 'text'}
                  value={profile[key]}
                  maxLength={maxLength}
                  pattern={pattern}
                  title={title}
                  onChange={(e) =>
                    update({ [key]: key === 'state' ? e.target.value.toUpperCase() : e.target.value })
                  }
                />
              </label>
            ))}
          </div>
          <div className="profile-trio">
            {dates.map(([key, label]) => (
              <label className="field" key={key}>
                {label}
                <input
                  type="date"
                  value={profile[key]}
                  min={key === 'terminationDate' ? profile.startDate : undefined}
                  max={key === 'startDate' ? profile.terminationDate : undefined}
                  onChange={(e) => update({ [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <label className="field">
            Non-BS surety
            <select value={profile.nonBSSuretyId} onChange={(e) => update({ nonBSSuretyId: e.target.value })}>
              <option value="">None</option>
              {profile.nonBSSuretyId && !sureties.some((r) => r.id === profile.nonBSSuretyId) && (
                <option value={profile.nonBSSuretyId}>Unavailable</option>
              )}
              {sureties.map((r) => (
                <option key={r.id} value={r.id}>
                  {referenceName(r)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Default message body
            <textarea
              rows={3}
              maxLength={4000}
              value={profile.messageBody}
              onChange={(e) => update({ messageBody: e.target.value })}
            />
          </label>
        </div>
      </details>
      <details
        className="admin-rights profile-section"
        onInvalidCapture={(e) => (e.currentTarget.open = true)}
      >
        <summary>Commissions &amp; court assignments · {profile.courts.length}</summary>
        <div className="profile-content">
          <CommissionFields profile={profile} update={update} references={references} />
        </div>
      </details>
    </div>
  )
}
