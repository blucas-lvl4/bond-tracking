import { tableCodes } from './codeTables'
import { can, accountStatusFor, accountStatuses } from './common'
import type { Data, Bond, Party, Reference } from './types'

export function CollectionFields({ b, data, change }: { b: Bond; data: Data; change: (b: Bond) => void }) {
  return (
    <>
      <label className="field bs-wide">
        Account status
        <select
          value={b.accountStatus || ''}
          onChange={(e) => change({ ...b, accountStatus: e.target.value })}
        >
          <option value="">
            Automatic
            {can(data, 'billing.read') && ' · ' + accountStatusFor({ ...b, accountStatus: '' }, data)}
          </option>
          {accountStatuses.map((status) => (
            <option key={status}>{status}</option>
          ))}
        </select>
        <small>
          Automatic uses bond status and the oldest unpaid invoice. A manual choice stays in effect until
          cleared.
        </small>
      </label>
      <label className="field">
        Number of terms
        <input
          type="number"
          min={1}
          max={100}
          step={1}
          required
          defaultValue={b.terms ?? 1}
          onChange={(e) =>
            change({
              ...b,
              terms: Number(e.target.value),
              discount: Number(e.target.value) > 1 ? b.discount : 0,
            })
          }
        />
      </label>
      <label className="field">
        Multi-year discount (%)
        <input
          type="number"
          min={0}
          max={100}
          step="0.01"
          disabled={(b.terms || 1) < 2}
          key={String((b.terms || 1) > 1)}
          defaultValue={b.discount || 0}
          onChange={(e) => change({ ...b, discount: Number(e.target.value) })}
        />
      </label>
      <small className="bs-wide">
        Enter the final premium after any discount. Terms and discount are for reference.
      </small>
      <label className="field">
        Sample credit score
        <input
          type="text"
          maxLength={3}
          pattern="[0-9]{1,3}"
          inputMode="numeric"
          disabled={b.flags.includes('No credit')}
          placeholder={b.flags.includes('No credit') ? 'No credit' : 'Fictional score only'}
          value={b.creditScore || ''}
          onChange={(e) => change({ ...b, creditScore: e.target.value })}
        />
      </label>
      <label className="field bs-wide">
        Special invoice note
        <textarea
          rows={2}
          maxLength={1500}
          placeholder="Shown on sample invoices"
          value={b.invoiceNote || ''}
          onChange={(e) => change({ ...b, invoiceNote: e.target.value })}
        />
      </label>
    </>
  )
}
export function ContactFields({
  party: p,
  data,
  change,
}: {
  party: Party
  data: Data
  change: (next: Party) => void
}) {
  const firms = data.parties
    .filter((f) => f.role === 'Law firm' && f.id !== p.id)
    .sort((a, b) => a.name.localeCompare(b.name))
  return (
    <>
      {['Attorney', 'Paralegal'].includes(p.role) && (
        <label className="field bs-wide">
          Linked law firm
          <select
            value={p.firmId || ''}
            onChange={(e) =>
              change({
                ...p,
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
      {(
        [
          ['city', 'City'],
          ['state', 'State'],
          ['zip', 'ZIP code'],
          ['fax', 'Fax'],
          ['branch', 'Branch'],
          ['title', 'Title'],
        ] as const
      )
        .filter(([key]) =>
          key === 'branch'
            ? p.role === 'Law firm'
            : key !== 'title' || ['Attorney', 'Paralegal', 'Law firm'].includes(p.role),
        )
        .map(([key, label]) => (
          <label className="field" key={key}>
            {label}
            <input
              list={key === 'title' ? 'admin-titles' : undefined}
              maxLength={120}
              value={p[key] || ''}
              onChange={(e) => change({ ...p, [key]: e.target.value })}
            />
          </label>
        ))}
      <datalist id="admin-titles">
        {tableCodes(data)
          .filter((c) => c.kind === 'title' && c.active)
          .map((c) => (
            <option key={c.id} value={c.name}>
              {c.code}
            </option>
          ))}
      </datalist>
      {p.role === 'Subagent' && (
        <label className="field">
          Status
          <select
            value={p.inactive ? 'Inactive' : 'Active'}
            onChange={(e) => change({ ...p, inactive: e.target.value === 'Inactive' })}
          >
            <option>Active</option>
            <option>Inactive</option>
          </select>
        </label>
      )}
    </>
  )
}

export function ReferenceFields({
  r,
  data,
  change,
}: {
  r: Reference
  data: Data
  change: (next: Reference) => void
}) {
  return (
    <>
      <div className="bs-grid">
        {(
          [
            ['courtType', 'Court type'],
            ['branch', 'Branch'],
            ['county', 'County'],
            ['underwriter', 'Assigned underwriter'],
            ['address', 'Address'],
            ['phone', 'Phone'],
            ['fax', 'Fax'],
            ['email', 'Email'],
          ] as const
        )
          .filter(
            ([key]) => r.kind === 'Court' || !['courtType', 'county', 'branch', 'underwriter'].includes(key),
          )
          .map(([key, label]) => (
            <label key={key} className={'field ' + (['address', 'email'].includes(key) ? 'bs-wide' : '')}>
              {label}
              <input
                type={key === 'email' ? 'email' : 'text'}
                value={r[key] || ''}
                maxLength={250}
                list={
                  key === 'underwriter' ? 'court-writers' : key === 'courtType' ? 'admin-courts' : undefined
                }
                onChange={(e) => change({ ...r, [key]: e.target.value })}
              />
            </label>
          ))}
        <datalist id="admin-courts">
          {tableCodes(data)
            .filter((c) => c.kind === 'court' && c.active)
            .map((c) => (
              <option key={c.id} value={c.name}>
                {c.code}
              </option>
            ))}
        </datalist>
        <datalist id="court-writers">
          {[
            ...new Set([
              ...data.bonds.map((b) => b.underwriter).filter(Boolean),
              ...(data.staffNames ?? []).filter((s) => s.underwriter).map((s) => s.name),
            ]),
          ]
            .sort()
            .map((w) => (
              <option key={w}>{w}</option>
            ))}
        </datalist>
        <label className="field">
          Status
          <select
            value={r.inactive ? 'Inactive' : 'Active'}
            onChange={(e) => change({ ...r, inactive: e.target.value === 'Inactive' })}
          >
            <option>Active</option>
            <option>Inactive</option>
          </select>
        </label>
      </div>
      <small className="muted">
        Inactive records stay on existing bonds and are excluded from new assignments.
      </small>
    </>
  )
}
