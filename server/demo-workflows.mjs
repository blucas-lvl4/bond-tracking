import { randomUUID } from 'node:crypto'
import { check } from './store.mjs'
import options from '../src/demo-options.json' with { type: 'json' }

export function sampleDetails(store, kind, row, input, old, { string, date }) {
  if (!store.demo || store.staging) return
  const text = (keys) => {
    for (const k of keys.split(' ')) {
      const value = string(input[k] ?? old?.[k] ?? '', k, k === 'invoiceNote' ? 1500 : 250)
      if (value) row[k] = value
    }
  }
  if (kind === 'bond') {
    text('accountStatus otherRecipient invoiceNote additionalDate additionalLabel')
    check(
      !row.accountStatus || options.accountStatuses.includes(row.accountStatus),
      'Choose a collection status.',
    )
    check(!row.mailTo || options.mailTargets.includes(row.mailTo), 'Choose a mailing destination.')
    if (row.mailTo === 'Other') check(row.otherRecipient, 'Enter the other recipient.')
    else delete row.otherRecipient
    date(row.additionalDate, 'additional', true)
    check(
      !!row.additionalLabel === !!row.additionalDate,
      'Provide both a description and an additional date.',
    )
    const terms = input.terms ?? old?.terms ?? 1
    const discount = input.discount ?? old?.discount ?? 0
    check(Number.isInteger(terms) && terms >= 1 && terms <= 100, 'Choose 1 to 100 whole terms.')
    check(
      Number.isFinite(discount) && discount >= 0 && discount <= 100 && (terms > 1 || discount === 0),
      'Choose a multi-year discount between 0 and 100 for multiple terms.',
    )
    row.terms = terms
    row.discount = discount
    for (const [field, kind] of [
      ['court', 'Court'],
      ['surety', 'Surety'],
    ]) {
      if (!row[field] || row[field] === old?.[field]) continue
      check(
        !store.db
          .prepare(
            "SELECT 1 FROM active_records WHERE kind='reference' AND body->>'kind'=? AND upper(body->>'name')=upper(?) AND body->>'inactive'=1",
          )
          .get(kind, row[field]),
        kind + ' is inactive.',
      )
    }
    if (row.subagent && row.subagent !== old?.subagent)
      check(!store.read('party', row.subagent).inactive, 'Choose an active subagent.')
  }
  if (kind === 'party') {
    text('title branch city state zip fax firmId')
    if (row.firmId) {
      const firm = store.read('party', row.firmId)
      check(
        row.id !== firm.id && firm.role === 'Law firm' && ['Attorney', 'Paralegal'].includes(row.role),
        'Choose a law firm for an attorney or paralegal.',
      )
      row.company = firm.name
    }
    if (old?.role === 'Law firm' && (row.name !== old.name || row.role !== old.role)) {
      check(
        !store.db
          .prepare("SELECT 1 FROM active_records WHERE kind='party' AND body->>'firmId'=?")
          .get(old.id),
        'Reassign the linked contacts before changing this firm name or role.',
        409,
      )
    }
    if (row.role === 'Subagent' && input.inactive === true) row.inactive = true
  }
  if (kind === 'reference' && row.kind !== 'Bond type') {
    text('address phone fax email')
    if (row.kind === 'Court') text('county courtType underwriter branch')
    if (input.inactive === true) row.inactive = true
  }
}

// Never edit an original payment. Version the correction separately and let
// workspace reads combine it with the posted receipt for reports and search.
export function receiptUpdate(store, user, input, { string, date }) {
  check(store.demo && !store.staging, 'Only available in sample data.', 403)
  const { rows, field } = input
  check(Array.isArray(rows) && rows.length && rows.length <= 500, 'Select 1 to 500 receipts.')
  check(field === 'date' || field === 'surety', 'Choose a receipt update.')
  date(input.date, field === 'date' ? 'posting' : 'surety check')
  const reason = string(input.reason, 'reason', 240)
  check(reason, 'Enter a reason for this batch.')
  const number = field === 'surety' ? string(input.check, 'check number', 80) : ''
  if (field === 'surety') check(number, 'Enter the surety check number.')
  const batchId = randomUUID()
  let batchPayee
  const seen = new Set()
  for (const item of rows) {
    const e = store.read('entry', item?.id)
    check(e.kind === 'Receipt' && !seen.has(e.id), 'Choose each receipt once.')
    seen.add(e.id)
    const invoice = store.read('invoice', e.invoiceId)
    const old = store.db
      .prepare("SELECT body FROM active_records WHERE kind='receiptInfo' AND id=?")
      .get(e.id)
    const previous = old ? JSON.parse(old.body) : null
    check(
      (previous?.revision || '') === item.revision,
      'A receipt changed. Refresh before trying again.',
      409,
    )
    const prior = previous || {
      id: e.id,
      originalDate: e.date,
      reference: e.reference,
      date: e.date,
      suretyCheck: '',
      suretyDate: '',
    }
    const next = { ...prior, revision: randomUUID(), batchId, reason }
    if (field === 'date') {
      check(input.date !== prior.date, 'Choose a different post date.')
      next.date = input.date
    } else {
      check(
        !prior.suretyCheck || prior.suretyCheck !== number || prior.suretyDate !== input.date,
        'This check has already been recorded.',
      )
      const bond = store.read('bond', invoice.bondId)
      const payee = prior.checkPayee || bond.surety
      const share = prior.checkPercent ?? bond.suretyPercent
      check(payee && (!batchPayee || batchPayee === payee), 'Choose receipts for a single named surety.')
      check(
        payee === item.payee && share === item.share,
        'The surety or share changed. Refresh and review this batch again.',
        409,
      )
      batchPayee = payee
      next.checkPayee = payee
      next.checkPercent = share
      next.suretyCheck = number
      next.suretyDate = input.date
    }
    store.save(
      user,
      'receiptInfo',
      previous,
      next,
      field === 'date' ? 'Corrected receipt post date' : 'Recorded sample surety check',
      invoice.number,
      invoice.bondId,
    )
  }
  store.audit(
    user,
    field === 'date' ? 'Updated receipt post dates' : 'Applied sample surety checks',
    rows.length + ' receipts · ' + reason,
    { entity: 'receiptBatch', entityId: batchId },
  )
  return batchId
}

export function ledgerBatch(store, user, input, { record, date, string, money, cents }) {
  check(store.demo && !store.staging, 'Only available in sample data.', 403)
  const { rows, kind } = input
  check(Array.isArray(rows) && rows.length && rows.length <= 500, 'Include 1 to 500 invoices.')
  check(['Adjustment', 'Return premium', 'Refund check'].includes(kind), 'Choose a batch type.')
  date(input.date, 'posting')
  const reference = string(input.reference, 'reason or check number', 220)
  check(reference, 'Enter a reason or check number.')
  const seen = new Set()
  let first
  for (const item of rows) {
    const i = store.read('invoice', item?.invoiceId)
    check(!seen.has(i.id), 'Include each invoice only once.')
    seen.add(i.id)
    const entries = store.db.prepare(
      "SELECT body FROM active_records WHERE kind='entry' AND body->>'invoiceId'=?",
    )
    let balance = cents(i.amount)
    for (const r of entries.iterate(i.id)) {
      const entry = JSON.parse(r.body)
      balance += (entry.kind === 'Adjustment' ? 1 : -1) * cents(entry.amount)
    }
    check(balance === item.balance, 'An invoice balance changed. Refresh and try again.', 409)
    const amount = money(item.amount, 'batch amount', kind === 'Adjustment')
    if (kind === 'Refund check')
      check(balance < 0 && cents(amount) <= -balance, 'Refund exceeds the invoice credit.')
    const id = record(store, user, 'entry', {
      invoiceId: i.id,
      kind: kind === 'Refund check' ? 'Adjustment' : kind,
      amount,
      date: input.date,
      reference: kind === 'Refund check' ? 'Refund check · ' + reference : reference,
    })
    first ??= id
  }
  store.audit(
    user,
    'Posted sample ' + kind.toLowerCase() + ' batch',
    rows.length + ' invoices · ' + reference,
    { entity: 'entry', entityId: first },
  )
  return first
}
