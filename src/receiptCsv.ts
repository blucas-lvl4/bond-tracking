import type { Bill } from './Finance'
import type { Audit, Entry } from './types'

export const columns = ['Invoice', 'Amount', 'Reference', 'Bond', 'Paid by']
export const reasons = {
  columns: 'The row has the wrong number of fields.',
  invoice: 'No exact invoice match in this scope.',
  draft: 'Post the draft invoice first.',
  bond: 'The bond number does not match this invoice.',
  amount: 'Use a positive USD amount with up to two decimals.',
  reference: 'A payment reference is required.',
  text: 'Use plain text up to 120 characters for each payment field.',
  duplicate: 'This reference repeats for this invoice in the file.',
  recorded: 'This invoice already has a receipt with this reference.',
  balance: 'The amount exceeds the remaining balance.',
  total: 'The batch total is too large. Split the file.',
}
type Rejection = { row: number; code: keyof typeof reasons }
type ReceiptRow = {
  invoice: string
  amount: string
  reference: string
  bond: string
  paidBy: string
  badColumns?: boolean
}

export async function readReceipts(file: File): Promise<ReceiptRow[]> {
  if (!/\.csv$/i.test(file.name) || !file.size || file.size > 10_000_000)
    throw new Error('Choose a non-empty CSV file up to 10 MB.')
  const { parse } = await import('csv-parse/browser/esm/sync')
  let records: string[][]
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (text.includes('\0')) throw new Error()
    records = parse(text, {
      trim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: 4096,
      to: 502,
      cast(value, info) {
        // Bound delimiter-only records as well as long fields.
        if (info.index >= 20) throw new Error()
        return value.trim()
      },
    })
  } catch {
    throw new Error('Could not read the CSV. Check UTF-8 encoding, quotes and row lengths.')
  }
  const headers = records.shift()?.map((v) => v.toLowerCase()) ?? []
  const names = columns.map((v) => v.toLowerCase())
  if (
    headers.some((v) => !names.includes(v)) ||
    new Set(headers).size !== headers.length ||
    names.slice(0, 3).some((v) => !headers.includes(v))
  )
    throw new Error('Use Invoice, Amount and Reference headers. Bond and Paid by are optional.')
  if (!records.length || records.length > 500) throw new Error('Include 1 to 500 receipt rows per file.')
  return records.map((fields) => {
    const [invoice, amount, reference, bond, paidBy] = names.map(
      (name) => fields[headers.indexOf(name)] ?? '',
    )
    return { invoice, amount, reference, bond, paidBy, badColumns: fields.length !== headers.length }
  })
}

export function sampleReceipts(bills: Bill[]): ReceiptRow[] {
  return bills
    .filter((b) => b.invoice.status === 'Posted' && b.balance > 0)
    .slice(0, 2)
    .map((b, i) => ({
      invoice: b.invoice.number,
      amount: (Math.min(b.balance, 2500) / 100).toFixed(2),
      reference: `DEMO-${b.invoice.id}-${b.entries.length + 1}`,
      bond: b.bond.number,
      paidBy: 'Sample payer ' + (i + 1),
    }))
}

export function csvFields(r: ReceiptRow) {
  return [r.invoice, r.amount, r.reference, r.bond, r.paidBy]
}

export function previewReceipts(rows: ReceiptRow[], bills: Bill[], settlement: string) {
  const byNumber = new Map(bills.map((b) => [b.invoice.number, b]))
  const balances = new Map(bills.map((b) => [b.invoice.id, b.balance]))
  const key = (r: ReceiptRow) => JSON.stringify([r.invoice, r.reference.toUpperCase()])
  const counts = new Map<string, number>()
  for (const r of rows) counts.set(key(r), (counts.get(key(r)) ?? 0) + 1)
  const entries: (Omit<Entry, 'id'> & { invoiceNumber: string; bondNumber: string })[] = []
  const rejected: Rejection[] = []
  let total = 0
  const review = rows.map((r, index) => {
    const row = index + 2
    const bill = byNumber.get(r.invoice)
    const amount = Number(r.amount)
    const cents = Math.round(amount * 100)
    const balance = bill ? balances.get(bill.invoice.id)! : 0
    function reject(code: Rejection['code']) {
      rejected.push({ row, code })
      return { ...r, row, error: reasons[code] }
    }
    if (r.badColumns) return reject('columns')
    if (!r.invoice || !bill) return reject('invoice')
    if (bill.invoice.status !== 'Posted') return reject('draft')
    if (r.bond && bill.bond.number !== r.bond) return reject('bond')
    if (!/^\d+(?:\.\d{1,2})?$/.test(r.amount) || !cents || amount >= 1e13 || amount !== cents / 100)
      return reject('amount')
    if (!r.reference) return reject('reference')
    if ([r.paidBy, r.reference].some((v) => v.length > 120 || /[\x00-\x1f]/.test(v))) return reject('text')
    if (counts.get(key(r))! > 1) return reject('duplicate')
    if (
      bill.entries.some(
        (e) => e.kind === 'Receipt' && e.reference.trim().toUpperCase() === r.reference.toUpperCase(),
      )
    )
      return reject('recorded')
    if (cents > balance) return reject('balance')
    if (!Number.isSafeInteger(total + cents)) return reject('total')
    total += cents
    balances.set(bill.invoice.id, balance - cents)
    entries.push({
      kind: 'Receipt',
      invoiceId: bill.invoice.id,
      invoiceNumber: r.invoice,
      bondNumber: r.bond,
      amount,
      reference: r.reference,
      paidBy: r.paidBy,
      date: settlement,
      depositDate: settlement,
    })
    return { ...r, row, bond: bill.bond.number, error: '' }
  })
  return { review, entries, rejected, total }
}

export function receiptFileName(name: string) {
  const base = name
    .split(/[\\/]/)
    .at(-1)!
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
  if (!base || /^\.csv$/i.test(base)) return 'receipts.csv'
  if (base.length <= 160) return base
  return (
    base
      .slice(0, 156)
      .replace(/[\ud800-\udbff]$/, '')
      .trimEnd() + '.csv'
  )
}

export function previousUploads(events: Audit[]) {
  // History is newest first. Only server-side actions can affect a batch.
  const archived = new Map<string, boolean>()
  for (const e of events) {
    if (e.source !== 'server' || e.entity !== 'bulkArchive' || archived.has(e.entityId)) continue
    const flag = e.changes.archived?.[1]
    if (typeof flag === 'boolean') archived.set(e.entityId, flag)
  }
  return events
    .filter((e) => e.source === 'server' && e.action === 'Posted Bulk CR' && e.entity === 'entry')
    .map(({ id, at, actor, changes }) => {
      const rejected = changes.rejected[1] as Rejection[]
      const fileName = changes.fileName?.[1]
      const status = changes.status?.[1]
      return {
        id,
        at,
        actor,
        fileName: typeof fileName === 'string' && fileName ? fileName : '',
        status:
          status === 'Processed' || status === 'Completed'
            ? status
            : rejected.length
              ? 'Processed'
              : 'Completed',
        archived: archived.get(String(id)) ?? false,
        settlement: changes.settlement[1] as string,
        posted: changes.posted[1] as number,
        total: changes.totalCents[1] as number,
        rejected,
      }
    })
}

export function rejectionReport(uploads: ReturnType<typeof previousUploads>) {
  return [
    ['Batch', 'File name', 'Uploaded (UTC)', 'Settlement', 'Row', 'Reason'],
    ...uploads.flatMap((b) =>
      b.rejected.map((r) => ['CR-' + b.id, b.fileName, b.at, b.settlement, r.row, reasons[r.code]]),
    ),
  ]
}
