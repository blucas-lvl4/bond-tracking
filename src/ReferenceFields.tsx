import { useId, useState, type ReactNode } from 'react'
import {
  Building2,
  CircleDollarSign,
  Copy,
  FileText,
  Landmark,
  MapPin,
  Settings2,
  Upload,
} from 'lucide-react'
import { classes, type Reference, type Context, type ProbatePackage } from './types'
import { Choices, Details, Section } from './RecordUi'
import { blankProbate, locationText } from './maintenanceData'
import { rasterizeLogo } from './rasterizeLogo'
import { tableCodes } from './codeTables'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const amount = (n?: number | null) => (n == null ? '—' : money.format(n))
const allowed = (flag?: boolean) => (flag === undefined ? 'Not set' : flag ? 'Yes' : 'No')
const names = { Court: 'Short name', Surety: 'Company name', 'Bond type': 'Description' }
const probateTexts = {
  principalType: 'Principal type',
  obligeeType: 'Obligee type',
  obligeePortion: 'Obligee portion on bond',
  estate: 'Estate',
}
const probateFlags = {
  guardianship: 'Conservatorship or guardianship',
  trust: 'Trust bond',
  veterans: 'Veterans Administration bond',
}
const textKeys = Object.keys(probateTexts) as (keyof typeof probateTexts)[]
const flagKeys = Object.keys(probateFlags) as (keyof typeof probateFlags)[]

export function ReferenceInfo({
  record: r,
  demo,
  pricing,
  manager,
}: {
  record: Reference
  demo: boolean
  pricing: boolean
  manager: boolean
}) {
  const type = r.kind === 'Bond type',
    court = r.kind === 'Court',
    surety = r.kind === 'Surety'
  const rows: [string, ReactNode][] = [['Code', r.code]]
  if (type)
    rows.push(
      ['Bond class', r.category],
      ['Default term', r.term + (r.term === 1 ? ' year' : ' years')],
      ['Lead time', r.lead + ' days'],
    )
  if (demo) {
    rows.push(['Status', r.inactive ? 'Inactive' : 'Active'])
    if (type) {
      rows.push(
        ['Auto renew', allowed(r.autoRenew)],
        ['Invoice principal label', r.principalLabel || 'Principal'],
      )
      if (pricing) rows.push(['Minimum earned premium', amount(r.minEarnedPremium)])
    }
    if (court)
      rows.push(
        ['Court type', r.courtType],
        ['Branch', r.branch],
        ['County', r.county],
        ['Assigned underwriter', r.underwriter],
        ['Commission', allowed(r.commission)],
      )
    if (surety) {
      if (pricing)
        rows.push(
          ['Default surety commission', r.defaultCommission == null ? '—' : r.defaultCommission + '%'],
          ['Minimum premium', amount(r.minimumPremium)],
        )
      if (manager) rows.push(['HCC access', allowed(r.hccAccess)])
      rows.push(['Additional bond line', r.bondLine])
    }
    if (!type) rows.push(['Phone', r.phone], ['Fax', r.fax], ['Email address', r.email])
  }
  const pack = r.probate
  return (
    <>
      {r.archive && (
        <p className="bs-info">
          Archived by {r.archive.by} · {new Date(r.archive.at).toLocaleString()}
          <br />
          {r.archive.reason}
        </p>
      )}
      <Section
        title={type ? 'Bond type settings' : court ? 'Court information' : 'Company information'}
        icon={type ? <Settings2 /> : court ? <Landmark /> : <Building2 />}
      >
        {r.logoImage && <img className="mt-logo" alt="Surety logo" src={r.logoImage} />}
        <Details rows={rows} />
      </Section>
      {type && pack && r.category === 'Probate' && (
        <Section title="Probate package information" icon={<FileText />}>
          <Details
            rows={[
              ...textKeys.map((k) => [probateTexts[k], pack[k]] as [string, string]),
              ['Testate', pack.testate],
              ...flagKeys.map((k) => [probateFlags[k], allowed(pack[k])] as [string, string]),
            ]}
          />
        </Section>
      )}
      {!type && demo && (
        <Section title="Addresses" icon={<MapPin />}>
          <Details
            rows={
              court
                ? [
                    ['Physical address', locationText(r)],
                    ['Mailing address', locationText(r, true)],
                  ]
                : [['Address', locationText(r)]]
            }
          />
        </Section>
      )}
      {surety && r.notes && (
        <Section title="Notes" icon={<FileText />}>
          <p className="mt-notes">{r.notes}</p>
        </Section>
      )}
    </>
  )
}

type StringKey = {
  [K in keyof Reference]-?: NonNullable<Reference[K]> extends string ? K : never
}[keyof Reference]
type Props = {
  ctx: Context
  record: Reference
  locked: string
  change: (r: Reference) => void
  uploading: boolean
  busyLogo: (value: boolean) => void
}
export function ReferenceFields({ ctx, record: r, locked, change, uploading, busyLogo }: Props) {
  const prefix = useId()
  const [recordHasCode] = useState(!!r.code)
  const { data, log } = ctx
  const demo = data.demo && !data.staging
  const [error, fail] = useState('')
  const type = r.kind === 'Bond type',
    court = r.kind === 'Court',
    surety = r.kind === 'Surety'
  const pack = r.probate || blankProbate
  const patch = (fields: Partial<Reference>) => change({ ...r, ...fields })
  const updateProbate = (fields: Partial<ProbatePackage>) => patch({ probate: { ...pack, ...fields } })
  function text(
    k: StringKey,
    label: string,
    options: { required?: boolean; wide?: boolean; list?: string; disabled?: boolean; max?: number } = {},
  ) {
    return (
      <label key={k} className={'field' + (options.wide ? ' bs-wide' : '')}>
        {label}
        {options.required ? ' *' : ''}
        <input
          type={k === 'email' ? 'email' : k === 'phone' || k === 'fax' ? 'tel' : 'text'}
          value={r[k] || ''}
          required={options.required}
          maxLength={options.max || 250}
          disabled={options.disabled}
          list={options.list}
          onChange={(e) => patch({ [k]: e.target.value })}
        />
      </label>
    )
  }
  function number(
    k: 'term' | 'lead' | 'minEarnedPremium' | 'defaultCommission' | 'minimumPremium',
    label: string,
    max = 9999999999,
  ) {
    const integer = k === 'term' || k === 'lead'
    return (
      <label className="field">
        {label}
        {integer ? ' *' : ''}
        <input
          type="number"
          min={0}
          max={max}
          step={integer ? 1 : 0.01}
          required={integer}
          value={r[k] ?? ''}
          onChange={(e) => patch({ [k]: e.target.value === '' ? null : Number(e.target.value) })}
        />
      </label>
    )
  }
  function flag(k: 'autoRenew' | 'commission' | 'hccAccess', label: string) {
    return (
      <label className="mt-check">
        <input type="checkbox" checked={!!r[k]} onChange={(e) => patch({ [k]: e.target.checked })} />
        {label}
      </label>
    )
  }
  function address(mail: boolean) {
    const k = mail ? 'mailAddress' : 'address'
    const required = surety && !r.id
    return (
      <div className="bs-grid">
        <label className="field bs-wide">
          {surety ? 'Address line 1' : mail ? 'Mailing address' : 'Physical address'}
          {required ? ' *' : ''}
          <textarea
            rows={2}
            maxLength={250}
            required={required}
            value={r[k] || ''}
            onChange={(e) => patch({ [k]: e.target.value })}
          />
        </label>
        {surety && text('address2', 'Address line 2', { wide: true })}
        {text(mail ? 'mailCity' : 'city', mail ? 'Mailing city' : 'City')}
        <div className="bs-grid">
          {text(mail ? 'mailState' : 'state', mail ? 'Mailing state' : 'State')}
          {text(mail ? 'mailZip' : 'zip', mail ? 'Mailing ZIP' : 'ZIP code', { max: 20 })}
        </div>
      </div>
    )
  }
  async function upload(file: File) {
    fail('')
    busyLogo(true)
    try {
      const logoImage = await rasterizeLogo(file)
      patch({ logoImage })
      void log('Prepared surety logo', r.id || 'New surety')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      busyLogo(false)
    }
  }
  return (
    <>
      {locked && (
        <p className="bs-info">
          This record is used by {locked}. {type ? 'Its name and class are locked.' : 'Its name is locked.'}
        </p>
      )}
      <Section
        title={type ? 'Bond type' : court ? 'Court information' : 'General information'}
        icon={type ? <FileText /> : court ? <Landmark /> : <Building2 />}
      >
        <div className="bs-grid">
          {text('name', names[r.kind], { required: true, wide: true, disabled: !!locked })}
          {text('code', 'Code', {
            required: true,
            max: 80,
            disabled: !!(demo && type && r.id && recordHasCode),
          })}
          {demo && (
            <label className="field">
              Status
              <select
                value={r.inactive ? 'Inactive' : 'Active'}
                onChange={(e) => patch({ inactive: e.target.value === 'Inactive' })}
              >
                <option>Active</option>
                <option>Inactive</option>
              </select>
            </label>
          )}
          {type && (
            <>
              <label className="field">
                Bond class *
                <select
                  disabled={!!locked}
                  value={r.category}
                  onChange={(e) => patch({ category: e.target.value })}
                >
                  <Choices values={classes} current={r.category} />
                </select>
              </label>
              {demo && flag('autoRenew', 'Auto renew')}
              {number('term', 'Default term (years)', 100)}
              {number('lead', 'Lead time (days)', 3650)}
              {demo && number('minEarnedPremium', 'Minimum earned premium ($)')}
              {demo && text('principalLabel', 'Invoice principal label')}
            </>
          )}
          {court && demo && (
            <>
              {text('courtType', 'Court type', { required: !r.id, list: prefix + '-types' })}
              <datalist id={prefix + '-types'}>
                {tableCodes(data)
                  .filter((c) => c.kind === 'court' && c.active)
                  .map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.code}
                    </option>
                  ))}
              </datalist>
              {text('branch', 'Branch')}
              {text('county', 'County')}
              {text('underwriter', 'Assigned underwriter', { list: prefix + '-writers' })}
              <datalist id={prefix + '-writers'}>
                {[
                  ...new Set([
                    ...data.bonds.map((b) => b.underwriter).filter(Boolean),
                    ...(data.staffNames || []).filter((s) => s.underwriter).map((s) => s.name),
                  ]),
                ]
                  .sort()
                  .map((w) => (
                    <option key={w}>{w}</option>
                  ))}
              </datalist>
              {flag('commission', 'Commission')}
            </>
          )}
          {demo && surety && flag('hccAccess', 'HCC access')}
          {demo && !type && (
            <>
              {text('email', 'Email address', { wide: true })}
              {text('phone', 'Phone number')}
              {text('fax', 'Fax')}
            </>
          )}
        </div>
        {demo && r.inactive && (
          <p className="muted">
            Existing assignments are kept. Inactive records are excluded from new assignments.
          </p>
        )}
        {demo && r.autoRenew && (
          <p className="muted">Auto renew is a reminder in this demo. Staff still confirm each renewal.</p>
        )}
      </Section>
      {type && demo && r.category === 'Probate' && (
        <Section title="Probate package information" icon={<FileText />}>
          <div className="bs-grid">
            {textKeys.map((k) => (
              <label className="field" key={k}>
                {probateTexts[k]}
                <input
                  maxLength={250}
                  value={pack[k]}
                  onChange={(e) => updateProbate({ [k]: e.target.value })}
                />
              </label>
            ))}
            <label className="field">
              Testate
              <select
                value={pack.testate}
                onChange={(e) => updateProbate({ testate: e.target.value as ProbatePackage['testate'] })}
              >
                <option value="">Unspecified</option>
                <option>Testate</option>
                <option>Intestate</option>
              </select>
            </label>
          </div>
          <div className="bs-flags">
            {flagKeys.map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={pack[k]}
                  onChange={(e) => updateProbate({ [k]: e.target.checked })}
                />{' '}
                {probateFlags[k]}
              </label>
            ))}
          </div>
        </Section>
      )}
      {demo && surety && (
        <Section title="Surety defaults" icon={<CircleDollarSign />}>
          <div className="bs-grid">
            {number('defaultCommission', 'Default surety commission (%)', 100)}
            {number('minimumPremium', 'Minimum premium ($)')}
            {text('bondLine', 'Additional bond line', { wide: true })}
          </div>
          <small>
            Changing defaults leaves existing bonds unchanged. HCC access is recorded for reference only.
          </small>
        </Section>
      )}
      {demo && !type && (
        <Section title={court ? 'Physical address' : 'Company address'} icon={<MapPin />}>
          {address(false)}
        </Section>
      )}
      {demo && court && (
        <Section
          title="Mailing address"
          icon={<MapPin />}
          action={
            <button
              type="button"
              className="bs-link"
              disabled={!locationText(r)}
              onClick={() => {
                if (
                  locationText(r, true) &&
                  !window.confirm('Replace this mailing address with the physical address?')
                )
                  return
                patch({
                  mailAddress: r.address || '',
                  mailCity: r.city || '',
                  mailState: r.state || '',
                  mailZip: r.zip || '',
                })
                void log('Copied court address', r.id || 'New court')
              }}
            >
              <Copy size={14} />
              Copy physical
            </button>
          }
        >
          {address(true)}
        </Section>
      )}
      {demo && surety && (
        <Section title="Company logo and notes" icon={<Building2 />}>
          {r.logoImage && <img src={r.logoImage} alt="Surety preview" className="mt-logo" />}
          <div className="mt-actions">
            <label className="btn small mt-upload">
              <Upload size={15} />
              {uploading ? 'Processing…' : r.logoImage ? 'Replace logo' : 'Upload logo'}
              <input
                type="file"
                accept="image/png,image/jpeg"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void upload(file)
                }}
              />
            </label>
            {r.logoImage && (
              <button
                type="button"
                className="bs-link"
                onClick={() => {
                  patch({ logoImage: '' })
                  void log('Removed draft surety logo', r.id || 'New surety')
                }}
              >
                Remove logo
              </button>
            )}
            <small>Sample PNG or JPEG under 1 MB</small>
          </div>
          {error && (
            <p role="alert" className="bs-error">
              {error}
            </p>
          )}
          <label className="field">
            Notes
            <textarea
              maxLength={2000}
              rows={3}
              value={r.notes || ''}
              onChange={(e) => patch({ notes: e.target.value })}
            />
          </label>
        </Section>
      )}
    </>
  )
}
