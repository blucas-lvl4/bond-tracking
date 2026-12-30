import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Building2,
  Check,
  ChevronDown,
  CreditCard,
  FileText,
  Mail,
  MapPin,
  NotebookText,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react'
import { classes, type AdminOffice, type Context } from './types'
import {
  blankOfficeSettings,
  type InvoiceText,
  type OfficeSettings,
  type PaymentRecommendation,
} from './officeTypes'
import './office-settings.css'

function Group({
  title,
  detail,
  icon: Icon,
  children,
}: {
  title: string
  detail: string
  icon: LucideIcon
  children: ReactNode
}) {
  return (
    <details
      onInvalidCapture={(e) => {
        e.currentTarget.open = true
      }}
    >
      <summary>
        <Icon size={17} />
        <span>
          {title}
          <small>{detail}</small>
        </span>
        <ChevronDown className="office-chevron" size={16} />
      </summary>
      <div className="office-fields">{children}</div>
    </details>
  )
}

function Recipients({
  label,
  values,
  change,
}: {
  label: string
  values: string[]
  change: (values: string[]) => void
}) {
  // Keep a typed address in the office draft, even if Save is clicked before Add.
  const [typing, setTyping] = useState(false)
  const entry = useRef<HTMLInputElement>(null)
  const chips = typing ? values.slice(0, -1) : values
  const draft = typing ? values.at(-1) || '' : ''
  function add() {
    const field = entry.current!
    if (draft && field.reportValidity()) {
      change([...chips, draft.trim().toLowerCase()])
      setTyping(false)
    }
    field.focus()
  }
  return (
    <div className="office-recipients">
      <div>
        <label className="field">
          {label} recipients
          <input
            type="email"
            maxLength={254}
            disabled={chips.length >= 50}
            pattern=".+@.+[.].+"
            placeholder="name@example.com"
            value={draft}
            onChange={(e) => {
              const value = e.target.value
              setTyping(!!value)
              change(value ? [...chips, value] : chips)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              add()
            }}
            ref={(node) => {
              entry.current = node
              const [name] = draft.split('@')
              const invalid =
                name.length > 64 || name.startsWith('.') || name.endsWith('.') || name.includes('..')
              const duplicate = chips.includes(draft.trim().toLowerCase())
              node?.setCustomValidity(
                invalid
                  ? 'Enter a valid email address.'
                  : duplicate
                    ? 'This address is already on the list.'
                    : '',
              )
            }}
          />
        </label>
        <button
          type="button"
          className="btn"
          aria-label={'Add ' + label + ' recipient'}
          disabled={!draft}
          onClick={add}
        >
          <Plus /> Add
        </button>
      </div>
      {!!chips.length && (
        <ul aria-label={label + ' recipients'}>
          {chips.map((email, i) => (
            <li key={email}>
              {email}
              <button
                type="button"
                aria-label={'Remove ' + email + ' from ' + label}
                onClick={() => change(values.filter((_, j) => j !== i))}
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function MessageStatus({ active, change }: { active: boolean; change: (active: boolean) => void }) {
  return (
    <label className="field">
      Status
      <select value={active ? 'active' : 'inactive'} onChange={(e) => change(e.target.value === 'active')}>
        <option value="active">Active</option>
        <option value="inactive">Inactive</option>
      </select>
    </label>
  )
}

type Message = InvoiceText | PaymentRecommendation

function MessageTable<T extends Message>({
  label,
  rows,
  change,
  next,
  children,
}: {
  label: string
  rows: T[]
  change: (rows: T[]) => void
  next?: T
  children: (row: T, update: (patch: Partial<T>) => void) => ReactNode
}) {
  const [editing, edit] = useState<number>()
  const editor = useRef<HTMLTableCellElement>(null)
  function done() {
    const invalid = editor.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(':invalid')
    if (invalid) invalid.reportValidity()
    else edit(undefined)
  }
  return (
    <>
      {!!rows.length && (
        <table aria-label={label + ' by bond class'} className="office-messages">
          <thead>
            <tr>
              <th scope="col">Bond class</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          {rows.map((row, i) => {
            const update = (patch: Partial<T>) =>
              change(rows.map((r, j) => (i === j ? { ...r, ...patch } : r)))
            const open = editing === i
            const type = 'type' in row ? row.type || 'All types' : ''
            const target = [label, row.category, type].filter(Boolean).join(' · ')
            return (
              <tbody key={i}>
                <tr>
                  <td>
                    <strong>{row.category === 'ALL' ? 'All classes' : row.category}</strong>
                    <small>
                      {type || ('invoiceText' in row && (row.invoiceText || row.address || row.emailBody))}
                    </small>
                  </td>
                  <td>
                    <span className={'badge ' + (row.active ? 'status-open' : '')}>
                      {row.active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td>
                    <div className="admin-actions">
                      <button
                        type="button"
                        className="btn small"
                        aria-label={(open ? 'Done editing ' : 'Edit ') + target}
                        aria-expanded={open}
                        disabled={!open && editing !== undefined}
                        onClick={() => (open ? done() : edit(i))}
                      >
                        {open ? <Check /> : <Pencil />} {open ? 'Done' : 'Edit'}
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Remove"
                        aria-label={'Remove ' + target}
                        disabled={!open && editing !== undefined}
                        onClick={() => {
                          edit(undefined)
                          change(rows.filter((_, j) => j !== i))
                        }}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </td>
                </tr>
                {open && (
                  <tr>
                    <td colSpan={3} ref={editor}>
                      <div className="admin-pair">{children(row, update)}</div>
                    </td>
                  </tr>
                )}
              </tbody>
            )
          })}
        </table>
      )}
      {next && editing === undefined && (
        <button
          type="button"
          className="btn small"
          onClick={() => {
            edit(rows.length)
            change([...rows, next])
          }}
        >
          <Plus /> Add {label}
        </button>
      )}
    </>
  )
}

function InvoiceTexts({ rows, change }: { rows: InvoiceText[]; change: (rows: InvoiceText[]) => void }) {
  const categories = ['ALL', ...classes]
  const available = categories.filter((name) => !rows.some((row) => row.category === name))
  return (
    <MessageTable
      label="invoice text"
      rows={rows}
      next={
        available.length
          ? { category: available[0], active: true, invoiceText: '', address: '', emailBody: '' }
          : undefined
      }
      change={change}
    >
      {(row, update) => (
        <>
          <label className="field">
            Bond class
            <select autoFocus value={row.category} onChange={(e) => update({ category: e.target.value })}>
              {categories.map((name) => (
                <option key={name} value={name} disabled={name !== row.category && !available.includes(name)}>
                  {name === 'ALL' ? 'All classes' : name}
                </option>
              ))}
            </select>
          </label>
          <MessageStatus active={row.active} change={(active) => update({ active })} />
          <label className="field admin-wide">
            Invoice text
            <textarea
              rows={3}
              maxLength={2000}
              ref={(node) =>
                node?.setCustomValidity(
                  row.invoiceText.trim() || row.address.trim() || row.emailBody.trim()
                    ? ''
                    : 'Enter invoice text, an address or an email body.',
                )
              }
              value={row.invoiceText}
              onChange={(e) => update({ invoiceText: e.target.value })}
            />
          </label>
          <label className="field admin-wide">
            Invoice address
            <textarea
              rows={2}
              maxLength={500}
              value={row.address}
              onChange={(e) => update({ address: e.target.value })}
            />
          </label>
          <label className="field admin-wide">
            Email body
            <textarea
              rows={4}
              maxLength={4000}
              value={row.emailBody}
              onChange={(e) => update({ emailBody: e.target.value })}
            />
          </label>
        </>
      )}
    </MessageTable>
  )
}

function Payments({
  rows,
  change,
  ctx,
}: {
  rows: PaymentRecommendation[]
  change: (rows: PaymentRecommendation[]) => void
  ctx: Context
}) {
  const types = ctx.data.references.filter((r) => r.kind === 'Bond type' && !r.inactive)
  function available(category: string, current?: PaymentRecommendation) {
    const options = [
      '',
      ...types
        .filter((r) => r.category === category)
        .map((r) => r.name)
        .sort(),
    ]
    if (current?.category === category && !options.includes(current.type)) options.push(current.type)
    return options.filter(
      (type) => !rows.some((r) => r !== current && r.category === category && r.type === type),
    )
  }
  const category =
    classes.find((name) => available(name).includes('')) || classes.find((name) => available(name).length)
  return (
    <MessageTable
      label="recommendation"
      rows={rows}
      next={
        category && rows.length < 100
          ? { category, type: available(category)[0], active: true, achCheck: '', cardGooglePay: '' }
          : undefined
      }
      change={change}
    >
      {(row, update) => (
        <>
          <label className="field">
            Bond class
            <select
              autoFocus
              value={row.category}
              onChange={(e) => update({ category: e.target.value, type: available(e.target.value, row)[0] })}
            >
              {classes.map((name) => (
                <option key={name} disabled={!available(name, row).length}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <MessageStatus active={row.active} change={(active) => update({ active })} />
          <label className="field admin-wide">
            Bond type
            <select value={row.type} onChange={(e) => update({ type: e.target.value })}>
              {available(row.category, row).map((type) => (
                <option key={type} value={type}>
                  {type || 'All types'}
                </option>
              ))}
            </select>
          </label>
          <label className="field admin-wide">
            ACH / check message
            <textarea
              rows={3}
              maxLength={1000}
              ref={(node) =>
                node?.setCustomValidity(
                  row.achCheck.trim() || row.cardGooglePay.trim()
                    ? ''
                    : 'Enter at least one payment message.',
                )
              }
              value={row.achCheck}
              onChange={(e) => update({ achCheck: e.target.value })}
            />
          </label>
          <label className="field admin-wide">
            Card / Google Pay message
            <textarea
              rows={3}
              maxLength={1000}
              value={row.cardGooglePay}
              onChange={(e) => update({ cardGooglePay: e.target.value })}
            />
          </label>
        </>
      )}
    </MessageTable>
  )
}

async function rasterizeLogo(file: File) {
  if (!file.size || file.size >= 1024 * 1024) throw new Error('Choose a logo smaller than 1 MB.')
  const header = new DataView(await file.slice(0, 24).arrayBuffer())
  const png =
    file.type === 'image/png' &&
    header.byteLength === 24 &&
    header.getUint32(0) === 0x89504e47 &&
    header.getUint32(4) === 0x0d0a1a0a
  const jpeg =
    file.type === 'image/jpeg' &&
    header.byteLength >= 3 &&
    header.getUint16(0) === 0xffd8 &&
    header.getUint8(2) === 0xff
  if (!png && !jpeg) throw new Error('Choose a PNG or JPEG image.')
  if (png && header.getUint32(16) * header.getUint32(20) > 16_777_216)
    throw new Error('Choose a smaller image, up to 16 megapixels.')
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Unable to resize this logo.')
    let scale = Math.min(1, 256 / bitmap.width, 112 / bitmap.height)
    for (let i = 0; i < 5; i++) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      context.imageSmoothingQuality = 'high'
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const image = canvas.toDataURL('image/png')
      if (image.startsWith('data:image/png;base64,') && image.length <= 65536) return image
      scale *= 0.8
    }
    throw new Error('Choose a simpler logo that fits within 64 KiB.')
  } finally {
    bitmap.close()
  }
}

function OfficeLogo({
  settings,
  update,
}: {
  settings: OfficeSettings
  update: (patch: Partial<OfficeSettings>) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // A user can continue editing the office while the image is being decoded.
  const commit = useRef(update)
  useLayoutEffect(() => {
    commit.current = update
  }, [update])
  const custom = settings.logo === 'custom'
  const Logo = settings.logo === 'building' ? Building2 : settings.logo === 'shield' ? ShieldCheck : null
  function select(logo: OfficeSettings['logo']) {
    setError('')
    update({ logo, logoImage: '' })
  }
  async function upload(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = ''
    if (!file || busy) return
    input.setCustomValidity('Wait for the logo to finish processing.')
    setBusy(true)
    setError('')
    try {
      const logoImage = await rasterizeLogo(file)
      if (input.isConnected) commit.current({ logo: 'custom', logoImage })
    } catch (error) {
      setError(
        error instanceof Error && !(error instanceof DOMException)
          ? error.message
          : 'Choose a readable PNG or JPEG image.',
      )
    } finally {
      input.setCustomValidity('')
      setBusy(false)
    }
  }
  return (
    <>
      <label className="field">
        Logo
        <select
          disabled={busy}
          value={settings.logo}
          onChange={(e) => select(e.target.value as OfficeSettings['logo'])}
        >
          <option value="text">Text only</option>
          <option value="shield">Shield</option>
          <option value="building">Building</option>
          {custom && <option value="custom">Uploaded image</option>}
        </select>
      </label>
      <div className="office-logo" aria-label="Logo preview">
        {custom && <img src={settings.logoImage} alt="Uploaded office logo" />}
        {Logo && <Logo size={21} />}
        <strong>{settings.companyName.trim() || 'Bond Services'}</strong>
      </div>
      <div className="office-logo-actions admin-wide">
        <label className="btn small office-upload">
          <Upload />
          {busy ? 'Processing…' : custom ? 'Replace logo' : 'Upload logo'}
          <input
            type="file"
            accept="image/png,image/jpeg"
            aria-disabled={busy}
            onClick={(e) => {
              if (busy) e.preventDefault()
            }}
            onChange={(e) => void upload(e.currentTarget)}
          />
        </label>
        {custom && (
          <button type="button" className="text-link" disabled={busy} onClick={() => select('text')}>
            Remove logo
          </button>
        )}
        <small>PNG or JPEG under 1 MB. Resized to fit 256 × 112 px.</small>
        {error && (
          <span className="danger admin-wide" role="alert">
            {error}
          </span>
        )}
      </div>
    </>
  )
}

type TextField = {
  [K in keyof OfficeSettings]: OfficeSettings[K] extends string ? K : never
}[keyof OfficeSettings]

export function OfficeSettingsFields({
  office,
  change,
  ctx,
}: {
  office: AdminOffice
  change: (office: AdminOffice) => void
  ctx: Context
}) {
  const s = { ...blankOfficeSettings, ...office.settings }
  const update = (patch: Partial<OfficeSettings>) => change({ ...office, settings: { ...s, ...patch } })
  function field(key: TextField, label: string, maxLength: number, rows?: number) {
    const props = {
      maxLength,
      value: s[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        update({ [key]: e.target.value }),
    }
    return (
      <label className="field">
        {label}
        {rows ? (
          <textarea {...props} rows={rows} />
        ) : (
          <input
            {...props}
            type={key === 'fax' ? 'tel' : 'text'}
            pattern={
              key === 'mailState' ? '[A-Za-z]{2}' : key === 'mailZip' ? '[0-9]{5}(-[0-9]{4})?' : undefined
            }
            placeholder={key === 'officeIp' ? '192.0.2.1' : undefined}
          />
        )}
      </label>
    )
  }
  const mail = [s.mailTo, s.mailCity, s.mailState, s.mailZip].filter(Boolean).join(' · ')
  const count = (rows: Message[]) =>
    rows.length ? rows.filter((r) => r.active).length + ' of ' + rows.length + ' active' : ''
  return (
    <>
      <div className="admin-pair">
        {field('companyName', 'Company name', 150)}
        {field('fax', 'Fax', 30)}
      </div>
      <div className="office-settings">
        <Group
          title="Invoice mailing address"
          icon={MapPin}
          detail={mail || 'Mail to, city, state and ZIP code'}
        >
          {field('mailTo', 'Mail to', 300, 2)}
          <div className="office-city">
            {field('mailCity', 'Mailing city', 100)}
            {field('mailState', 'Mailing state', 2)}
            {field('mailZip', 'Mailing ZIP code', 10)}
          </div>
          <button
            type="button"
            className="text-link"
            onClick={() =>
              update({
                mailTo: office.address,
                mailCity: office.city,
                mailState: office.state,
                mailZip: office.zip,
              })
            }
          >
            Copy street address
          </button>
        </Group>
        <Group
          title="Agency and contact"
          icon={Building2}
          detail="Contact, logo, license, agency codes and office IP"
        >
          <div className="admin-pair">
            {field('contactName', 'Contact name', 120)}
            {field('contactTitle', 'Contact title', 120)}
            {field('hccCode', 'HCC accounting code', 50)}
            {field('suretecCode', 'SureTec agency code', 50)}
            {field('licenseNumber', 'Agency license number', 50)}
            {field('officeIp', 'Office IP (reference only)', 45)}
            <OfficeLogo settings={s} update={update} />
          </div>
        </Group>
        <Group
          title="Packages, notices and reports"
          icon={Mail}
          detail="Default message, signatures and recipients"
        >
          {field('packageMessage', 'Default package message', 2000, 3)}
          <div className="admin-pair">
            {field('noticePreparer', 'Special notice preparer', 120)}
            {field('noticeSignatory', 'Special notice signatory', 120)}
          </div>
          <p>
            Press Enter or Add after each address. The demo saves these settings without sending emails or
            reports.
          </p>
          <Recipients
            label="NNP / NOS"
            values={s.noticeRecipients}
            change={(noticeRecipients) => update({ noticeRecipients })}
          />
          <div className="admin-checks admin-grants">
            <label>
              <input
                type="checkbox"
                checked={s.monthlySubagentReport}
                onChange={(e) => update({ monthlySubagentReport: e.target.checked })}
              />
              Receive monthly subagent report
            </label>
          </div>
          <Recipients
            label="Monthly report"
            values={s.monthlyRecipients}
            change={(monthlyRecipients) => update({ monthlyRecipients })}
          />
        </Group>
        <Group
          title="Invoice text by class"
          icon={FileText}
          detail={count(s.invoiceTexts) || 'Text, address and email body'}
        >
          <p>Choose All classes for the default. An active entry for a specific class replaces it.</p>
          <InvoiceTexts rows={s.invoiceTexts} change={(invoiceTexts) => update({ invoiceTexts })} />
        </Group>
        <Group
          title="Invoice report notes"
          icon={NotebookText}
          detail={[s.leftNoteTitle, s.rightNoteTitle].filter(Boolean).join(' · ') || 'Left and right notes'}
        >
          <div className="admin-pair">
            <div className="office-fields">
              {field('leftNoteTitle', 'Left note title', 100)}
              {field('leftNoteDescription', 'Left note description', 1000, 4)}
            </div>
            <div className="office-fields">
              {field('rightNoteTitle', 'Right note title', 100)}
              {field('rightNoteDescription', 'Right note description', 1000, 4)}
            </div>
          </div>
        </Group>
        <Group
          title="Payment recommendations"
          icon={CreditCard}
          detail={count(s.paymentRecommendations) || 'ACH, check, card and Google Pay messages'}
        >
          <p>Choose All types for the class default. An active entry for a specific bond type replaces it.</p>
          <Payments
            ctx={ctx}
            rows={s.paymentRecommendations}
            change={(paymentRecommendations) => update({ paymentRecommendations })}
          />
        </Group>
      </div>
    </>
  )
}
