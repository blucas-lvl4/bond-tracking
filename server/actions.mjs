import { archiveReference, referenceDetails } from './maintenance.mjs'
import options from '../src/demo-options.json' with { type: 'json' }
import { invoicePartyId, preferredBatch } from '../src/invoiceDefaults.mjs'
import { activeBond, archiveBond, postWheel } from './bond-processing.mjs'
import {
  activeParty,
  archiveParty,
  linkedToBond,
  mergeFirms,
  validatePartyEdit,
} from './party-management.mjs'
import { sampleDetails, receiptUpdate, ledgerBatch } from './demo-workflows.mjs'
import { archiveUploads, ledgerBalance, postCashReceipt } from './cash-receipts.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { check, Problem } from './store.mjs'
import { attachLedger, validateChoice } from './code-tables.mjs'
import { readAdmin, saveAdmin } from './admin.mjs'
import { editableDemo, grantAction, resolveAccess } from './access.mjs'

const offices = [
  'Los Angeles',
  'San Diego',
  'Inland Empire',
  'Orange County',
  'Concord',
  'Sacramento',
  'San Jose',
  'Fort Worth',
  'Arizona',
]
const classes = ['Probate', 'L&P', 'Lost Note', 'Contract', 'Commercial', 'Civil']
const statuses = [
  'Open',
  'Unissued',
  'Closed',
  'Collection',
  'In Claim',
  'Informally Closed',
  'Suspense Acct',
  'Earned',
  'No Bill',
  'Favor',
  'Direct Collection (Surety)',
  'Bond Services',
]
const partyRoles = ['Principal', 'Obligee', 'Attorney', 'Law firm', 'Paralegal', 'Subagent']
const fields = {
  bond: 'number caseNumber status category type office surety court agent underwriter issued effective anniversary exonerated closed specialNotice principal obligee attorney paralegal subagent mailTo description dayFile',
  party: 'name role phone email address company',
  note: 'bondId text tag',
  invoice: 'bondId number due issued description status batch',
  entry: 'invoiceId kind date reference paidBy depositDate',
  reference: 'kind name code category',
}

function string(value, label, limit = 500) {
  check(
    typeof value === 'string' && value.length <= limit && !value.includes('\0'),
    'Invalid ' + label + '. Maximum ' + limit + ' characters.',
  )
  return value.trim()
}

function required(value, label) {
  check(value, label + ' is required.')
}

function date(value, label, optional = false) {
  if (optional && !value) return
  check(
    typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
    'Enter a valid ' + label + ' date.',
  )
}

function cents(value) {
  return Math.round(value * 100)
}

function money(value, label, signed = false) {
  check(
    Number.isFinite(value) &&
      Math.abs(value) < 1e13 &&
      value === cents(value) / 100 &&
      (signed || value >= 0),
    'Invalid ' + label + '. Enter a dollar amount with up to two decimals.',
  )
  return value
}

function uniqueCode(store, old, row) {
  const duplicate = store.db
    .prepare(
      `SELECT 1 FROM active_records
    WHERE kind='reference' AND id!=? AND body->>'kind'=?
    AND (upper(body->>'name')=upper(?) OR (upper(body->>'code')=upper(?) AND ?!=''))`,
    )
    .get(row.id, row.kind, row.name, row.code, row.code)
  check(!duplicate, 'That name or code already exists.', 409)
  if (old && (old.name !== row.name || old.kind !== row.kind || old.category !== row.category)) {
    const key = { 'Bond type': 'type', Surety: 'surety', Court: 'court' }[old.kind]
    const linked = store.db
      .prepare("SELECT 1 FROM active_records WHERE kind='bond' AND body->>?=?")
      .get(key, old.name)
    check(!linked, 'This record is in use. Its name and classification cannot change.', 409)
  }
}

function currentVersion(old, input) {
  check(
    input.updatedAt === old.updatedAt,
    'This bond changed since you opened it. Refresh before saving.',
    409,
  )
}

function nextVersion(old) {
  // Keep the version strictly increasing even for two writes in the same millisecond.
  return new Date(Math.max(Date.now(), (Date.parse(old?.updatedAt) || 0) + 1)).toISOString()
}

function invoiceBatch(store, bond, renewal = false) {
  const fallback = renewal ? 'Monthly' : 'Daily'
  if (!store.demo || store.staging || bond.legacy) return fallback
  const recipient = invoicePartyId(bond)
  if (!recipient) return fallback
  const party = store.db.prepare("SELECT body FROM active_records WHERE kind='party' AND id=?").get(recipient)
  return (party && preferredBatch(JSON.parse(party.body))) || fallback
}

function numberForInvoice(store) {
  let next = store.db.prepare("SELECT count(*) AS n FROM active_records WHERE kind='invoice'").get().n + 10001
  const used = store.db.prepare(
    "SELECT 1 FROM active_records WHERE kind='invoice' AND upper(body->>'number')=?",
  )
  while (used.get('INV-' + next)) next++
  return 'INV-' + next
}

function record(store, user, kind, input, options = {}) {
  check(input && typeof input === 'object' && !Array.isArray(input), 'Expected a record.')
  check(Object.hasOwn(fields, kind), 'Unknown action.')
  const old = input.id ? store.read(kind, input.id) : null
  const row = { id: old?.id ?? randomUUID() }
  if (old?.legacyIndex !== undefined) row.legacyIndex = old.legacyIndex
  for (const key of fields[kind].split(' ')) {
    const max = key === 'text' ? 20000 : key === 'description' ? 4000 : 500
    row[key] = string(input[key] ?? '', key, max)
  }
  if (kind === 'party' && store.demo && !store.staging && old) {
    validatePartyEdit(store, old, row, input)
    row.updatedAt = nextVersion(old)
  }
  sampleDetails(store, kind, row, input, old, { string, date })
  const demoConfig =
    options.config ?? (editableDemo(store, user) && kind !== 'note' ? readAdmin(store) : undefined)
  if (demoConfig) {
    if (kind === 'invoice' || kind === 'entry') attachLedger(demoConfig.codes, kind, row, input, old)
    if (kind === 'reference') {
      referenceDetails(store, row, input, old, demoConfig, classes, nextVersion)
      if (row.kind === 'Court') validateChoice(demoConfig.codes, 'court', row.courtType, old?.courtType)
    }
    if (kind === 'party') validateChoice(demoConfig.codes, 'title', row.title, old?.title)
  }
  let label = (old ? 'Updated ' : 'Created ') + kind
  let target = row.name
  let bondId = row.bondId
  switch (kind) {
    case 'bond': {
      if (old) currentVersion(activeBond(old), input)
      if (old?.legacy) row.legacy = old.legacy
      if (row.status !== 'Unissued') required(row.number, 'Bond number')
      required(row.caseNumber, 'Case number')
      required(row.type, 'Bond type')
      required(row.principal, 'Principal')
      check(classes.includes(row.category), 'Choose a bond class.')
      if (demoConfig) {
        validateChoice(demoConfig.codes, 'status', row.status, old?.status)
        const office = demoConfig.offices.find((o) => o.name === row.office)
        check(office && (office.active || old?.office === office.name), 'Choose an active office.')
      } else {
        check(statuses.includes(row.status), 'Choose a bond status.')
        check(offices.includes(row.office), 'Choose an office.')
      }
      check(old?.status !== 'Unissued' || row.status !== 'Open', 'Use Issue bond to open this record.')
      for (const key of ['principal', 'obligee', 'attorney', 'paralegal', 'subagent']) {
        if (row[key]) {
          const party = activeParty(store.read('party', row[key]))
          check(party.role.toLowerCase() === key, 'Choose a matching ' + key + ' record.')
        }
      }
      for (const key of ['issued', 'effective', 'anniversary', 'exonerated', 'closed', 'specialNotice'])
        date(row[key], key, true)
      check(Array.isArray(input.flags) && input.flags.length <= 30, 'Invalid flags.')
      row.flags = [...new Set(input.flags.map((value) => string(value, 'flag', 80)))]
      if (row.flags.includes('No credit')) delete row.creditScore
      row.amount = money(input.amount, 'bond amount')
      row.premium = money(input.premium, 'premium')
      check(
        Number.isFinite(input.suretyPercent) && input.suretyPercent >= 0 && input.suretyPercent <= 100,
        'Surety percentage must be between 0 and 100.',
      )
      row.suretyPercent = input.suretyPercent
      row.updatedAt = nextVersion(old)
      target = row.number || row.caseNumber
      bondId = row.id
      break
    }
    case 'party': {
      required(row.name, 'Party name')
      if (store.demo && (old?.createdByProfile || (!old && user.access)))
        row.createdByProfile = old?.createdByProfile || user.access.id
      check(partyRoles.includes(row.role), 'Choose a party role.')
      if (store.demo && old?.role === row.role && old.firmId !== row.firmId && row.firmId) {
        label = 'Transferred ' + row.role.toLowerCase()
        target = row.name + ' · ' + (old.company || 'Unlinked') + ' → ' + row.company
      }
      if (old && old.role !== row.role) {
        check(!linkedToBond(store, old.id), 'A party linked to a bond cannot change roles.', 409)
      }
      break
    }
    case 'reference': {
      check(['Bond type', 'Court', 'Surety'].includes(row.kind), 'Unknown reference type.')
      required(row.name, 'Name')
      if (row.kind === 'Bond type') check(classes.includes(row.category), 'Choose a bond class.')
      for (const [field, max] of [
        ['term', 100],
        ['lead', 3650],
      ]) {
        check(
          Number.isInteger(input[field]) && input[field] >= 0 && input[field] <= max,
          field + ' must be a whole number between 0 and ' + max + '.',
        )
        row[field] = input[field]
      }
      uniqueCode(store, old, row)
      label = (old ? 'Updated ' : 'Created ') + row.kind.toLowerCase()
      break
    }
    case 'note': {
      const bond = activeBond(store.read('bond', bondId))
      check(!old || old.bondId === bondId, 'Notes cannot move between bonds.')
      if (old && ((store.demo && !store.staging) || input.expected !== undefined)) {
        const before = input.expected
        check(
          before &&
            old.text === before.text &&
            old.pinned === before.pinned &&
            (old.tag || '') === (before.tag || ''),
          'This note changed since you opened it. Refresh and review the latest version.',
          409,
        )
      }
      required(row.text, 'Note')
      check(typeof input.pinned === 'boolean', 'Invalid pin setting.')
      row.pinned = input.pinned
      row.author = old?.author ?? user.name
      row.at = old?.at ?? new Date().toISOString()
      target = bond.number || bond.caseNumber
      if (old && old.tag !== row.tag && old.text === row.text)
        label =
          row.tag === 'eWheel'
            ? 'Marked note as E-Wheel'
            : row.tag === 'Cash receipt'
              ? 'Marked note as cash receipt'
              : row.tag
                ? 'Changed note tag'
                : 'Removed note tag'
      if (old && old.pinned !== row.pinned) label = row.pinned ? 'Pinned note' : 'Unpinned note'
      break
    }
    case 'invoice': {
      const bond = activeBond(store.read('bond', bondId))
      check(!old || old.status === 'Draft', 'Posted invoices are locked. Record an adjustment instead.', 409)
      check(!old || old.bondId === bondId, 'Invoices cannot move between bonds.')
      if (store.demo && !store.staging) {
        // An existing unversioned draft can be saved once before the version becomes mandatory.
        check(
          !old || input.updatedAt === old.updatedAt,
          'This invoice changed since you opened it. Refresh and review the draft before saving or posting.',
          409,
        )
        row.updatedAt = nextVersion(old)
        if (input.batch === undefined) row.batch = old?.batch || invoiceBatch(store, bond)
        if (demoConfig && (old?.termSnapshot || options.termSnapshot))
          row.termSnapshot = old?.termSnapshot || options.termSnapshot
      }
      check(!bond.flags.includes('No invoice'), 'Invoicing is disabled on this bond.')
      check(['Draft', 'Posted'].includes(row.status), 'Invalid invoice status.')
      check(
        ['Daily', 'Bi-monthly', 'Monthly', '120+ Daily', 'Email'].includes(row.batch),
        'Invalid invoice batch.',
      )
      row.amount = money(input.amount, 'invoice amount')
      required(row.amount, 'A positive invoice amount')
      date(row.due, 'due')
      date(row.issued, 'invoice')
      row.number ||= old?.number || numberForInvoice(store)
      target = row.number
      if (row.status === 'Posted') label = 'Posted invoice'
      break
    }
    case 'entry': {
      check(!old, 'Ledger entries cannot be changed.', 409)
      const invoice = store.read('invoice', row.invoiceId)
      check(invoice.status === 'Posted', 'Post this invoice before recording a payment.')
      check(['Receipt', 'Adjustment', 'Return premium'].includes(row.kind), 'Invalid ledger entry type.')
      if (store.demo && !store.staging) {
        row.postedBy = user.name
        row.postedById = user.id
        if (user.access) row.postedProfileId = user.access.id
        Object.assign(row, options.details)
      }
      const adjustment = row.kind === 'Adjustment'
      row.amount = money(input.amount, 'ledger amount', adjustment)
      required(row.amount, 'A nonzero amount')
      date(row.date, 'posting')
      date(row.depositDate, 'deposit', true)
      const remaining = ledgerBalance(store, invoice)
      check(
        Number.isSafeInteger(remaining + (adjustment ? 1 : -1) * cents(row.amount)),
        'Amount exceeds supported precision.',
      )
      check(adjustment || cents(row.amount) <= remaining, 'Amount exceeds the outstanding balance.', 409)
      bondId = invoice.bondId
      target = invoice.number
      label = row.wheel ? 'Posted E-Wheel adjustment' : 'Recorded ' + row.kind.toLowerCase()
      break
    }
  }
  return store.save(user, kind, old, row, label, target, bondId)
}

function lifecycle(store, user, action, input) {
  const old = activeBond(store.read('bond', input.id))
  currentVersion(old, input)
  const bond = { ...old, updatedAt: nextVersion(old) }
  const renewal = action === 'renew'
  if (renewal) {
    check(old.status === 'Open', 'Only open bonds can be renewed.', 409)
    date(input.anniversary, 'anniversary')
    check(input.anniversary > old.anniversary, 'Renewal must extend the current anniversary.')
    bond.anniversary = input.anniversary
    bond.premium = money(input.premium, 'renewal premium')
  } else {
    check(old.status === 'Unissued', 'Only unissued bonds may be issued.', 409)
    required(old.number, 'Bond number')
    date(input.issued, 'issue')
    bond.issued = input.issued
    bond.status = 'Open'
  }
  store.save(user, 'bond', old, bond, renewal ? 'Renewed bond' : 'Issued bond', bond.number, bond.id)
  const issued = renewal
    ? new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        timeZone: process.env.BOND_TIME_ZONE || 'America/Los_Angeles',
      }).format(new Date())
    : bond.issued
  // Capture the dates as known at issue or renewal. The previous anniversary
  // starts the next term, even though the bond keeps its original effective date.
  const termSnapshot = editableDemo(store, user)
    ? {
        id: randomUUID(),
        kind: renewal ? 'Renewal' : 'Issue',
        date: issued,
        effective: (renewal ? old.anniversary : bond.effective) || '',
        anniversary: bond.anniversary || '',
        premium: bond.premium,
      }
    : undefined
  if (renewal) {
    store.save(
      user,
      'renewal',
      null,
      {
        id: termSnapshot?.id ?? randomUUID(),
        bondId: bond.id,
        date: issued,
        premium: bond.premium,
        ...(termSnapshot ? { previousPremium: old.premium, termSnapshot } : {}),
        anniversary: bond.anniversary,
      },
      'Recorded renewal',
      bond.number,
      bond.id,
    )
  } else if (termSnapshot) {
    // Keep issue history even on a no-invoice bond. Issue events do not
    // belong in the renewal table used for renewal counts and reports.
    store.audit(user, 'Recorded issue term', bond.number, {
      entity: 'bond',
      entityId: bond.id,
      bondId: bond.id,
      changes: { termSnapshot: [null, termSnapshot] },
    })
  }
  if (!bond.flags.includes('No invoice')) {
    required(bond.premium, 'A positive premium')
    record(
      store,
      user,
      'invoice',
      {
        bondId: bond.id,
        amount: bond.premium,
        status: 'Draft',
        issued,
        due: renewal ? old.anniversary || issued : issued,
        description:
          (store.demo && bond.description) ||
          (renewal ? 'Renewal premium · ' : 'Initial premium · ') + bond.number,
        batch: invoiceBatch(store, bond, renewal),
        ...(editableDemo(store, user)
          ? {
              ledgerCode: readAdmin(store).codes.find(
                (c) => c.id === (renewal ? 'ledger-2' : 'ledger-1') && c.active && c.category === 'Invoice',
              )?.code,
            }
          : {}),
      },
      { termSnapshot },
    )
  }
  return bond.id
}

export const browserScanLimit = 128 * 1024 * 1024

// A signature and ending check only. Never open or render the scan.
export function isScanPdf(bytes) {
  return (
    Buffer.isBuffer(bytes) &&
    bytes.length <= browserScanLimit &&
    /^%PDF-(?:1\.[0-7]|2\.0)\s/.test(bytes.subarray(0, 10).toString('latin1')) &&
    /%%EOF\s*$/.test(bytes.subarray(-1024).toString('latin1'))
  )
}

function requireWriter(user) {
  check(['Administrator', 'Staff'].includes(user.role), 'This account has read-only access.', 403)
}

// These descriptive fields live only in the encrypted database. The object
// store binds the original file name, size, digest and IDs to the ciphertext.
function labelScan(store, user, input) {
  check(editableDemo(store, user), 'Scan details require the editable demo.', 403)
  const old = store.read('document', input.id)
  check(old.bondId === input.bondId, 'This scan belongs to another bond.', 409)
  const bond = activeBond(store.read('bond', old.bondId))
  check(!bond.legacy, 'Only sample files can be labeled.', 403)
  check(
    Object.keys(input).every((k) =>
      ['id', 'bondId', 'updatedAt', 'caption', 'category', 'documentDate'].includes(k),
    ),
    'Only scan details can be edited.',
  )
  check((old.updatedAt || '') === input.updatedAt, 'Scan details changed. Refresh before continuing.', 409)
  const caption = string(input.caption, 'caption', 180)
  check(!/[\x00-\x1f\x7f]/.test(caption), 'Enter a single-line caption.')
  const category = string(input.category, 'category', 50)
  check(!category || options.scanCategories.includes(category), 'Choose a document category.')
  const documentDate = string(input.documentDate, 'document date', 10)
  date(documentDate, 'document', true)
  const labels = { caption, category, documentDate }
  check(
    Object.entries(labels).some(([k, v]) => v !== (old[k] || '')),
    'Change a scan detail before saving.',
  )
  return store.save(
    user,
    'document',
    old,
    { ...old, ...labels, updatedAt: nextVersion(old) },
    'Updated scan details',
    old.name,
    old.bondId,
  )
}

function documentTarget(store, input) {
  check(!input.id, 'Upload a new document instead of changing an existing file.', 409)
  const bondId = string(input.bondId, 'bond ID', 128)
  activeBond(store.read('bond', bondId))
  const name = string(input.name, 'file name', 240)
  check(name && !/[\\/\x00-\x1f]/.test(name) && !['.', '..'].includes(name), 'Invalid file name.')
  return { bondId, name }
}

async function upload(store, user, input) {
  const target = documentTarget(store, input)
  check(typeof input.base64 === 'string', 'Missing file contents.')
  const content = Buffer.from(input.base64, 'base64')
  check(
    content.length && content.length <= 32 * 1024 * 1024 && content.toString('base64') === input.base64,
    'Provide a non-empty file up to 32 MiB.',
  )
  if (store.preview) {
    const pdf = /\.pdf$/i.test(target.name) && isScanPdf(content)
    const png = /\.png$/i.test(target.name) && content.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    const jpeg = /\.jpe?g$/i.test(target.name) && content.subarray(0, 3).toString('hex') === 'ffd8ff'
    check(pdf || png || jpeg, 'Choose a PDF, PNG or JPEG with a matching file extension.', 415)
  }
  return saveDocument(store, user, target, content)
}

// In-process entry point for the reconciled offline pilot only. There is no
// corresponding action or payload option in the HTTP dispatcher.
export async function uploadBrowserScan(store, user, input, content) {
  requireWriter(user)
  check(store.staging && !store.demo && user.id === 'system:pilot-scans', 'Staging pilot only.', 403)
  const target = documentTarget(store, input)
  check(/\.pdf$/i.test(target.name) && isScanPdf(content), 'Provide a PDF up to 128 MiB.')
  return saveDocument(store, user, target, content)
}

// Object storage may involve a remote endpoint. Never hold a SQLite write
// transaction across network I/O. Commit metadata and its audit event together.
async function saveDocument(store, user, { bondId, name }, content) {
  const sha256 = createHash('sha256').update(content).digest('hex')
  const file = {
    id: randomUUID(),
    bondId,
    name,
    sha256,
    size: content.length,
    author: user.name,
    at: new Date().toISOString(),
  }
  const duplicate = store.db.prepare(
    "SELECT 1 FROM active_records WHERE kind='document' AND body->>'bondId'=? AND body->>'sha256'=?",
  )
  const ensureNew = () =>
    check(!duplicate.get(bondId, sha256), 'This file is already stored on the bond.', 409)
  ensureNew()
  await store.vault.put(file, content)
  try {
    return store.transaction(() => {
      ensureNew()
      activeBond(store.read('bond', bondId))
      if (user.access) {
        const access = resolveAccess(store, user, user.access.preview ? user.access.id : undefined)
        grantAction(store, { ...user, access }, 'document', { bondId })
      }
      return store.save(user, 'document', null, file, 'Uploaded document', file.name, bondId)
    })
  } catch (error) {
    try {
      await store.vault.remove(file)
    } catch {
      console.error('Unlinked encrypted object requires cleanup', file.id)
    }
    throw error
  }
}

// One write lock spans validation, balance checks, any dependent records and all audit entries.
export function perform(store, user, action, input) {
  check(
    typeof action === 'string' && input && typeof input === 'object' && !Array.isArray(input),
    'Invalid request.',
  )
  if (['adminuser', 'adminrole', 'adminoffice', 'admincode'].includes(action)) {
    check(editableDemo(store, user), 'Demo system administration is unavailable.', 403)
    grantAction(store, user, action, input)
    return saveAdmin(store, user, action, input)
  }
  if (action === 'document') {
    requireWriter(user)
    grantAction(store, user, action, input)
    return upload(store, user, input)
  }
  return store.transaction(() => {
    grantAction(store, user, action, input)
    if (action === 'log') {
      const bondId = string(input.bondId ?? '', 'bond ID')
      if (bondId) store.read('bond', bondId)
      store.audit(user, string(input.action, 'activity', 160), string(input.target ?? '', 'target', 4000), {
        bondId,
        source: 'client',
      })
      return ''
    }
    requireWriter(user)
    if (action === 'scanlabel') return labelScan(store, user, input)
    if (action === 'referencearchive') {
      check(editableDemo(store, user), 'This action requires the editable demo.', 403)
      return archiveReference(store, user, input, readAdmin(store), nextVersion)
    }
    if (action === 'reference' && store.demo)
      check(editableDemo(store, user), 'This action requires the editable demo.', 403)
    if (action === 'partyarchive' || action === 'partymerge') {
      check(editableDemo(store, user), 'This action requires the editable demo.', 403)
      return action === 'partyarchive'
        ? archiveParty(store, user, input, { nextVersion, string })
        : mergeFirms(store, user, input, { nextVersion, string })
    }
    if (action === 'bondarchive' || action === 'ewheel') {
      check(editableDemo(store, user), 'This action requires the editable demo.', 403)
      return action === 'bondarchive'
        ? archiveBond(store, user, input, { currentVersion, nextVersion, string })
        : postWheel(store, user, input, { currentVersion, string, record })
    }
    if (action === 'noticedate') {
      check(editableDemo(store, user), 'Notice date updates require the editable demo.', 403)
      const old = activeBond(store.read('bond', input.id))
      currentVersion(old, input)
      date(input.date, 'special notice')
      check(input.date !== old.specialNotice, 'Choose a different special notice date.')
      const reason = string(input.reason, 'reason', 240)
      check(reason && !/[\x00-\x1f]/.test(reason), 'Enter a reason for changing the notice date.')
      // Report tools only change the selected field. Reuse bond versioning so
      // concurrent edits via the bond form cannot overwrite a notice update.
      return store.save(
        user,
        'bond',
        old,
        { ...old, specialNotice: input.date, updatedAt: nextVersion(old) },
        'Updated special notice date',
        (old.number || old.caseNumber) + ' · ' + reason,
        old.id,
      )
    }
    if (action === 'bulkarchive') {
      check(editableDemo(store, user), 'Upload history is available only in the editable demo.', 403)
      return archiveUploads(store, user, input)
    }
    if (action === 'receiptupdate') return receiptUpdate(store, user, input, { string, date })
    if (action === 'ledgerbatch')
      return ledgerBatch(store, user, input, {
        record,
        date,
        string,
        money,
        cents,
        config: editableDemo(store, user) ? readAdmin(store) : undefined,
      })
    if (action === 'renew' || action === 'issue') return lifecycle(store, user, action, input)
    if (action === 'receipts') {
      check(
        Array.isArray(input.entries) && input.entries.length && input.entries.length <= 500,
        'Include 1 to 500 receipts per batch.',
      )
      const config = editableDemo(store, user) ? readAdmin(store) : undefined
      if (input.cashReceipt !== undefined)
        return postCashReceipt(store, user, input, { record, config, money, string, date })
      const bulk = input.bulkCR
      const rejected = []
      let fileName = ''
      let priorReceipts
      if (bulk !== undefined) {
        check(
          store.demo &&
            !store.staging &&
            (user.role === 'Staff' || (user.role === 'Administrator' && user.access)),
          'Demo editor required.',
          403,
        )
        check(bulk && Array.isArray(bulk.rejected), 'Missing Bulk CR review.')
        if (bulk.fileName !== undefined) {
          fileName = string(bulk.fileName, 'file name', 160)
          check(
            fileName && !/[\\/\x00-\x1f\x7f]/.test(fileName) && !['.', '..'].includes(fileName),
            'Use the CSV file name without a path.',
          )
        }
        date(bulk.settlement, 'settlement')
        const count = input.entries.length + bulk.rejected.length
        check(count <= 500, 'Include up to 500 rows per file.')
        // Keep only row numbers and known reasons, never the file or rejected values.
        const codes = new Set([
          'columns',
          'invoice',
          'draft',
          'bond',
          'amount',
          'reference',
          'text',
          'duplicate',
          'recorded',
          'balance',
          'total',
        ])
        const rows = new Set()
        for (const issue of bulk.rejected) {
          check(
            Number.isInteger(issue?.row) &&
              issue.row >= 2 &&
              issue.row <= count + 1 &&
              !rows.has(issue.row) &&
              codes.has(issue.code),
            'Invalid rejected row.',
          )
          rows.add(issue.row)
          rejected.push({ row: issue.row, code: issue.code })
        }
        priorReceipts = store.db.prepare(
          `SELECT body->>'reference' AS reference FROM active_records
           WHERE kind='entry' AND body->>'invoiceId'=? AND body->>'kind'='Receipt'`,
        )
      }
      let firstId
      let totalCents = 0
      for (const entry of input.entries) {
        check(entry?.kind === 'Receipt', 'Only receipts can be posted together.')
        if (bulk) {
          const invoice = store.read('invoice', entry.invoiceId)
          check(invoice.number === entry.invoiceNumber, 'Invoice number mismatch.', 409)
          if (entry.bondNumber)
            check(
              store.read('bond', invoice.bondId).number === entry.bondNumber,
              'Bond number mismatch.',
              409,
            )
          check(
            entry.date === bulk.settlement && entry.depositDate === bulk.settlement,
            'Settlement date mismatch.',
          )
          const reference = string(entry.reference, 'payment reference', 120)
          required(reference, 'Payment reference')
          const payer = string(entry.paidBy ?? '', 'payer', 120)
          check(!/[\x00-\x1f]/.test(reference + payer), 'Use plain text for payment fields.')
          for (const prior of priorReceipts.iterate(invoice.id))
            check(
              prior.reference.trim().toUpperCase() !== reference.toUpperCase(),
              'Receipt reference already used on this invoice.',
              409,
            )
          totalCents += cents(money(entry.amount, 'receipt amount'))
          check(Number.isSafeInteger(totalCents), 'Split this batch into smaller totals.')
        }
        const id = record(store, user, 'entry', entry, { config })
        firstId ??= id
      }
      store.audit(
        user,
        bulk ? 'Posted Bulk CR' : 'Posted receipt batch',
        input.entries.length + ' receipts',
        {
          entityId: firstId,
          entity: 'entry',
          changes: bulk
            ? {
                settlement: [null, bulk.settlement],
                posted: [null, input.entries.length],
                totalCents: [null, totalCents],
                rejected: [null, rejected],
                ...(fileName && {
                  fileName: [null, fileName],
                  status: [null, rejected.length ? 'Processed' : 'Completed'],
                }),
              }
            : {},
        },
      )
      return firstId
    }
    if (!Object.hasOwn(fields, action)) throw new Problem('Unknown action.')
    return record(store, user, action, input)
  })
}
