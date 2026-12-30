import { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  RefreshCw,
  Undo2,
  Upload,
} from 'lucide-react'
import { downloadCSV, request } from './common'
import type { Context } from './types'
import { Dialog } from './Directory'
import './imports.css'

const sources = { qa: 'QA pilot', manual: 'Manual export' }
type Source = keyof typeof sources
type Row = Record<string, unknown>
type Issue = { row: number; message: string }
type Preview = {
  token: string
  ready: number
  skipped: number
  skippedRows: number[]
  errors: Issue[]
  warnings: Issue[]
  batchId?: string
}
type Batch = {
  id: string
  label: string
  source: Source
  actor: string
  at: string
  count: number
  skipped: number
  rolledBack: boolean
}
type Sheet = { name: string; headers: string[]; columns: string[]; rows: string[][] }
type Migration = {
  archives: {
    label: string
    expected: number
    captured: number
    remaining: number
    nextOrdinal: number | null
    notes: number
    ledger: number
    invoices: number
    files: number
    gaps: number
    held: number
    updatedAt: string
  }[]
  pilot: { bonds: number; referenced: number; verified: number }
}

const fields = {
  legacyId: 'Legacy ID',
  number: 'Bond number',
  caseNumber: 'Case number',
  office: 'Office',
  status: 'Status',
  category: 'Category',
  type: 'Bond type',
  amount: 'Bond amount',
  premium: 'Premium',
  issued: 'Issued',
  effective: 'Effective',
  anniversary: 'Anniversary',
  exonerated: 'Exonerated',
  closed: 'Closed',
  specialNotice: 'Special notice',
  surety: 'Surety',
  court: 'Court',
  agent: 'Agent',
  underwriter: 'Underwriter',
  principal: 'Principal',
  obligee: 'Obligee',
  attorney: 'Attorney',
  paralegal: 'Paralegal',
  subagent: 'Subagent',
  description: 'Description',
  dayFile: 'Day file',
  suretyPercent: 'Surety percent',
  mailTo: 'Mail to',
  scenario: 'Scenario',
}
const normalize = (value: string) =>
  value
    .toLowerCase()
    .replace(/#/g, 'number')
    .replace(/[^a-z0-9]/g, '')
const matches = new Map([
  ['bondid', 'legacyId'],
  ['bondno', 'number'],
  ['caseno', 'caseNumber'],
  ['bondstatus', 'status'],
  ['issuedate', 'issued'],
  ['effectivedate', 'effective'],
  ['anniversarydate', 'anniversary'],
  ['exonerationdate', 'exonerated'],
  ['closeddate', 'closed'],
  ['bondclass', 'category'],
])
for (const [key, label] of Object.entries(fields)) {
  matches.set(normalize(key), key)
  matches.set(normalize(label), key)
}

function parseRows(text: string): Row[] {
  let data
  try {
    data = JSON.parse(text.trim())
  } catch {
    throw new Error('Check your JSON syntax. Paste an array of bond objects in square brackets.')
  }
  const rows = Array.isArray(data) ? data : data?.rows
  if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new Error('Use a JSON array with one object per bond.')
  }
  return rows
}

function prepareSheet(name: string, table: unknown[][]): Sheet {
  const [headers, ...rows] = table
    .map((row) =>
      Array.from(row, (cell) =>
        cell instanceof Date ? cell.toISOString().slice(0, 10) : String(cell ?? '').trim(),
      ),
    )
    .filter((row) => row.some(Boolean))
  if (!headers || !rows.length) throw new Error('Include a header row followed by at least one bond.')
  if (rows.some((row) => row.slice(headers.length).some(Boolean)))
    throw new Error('Some values extend beyond the header row. Add the missing headers and try again.')
  const columns = headers.map((h) => matches.get(normalize(h)) || '')
  return { name, headers, rows, columns }
}

function mapRows({ rows, columns }: Sheet): Row[] {
  if (columns.includes('')) throw new Error('Map each column or select Skip column.')
  const included = columns.filter((key) => key !== '-')
  if (new Set(included).size !== included.length)
    throw new Error('Each destination field can only be selected once.')
  if (
    !['legacyId', 'office', 'status'].every((key) => included.includes(key)) ||
    !included.some((key) => key === 'number' || key === 'caseNumber')
  )
    throw new Error('Map legacy ID, office, status and either bond number or case number.')
  return rows.map((row) =>
    Object.fromEntries(columns.flatMap((key, i) => (key === '-' || !row[i] ? [] : [[key, row[i]]]))),
  )
}

async function readTable(file: File) {
  const extension = file.name.toLowerCase().split('.').pop()
  if (file.size > 10 * 1024 * 1024) throw new Error('Split the file into smaller batches of up to 10 MB.')
  let data: unknown[][]
  if (extension === 'xlsx') {
    const { readSheet } = await import('read-excel-file/browser')
    try {
      const cells = await readSheet(file, { detailed: true })
      // Excel stores a displayed 35% as 0.35. Staging expects percentage points.
      data = cells.map((row) =>
        row.map((cell) => {
          if (
            typeof cell?.value === 'number' &&
            (cell.formatId === 9 || cell.formatId === 10 || cell.format?.includes('%'))
          )
            return Number((cell.value * 100).toPrecision(15)) + '%'
          return cell?.value
        }),
      )
    } catch {
      throw new Error(
        'Could not read the first worksheet. Save an unprotected XLSX file or export it as CSV.',
      )
    }
  } else if (extension === 'csv' || extension === 'tsv') {
    const { parse } = await import('csv-parse/browser/esm/sync')
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      data = parse(text, { delimiter: extension === 'csv' ? ',' : '\t', skip_empty_lines: true })
    } catch {
      throw new Error('Check that the file is UTF-8 with consistent columns and properly quoted values.')
    }
  } else {
    throw new Error('Choose a CSV, TSV or XLSX file.')
  }
  return prepareSheet(file.name, data)
}

function Mapping({
  sheet,
  update,
  busy,
}: {
  sheet: Sheet
  update: (sheet: Sheet | null) => void
  busy: boolean
}) {
  return (
    <div className="import-map">
      <div className="import-bar">
        <h3>
          <FileSpreadsheet size={18} />
          {sheet.name} · {sheet.rows.length} rows
        </h3>
        <button className="text-link" disabled={busy} onClick={() => update(null)}>
          Remove file
        </button>
      </div>
      <div className="table-scroll">
        <table aria-label="Column mapping">
          <thead>
            <tr>
              <th>Source column</th>
              <th>First row</th>
              <th>Bond field</th>
            </tr>
          </thead>
          <tbody>
            {sheet.headers.map((header, i) => {
              const name = header || `Column ${i + 1}`
              return (
                <tr key={i}>
                  <td title={name}>{name}</td>
                  <td className="muted">{sheet.rows[0][i] || '—'}</td>
                  <td>
                    <select
                      aria-label={`Map ${name}`}
                      disabled={busy}
                      value={sheet.columns[i]}
                      onChange={(e) => {
                        const columns = [...sheet.columns]
                        columns[i] = e.target.value
                        update({ ...sheet, columns })
                      }}
                    >
                      <option value="">Choose field…</option>
                      <option value="-">Skip column</option>
                      {Object.entries(fields).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const bonds = (n: number) => (n === 1 ? '1 bond' : `${n} bonds`)
function Review({ rows, result }: { rows: Row[]; result: Preview }) {
  const skipped = new Set(result.skippedRows)
  const errors = new Set(result.errors.map((issue) => issue.row))
  const warnings = new Set(result.warnings.map((issue) => issue.row))
  const details = ['notes', 'parties', 'ledger', 'invoices', 'files'].filter((key) =>
    rows.some((row) => Array.isArray(row[key]) && row[key].length),
  )
  const visible = Object.entries(fields).filter(([key]) =>
    rows.some((row) => row[key] != null && row[key] !== ''),
  )
  return (
    <>
      <div className="import-stats" role="status">
        <span>
          {rows.length} {rows.length === 1 ? 'row' : 'rows'}
        </span>
        <span className="import-ready">{result.ready} ready</span>
        <span>{result.skipped} skipped</span>
        <span className={result.errors.length ? 'danger' : ''}>
          {result.errors.length} {result.errors.length === 1 ? 'error' : 'errors'}
        </span>
        <span className={result.warnings.length ? 'import-warning' : ''}>
          {result.warnings.length} {result.warnings.length === 1 ? 'warning' : 'warnings'}
        </span>
      </div>
      {!!(result.errors.length || result.warnings.length) && (
        <ul className="import-issues">
          {result.errors.map(({ row, message }, i) => (
            <li key={i}>
              <b className="danger">Error · Row {row}</b> {message}
            </li>
          ))}
          {result.warnings.map(({ row, message }, i) => (
            <li key={i}>
              <b className="import-warning">Warning · Row {row}</b> {message}
            </li>
          ))}
        </ul>
      )}
      <div className="table-scroll">
        <table aria-label="Preview rows">
          <thead>
            <tr>
              <th>Row</th>
              <th>Result</th>
              {visible.map(([key, label]) => (
                <th key={key}>{label}</th>
              ))}
              {details.map((key) => (
                <th key={key}>{key[0].toUpperCase() + key.slice(1)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <td className="muted">{i + 1}</td>
                <td>
                  {errors.has(i + 1) ? (
                    <span className="danger">Error</span>
                  ) : skipped.has(i + 1) ? (
                    <span className="muted">Duplicate</span>
                  ) : warnings.has(i + 1) ? (
                    <span className="import-warning">Warning</span>
                  ) : (
                    <span className="import-ready">Ready</span>
                  )}
                </td>
                {visible.map(([key]) => {
                  const value =
                    typeof row[key] === 'object' && row[key] !== null
                      ? JSON.stringify(row[key])
                      : String(row[key] ?? '')
                  return (
                    <td key={key} title={value}>
                      {value || '—'}
                    </td>
                  )
                })}
                {details.map((key) => (
                  <td key={key}>{Array.isArray(row[key]) ? row[key].length : 0}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!details.length && (
        <p className="muted">
          Related records are shown as counts. File references stay with the bond. The documents themselves
          require a separate import.
        </p>
      )}
    </>
  )
}

const count = (n: number) => n.toLocaleString('en-US')

function MigrationProgress({ revision, busy }: { revision: number; busy: boolean }) {
  const [status, setStatus] = useState<Migration>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setFailed(false)
    setStatus(undefined)
    request<Migration>('imports/progress')
      .then((result) => {
        if (active) setStatus(result)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [revision, retry])
  return (
    <section className="panel" aria-label="QA migration progress">
      <div className="import-bar">
        <h2>
          <Archive size={19} />
          QA migration
        </h2>
        <button
          className="icon-btn"
          aria-label="Refresh migration progress"
          title="Refresh migration progress"
          disabled={busy || (!status && !failed)}
          onClick={() => setRetry(retry + 1)}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {!status ? (
        <p role="status" className="muted">
          {failed ? 'Could not load migration progress. Try refreshing.' : 'Checking migration progress…'}
        </p>
      ) : (
        <>
          {!status.archives.length && <p className="muted">No historical archive has been started.</p>}
          {status.archives.map((a, i) => (
            <article className="import-archive" key={i}>
              <div>
                <h3>{a.label}</h3>
                <time className="muted" dateTime={a.updatedAt}>
                  Updated {new Date(a.updatedAt).toLocaleString()}
                </time>
              </div>
              <div>
                <span>
                  <strong>{count(a.captured)}</strong> of {count(a.expected)} historical records captured
                </span>
                <span className="muted">
                  {count(a.remaining)} remaining
                  {a.nextOrdinal !== null && ' · Next row ' + count(a.nextOrdinal)}
                </span>
              </div>
              <progress aria-label={'Captured records for ' + a.label} max={a.expected} value={a.captured} />
              <div className="muted">
                <span>
                  File references <b>{count(a.files)}</b>
                </span>
                <span>
                  Note rows <b>{count(a.notes)}</b>
                </span>
                <span>
                  Ledger rows <b>{count(a.ledger)}</b>
                </span>
                <span>
                  Invoice rows <b>{count(a.invoices)}</b>
                </span>
                <span className={a.gaps ? 'import-warning' : ''}>
                  Records with gaps <b>{count(a.gaps)}</b>
                </span>
                <span className={a.held ? 'import-warning' : ''}>
                  Conflicts held <b>{count(a.held)}</b>
                </span>
              </div>
            </article>
          ))}
          <div className="import-stats">
            <strong>Operational QA pilot</strong>
            <span>{bonds(status.pilot.bonds)}</span>
            <span className={status.pilot.verified < status.pilot.referenced ? 'import-warning' : ''}>
              {count(status.pilot.verified)} of {count(status.pilot.referenced)} referenced PDFs verified in
              staging
            </span>
          </div>
          {!!status.archives.length && (
            <p className="muted">
              Historical records may overlap the pilot. Archive row counts include supplied headers. File
              references alone do not confirm that a PDF was stored.
            </p>
          )}
        </>
      )}
    </section>
  )
}

function ImportHistory({
  revision,
  busy,
  confirm,
}: {
  revision: number
  busy: boolean
  confirm: (batch: Batch) => void
}) {
  const [batches, setBatches] = useState<Batch[]>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setError(false)
    setBatches(undefined)
    request<Batch[]>('imports')
      .then((list) => {
        if (active) setBatches(list)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [revision, retry])
  return (
    <section className="panel">
      <div className="import-bar">
        <h2>
          <History size={19} />
          Batch history
        </h2>
        <button
          className="icon-btn"
          aria-label="Refresh batch history"
          disabled={busy}
          onClick={() => setRetry(retry + 1)}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {!batches?.length ? (
        <p className="empty">
          {error
            ? 'Could not load batch history. Try refreshing.'
            : batches
              ? 'Completed imports will appear here.'
              : 'Loading batches…'}
        </p>
      ) : (
        <div className="table-scroll">
          <table aria-label="Batch history">
            <thead>
              <tr>
                <th>Batch</th>
                <th>Source</th>
                <th>Imported by</th>
                <th>Date and time</th>
                <th>Imported</th>
                <th>Skipped</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {batches.map((batch) => (
                <tr key={batch.id}>
                  <td title={batch.label}>{batch.label}</td>
                  <td>{sources[batch.source]}</td>
                  <td>{batch.actor}</td>
                  <td>{new Date(batch.at).toLocaleString()}</td>
                  <td>{batch.count}</td>
                  <td>{batch.skipped}</td>
                  <td>
                    {batch.rolledBack ? (
                      <span className="badge">Rolled back</span>
                    ) : (
                      <span className="import-ready">Imported</span>
                    )}
                  </td>
                  <td>
                    {!batch.rolledBack && batch.count > 0 && (
                      <button className="text-link" disabled={busy} onClick={() => confirm(batch)}>
                        <Undo2 size={14} /> Roll back
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function Imports({ reload, log }: Context & { reload: () => Promise<void> }) {
  const [source, setSource] = useState<Source>('qa')
  const [label, setLabel] = useState('')
  const [text, setText] = useState('')
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [preview, setPreview] = useState<{ rows: Row[]; result: Preview }>()
  const [rollback, setRollback] = useState<Batch>()
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const title = useRef<HTMLHeadingElement>(null)

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      await action()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const batch = { source, label: label.trim() }
  async function inspect() {
    const rows = sheet ? mapRows(sheet) : parseRows(text)
    if (!rows.length || rows.length > 500) throw new Error('Include 1–500 rows per batch.')
    const result = await request<Preview>('imports/preview', { ...batch, rows })
    setPreview({ rows, result })
    title.current?.focus()
  }

  async function commit() {
    if (rollback) {
      await request('imports/rollback', { batchId: rollback.id })
      setSuccess(`Rolled back “${rollback.label}”.`)
      setRollback(undefined)
    } else if (preview) {
      const result = await request<Preview>('imports/apply', {
        ...batch,
        rows: preview.rows,
        token: preview.result.token,
      })
      if (result.errors.length || !result.batchId) {
        setPreview({ ...preview, result })
        throw new Error('The batch could not be imported. Review the results and preview again.')
      }
      setSuccess(`Imported ${bonds(result.ready)} to staging. ${result.skipped} skipped.`)
      setPreview(undefined)
      setSheet(null)
      setLabel('')
      setText('')
    }
    setRevision((n) => n + 1)
    title.current?.focus()
    await reload().catch(() => setError('Refresh the workspace to see the latest records.'))
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Bond imports</h1>
          <p className="muted">Review up to 500 bonds at a time. Imports write only to staging.</p>
        </div>
        <button
          className="btn"
          onClick={() => {
            downloadCSV('bond-import-template', [Object.keys(fields)])
            void log('Downloaded import template', 'Bond imports')
          }}
        >
          <Download />
          Download CSV template
        </button>
      </header>
      <div className="imports">
        {!preview && <MigrationProgress revision={revision} busy={busy} />}
        {success && (
          <p role="status" className="import-done">
            <CheckCircle2 size={18} />
            {success}
          </p>
        )}
        <section className="panel">
          <div className="import-bar">
            <h2 ref={title} tabIndex={-1}>
              {preview ? `Review · ${batch.label}` : 'New batch'}
            </h2>
            <span className="badge">{preview ? sources[source] : 'Staging'}</span>
          </div>
          {preview ? (
            <Review {...preview} />
          ) : (
            <div className="import-form">
              <div className="import-fields">
                <label className="field">
                  Source
                  <select
                    value={source}
                    disabled={busy}
                    onChange={(e) => setSource(e.target.value as Source)}
                  >
                    {Object.entries(sources).map(([value, name]) => (
                      <option key={value} value={value}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Batch label
                  <input
                    required
                    disabled={busy}
                    autoComplete="off"
                    maxLength={120}
                    placeholder="e.g. Representative bonds · Batch 01"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                  />
                </label>
              </div>
              <p className="muted">
                Include the legacy ID, office, status and either a bond number or case number. Format IDs as
                text to keep leading zeros.
              </p>
              {sheet ? (
                <Mapping sheet={sheet} busy={busy} update={setSheet} />
              ) : (
                <div className="import-input">
                  <div className="import-file">
                    <input
                      ref={fileInput}
                      hidden
                      type="file"
                      accept=".csv,.tsv,.xlsx"
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        e.target.value = ''
                        if (file) void run(async () => setSheet(await readTable(file)))
                      }}
                    />
                    <FileSpreadsheet size={28} />
                    <button
                      className="btn"
                      disabled={busy || !!text.trim()}
                      onClick={() => fileInput.current?.click()}
                    >
                      <Upload />
                      Choose file
                    </button>
                    <p className="muted">
                      {text.trim()
                        ? 'Clear the pasted data to choose a file.'
                        : 'CSV, TSV or XLSX · Up to 10 MB'}
                    </p>
                    {!text.trim() && <p className="muted">Excel uses the first worksheet.</p>}
                  </div>
                  <label className="field">
                    Or paste JSON
                    <textarea
                      aria-label="Import data"
                      disabled={busy}
                      value={text}
                      autoComplete="off"
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="off"
                      rows={5}
                      onChange={(e) => setText(e.target.value)}
                      placeholder="Paste an array of bond records here. Include related history and file references in each record."
                    />
                  </label>
                </div>
              )}
            </div>
          )}
          {error && !rollback && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <div className="import-actions">
            {preview ? (
              <>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    setPreview(undefined)
                    setError('')
                  }}
                >
                  <ArrowLeft />
                  Edit batch
                </button>
                <button
                  className="btn primary"
                  disabled={
                    busy || !preview.result.ready || !!preview.result.errors.length || !preview.result.token
                  }
                  onClick={() => run(commit)}
                >
                  {busy ? 'Importing…' : `Import ${bonds(preview.result.ready)}`}
                  <ArrowRight />
                </button>
              </>
            ) : (
              <>
                <span className="muted">Preview checks for missing fields and duplicate records.</span>
                <button
                  disabled={busy || !batch.label || (!sheet && !text.trim())}
                  className="btn primary"
                  onClick={() => run(inspect)}
                >
                  Preview
                  <ArrowRight />
                </button>
              </>
            )}
          </div>
        </section>
        <ImportHistory
          revision={revision}
          busy={busy || !!preview}
          confirm={(batch) => {
            setError('')
            setRollback(batch)
          }}
        />
        {rollback && (
          <Dialog
            title="Roll back this batch?"
            close={() => {
              if (!busy) {
                setRollback(undefined)
                setError('')
              }
            }}
          >
            <div className="dialog-body">
              <p>
                This will hide {bonds(rollback.count)} from “{rollback.label}” in staging and retain the audit
                history. Rollback is blocked if a record has later edits or linked records.
              </p>
              {error && (
                <p role="alert" className="danger">
                  {error}
                </p>
              )}
            </div>
            <div className="dialog-foot">
              <button
                className="btn"
                autoFocus
                disabled={busy}
                onClick={() => {
                  setRollback(undefined)
                  setError('')
                }}
              >
                Cancel
              </button>
              <button className="btn" disabled={busy} onClick={() => run(commit)}>
                <Undo2 />
                <span className="danger">{busy ? 'Rolling back…' : 'Confirm rollback'}</span>
              </button>
            </div>
          </Dialog>
        )}
      </div>
    </>
  )
}
