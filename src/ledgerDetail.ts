import { entryLabel } from './ledgerLabels.ts'
import { flatCommission } from './profileTypes.ts'
import type { Bond, Entry, Invoice } from './types'

const cents = (amount: number) => Math.round(amount * 100)
export type LedgerLine = {
  key: string
  invoice: Invoice
  entry?: Entry
  day: string
  amount: number
  outstanding: number
}

export type Detail = {
  invoice: Invoice
  charge: number
  receipts: number
  adjustments: number
  returns: number
  balance: number
  bucket: 'Current' | 'Future'
}

// Use the corrected posted entries supplied by the server. A negative reversal
// is its own receipt, so retain the original receipt when computing net cash.
export function postedLedger(invoices: Invoice[], entries: Entry[], bondId: string, today: string) {
  const posted = invoices.filter((i) => i.bondId === bondId && i.status === 'Posted')
  const byInvoice = new Map(posted.map((i) => [i.id, [] as Entry[]]))
  for (const e of entries) byInvoice.get(e.invoiceId)?.push(e)
  const rows: LedgerLine[] = []
  const open: Detail[] = []
  let current = 0,
    future = 0
  for (const invoice of posted) {
    const charge = cents(invoice.amount)
    const items = byInvoice.get(invoice.id)!
    let receipts = 0,
      adjustments = 0,
      returns = 0
    for (const e of items) {
      if (e.kind === 'Receipt') receipts += cents(e.amount)
      else if (e.kind === 'Adjustment') adjustments += cents(e.amount)
      else returns += cents(e.amount)
    }
    const balance = charge - receipts + adjustments - returns
    if (balance !== 0) {
      const bucket = invoice.due > today ? 'Future' : 'Current'
      if (bucket === 'Future') future += balance
      else current += balance
      open.push({ invoice, charge, receipts, adjustments, returns, balance, bucket })
    }
    rows.push({ key: 'i-' + invoice.id, invoice, day: invoice.issued, amount: charge, outstanding: balance })
    for (const entry of items)
      rows.push({
        key: 'e-' + entry.id,
        invoice,
        entry,
        day: entry.date,
        amount: cents(entry.amount) * (entry.kind === 'Adjustment' ? 1 : -1),
        outstanding: balance,
      })
  }
  rows.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      a.invoice.number.localeCompare(b.invoice.number) ||
      Number(!!a.entry) - Number(!!b.entry),
  )
  open.sort(
    (a, b) => a.invoice.due.localeCompare(b.invoice.due) || a.invoice.number.localeCompare(b.invoice.number),
  )
  return { rows, open, current, future }
}

export function paymentInfo(b: Bond, e: Entry) {
  const payee = e.checkPayee || b.surety
  const rate = e.checkPercent ?? b.suretyPercent
  if (e.kind !== 'Receipt' || !payee || !Number.isFinite(rate)) return
  return { payee, ...flatCommission(e.amount, rate) }
}

// Keep the prior export shape for ledgers with no recorded terms. When
// combined with newer invoices, unknown dates remain blank.
function termColumns(rows: { invoice: Invoice }[]) {
  const recorded = rows.some((row) => row.invoice.termSnapshot)
  return {
    labels: recorded ? ['Term source', 'Term effective date', 'Term anniversary'] : [],
    values({ termSnapshot: term }: Invoice) {
      return recorded ? [term?.kind || '', term?.effective || '', term?.anniversary || ''] : []
    },
  }
}

export function ledgerCsv(b: Bond, rows: LedgerLine[]) {
  const terms = termColumns(rows)
  return [
    [
      'Bond',
      'Case',
      'Invoice',
      'Type',
      'Description',
      'Ledger code',
      'Posting date',
      'Due date',
      'Debit',
      'Credit',
      'Reference',
      'Paid by',
      'Bank date',
      'Surety',
      'Share (%)',
      'Estimated share',
      'Paid surety date',
      'Paid surety check',
      'Return or refund check',
      'Check date',
      'Current effective date',
      'Current anniversary',
      ...terms.labels,
    ],
    ...rows.map(({ invoice: i, entry: e, day, amount }) => {
      const info = e && paymentInfo(b, e)
      return [
        b.number,
        b.caseNumber,
        i.number,
        e ? entryLabel(e) : 'Invoice',
        i.description,
        (e || i).ledgerCode || '',
        day,
        i.due,
        Math.max(0, amount) / 100,
        Math.max(0, -amount) / 100,
        e?.reference || '',
        e?.paidBy || '',
        e?.depositDate || '',
        info?.payee || '',
        info?.rate ?? '',
        info ? info.estimate / 100 : '',
        e?.suretyDate || '',
        e?.suretyCheck || '',
        e?.returnCheck || '',
        e?.returnCheckDate || '',
        b.effective,
        b.anniversary,
        ...terms.values(i),
      ]
    }),
  ]
}

export function detailCsv(b: Bond, open: Detail[]) {
  const terms = termColumns(open)
  return [
    [
      'Bond',
      'Case',
      'Invoice',
      'Issued',
      'Due',
      'Bucket',
      'Charge',
      'Net receipts',
      'Adjustments',
      'Returns',
      'Balance',
      ...terms.labels,
    ],
    ...open.map((r) => [
      b.number,
      b.caseNumber,
      r.invoice.number,
      r.invoice.issued,
      r.invoice.due,
      r.bucket,
      r.charge / 100,
      r.receipts / 100,
      r.adjustments / 100,
      r.returns / 100,
      r.balance / 100,
      ...terms.values(r.invoice),
    ]),
  ]
}
