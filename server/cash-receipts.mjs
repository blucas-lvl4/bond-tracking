import { randomUUID } from 'node:crypto'
import { check } from './store.mjs'

const cents = (amount) => Math.round(amount * 100)
const methods = ['CHECK', 'C/C', 'ACH', 'Cash', 'Subagent Kept Their Portion', 'Wire Transfer', 'Other']

export function ledgerBalance(store, invoice) {
  let balance = cents(invoice.amount)
  const entries = store.db.prepare(
    "SELECT body FROM active_records WHERE kind='entry' AND body->>'invoiceId'=?",
  )
  for (const row of entries.iterate(invoice.id)) {
    const entry = JSON.parse(row.body)
    balance += (entry.kind === 'Adjustment' ? 1 : -1) * cents(entry.amount)
  }
  check(Number.isSafeInteger(balance), 'Balance exceeds supported precision.')
  return balance
}

// The enclosing transaction owns both balance and duplicate checks. The caller
// can supply allocations, never the resulting journal metadata or actor.
export function postCashReceipt(store, user, input, { record, config, money, string, date }) {
  const cash = input.cashReceipt
  check(config && !store.staging, 'Cash receipt entry is available only in the editable demo.', 403)
  check(
    input.bulkCR === undefined && cash && typeof cash.shortPay === 'boolean',
    'Invalid cash receipt review.',
  )
  const total = cents(money(cash.amount, 'receipt total'))
  check(total > 0, 'Enter a receipt amount.')
  const first = input.entries[0]
  check(first && methods.includes(first.paidBy), 'Choose a payment method.')
  date(first.date, 'posting')
  date(first.depositDate, 'bank deposit')
  const ref = string(first.reference ?? '', 'receipt reference', 120)
  check(
    !/[\x00-\x1f]/.test(ref) && (first.paidBy !== 'CHECK' || ref),
    'Enter a check number or valid reference.',
  )
  const receiptGroup = randomUUID()
  const invoices = new Set()
  let applied = 0,
    review = 0,
    id
  const prior = store.db.prepare(
    "SELECT body->>'reference' AS ref FROM active_records WHERE kind='entry' AND body->>'invoiceId'=? AND body->>'kind'='Receipt'",
  )
  for (const line of input.entries) {
    check(
      line?.kind === 'Receipt' &&
        !line.id &&
        line.paidBy === first.paidBy &&
        line.date === first.date &&
        line.depositDate === first.depositDate &&
        string(line.reference ?? '', 'receipt reference', 120) === ref,
      'Use the same receipt details on every line.',
    )
    check(line.ledgerCode, 'Choose a receipt ledger code.')
    const invoice = store.read('invoice', line.invoiceId)
    check(!invoices.has(invoice.id), 'Choose each invoice once.')
    invoices.add(invoice.id)
    const balance = ledgerBalance(store, invoice)
    check(
      balance === line.expectedBalance,
      'An invoice balance changed. Refresh and review the receipt again.',
      409,
    )
    const amount = cents(money(line.amount, 'amount to apply'))
    check(amount > 0 && amount <= balance, 'Check the amount applied to each invoice.')
    if (ref)
      for (const row of prior.iterate(invoice.id)) {
        check(
          (row.ref || '').trim().toUpperCase() !== ref.toUpperCase(),
          'Receipt reference already used on this invoice.',
          409,
        )
      }
    applied += amount
    check(Number.isSafeInteger(applied) && applied <= total, 'The amount applied exceeds the receipt total.')
    const shortPayReview = cash.shortPay && amount < balance && !!store.read('bond', invoice.bondId).subagent
    if (shortPayReview) review++
    const saved = record(store, user, 'entry', line, {
      config,
      details: { receiptGroup, shortPayChecked: cash.shortPay, shortPayReview },
    })
    id ??= saved
  }
  check(applied === total, 'The receipt must be fully applied before posting.')
  store.audit(user, 'Posted cash receipt', invoices.size + ' invoices · ' + first.paidBy, {
    entity: 'receiptBatch',
    entityId: receiptGroup,
    changes: { totalCents: [null, total], review: [null, review], shortPayChecked: [null, cash.shortPay] },
  })
  return id
}

// Archive flags live in the audit trail. Never delete a posting or store the uploaded CSV.
export function archiveUploads(store, user, { ids, archived }) {
  check(
    Array.isArray(ids) &&
      ids.length > 0 &&
      ids.length <= 500 &&
      new Set(ids).size === ids.length &&
      typeof archived === 'boolean',
    'Select 1 to 500 distinct uploads.',
  )
  const source = store.db.prepare(
    "SELECT id FROM audit WHERE id=? AND source='server' AND action='Posted Bulk CR' AND entity='entry'",
  )
  const latest = store.db.prepare(
    "SELECT changes FROM audit WHERE entity='bulkArchive' AND entityId=? AND source='server' ORDER BY id DESC LIMIT 1",
  )
  for (const id of ids) {
    check(
      typeof id === 'string' &&
        /^[1-9]\d*$/.test(id) &&
        Number.isSafeInteger(Number(id)) &&
        source.get(Number(id)),
      'Choose a posted upload.',
    )
    const last = latest.get(id)
    const before = last ? JSON.parse(last.changes).archived[1] : false
    check(archived !== before, 'Upload history changed. Refresh before trying again.', 409)
    store.audit(user, archived ? 'Archived Bulk CR' : 'Restored Bulk CR', 'Upload ' + id, {
      entity: 'bulkArchive',
      entityId: id,
      changes: { archived: [before, archived] },
    })
  }
  return ids[0]
}
