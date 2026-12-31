import { check } from './store.mjs'
import { ledgerBalance } from './cash-receipts.mjs'
import { readAdmin } from './admin.mjs'

// Archived applications stay in encrypted storage, including notes, attachments and their audit trail.
export function activeBond(bond) {
  check(!bond?.archive, 'Restore this archived bond before making changes.', 409)
  return bond
}
export function excludeArchived(data, canRestore) {
  const archived = data.bonds.filter((b) => b.archive)
  if (!archived.length) return data
  const ids = new Set(archived.map((b) => b.id))
  data.bonds = data.bonds.filter((b) => !ids.has(b.id))
  data.notes = data.notes.filter((n) => !ids.has(n.bondId))
  data.documents = data.documents.filter((d) => !ids.has(d.bondId))
  if (canRestore)
    data.archivedBonds = archived.map(({ id, office, number, caseNumber, type, updatedAt, archive }) => ({
      id,
      office,
      number,
      caseNumber,
      type,
      updatedAt,
      archive,
    }))
  return data
}

function reasonFor(input, string) {
  const reason = string(input.reason, 'reason', 240)
  check(reason && !/[\x00-\x1f]/.test(reason), 'Enter a reason on one line.')
  return reason
}

export function archiveBond(store, user, input, { currentVersion, nextVersion, string }) {
  const old = store.read('bond', input.bondId)
  currentVersion(old, input)
  check(
    !old.legacy && old.status === 'Unissued' && !old.issued,
    'Only unissued sample bonds can be archived.',
    409,
  )
  check(
    typeof input.archived === 'boolean' && input.archived !== !!old.archive,
    'The archive status has changed.',
    409,
  )
  const reason = reasonFor(input, string)
  const next = { ...old, updatedAt: nextVersion(old) }
  if (input.archived) {
    const history = store.db
      .prepare("SELECT 1 FROM active_records WHERE kind IN ('invoice','renewal') AND body->>'bondId'=?")
      .get(old.id)
    check(!history, 'Bonds with invoices or renewal history cannot be archived.', 409)
    next.archive = { at: next.updatedAt, by: user.name, reason }
  } else delete next.archive
  return store.save(
    user,
    'bond',
    old,
    next,
    input.archived ? 'Archived unissued bond' : 'Restored unissued bond',
    (old.number || old.caseNumber) + ' · ' + reason,
    old.id,
  )
}

// Match the demo's configured premium categories, including retired codes for
// historical invoices. Never treat an explicit fee code as an untagged premium.
function premiumInvoice(invoice, bond, codes) {
  if (invoice.ledgerCode)
    return codes.some(
      (c) =>
        c.kind === 'ledger' &&
        c.category === 'Invoice' &&
        ['ledger-1', 'ledger-2', 'ledger-22'].includes(c.id) &&
        c.code === invoice.ledgerCode,
    )
  return (
    /\bpremium\b/i.test(invoice.description) ||
    (/^i-\d+$/.test(invoice.id) &&
      /^b-\d+$/.test(bond.id) &&
      invoice.amount === bond.premium &&
      bond.description &&
      invoice.description === bond.description)
  )
}

export function postWheel(store, user, input, { currentVersion, string, record }) {
  const bond = activeBond(store.read('bond', input.bondId))
  currentVersion(bond, input)
  check(!bond.legacy && bond.status !== 'Unissued', 'Select an issued sample bond.', 409)
  const invoice = store.read('invoice', input.invoiceId)
  const config = readAdmin(store)
  check(
    invoice.bondId === bond.id && invoice.status === 'Posted' && premiumInvoice(invoice, bond, config.codes),
    'Choose a posted premium invoice on this bond.',
    409,
  )
  check(
    ledgerBalance(store, invoice) === input.balance,
    'This invoice balance changed. Refresh and review it again.',
    409,
  )
  const code = config.codes.find(
    (c) => c.kind === 'ledger' && c.category === 'E-Wheel' && c.active && c.code === input.ledgerCode,
  )
  check(code, 'Choose an active E-Wheel code.')
  const reason = reasonFor(input, string)
  const id = record(
    store,
    user,
    'entry',
    {
      invoiceId: invoice.id,
      kind: 'Adjustment',
      ledgerCode: code.code,
      amount: input.amount,
      date: input.date,
      reference: reason,
    },
    { config, details: { wheel: true } },
  )
  // Bond notes are visible to staff who may lack billing access. Financial
  // amounts and the entered reason stay on the permission-scoped ledger.
  record(store, user, 'note', {
    bondId: bond.id,
    tag: 'eWheel',
    pinned: false,
    text: 'Sample E-Wheel adjustment recorded. See the ledger for details.',
  })
  return id
}
