import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, Download, FileSpreadsheet, Upload } from 'lucide-react'
import type { Bill } from './Finance'
import type { Audit, Context } from './types'
import { can, date, downloadCSV, iso, request } from './common'
import {
  columns,
  csvFields,
  previousUploads,
  previewReceipts,
  readReceipts,
  reasons,
  sampleReceipts,
} from './receiptCsv'
import './bulk-receipts.css'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const usd = (cents: number) => currency.format(cents / 100)
type Preview = ReturnType<typeof previewReceipts>
type ReceiptFile = { name: string; rows: ReturnType<typeof sampleReceipts> }
type Props = { ctx: Context; scope: string; bills: Bill[]; close: () => void }

export function BulkReceipts({ ctx, scope, bills, close }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [settlement, setSettlement] = useState(() => iso())
  const [upload, setUpload] = useState<ReceiptFile>()
  const [posted, setPosted] = useState<Preview>()
  const [history, setHistory] = useState<ReturnType<typeof previousUploads>>()
  const [historyError, setHistoryError] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const sample = useMemo(() => sampleReceipts(bills), [bills])
  const preview = useMemo(
    () => posted ?? (upload && previewReceipts(upload.rows, bills, settlement)),
    [upload, bills, settlement, posted],
  )
  const { data } = ctx
  const allowed =
    data.demo && !data.staging && (data.user.role === 'Staff' || !!data.access) && can(data, 'billing.ledger')
  const showHistory = allowed && can(data, 'audit.read') && (!data.access || data.access.allOffices)
  useEffect(() => {
    if (!showHistory) return
    let active = true
    request<Audit[]>('audit')
      .then((events) => {
        if (active) {
          setHistory(previousUploads(events))
          setHistoryError(false)
        }
      })
      .catch(() => active && setHistoryError(true))
    return () => {
      active = false
    }
  }, [showHistory, posted])
  if (!allowed) return null

  function exportRows(fileName: string, rows: unknown[][]) {
    void ctx.log('Exported Bulk CR CSV', fileName + ' · ' + (rows.length - 1) + ' rows')
    downloadCSV(fileName, rows)
  }
  function reset(next?: ReceiptFile) {
    if (next) void ctx.log('Previewed sample cash receipts', next.rows.length + ' rows')
    setError('')
    setPosted(undefined)
    setUpload(next)
  }
  async function choose(selected: File) {
    reset()
    setBusy(true)
    try {
      const rows = await readReceipts(selected)
      setUpload({ name: selected.name, rows })
      void ctx.log('Previewed cash receipt CSV', rows.length + ' rows')
    } catch (e) {
      setError((e as Error).message)
      void ctx.log('Rejected cash receipt CSV', 'File validation')
    } finally {
      setBusy(false)
    }
  }
  async function post() {
    if (busy || posted || !preview?.entries.length || !settlement) return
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
      { entries, bulkCR: { settlement, rejected } },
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
      <section className="panel bulk-input">
        <div>
          <h2>Upload bank file</h2>
          <p>
            Use fictional receipts only. Posting saves accepted receipts in the shared demo. No bank is
            connected.
          </p>
          <small>CSV up to 10 MB · 500 rows maximum · Invoice, Amount and Reference required</small>
          <small>Bond and Paid by are optional. Use a unique reference per invoice.</small>
        </div>
        <div className="fin-actions">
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
          <button className="btn primary" disabled={busy} onClick={() => file.current?.click()}>
            <Upload /> Choose CSV
          </button>
          <button
            className="btn"
            disabled={busy || !sample.length}
            onClick={() =>
              reset({
                name: 'Sample receipts · Includes one row for rejection review',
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
                {preview.review.map((r) => (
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

      {showHistory && (
        <section className="panel fin-list">
          <div className="fin-toolbar">
            <div>
              <h2>Previous uploads</h2>
              <small>
                Posted demo batches across all offices. Rejection reports retain only row numbers and reasons.
              </small>
            </div>
          </div>
          {historyError ? (
            <p className="fin-toolbar fin-error" role="alert">
              Could not load previous uploads. Refresh to try again.
            </p>
          ) : !history?.length ? (
            <p className="fin-toolbar muted">{history ? 'No batches posted yet.' : 'Loading uploads…'}</p>
          ) : (
            <div className="table-scroll">
              <table aria-label="Previous uploads">
                <thead>
                  <tr>
                    <th>Batch</th>
                    <th>Uploaded</th>
                    <th>Settlement</th>
                    <th>Status</th>
                    <th className="fin-money">Posted</th>
                    <th>Rejected</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((batch) => (
                    <tr key={batch.id}>
                      <td>CR-{batch.id}</td>
                      <td>
                        {new Date(batch.at).toLocaleString('en-US')}
                        <small>{batch.actor}</small>
                      </td>
                      <td>{date(batch.settlement)}</td>
                      <td>{batch.rejected.length ? 'Partially posted' : 'Posted'}</td>
                      <td className="fin-money">
                        {usd(batch.total)}
                        <small>{batch.posted} posted</small>
                      </td>
                      <td>
                        {batch.rejected.length ? (
                          <button
                            className="fin-link"
                            onClick={() =>
                              exportRows('rejections-CR-' + batch.id, [
                                ['Row', 'Reason'],
                                ...batch.rejected.map((r) => [r.row, reasons[r.code]]),
                              ])
                            }
                          >
                            <Download size={15} /> {batch.rejected.length} rejected
                          </button>
                        ) : (
                          '0'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
