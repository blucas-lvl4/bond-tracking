import { useRef, useState } from 'react'
import {
  CheckCircle2,
  CloudUpload,
  Download,
  FileImage,
  FileText,
  LoaderCircle,
  LockKeyhole,
  Mail,
  Paperclip,
  Pencil,
  Upload,
} from 'lucide-react'
import { EmailFiles, FilePreview, scanType, type LocalPreview } from './SampleFiles'
import type { Bond, Context, DocumentMeta } from './types'
import { accessHeaders, can, date } from './common'
import { SavedScanFilters, ScanDetails } from './ScanDetails'
import { defaultScanFilters, demoScans, scanList, selectScans } from './scanFilters'

const limit = 32 * 1024 * 1024
async function readDocument(file: DocumentMeta) {
  const response = await fetch('/api/documents/' + encodeURIComponent(file.id), {
    headers: accessHeaders(),
    mode: 'same-origin',
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
  })
  if (response.status !== 200) throw new Error()
  const blob = await response.blob()
  if (blob.size !== file.size) throw new Error()
  return blob
}

export async function downloadDocument(file: DocumentMeta, setError: (message: string) => void) {
  setError('')
  try {
    const blob = await readDocument(file)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = file.name
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 30000)
  } catch {
    setError('Unable to download this file. Refresh the list and try again.')
  }
}

function encoded(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = reader.onabort = () => reject(new Error())
    reader.readAsDataURL(file)
  })
}
async function matchingType(file: File) {
  const type = await scanType(file)
  if (
    type === 'application/pdf' &&
    /\.pdf$/i.test(file.name) &&
    /^%PDF-(?:1\.[0-7]|2\.0)\s/.test(await file.slice(0, 10).text())
  )
    return type
  if (type === 'image/jpeg' && /\.jpe?g$/i.test(file.name)) return type
  if (type === 'image/png' && /\.png$/i.test(file.name)) return type
  return ''
}

// Keep the queue in the bond drawer so a tab change does not lose upload state.
// Only records returned by the server populate the saved list.
export function useStaffUploads(ctx: Context, bond: Bond) {
  const { data } = ctx
  const enabled = demoScans(data, bond) && can(data, 'files.read')
  const canUpload = enabled && can(data, 'files.upload')
  const picker = useRef<HTMLInputElement>(null)
  const sending = useRef(false)
  const [progress, setProgress] = useState<{ current: number; total: number }>()
  const [issues, setIssues] = useState<string[]>([])
  const [saved, setSaved] = useState<string[]>([])
  const log = (action: string, target: string) => void ctx.log(action, target, bond.id)
  async function upload(files: File[]) {
    if (!canUpload || sending.current) return
    setSaved([])
    setIssues([])
    if (!files.length) {
      setIssues(['Choose individual PDFs or images.'])
      return
    }
    sending.current = true
    log('Started demo scan upload', files.length + ' files')
    try {
      for (const [i, file] of files.entries()) {
        setProgress({ current: i + 1, total: files.length })
        function report(reason: string) {
          setIssues((previous) => [...previous, file.name + ' · ' + reason])
          log('Demo scan upload issue', reason)
        }
        if (!file.size || file.size > limit) {
          report('Choose a nonempty file up to 32 MiB.')
          continue
        }
        if (file.name.length > 240 || /[\\/\x00-\x1f]/.test(file.name)) {
          report('Use a filename up to 240 characters without slashes or control characters.')
          continue
        }
        try {
          if (!(await matchingType(file))) {
            report('Choose a PDF, PNG or JPEG with a matching extension.')
            continue
          }
          const base64 = await encoded(file)
          const id = await ctx.save('document', { bondId: bond.id, name: file.name, base64 }, 'Scan saved')
          if (id) setSaved((previous) => [...previous, id])
          else report('Could not confirm a new copy. Check the saved list for duplicates before retrying.')
        } catch {
          report('Could not read or save this file. Check that it is available on your device.')
        }
      }
    } finally {
      setProgress(undefined)
      sending.current = false
    }
  }
  function choose() {
    if (!canUpload || sending.current) return
    picker.current?.click()
    log('Opened demo scan picker', 'Scanned Files')
  }
  const input = canUpload && (
    <input
      type="file"
      multiple
      hidden
      ref={picker}
      accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
      aria-label="Choose demo scans"
      onChange={(e) => {
        const files = Array.from(e.currentTarget.files || [])
        e.currentTarget.value = ''
        if (files.length) void upload(files)
      }}
    />
  )
  return { enabled, canUpload, choose, input, progress, issues, saved, upload }
}

export function StaffScans({
  ctx,
  bond,
  queue,
}: {
  ctx: Context
  bond: Bond
  queue: ReturnType<typeof useStaffUploads>
}) {
  const { progress, issues, saved } = queue
  const [dragging, setDragging] = useState(false)
  const [opening, setOpening] = useState('')
  const [preview, setPreview] = useState<LocalPreview>()
  const [checked, setChecked] = useState<string[]>([])
  const [email, setEmail] = useState(false)
  const [simulated, setSimulated] = useState(false)
  const [error, setError] = useState('')
  const [editing, edit] = useState<DocumentMeta>()
  const [filters, setFilters] = useState(defaultScanFilters)
  if (!queue.enabled) return null
  const { files, visible, selected, shown, hidden } = scanList(ctx.data.documents, bond.id, filters, checked)
  const received = saved.filter((id) => files.some((f) => f.id === id)).length
  const emailLog = (action: string) => void ctx.log(action, selected.length + ' saved scans', bond.id)

  async function open(file: DocumentMeta) {
    if (opening || file.bondId !== bond.id) return
    setOpening(file.id)
    setError('')
    try {
      if (!file.size || file.size > limit) throw new Error()
      const blob = await readDocument(file)
      const copy = new File([blob], file.name)
      const type = await matchingType(copy)
      if (!type) throw new Error()
      setPreview({ file: copy, type })
      void ctx.log('Previewed saved demo scan', file.id, bond.id)
    } catch {
      setError('Unable to preview this scan. Refresh the list or download the saved file.')
      void ctx.log('Saved scan preview failed', file.id, bond.id)
    } finally {
      setOpening('')
    }
  }
  return (
    <section className="bs-section sf-stored">
      <div className="bs-strip">
        <h3>
          <Paperclip />
          Scanned Files <span className="badge">{files.length} saved</span>
        </h3>
        {queue.canUpload && (
          <button className="btn primary small" disabled={!!progress} onClick={queue.choose}>
            <Upload />
            Upload files
          </button>
        )}
      </div>
      {queue.canUpload && (
        <>
          <button
            className="sf-drop"
            data-dragging={dragging}
            aria-disabled={!!progress}
            onClick={queue.choose}
            onDragOver={(e) => {
              e.preventDefault()
              e.dataTransfer.dropEffect = progress ? 'none' : 'copy'
              if (!progress) setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              if (!progress) void queue.upload(Array.from(e.dataTransfer.files))
            }}
          >
            <CloudUpload size={26} />
            <span>
              <strong>
                {progress
                  ? 'Saving file ' + progress.current + ' of ' + progress.total + '…'
                  : dragging
                    ? 'Release to save to this bond'
                    : 'Drop sample scans here or choose files'}
              </strong>
              <small>PDF, PNG or JPEG · Up to 32 MiB each</small>
            </span>
          </button>
          <p className="sf-storage-note">
            <LockKeyhole size={14} />
            Encrypted demo storage. Use fictional documents only.
          </p>
          <div role="status" className="sf-upload-status">
            {progress ? (
              <progress value={progress.current - 1} max={progress.total} aria-label="Completed uploads" />
            ) : (
              received > 0 && (
                <div className="sf-done">
                  <CheckCircle2 size={16} />
                  {received} {received === 1 ? 'file' : 'files'} saved to this bond.
                </div>
              )
            )}
            {!progress && saved.length > received && (
              <p>Refresh to verify the latest uploads in the saved list.</p>
            )}
          </div>
          {issues.length > 0 && (
            <div className="sf-upload-issues" role="alert">
              {issues.map((issue, index) => (
                <p key={index}>{issue}</p>
              ))}
            </div>
          )}
        </>
      )}
      {!queue.canUpload && !files.length && <div className="bs-empty">No files attached.</div>}
      {error && (
        <p className="bs-error" role="alert">
          {error}
        </p>
      )}
      {!!files.length && (
        <>
          <SavedScanFilters
            filters={filters}
            setFilters={setFilters}
            count={visible.length}
            total={files.length}
            log={(action) => void ctx.log(action, 'Scanned Files', bond.id)}
          />
          <div className="sf-list">
            <div className="sf-row sf-summary">
              <label>
                <input
                  type="checkbox"
                  aria-label={
                    visible.length === files.length ? 'Select all saved scans' : 'Select visible saved scans'
                  }
                  ref={(el) => {
                    if (el) el.indeterminate = shown > 0 && shown < visible.length
                  }}
                  disabled={!visible.length}
                  checked={!!visible.length && shown === visible.length}
                  onChange={(e) => {
                    setChecked(selectScans(checked, visible, e.target.checked))
                    setSimulated(false)
                    void ctx.log(
                      e.target.checked ? 'Selected visible saved scans' : 'Deselected visible saved scans',
                      visible.length + ' visible scans',
                      bond.id,
                    )
                  }}
                />
                {selected.length
                  ? selected.length + ' selected'
                  : visible.length === files.length
                    ? 'Select saved scans'
                    : 'Select visible scans'}
              </label>
              {hidden > 0 && (
                <div className="sd-hidden">
                  <span role="status">{hidden} hidden by filters</span>
                  <button
                    type="button"
                    className="bs-link"
                    onClick={() => {
                      setChecked(visible.filter((file) => checked.includes(file.id)).map((file) => file.id))
                      setSimulated(false)
                      void ctx.log('Cleared hidden scan selection', hidden + ' saved scans', bond.id)
                    }}
                  >
                    Clear hidden
                  </button>
                </div>
              )}
              <button
                type="button"
                className="bs-link"
                disabled={!selected.length}
                onClick={() => {
                  setEmail(true)
                  emailLog('Prepared simulated scan email')
                }}
              >
                <Mail size={14} /> Simulate email
              </button>
            </div>
            {!visible.length && <div className="bs-empty">No matching scans.</div>}
            {visible.map((file) => (
              <div className="sf-row" key={file.id} data-selected={checked.includes(file.id)}>
                <input
                  type="checkbox"
                  aria-label={'Select saved scan ' + file.name}
                  checked={checked.includes(file.id)}
                  onChange={(e) => {
                    setChecked(
                      e.target.checked ? [...checked, file.id] : checked.filter((id) => id !== file.id),
                    )
                    setSimulated(false)
                    void ctx.log(
                      e.target.checked ? 'Selected saved scan' : 'Deselected saved scan',
                      file.id,
                      bond.id,
                    )
                  }}
                />
                <button
                  className="sf-preview"
                  disabled={!!opening}
                  onClick={() => void open(file)}
                  aria-label={'Preview ' + file.name}
                >
                  <span className="sf-saved-icon">
                    {opening === file.id ? (
                      <LoaderCircle aria-label="Opening" />
                    ) : /\.pdf$/i.test(file.name) ? (
                      <FileText />
                    ) : (
                      <FileImage />
                    )}
                  </span>
                  <span>
                    <strong>{file.name}</strong>
                    {file.caption && <small className="sd-caption">{file.caption}</small>}
                    {(file.category || file.documentDate) && (
                      <small className="sd-meta">
                        {[file.category, file.documentDate && 'Document dated ' + date(file.documentDate)]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    )}
                    <small>
                      {file.size < 1048576
                        ? Math.max(1, Math.round(file.size / 1024)) + ' KiB'
                        : (file.size / 1048576).toFixed(1) + ' MiB'}{' '}
                      · {file.author} ·{' '}
                      {new Date(file.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
                    </small>
                  </span>
                </button>
                {queue.canUpload && (
                  <button
                    type="button"
                    disabled={!!progress}
                    onClick={() => {
                      edit(file)
                      void ctx.log('Opened scan details', file.id, bond.id)
                    }}
                    className="icon-btn"
                    aria-label={'Edit scan details for ' + file.name}
                    title="Edit scan details"
                  >
                    <Pencil />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void downloadDocument(file, setError)}
                  className="icon-btn"
                  aria-label={'Download ' + file.name}
                  title="Download saved scan"
                >
                  <Download />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      {editing && queue.canUpload && editing.bondId === bond.id && files.some((f) => f.id === editing.id) && (
        <ScanDetails ctx={ctx} file={editing} close={() => edit(undefined)} />
      )}
      {email && !!selected.length && (
        <EmailFiles
          ctx={ctx}
          bond={bond}
          files={selected}
          close={() => {
            setEmail(false)
            emailLog('Cancelled simulated scan email')
          }}
          complete={() => {
            setEmail(false)
            setChecked([])
            setSimulated(true)
            emailLog('Simulated saved scan email')
          }}
        />
      )}
      {simulated && (
        <p role="status" className="sf-done">
          Simulation complete. No email was sent.
        </p>
      )}
      {preview && (
        <FilePreview
          item={preview}
          saved
          close={() => setPreview(undefined)}
          opened={() => void ctx.log('Opened saved demo PDF', 'Browser preview', bond.id)}
        />
      )}
    </section>
  )
}
