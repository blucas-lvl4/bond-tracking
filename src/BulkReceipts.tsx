import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react'
import type { Bill } from './Finance'
import type { Audit, Context } from './types'
import { can, date, downloadCSV, iso, request } from './common'
import { Pager, useLogFilter } from './Directory'
import {
  columns,
  csvFields,
  previousUploads,
  previewReceipts,
  readReceipts,
  reasons,
  receiptFileName,
  rejectionReport,
  sampleReceipts,
} from './receiptCsv'
import './bulk-receipts.css'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const usd = (cents: number) => currency.format(cents / 100)
type Preview = ReturnType<typeof previewReceipts>
type ReceiptFile = { name: string; rows: ReturnType<typeof sampleReceipts> }
type Props = { ctx: Context; scope: string; bills: Bill[]; close: () => void }

export function BulkReceipts(props: Props) {
  const { data } = props.ctx
  if (
    !data.demo ||
    data.staging ||
    !(data.user.role === 'Staff' || data.access) ||
    !can(data, 'billing.bulk')
  )
    return null
  return <ReceiptWorkspace key={JSON.stringify([data.user.id, data.access, props.scope])} {...props} />
}

function ReceiptWorkspace({ ctx, scope, bills, close }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [settlement, setSettlement] = useState(() => iso())
  const [upload, setUpload] = useState<ReceiptFile>()
  const [posted, setPosted] = useState<Preview>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const sample = useMemo(() => sampleReceipts(bills), [bills])
  const preview = useMemo(
    () => posted ?? (upload && previewReceipts(upload.rows, bills, settlement)),
    [upload, bills, settlement, posted],
  )
  const { data } = ctx
  const showHistory = can(data, 'audit.read') && (!data.access || data.access.allOffices)

  function exportRows(fileName: string, rows: unknown[][]) {
    void ctx.log('Exported Bulk CR CSV', fileName + ' · ' + (rows.length - 1) + ' rows')
    downloadCSV(fileName, rows)
  }
  function reset(next?: ReceiptFile) {
    if (next) void ctx.log('Previewed sample cash receipts', next.rows.length + ' rows')
    setErrorsOnly(false)
    setError('')
    setPosted(undefined)
    setUpload(next)
  }
  async function choose(selected: File) {
    reset()
    setBusy(true)
    try {
      const rows = await readReceipts(selected)
      setUpload({ name: receiptFileName(selected.name), rows })
      void ctx.log('Previewed cash receipt CSV', rows.length + ' rows')
    } catch (e) {
      setError((e as Error).message)
      void ctx.log('Rejected cash receipt CSV', 'File validation')
    } finally {
      setBusy(false)
    }
  }
  async function post() {
    if (busy || posted || !upload || !preview?.entries.length || !settlement) return
    const { entries, rejected, total } = preview
    const count = entries.length === 1 ? '1 receipt' : entries.length + ' receipts'
    const skipped = rejected.length
      ? ` Skipping ${rejected.length} rejected ${rejected.length === 1 ? 'row' : 'rows'}.`
      : ''
    if (
      !window.confirm(
        `Post ${count} totaling ${usd(total)} on ${date(settlement)} to the shared demo ledger?${skipped} Posted receipts cannot be deleted.`,
      )
    )
      return
    setBusy(true)
    setError('')
    const id = await ctx.save(
      'receipts',
      { entries, bulkCR: { settlement, rejected, fileName: upload.name } },
      'Bulk CR posted to the demo ledger',
    )
    setBusy(false)
    if (id) setPosted(preview)
    else
      setError('Posting could not be confirmed. Refresh the workspace and check the ledger before retrying.')
  }
  return (
    <div className="finance bulk-cr">
      <button className="fin-link" disabled={busy} onClick={close}>
        <ArrowLeft size={16} /> Accounting
      </button>
      <div className="page-head">
        <div>
          <h1>Bulk CR</h1>
          <p className="muted">Cash receipts · {scope} · Editable demo</p>
        </div>
        <button
          className="btn"
          disabled={busy}
          onClick={() => exportRows('sample-receipts', [columns, ...sample.map(csvFields)])}
        >
          <Download /> Download CSV template
        </button>
      </div>
      <section
        className={'panel bulk-input' + (dragging ? ' bulk-drag' : '')}
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = busy ? 'none' : 'copy'
          if (!busy) setDragging(true)
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
            setDragging(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (busy) return
          if (e.dataTransfer.files.length !== 1) {
            reset()
            return setError('Drop one CSV file at a time.')
          }
          void choose(e.dataTransfer.files[0])
        }}
      >
        <div>
          <h2>Upload bank file</h2>
          <p>
            Use fictional data only. Posting saves the file name and accepted receipts in the shared demo.
          </p>
          <small>CSV up to 10 MB · 500 rows maximum · Invoice, Amount and Reference required</small>
          <small>Bond and Paid by are optional. Use a unique reference per invoice.</small>
        </div>
        <div className="fin-actions bulk-drop">
          <input
            ref={file}
            hidden
            type="file"
            accept=".csv,text/csv"
            aria-label="Sample bank CSV"
            onChange={(e) => {
              const selected = e.target.files?.[0]
              e.target.value = ''
              if (selected) void choose(selected)
            }}
          />
          <button className="bulk-pick" disabled={busy} onClick={() => file.current?.click()}>
            <Upload size={19} />
            {dragging ? (
              'Drop CSV here'
            ) : (
              <>
                Drop CSV here or <span>browse files</span>
              </>
            )}
          </button>
          <button
            className="btn"
            disabled={busy || !sample.length}
            onClick={() =>
              reset({
                name: 'sample-receipts.csv',
                rows: [...sample, { ...sample[0], invoice: 'SAMPLE-UNMATCHED', amount: '0.00' }],
              })
            }
          >
            <FileSpreadsheet /> Try sample rows
          </button>
        </div>
        {!sample.length && (
          <small>No outstanding invoices in this scope. Post an invoice to try the sample.</small>
        )}
        {error && (
          <p className="fin-error" role="alert">
            {error}
          </p>
        )}
      </section>

      {preview && upload && (
        <section className="panel fin-list">
          <div className="fin-toolbar">
            <div role="status">
              <h2>{posted ? 'Receipts posted' : 'Review receipts'}</h2>
              <p>{upload.name}</p>
              <strong>
                {preview.entries.length} {posted ? 'posted' : 'ready'} · {usd(preview.total)} ·{' '}
                <span className={preview.rejected.length ? 'fin-error' : ''}>
                  {preview.rejected.length} rejected
                </span>
              </strong>
              {!!preview.rejected.length && (
                <label className="bulk-toggle">
                  <input
                    type="checkbox"
                    checked={errorsOnly}
                    onChange={(e) => setErrorsOnly(e.target.checked)}
                  />
                  Show rejected rows only
                </label>
              )}
            </div>
            <label className="field">
              Settlement date
              <input
                type="date"
                required
                max="9999-12-31"
                value={settlement}
                disabled={busy || !!posted}
                onChange={(e) => setSettlement(e.target.value)}
              />
              <small>Used for posting and deposit</small>
            </label>
          </div>
          <div className="table-scroll">
            <table aria-label="Receipt review">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Invoice / Bond</th>
                  <th>Reference / Paid by</th>
                  <th className="fin-money">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {preview.review
                  .filter((r) => !errorsOnly || !preview.rejected.length || r.error)
                  .map((r) => (
                    <tr key={r.row}>
                      <td>{r.row}</td>
                      <td>
                        {r.invoice || '—'}
                        <small>{r.bond}</small>
                      </td>
                      <td>
                        {r.reference || '—'}
                        <small>{r.paidBy}</small>
                      </td>
                      <td className="fin-money">
                        {r.error ? r.amount || '—' : usd(Math.round(Number(r.amount) * 100))}
                      </td>
                      <td>
                        {r.error ? (
                          <>
                            <strong className="fin-error">Rejected</strong>
                            <small>{r.error}</small>
                          </>
                        ) : (
                          <strong className="bulk-ok">{posted ? 'Posted' : 'Ready'}</strong>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <div className="fin-toolbar">
            {preview.rejected.length > 0 && (
              <button
                className="btn"
                onClick={() =>
                  exportRows('rejected-receipts', [
                    ['Row', ...columns, 'Reason'],
                    ...preview.review.filter((r) => r.error).map((r) => [r.row, ...csvFields(r), r.error]),
                  ])
                }
              >
                <Download /> Download rejected CSV
              </button>
            )}
            <div className="fin-actions">
              <button className="btn" onClick={() => reset()} disabled={busy}>
                {posted ? 'Done' : 'Clear preview'}
              </button>
              {!posted && (
                <button
                  className="btn primary"
                  disabled={busy || !preview.entries.length || !/^\d{4}-\d{2}-\d{2}$/.test(settlement)}
                  onClick={post}
                >
                  <Check /> Post {preview.entries.length}{' '}
                  {preview.entries.length === 1 ? 'receipt' : 'receipts'} · {usd(preview.total)}
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {showHistory && <UploadHistory ctx={ctx} busy={busy} setBusy={setBusy} exportRows={exportRows} />}
    </div>
  )
}

type HistoryProps = {
  ctx: Context
  busy: boolean
  setBusy: (value: boolean) => void
  exportRows: (name: string, rows: unknown[][]) => void
}

function UploadHistory({ ctx, busy, setBusy, exportRows }: HistoryProps) {
  const [history, setHistory] = useState<ReturnType<typeof previousUploads>>()
  const [historyError, setHistoryError] = useState(false)
  const [refresh, retry] = useState(0)
  const [archived, setArchived] = useState(false)
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState('')
  const [ascending, setAscending] = useState(false)
  const [page, setPage] = useState(0)
  const [selection, select] = useState(new Set<number>())

  useEffect(() => {
    let active = true
    setHistoryError(false)
    setHistory(undefined)
    select(new Set())
    request<Audit[]>('audit')
      .then((events) => {
        if (active) setHistory(previousUploads(events))
      })
      .catch(() => {
        if (active) {
          setHistory(undefined)
          setHistoryError(true)
        }
      })
    return () => {
      active = false
    }
  }, [ctx.data, refresh])

  const term = query.trim().toLowerCase()
  const matches = (history ?? [])
    .filter(
      (b) =>
        b.archived === archived &&
        (!status || b.status === status) &&
        [b.fileName, 'CR-' + b.id, b.actor, b.settlement].some((text) => text.toLowerCase().includes(term)),
    )
    .sort((a, b) => (ascending ? 1 : -1) * (a.at.localeCompare(b.at) || a.id - b.id))
  const current = Math.min(page, Math.max(0, Math.ceil(matches.length / 20) - 1))
  const shown = matches.slice(current * 20, current * 20 + 20)
  const chosen = matches.filter((b) => selection.has(b.id))
  const rejected = matches.reduce((n, b) => n + b.rejected.length, 0)
  const action = archived ? 'Restore' : 'Archive'
  const all = !!shown.length && shown.every((b) => selection.has(b.id))
  useLogFilter(
    ctx.log,
    'Filtered Bulk CR history',
    [archived ? 'Archived' : '', status, term ? 'Search' : '', ascending ? 'Oldest first' : '']
      .filter(Boolean)
      .join(' · '),
  )
  function resetSelection() {
    select(new Set())
    setPage(0)
  }
  function toggle(ids: number[], checked: boolean) {
    const next = new Set(selection)
    for (const id of ids) checked ? next.add(id) : next.delete(id)
    select(next)
  }
  async function changeArchive() {
    if (busy || !chosen.length || chosen.length > 500) return
    if (
      !window.confirm(
        action +
          ' ' +
          chosen.length +
          (chosen.length === 1 ? ' upload' : ' uploads') +
          '? This only changes which list shows the upload. Posted receipts and audit history stay in place.',
      )
    )
      return
    setBusy(true)
    try {
      const id = await ctx.save(
        'bulkarchive',
        { ids: chosen.map((b) => String(b.id)), archived: !archived },
        archived ? 'Uploads restored' : 'Uploads archived',
      )
      if (!id) retry((x) => x + 1)
      resetSelection()
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel fin-list bulk-history">
      <div className="fin-toolbar">
        <div>
          <h2>Previous uploads</h2>
          <small>All offices · Saved reports identify rejected rows by batch, row number and reason.</small>
        </div>
        <div className="fin-actions">
          <button
            className="btn"
            disabled={!rejected || busy}
            title="Download every rejected row in the filtered uploads, across all pages"
            onClick={() => exportRows('bulk-cr-rejections', rejectionReport(matches))}
          >
            <Download /> Download all rejected{rejected ? ' (' + rejected + ')' : ''}
          </button>
          <button
            className="btn"
            disabled={busy || !chosen.length || chosen.length > 500}
            onClick={changeArchive}
          >
            {archived ? <ArchiveRestore /> : <Archive />} {action} selected
            {chosen.length ? ' (' + chosen.length + ')' : ''}
          </button>
        </div>
      </div>
      {historyError ? (
        <div className="fin-toolbar fin-error" role="alert">
          Could not load previous uploads.
          <button className="btn" onClick={() => retry((x) => x + 1)}>
            <RefreshCw /> Retry
          </button>
        </div>
      ) : !history?.length ? (
        <div className="fin-empty">
          <FileSpreadsheet />
          <strong>{history ? 'No batches posted yet' : 'Loading uploads…'}</strong>
          {history && <small>Review a sample CSV above to get started.</small>}
        </div>
      ) : (
        <>
          <div className="fin-toolbar bulk-controls">
            <label className="fin-search">
              <Search size={16} />
              <input
                type="search"
                placeholder="File, batch, uploader or settlement"
                aria-label="Search previous uploads"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  resetSelection()
                }}
              />
            </label>
            <select
              aria-label="Upload status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value)
                resetSelection()
              }}
            >
              <option value="">All statuses</option>
              <option value="Completed">Completed</option>
              <option value="Processed">Processed with rejections</option>
            </select>
            <select
              aria-label="Upload list"
              value={archived ? 'archive' : 'active'}
              onChange={(e) => {
                setArchived(e.target.value === 'archive')
                resetSelection()
              }}
            >
              <option value="active">Active uploads</option>
              <option value="archive">Archived uploads</option>
            </select>
          </div>
          {chosen.length > 500 && (
            <p role="alert" className="fin-toolbar fin-error">
              Select up to 500 uploads at a time.
            </p>
          )}
          {!matches.length ? (
            <p className="fin-toolbar muted">No uploads match this view.</p>
          ) : (
            <>
              <div className="table-scroll">
                <table aria-label="Previous uploads">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="Select all uploads on this page"
                          checked={all}
                          ref={(el) => {
                            if (el) el.indeterminate = !all && shown.some((b) => selection.has(b.id))
                          }}
                          onChange={(e) =>
                            toggle(
                              shown.map((b) => b.id),
                              e.target.checked,
                            )
                          }
                        />
                      </th>
                      <th>File name</th>
                      <th aria-sort={ascending ? 'ascending' : 'descending'}>
                        <button
                          className="fin-link"
                          onClick={() => {
                            setAscending(!ascending)
                            setPage(0)
                          }}
                        >
                          Uploaded {ascending ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                        </button>
                      </th>
                      <th>Settled date</th>
                      <th>Status</th>
                      <th className="fin-money">Posted</th>
                      <th>Rejected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((b) => (
                      <tr key={b.id} className={selection.has(b.id) ? 'bulk-selected' : undefined}>
                        <td>
                          <input
                            type="checkbox"
                            checked={selection.has(b.id)}
                            aria-label={'Select batch CR-' + b.id}
                            onChange={(e) => toggle([b.id], e.target.checked)}
                          />
                        </td>
                        <td>
                          <strong>{b.fileName || 'CR-' + b.id}</strong>
                          <small>{b.fileName ? 'CR-' + b.id : 'File name unavailable'}</small>
                        </td>
                        <td>
                          {new Date(b.at).toLocaleString('en-US', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                          <small>{b.actor}</small>
                        </td>
                        <td>{date(b.settlement)}</td>
                        <td>
                          <span className={'badge ' + (b.rejected.length ? 'bulk-partial' : 'bulk-complete')}>
                            {b.status}
                          </span>
                        </td>
                        <td className="fin-money">
                          {usd(b.total)}
                          <small>
                            {b.posted} of {b.posted + b.rejected.length} posted
                          </small>
                        </td>
                        <td>
                          {b.rejected.length ? (
                            <>
                              <details
                                onToggle={(e) => {
                                  if (e.currentTarget.open)
                                    void ctx.log('Reviewed Bulk CR rejections', 'CR-' + b.id)
                                }}
                              >
                                <summary>{b.rejected.length} rejected</summary>
                                <div>
                                  {b.rejected.map((r) => (
                                    <small key={r.row}>
                                      <strong>Row {r.row}</strong> · {reasons[r.code]}
                                    </small>
                                  ))}
                                </div>
                              </details>
                              <button
                                className="fin-link"
                                aria-label={'Download rejections for CR-' + b.id}
                                onClick={() => exportRows('rejections-CR-' + b.id, rejectionReport([b]))}
                              >
                                <Download size={14} /> CSV
                              </button>
                            </>
                          ) : (
                            '0'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager count={matches.length} page={current} move={setPage} />
            </>
          )}
        </>
      )}
    </section>
  )
}
