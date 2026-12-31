import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Mail,
  Minus,
  Paperclip,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react'
import { sampleDocuments, samplePdf, type SampleDocument, type Sheet } from './sampleDocuments'
import type { Bond, Context } from './types'
import { can } from './common'
import { demoScans } from './scanFilters'

type Props = { ctx: Context; bond: Bond }
export type LocalPreview = { file: File; type: string }

// Use the file signature for the preview's object URL. Never render arbitrary
// HTML, SVG or a MIME type supplied by a file picker or a response header.
export async function scanType(file: Blob) {
  if (!file.size || file.size > 32 * 1024 * 1024) return ''
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  const prefix = (...bytes: number[]) => bytes.every((byte, i) => head[i] === byte)
  if (prefix(0x25, 0x50, 0x44, 0x46, 0x2d) && /%%EOF\s*$/.test(await file.slice(-1024).text()))
    return 'application/pdf'
  if (prefix(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10)) return 'image/png'
  if (prefix(0xff, 0xd8, 0xff)) return 'image/jpeg'
  return ''
}

export function savePdf(name: string, pages: Sheet[]) {
  const url = URL.createObjectURL(samplePdf(pages))
  const a = document.createElement('a')
  a.download = name
  a.href = url
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export function Paper({ page }: { page: Sheet }) {
  return (
    <svg viewBox="0 0 612 792" fontFamily="Helvetica, Arial, sans-serif" className="sf-sheet">
      {page.map((mark, i) =>
        'text' in mark ? (
          <text
            key={i}
            x={mark.x}
            y={mark.y}
            fill={mark.color}
            fontSize={mark.size}
            fontWeight={mark.bold ? 700 : 400}
          >
            {mark.text}
          </text>
        ) : (
          <rect key={i} x={mark.x} y={mark.y} width={mark.width} height={mark.height} fill={mark.color} />
        ),
      )}
    </svg>
  )
}

function Modal({
  title,
  detail,
  close,
  children,
  wide = false,
}: {
  title: string
  detail: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const element = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = element.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return createPortal(
    <dialog
      ref={element}
      className={'sf-modal bs-window' + (wide ? ' sf-wide' : '')}
      aria-label={title}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="bs-top">
        <div>
          <h2>{title}</h2>
          <small>{detail}</small>
        </div>
        <button className="icon-btn" aria-label="Close preview" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>,
    document.body,
  )
}

function Preview({
  file,
  close,
  download,
  pageTurn,
}: {
  file: SampleDocument
  close: () => void
  download: () => void
  pageTurn: (n: number) => void
}) {
  const [page, setPage] = useState(0)
  const [zoom, setZoom] = useState(100)
  const scroller = useRef<HTMLDivElement>(null)
  function turn(n: number) {
    setPage(n)
    pageTurn(n + 1)
    scroller.current?.scrollTo(0, 0)
  }
  return (
    <Modal title={file.title} detail={file.name + ' · Sample PDF'} close={close} wide>
      <div className="sf-controls">
        <div>
          <button
            className="icon-btn"
            disabled={!page}
            onClick={() => turn(page - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft />
          </button>
          <span aria-live="polite">
            Page {page + 1} of {file.pages.length}
          </span>
          <button
            className="icon-btn"
            disabled={page + 1 === file.pages.length}
            onClick={() => turn(page + 1)}
            aria-label="Next page"
          >
            <ChevronRight />
          </button>
        </div>
        <div>
          <button
            className="icon-btn"
            disabled={zoom <= 75}
            aria-label="Zoom out"
            onClick={() => setZoom(zoom - 25)}
          >
            <Minus />
          </button>
          <button className="bs-link" title="Fit to width" onClick={() => setZoom(100)}>
            {zoom}%
          </button>
          <button
            className="icon-btn"
            disabled={zoom >= 250}
            aria-label="Zoom in"
            onClick={() => setZoom(zoom + 25)}
          >
            <Plus />
          </button>
        </div>
        <button className="btn primary small" onClick={download}>
          <Download />
          Download PDF
        </button>
      </div>
      <div className="sf-canvas" ref={scroller}>
        <div style={{ width: zoom + '%' }}>
          <Paper page={file.pages[page]} />
        </div>
      </div>
    </Modal>
  )
}

export function FilePreview({
  item,
  close,
  opened,
  saved = false,
}: {
  item: LocalPreview
  close: () => void
  opened: () => void
  saved?: boolean
}) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const href = URL.createObjectURL(item.file.slice(0, item.file.size, item.type))
    setUrl(href)
    return () => URL.revokeObjectURL(href)
  }, [item])
  return (
    <Modal
      title={saved ? 'Saved scan' : 'Local preview'}
      detail={item.file.name}
      close={close}
      wide={item.type !== 'application/pdf'}
    >
      <div className="bs-pad sf-local">
        {item.type === 'application/pdf' ? (
          <>
            <FileText size={38} />
            <strong>PDF · {Math.max(1, Math.round(item.file.size / 1024))} KiB</strong>
            <a
              className="btn primary"
              href={url || undefined}
              target="_blank"
              rel="noopener noreferrer"
              onClick={opened}
            >
              Open PDF in browser <ArrowUpRight />
            </a>
          </>
        ) : failed ? (
          <p className="bs-error" role="alert">
            This image could not be displayed.
          </p>
        ) : (
          url && (
            <img
              alt={saved ? 'Saved scan preview' : 'Local scan preview'}
              src={url}
              onError={() => setFailed(true)}
            />
          )
        )}
        <p className="muted">
          {saved
            ? 'This scan is saved in encrypted demo storage and linked to this bond.'
            : 'This file stays on your device. Closing the preview removes it from this demo.'}
        </p>
      </div>
    </Modal>
  )
}

export function EmailFiles({
  ctx,
  bond,
  files,
  close,
  complete,
}: Props & {
  files: { name: string; id?: string }[]
  close: () => void
  complete: () => void
}) {
  const recipients = [bond.principal, bond.attorney, bond.obligee, bond.subagent]
    .map((id) => ctx.data.parties.find((p) => p.id === id))
    .filter((p) => !!p)
  const [recipient, setRecipient] = useState(recipients[0]?.id || '')
  const reference = bond.number || bond.caseNumber || 'Unassigned'
  return (
    <Modal title="Email Files" detail={'Sample email · ' + reference} close={close}>
      <div className="bs-pad">
        <p className="bs-info">Practice preparing a file package. This demo cannot send email.</p>
        <label className="field">
          To
          <select value={recipient} onChange={(e) => setRecipient(e.target.value)}>
            {!recipients.length && <option value="">No linked recipients</option>}
            {recipients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.role} · {p.name} {p.email && ' · ' + p.email}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Subject
          <input defaultValue={'Bond documents · ' + reference} maxLength={160} autoComplete="off" />
        </label>
        <label className="field">
          Message
          <textarea
            rows={4}
            maxLength={4000}
            defaultValue={
              ctx.data.packageMessages?.[bond.office] ||
              'Please find the requested documents for bond ' + reference + ' attached.\n\nBond Services'
            }
          />
        </label>
        <div className="sf-attachments">
          <strong>
            {files.length} {files.length === 1 ? 'attachment' : 'attachments'}
          </strong>
          {files.map((f) => (
            <span key={f.id || f.name}>
              <Paperclip size={14} />
              {f.name}
            </span>
          ))}
        </div>
      </div>
      <div className="bs-foot">
        <button className="btn" onClick={close}>
          Cancel
        </button>
        <button className="btn primary" disabled={!recipient} onClick={complete}>
          <Mail />
          Simulate send
        </button>
      </div>
    </Modal>
  )
}

export function SampleFiles({
  ctx,
  bond,
  emailRequested,
  onEmailReady,
  saveExamples,
  saving,
}: Props & {
  emailRequested: boolean
  onEmailReady: () => void
  saveExamples?: (files: File[]) => Promise<void>
  saving?: boolean
}) {
  const files = useMemo(() => sampleDocuments(ctx.data, bond), [ctx.data, bond])
  const staff = demoScans(ctx.data, bond) && can(ctx.data, 'files.read')
  const canSave = staff && can(ctx.data, 'files.upload') && !!saveExamples
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [preview, setPreview] = useState<SampleDocument>()
  const [local, setLocal] = useState<LocalPreview>()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [email, setEmail] = useState(false)
  const [reading, setReading] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const all = useRef<HTMLInputElement>(null)
  const visible = files.filter(
    (f) =>
      (!category || f.category === category) &&
      [f.title, f.name, f.author, f.category].some((s) =>
        s.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  )
  const selected = files.filter((file) => chosen.includes(file.name))
  const n = visible.filter((file) => chosen.includes(file.name)).length
  useEffect(() => {
    if (all.current) all.current.indeterminate = n > 0 && n < visible.length
  }, [n, visible.length])
  useEffect(() => {
    if (!emailRequested || !files.length) return
    const names = chosen.length ? chosen : files.map((file) => file.name)
    setChosen(names)
    setMessage('')
    setEmail(true)
    void ctx.log('Prepared sample email', names.join(', '), bond.id)
    onEmailReady()
  }, [emailRequested, files, chosen, ctx.log, bond.id, onEmailReady])
  if (!files.length) return null
  const log = (action: string, target = 'Sample files') => void ctx.log(action, target, bond.id)
  const download = (file: SampleDocument) => {
    savePdf(file.name, file.pages)
    log('Requested sample PDF download', file.name)
  }
  const choose = (items: SampleDocument[], add: boolean) => {
    const names = items.map((f) => f.name)
    setChosen(add ? [...new Set([...chosen, ...names])] : chosen.filter((name) => !names.includes(name)))
    setMessage('')
    log(add ? 'Selected sample files' : 'Deselected sample files', names.join(', '))
  }
  async function inspect(file: File) {
    setError('')
    setMessage('')
    setReading(true)
    try {
      const type = await scanType(file)
      if (!type) throw new Error()
      setLocal({ file, type })
      log('Opened local file preview', 'Local preview only')
    } catch {
      setError('Choose a valid PDF, PNG or JPEG up to 32 MiB.')
      log('Rejected local preview', 'File type or size')
    } finally {
      setReading(false)
    }
  }
  const names = selected.map((f) => f.name).join(', ')
  return (
    <section className="bs-section sf-files">
      <div className="bs-strip">
        <h3>
          <Paperclip /> {staff ? 'Example PDFs' : 'Scanned Files'}
        </h3>
        {canSave && (
          <button
            type="button"
            className="btn small"
            disabled={!selected.length || saving}
            onClick={async (e) => {
              const target = e.currentTarget.closest('.bs-pad')
              log('Selected example PDFs for storage', names)
              const copies = selected.map(
                (file) => new File([samplePdf(file.pages)], file.name, { type: 'application/pdf' }),
              )
              await saveExamples(copies)
              setChosen([])
              target?.scrollTo({ top: 0 })
            }}
          >
            <Upload /> Save to bond
          </button>
        )}
        <button
          className="btn primary small"
          disabled={!chosen.length}
          onClick={() => {
            setMessage('')
            setEmail(true)
            log('Prepared sample email', names)
          }}
        >
          <Mail /> Email Files{chosen.length ? ' (' + chosen.length + ')' : ''}
        </button>
      </div>
      {staff && (
        <p className="muted">
          {canSave
            ? 'Select examples to save a copy of the current bond details in Scanned Files or simulate an email.'
            : 'Select examples to download a package or simulate an email.'}
        </p>
      )}
      <div className="sf-filters">
        <label className="bs-search">
          <Search size={15} />
          <input
            type="search"
            aria-label="Search files"
            placeholder="Search files or staff"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onBlur={() => {
              if (query) log('Searched sample files', visible.length + ' matches')
            }}
          />
        </label>
        <select
          aria-label="File category"
          value={category}
          onChange={(e) => {
            setCategory(e.target.value)
            log('Filtered sample files', e.target.value || 'All categories')
          }}
        >
          <option value="">All categories</option>
          {[...new Set(files.map((f) => f.category))].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </div>
      {message && (
        <div className="sf-done" role="status">
          <CheckCircle2 size={16} />
          {message}
        </div>
      )}
      <div className="sf-list">
        <div className="sf-row sf-summary">
          <label>
            <input
              type="checkbox"
              ref={all}
              aria-label="Select all visible files"
              disabled={!visible.length}
              checked={visible.length > 0 && n === visible.length}
              onChange={(e) => choose(visible, e.target.checked)}
            />
            {chosen.length
              ? chosen.length + ' selected'
              : staff
                ? 'Select example PDFs'
                : 'Select files to email'}
          </label>
          {chosen.length ? (
            <button
              className="bs-link"
              onClick={() => {
                savePdf(
                  'Bond-services-sample-package.pdf',
                  selected.flatMap((f) => f.pages),
                )
                log('Requested sample PDF package', names)
              }}
            >
              <Download size={14} />
              Download package
            </button>
          ) : (
            <span>
              {visible.length} {visible.length === 1 ? 'file' : 'files'}
            </span>
          )}
        </div>
        {visible.map((file) => (
          <div key={file.name} className="sf-row" data-selected={chosen.includes(file.name)}>
            <input
              type="checkbox"
              aria-label={'Select ' + file.title}
              checked={chosen.includes(file.name)}
              onChange={(e) => choose([file], e.target.checked)}
            />
            <button
              className="sf-preview"
              aria-label={'Preview ' + file.title}
              onClick={() => {
                setPreview(file)
                log('Previewed sample PDF', file.name)
              }}
            >
              <span className="sf-thumb" aria-hidden="true">
                <Paper page={file.pages[0]} />
                <span>PDF</span>
              </span>
              <span>
                <strong>{file.title}</strong>
                <small>
                  {file.date} · {file.author} ·{' '}
                  {file.pages.length === 1 ? '1 page' : file.pages.length + ' pages'}
                </small>
              </span>
            </button>
            <button
              className="icon-btn"
              title={'Download ' + file.name}
              aria-label={'Download ' + file.title}
              onClick={() => download(file)}
            >
              <Download />
            </button>
          </div>
        ))}
        {!visible.length && (
          <div className="bs-empty">
            No matching files.{' '}
            <button
              className="bs-link"
              onClick={() => {
                setQuery('')
                setCategory('')
                log('Cleared file filters')
              }}
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
      {!staff && (
        <>
          <input
            type="file"
            hidden
            ref={input}
            aria-label="Choose a local sample file"
            accept="application/pdf,image/jpeg,image/png"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void inspect(f)
            }}
          />
          <button
            className="sf-pick"
            disabled={reading}
            onClick={() => {
              input.current?.click()
              log('Opened local file chooser')
            }}
          >
            <Upload size={20} />
            <span>
              <strong>{reading ? 'Checking file…' : 'Preview a local file'}</strong>
              <small>PDF, JPEG or PNG up to 32 MiB · Stays on this device</small>
            </span>
          </button>
          {!!error && (
            <div role="alert" className="bs-error">
              {error}
            </div>
          )}
        </>
      )}
      {preview && (
        <Preview
          file={preview}
          close={() => setPreview(undefined)}
          download={() => download(preview)}
          pageTurn={(n) => log('Viewed sample PDF page', preview.name + ' · ' + n)}
        />
      )}
      {local && (
        <FilePreview
          item={local}
          close={() => setLocal(undefined)}
          opened={() => log('Opened local PDF in browser', 'Local preview only')}
        />
      )}
      {email && (
        <EmailFiles
          ctx={ctx}
          bond={bond}
          files={selected}
          close={() => {
            setEmail(false)
            log('Canceled sample email', names)
          }}
          complete={() => {
            setEmail(false)
            setMessage('Simulation complete. No email was sent.')
            setChosen([])
            log('Simulated file email', names)
          }}
        />
      )}
    </section>
  )
}
