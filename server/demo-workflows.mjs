import { randomUUID } from 'node:crypto'
import { check } from './store.mjs'
import { ledgerBalance } from './cash-receipts.mjs'
import { recipients } from './office-settings.mjs'
import options from '../src/demo-options.json' with { type: 'json' }

function commission(value) {
  check(
    Number.isFinite(value) && value >= 0 && value <= 100 && Math.round(value * 100) / 100 === value,
    'Enter a subagent commission from 0 to 100 with up to two decimal places.',
  )
  return value
}

function partyDetails(row, input, old, string) {
  // Older editors omit these optional fields. Empty strings, false, [] and a
  // null percentage explicitly clear previously saved values.
  const get = (key, fallback) => (input[key] === undefined ? (old?.[key] ?? fallback) : input[key])
  function text(key, label, length) {
    const value = string(get(key, ''), label, length)
    if (value) row[key] = value
  }
  function flag(key) {
    const value = get(key, false)
    check(typeof value === 'boolean', 'Invalid party option.')
    if (value) row[key] = true
  }

  text('firstName', 'first name', 80)
  text('middleName', 'middle name', 80)
  text('lastName', 'last name', 80)
  text('address2', 'second address line', 250)
  text('notes', 'party notes', 2000)
  text('labelText', 'address label', 1000)
  if (row.role === 'Principal' || row.role === 'Obligee') {
    text('mobile', 'mobile number', 40)
    flag('fiduciary')
  }
  if (row.role === 'Attorney') text('barNumber', 'bar number', 40)
  if (row.role === 'Paralegal') text('extension', 'phone extension', 12)
  if (row.role === 'Subagent') {
    flag('inactive')
    text('referralSource', 'referral source', 160)
    const rate = get('defaultCommission', null)
    if (rate !== null) row.defaultCommission = commission(rate)
  }
  if (row.role === 'Law firm') {
    const addresses = get('alternateAddresses', [])
    check(Array.isArray(addresses) && addresses.length <= 10, 'Use up to 10 alternate addresses.')
    if (addresses.length)
      row.alternateAddresses = addresses.map((item) => {
        const address = string(item, 'alternate address', 500)
        check(address, 'Enter a complete alternate address or remove the empty row.')
        return address
      })
  }

  const frequency = get('invoiceFrequency', '')
  check(['', 'Daily', 'Bi-Monthly', 'Monthly'].includes(frequency), 'Choose a valid invoice frequency.')
  if (frequency) row.invoiceFrequency = frequency
  flag('invoiceEmail')
  flag('invoiceMail')
  const emails = get('invoiceRecipients', [])
  check(Array.isArray(emails) && emails.length <= 10, 'Use up to 10 invoice recipients.')
  if (emails.length)
    row.invoiceRecipients = recipients(
      emails.map((email) => string(email, 'recipient email', 250)),
      'invoice',
    )
}

export function sampleDetails(store, kind, row, input, old, { string, date }) {
  if (!store.demo || store.staging) return
  const text = (keys) => {
    for (const k of keys.split(' ')) {
      const value = string(input[k] ?? old?.[k] ?? '', k, k === 'invoiceNote' ? 1500 : 250)
      if (value) row[k] = value
    }
  }
  if (kind === 'bond') {
    text('accountStatus otherRecipient invoiceNote additionalDate additionalLabel creditScore')
    check(
      !row.creditScore || /^\d{1,3}$/.test(row.creditScore),
      'Use up to three digits for the sample credit score.',
    )
    const details = string(
      input.additionalInfo ?? old?.additionalInfo ?? '',
      'additional bond information',
      2000,
    )
    if (details) row.additionalInfo = details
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
    if (row.subagent) {
      // Snapshot the default only on assignment. Changing the party later
      // must never reprice an existing bond, including one with no rate.
      let rate = old?.subagentCommission
      if (row.subagent !== old?.subagent) {
        const agent = store.read('party', row.subagent)
        check(!agent.inactive, 'Choose an active subagent.')
        rate = agent.defaultCommission
      }
      if (input.subagentCommission !== undefined) rate = input.subagentCommission
      if (rate != null) row.subagentCommission = commission(rate)
    }
  }
  if (kind === 'party') {
    text('title branch city state zip fax firmId')
    if (old && row.role !== old.role) {
      if (!['Attorney', 'Paralegal'].includes(row.role) && input.firmId === undefined) delete row.firmId
      if (row.role !== 'Law firm') delete row.branch
      if (!['Law firm', 'Attorney', 'Paralegal'].includes(row.role)) delete row.title
    }
    if (row.firmId) {
      const firm = store.read('party', row.firmId)
      check(
        !firm.archive &&
          row.id !== firm.id &&
          firm.role === 'Law firm' &&
          ['Attorney', 'Paralegal'].includes(row.role),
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
    partyDetails(row, input, old, string)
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
  const labels = {
    date: ['posting', 'Corrected receipt post date', 'Updated receipt post dates'],
    bank: ['bank deposit', 'Corrected receipt bank date', 'Updated receipt bank dates'],
    surety: ['surety check', 'Recorded sample surety check', 'Applied sample surety checks'],
    reverse: ['reversal', 'Marked receipt reversed', 'Reversed cash receipts'],
  }
  check(typeof field === 'string' && Object.hasOwn(labels, field), 'Choose a receipt update.')
  const [dateLabel, action, summary] = labels[field]
  date(input.date, dateLabel)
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
      !e.reversalOf && !previous?.reversedBy && e.amount > 0,
      'This receipt has already been reversed.',
      409,
    )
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
    const deposit = prior.depositDate ?? e.depositDate ?? ''
    const next = { ...prior, revision: randomUUID(), batchId, reason }
    if (field === 'date') {
      check(input.date !== prior.date, 'Choose a different post date.')
      next.date = input.date
    } else if (field === 'bank') {
      check(input.date !== deposit, 'Choose a different bank date.')
      next.originalDepositDate = e.depositDate || ''
      next.depositDate = input.date
    } else if (field === 'reverse') {
      check(
        !prior.suretyCheck && !prior.suretyDate && !e.suretyCheck && !e.suretyDate,
        'A surety check is linked to this receipt.',
        409,
      )
      check(
        input.date >= prior.date && input.date >= deposit,
        'A reversal cannot precede the receipt or deposit.',
      )
      // Only this path can create a negative receipt. The original is immutable.
      const reversal = {
        id: randomUUID(),
        invoiceId: invoice.id,
        kind: 'Receipt',
        amount: -e.amount,
        date: input.date,
        depositDate: deposit ? input.date : '',
        reference: e.reference || '',
        paidBy: e.paidBy || '',
        reversalOf: e.id,
        reversalReason: reason,
        batchId,
        postedBy: user.name,
        postedById: user.id,
        ...(user.access && { postedProfileId: user.access.id }),
        ...(e.ledgerCode && { ledgerCode: e.ledgerCode }),
        ...(e.receiptGroup && { receiptGroup: e.receiptGroup }),
      }
      next.reversedBy = store.save(
        user,
        'entry',
        null,
        reversal,
        'Reversed cash receipt',
        invoice.number,
        invoice.bondId,
      )
      next.reversalDate = input.date
      next.reversalReason = reason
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
    store.save(user, 'receiptInfo', previous, next, action, invoice.number, invoice.bondId)
  }
  store.audit(user, summary, rows.length + ' receipts · ' + reason, {
    entity: 'receiptBatch',
    entityId: batchId,
  })
  return batchId
}

export function ledgerBatch(store, user, input, { record, date, string, money, cents, config }) {
  check(store.demo && !store.staging, 'Only available in sample data.', 403)
  const { rows, kind } = input
  check(Array.isArray(rows) && rows.length && rows.length <= 500, 'Include 1 to 500 invoices.')
  check(['Adjustment', 'Return premium', 'Refund check'].includes(kind), 'Choose a batch type.')
  date(input.date, 'posting')
  const reference = string(input.reference ?? '', 'reason or check number', 220)
  const adjustment = kind === 'Adjustment'
  const refund = kind === 'Refund check'
  const defaultCode =
    !adjustment &&
    !refund &&
    config?.codes.some((c) => c.kind === 'ledger' && c.active && c.category === 'Refund' && c.code === '34')
      ? '34'
      : undefined
  const batchId = randomUUID()
  const seen = new Set()
  let first
  for (const item of rows) {
    const i = store.read('invoice', item?.invoiceId)
    check(!seen.has(i.id), 'Include each invoice only once.')
    seen.add(i.id)
    const balance = ledgerBalance(store, i)
    check(balance === item.balance, 'An invoice balance changed. Refresh and try again.', 409)
    const amount = money(item.amount, 'batch amount', adjustment)
    const note = adjustment
      ? string(item.reason ?? reference, 'reason', 220)
      : string(item.check ?? reference, 'check number', item.check == null ? 220 : 80)
    check(
      note && !/[\x00-\x1f]/.test(note),
      adjustment ? 'Enter a reason for each adjustment.' : 'Enter a check number for each invoice.',
    )
    const when = adjustment ? input.date : (item.checkDate ?? input.date)
    date(when, 'check')
    if (refund) check(balance < 0 && cents(amount) <= -balance, 'Refund exceeds the invoice credit.')
    if (adjustment && item.ledgerCode)
      check(
        config?.codes.some(
          (c) =>
            c.kind === 'ledger' && c.active && c.category === 'Adjustments' && c.code === item.ledgerCode,
        ),
        'Choose an active adjustment type.',
      )
    const id = record(
      store,
      user,
      'entry',
      {
        invoiceId: i.id,
        kind: refund ? 'Adjustment' : kind,
        amount,
        date: when,
        ledgerCode: adjustment ? item.ledgerCode : defaultCode,
        reference: refund ? 'Refund check · ' + note : note,
      },
      {
        config,
        details: { batchId, ...(!adjustment && { returnCheck: note, returnCheckDate: when, refund }) },
      },
    )
    first ??= id
  }
  store.audit(
    user,
    'Posted sample ' + kind.toLowerCase() + ' batch',
    rows.length + ' invoices' + (reference ? ' · ' + reference : ''),
    { entity: 'entry', entityId: first, changes: { batchId: [null, batchId] } },
  )
  return first
}
