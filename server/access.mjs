import { check } from './store.mjs'
import { excludeArchived } from './bond-processing.mjs'
import { visibleReferences } from './maintenance.mjs'
import { readAdmin } from './admin.mjs'
import catalog from '../src/permissions.json' with { type: 'json' }

const partyFields = ['principal', 'obligee', 'attorney', 'paralegal', 'subagent']
const referenceGrant = (record) => catalog.find((p) => p.referenceKind === String(record.kind).trim())?.id
const partyGrant = (party) => catalog.find((p) => p.partyTypes?.includes(String(party.role).trim()))?.id
const rights = new Map(
  Object.entries({
    bond: 'bonds.edit',
    noticedate: 'bonds.edit',
    bondarchive: 'bonds.edit',
    ewheel: 'billing.adjust',
    issue: 'bonds.issue',
    renew: 'bonds.renew',
    partymerge: 'parties.legal',
    note: 'notes.edit',
    document: 'files.upload',
    scanlabel: 'files.upload',
    invoice: 'billing.invoice',
    entry: 'billing.ledger',
    receipts: 'billing.ledger',
    bulkarchive: 'billing.bulk',
    receiptupdate: 'billing.ledger',
    ledgerbatch: 'billing.ledger',
    adminuser: 'system.manage',
    adminrole: 'system.manage',
    adminoffice: 'admin.offices',
  }),
)

export function editableDemo(store, login) {
  return (
    store.demo && !store.staging && (store.preview ? login.role === 'Staff' : login.role === 'Administrator')
  )
}

export function requireGrant(access, grant) {
  if (access)
    check(access.permissions.includes(grant), 'This profile does not have permission for that action.', 403)
}

// Only an authenticated, unbound demo operator may test other profiles. A
// server-side binding always wins, even on requests without a preview header.
export function resolveAccess(store, login, requested) {
  const bound = login.demoProfile
  if (!requested && !bound) return null
  check(editableDemo(store, login) && (!bound || !requested), 'Profile preview unavailable.', 403)
  const config = readAdmin(store)
  const person = config.users.find((p) => p.id === (bound || requested))
  check(person?.active, 'This demo profile is unavailable or inactive.', 403)
  const roles = config.roles.filter((r) => r.active && person.roleIds.includes(r.id))
  const allowed = config.offices.filter(
    (o) => person.allOffices || (o.active && person.officeIds.includes(o.id)),
  )
  const primary = allowed.find((o) => o.active && o.id === person.homeOfficeId)
  check(roles.length && primary, 'This profile needs an active role and home office.', 403)
  const grants = new Set(roles.flatMap((r) => r.permissions))
  if (!person.allOffices) {
    grants.delete('system.manage')
    for (const grant of grants) if (grant.startsWith('maintenance.')) grants.delete(grant)
    for (const grant of grants) if (grant.startsWith('admin.')) grants.delete(grant)
  }
  if (grants.has('system.manage')) for (const p of catalog) grants.add(p.id)
  return {
    id: person.id,
    name: person.name,
    preview: !bound,
    roles: roles.map((r) => r.name),
    permissions: catalog.filter((p) => grants.has(p.id)).map((p) => p.id),
    allOffices: person.allOffices,
    offices: allowed.map((o) => o.name),
    activeOffices: allowed.filter((o) => o.active).map((o) => o.name),
    homeOffice: primary.name,
  }
}

export function actingUser(login, access) {
  if (!access) return login
  // The authenticated account stays the audit actor. Never accept a client-supplied display name.
  return {
    ...login,
    name:
      login.name +
      ' · ' +
      (access.preview ? 'Preview' : 'Profile') +
      ' ' +
      access.name +
      ' (' +
      access.id +
      ')',
    access,
  }
}

const visible = (access, bond) => access.offices.includes(bond.office)
function inScope(condition) {
  check(condition, 'Record outside your assigned offices.', 403)
}
export function checkBond(store, access, id) {
  if (access) inScope(visible(access, store.read('bond', id)))
}

// Parties may be shared across offices. Only return contacts on a permitted
// bond, or ones newly created by this profile and still awaiting assignment.
function scopedParties(parties, bonds, access) {
  if (access.allOffices) return parties
  const inside = new Set(),
    outside = new Set()
  for (const bond of bonds) {
    const ids = visible(access, bond) ? inside : outside
    for (const k of partyFields) if (bond[k]) ids.add(bond[k])
  }
  for (const p of parties) {
    if (p.archive || !['Attorney', 'Paralegal'].includes(p.role)) continue
    // Free-text company names are display data, never access grants.
    const firm = p.firmId
    if (!firm) continue
    if (inside.has(p.id) || (!outside.has(p.id) && p.createdByProfile === access.id)) inside.add(firm)
    if (outside.has(p.id)) outside.add(firm)
  }
  return parties
    .filter((p) => inside.has(p.id) || (!outside.has(p.id) && p.createdByProfile === access.id))
    .map((p) => (outside.has(p.id) ? { ...p, readOnly: true } : p))
}

export function workspace(store, user) {
  const { access, ...identity } = user
  const data = store.data(identity)
  if (editableDemo(store, user)) {
    const config = readAdmin(store)
    const can = (grant) => !access || access.permissions.includes(grant)
    const all = can('system.manage')
    const offices = config.offices.filter((o) => !access || access.offices.includes(o.name))
    // Only disclose the administrative lists a delegated operator manages.
    // Printable text and commission rules are separate projections. A profile
    // never needs an employee's address or birth date to prepare a report.
    if (all) data.admin = config
    else {
      data.codes = config.codes
      const codes = config.codes.filter((row) => can('admin.' + row.kind))
      if (can('admin.ledger') && !can('billing.read')) {
        const counts = Object.create(null)
        for (const row of [...data.invoices, ...data.entries])
          if (row.ledgerCode) counts[row.ledgerCode] = (counts[row.ledgerCode] ?? 0) + 1
        data.ledgerUsage = counts
      }
      if (access.permissions.some((p) => p.startsWith('admin.')))
        data.admin = {
          version: config.version,
          users: [],
          roles: [],
          offices: can('admin.offices') ? offices : [],
          codes,
        }
    }
    const staff = config.users.filter(
      (u) => u.active && (u.allOffices || offices.some((o) => o.active && u.officeIds.includes(o.id))),
    )
    if (can('bonds.edit') || can('maintenance.courts'))
      data.staffNames = staff.map((u) => ({
        name: u.name,
        code: u.employeeCode,
        underwriter: !!u.profile?.isUnderwriter,
      }))
    if (can('files.read')) {
      const personal = config.users.find((u) => u.id === access?.id)?.profile?.messageBody
      data.packageMessages = Object.fromEntries(
        offices.map((o) => [o.name, personal || o.settings?.packageMessage || '']),
      )
    }
    if (can('reports.bonds'))
      data.noticeSigners = Object.fromEntries(
        offices.map((o) => [
          o.name,
          {
            preparer: o.settings?.noticePreparer || '',
            signatory: o.settings?.noticeSignatory || '',
          },
        ]),
      )
    if (can('billing.read'))
      data.officePrint = Object.fromEntries(
        offices
          .filter((o) => o.settings)
          .map((o) => {
            const {
              companyName,
              mailTo,
              mailCity,
              mailState,
              mailZip,
              invoiceTexts,
              paymentRecommendations,
              leftNoteTitle,
              leftNoteDescription,
              rightNoteTitle,
              rightNoteDescription,
              logo,
              logoImage,
            } = o.settings
            return [
              o.name,
              {
                companyName,
                mailTo,
                mailCity,
                mailState,
                mailZip,
                invoiceTexts: invoiceTexts.filter((x) => x.active),
                paymentRecommendations: paymentRecommendations.filter((x) => x.active),
                leftNoteTitle,
                leftNoteDescription,
                rightNoteTitle,
                rightNoteDescription,
                logo,
                logoImage,
              },
            ]
          }),
      )
    if (can('reports.read'))
      data.commissionRules = staff.map((u) => {
        const {
          newPercent = null,
          renewalPercent = null,
          commissionType = '% of Bond Premium',
          courts = [],
        } = u.profile || {}
        return { name: u.name, code: u.employeeCode, newPercent, renewalPercent, commissionType, courts }
      })
  }
  if (store.demo && !store.staging) {
    const writable = editableDemo(store, user)
    const manages = (r) =>
      writable && (!access || (access.allOffices && access.permissions.includes(referenceGrant(r))))
    visibleReferences(data, manages, writable && (!access || access.permissions.includes('bonds.share')))
  }
  if (access) data.parties = scopedParties(data.parties, data.bonds, access)
  if (editableDemo(store, user)) {
    const archived = data.parties.filter(
      (p) => p.archive && !p.readOnly && (!access || access.permissions.includes(partyGrant(p))),
    )
    if (archived.length) data.archivedParties = archived
  }
  data.parties = data.parties.filter((p) => !p.archive)
  if (!access) return excludeArchived(data, editableDemo(store, user))
  data.access = access
  data.bonds = data.bonds.filter((b) => visible(access, b))
  const ids = new Set(data.bonds.map((b) => b.id))
  const linked = (r) => ids.has(r.bondId)
  data.notes = data.notes.filter(linked)
  data.renewals = data.renewals.filter(linked)
  data.documents = access.permissions.includes('files.read') ? data.documents.filter(linked) : []
  data.invoices = access.permissions.includes('billing.read') ? data.invoices.filter(linked) : []
  const invoices = new Set(data.invoices.map((i) => i.id))
  data.entries = data.entries.filter((e) => invoices.has(e.invoiceId))
  return excludeArchived(data, access.permissions.includes('bonds.edit'))
}

export function profileHistory(store, access, bondId = '') {
  requireGrant(access, 'audit.read')
  if (bondId) checkBond(store, access, bondId)
  const history = store.history(bondId)
  if (!access || access.permissions.includes('system.manage')) return history
  const ids = new Set(
    store.db
      .prepare("SELECT id, body->>'office' AS office FROM active_records WHERE kind='bond'")
      .all()
      .filter((b) => visible(access, b))
      .map((b) => b.id),
  )
  // Client events and global summaries can refer to several offices. Only
  // surface attributable events with a known record and appropriate grants.
  return history.filter((e) => {
    if (e.source === 'client') return false
    if (!e.bondId)
      return (
        access.allOffices &&
        access.permissions.includes('billing.bulk') &&
        (e.action === 'Posted Bulk CR' || e.entity === 'bulkArchive')
      )
    if (!ids.has(e.bondId)) return false
    if (e.entity === 'document') return access.permissions.includes('files.read')
    if (
      ['invoice', 'entry', 'receiptInfo'].includes(e.entity) ||
      (e.source === 'sample' && /invoice|receipt/i.test(e.action))
    )
      return access.permissions.includes('billing.read')
    return ['bond', 'note', 'renewal'].includes(e.entity) || e.source === 'sample'
  })
}

export function profileRecent(store, access, office) {
  if (!access || access.permissions.includes('system.manage')) return store.recent(office)
  if (!access.permissions.includes('audit.read')) return []
  const bonds = new Set(
    store.db
      .prepare(
        "SELECT id FROM active_records WHERE kind='bond' AND body->>'archive' IS NULL AND (?='' OR body->>'office'=?)",
      )
      .all(office, office)
      .map((r) => r.id),
  )
  return profileHistory(store, access)
    .filter((e) => bonds.has(e.bondId) && !e.action.startsWith('Viewed '))
    .slice(0, 6)
    .map(({ id, actor, action, at, bondId, source }) => ({ id, actor, action, at, bondId, source }))
}

export function grantAction(store, user, action, input) {
  const a = user.access
  if (!a) return
  if (action === 'log') {
    if (input.bondId) checkBond(store, a, input.bondId)
    return
  }
  if (action === 'party' || action === 'partyarchive') {
    if (action === 'party') requireGrant(a, partyGrant(input))
    if (input.id || action === 'partyarchive') requireGrant(a, partyGrant(store.read('party', input.id)))
  } else if (action === 'reference' || action === 'referencearchive') {
    inScope(a.allOffices)
    if (action === 'reference') requireGrant(a, referenceGrant(input))
    if (input.id || action === 'referencearchive')
      requireGrant(a, referenceGrant(store.read('reference', input.id)))
  } else if (action === 'admincode') {
    check(['court', 'status', 'title', 'ledger'].includes(input.record?.kind), 'Unknown code table.', 403)
    requireGrant(a, 'admin.' + input.record.kind)
  } else if (action === 'note' && !input.id) requireGrant(a, 'notes.add')
  else requireGrant(a, rights.get(action))
  const bond = (id) => checkBond(store, a, id)
  const invoice = (id) => bond(store.read('invoice', id).bondId)
  const contacts = () => {
    const { parties, bonds } = store.data(user)
    return new Map(scopedParties(parties, bonds, a).map((p) => [p.id, p]))
  }
  const items = (rows) => {
    check(Array.isArray(rows) && rows.length > 0 && rows.length <= 500, 'Include 1 to 500 rows.')
    return rows
  }
  switch (action) {
    case 'bond': {
      const old = input.id ? store.read('bond', input.id) : null
      if (old) {
        inScope(visible(a, old))
        if (input.office !== old.office) requireGrant(a, 'bonds.move')
        if ((input.underwriter ?? '') !== (old.underwriter ?? '')) requireGrant(a, 'bonds.writer')
        if (input.suretyPercent !== old.suretyPercent || (input.surety ?? '') !== (old.surety ?? ''))
          requireGrant(a, 'bonds.share')
      }
      inScope(a.offices.includes(input.office))
      if (String(input.status).trim() === 'Open' && old?.status !== 'Open') requireGrant(a, 'bonds.issue')
      if (!a.allOffices) {
        const parties = contacts()
        for (const k of partyFields) if (input[k]) inScope(parties.has(input[k]))
      }
      break
    }
    case 'partymerge':
      inScope(a.allOffices)
      break
    case 'partyarchive':
    case 'party': {
      if (!a.allOffices) {
        const parties = contacts()
        if (input.id) inScope(parties.has(input.id) && !parties.get(input.id).readOnly)
        if (action === 'party' && input.firmId) inScope(parties.has(input.firmId))
      }
      break
    }
    case 'bondarchive':
      bond(input.bondId)
      break
    case 'ewheel':
      requireGrant(a, 'billing.read')
      requireGrant(a, 'billing.ledger')
      requireGrant(a, 'notes.add')
      bond(input.bondId)
      invoice(input.invoiceId)
      break
    case 'noticedate':
      requireGrant(a, 'billing.read')
      requireGrant(a, 'reports.bonds')
      bond(input.id)
      break
    case 'issue':
    case 'renew':
      bond(input.id)
      break
    case 'document':
      bond(input.bondId)
      break
    case 'scanlabel':
      requireGrant(a, 'files.read')
      bond(store.read('document', input.id).bondId)
      bond(input.bondId)
      break
    case 'note':
    case 'invoice':
      bond(input.bondId)
      if (input.id) {
        const old = store.read(action, input.id)
        bond(old.bondId)
        if (action === 'invoice' && input.issued !== old.issued) requireGrant(a, 'billing.invoiceDate')
      }
      break
    case 'entry':
      if (String(input.kind).trim() === 'Adjustment') requireGrant(a, 'billing.adjust')
      if (String(input.kind).trim() === 'Return premium') requireGrant(a, 'billing.return')
      invoice(input.invoiceId)
      break
    case 'receipts':
      if (input.bulkCR !== undefined) requireGrant(a, 'billing.bulk')
      for (const row of items(input.entries)) invoice(row?.invoiceId)
      break
    case 'bulkarchive':
      requireGrant(a, 'audit.read')
      inScope(a.allOffices)
      break
    case 'ledgerbatch':
      requireGrant(a, input.kind === 'Adjustment' ? 'billing.adjust' : 'billing.return')
      for (const row of items(input.rows)) invoice(row?.invoiceId)
      break
    case 'receiptupdate':
      requireGrant(
        a,
        new Map([
          ['date', 'billing.dates'],
          ['bank', 'billing.bankDates'],
          ['reverse', 'billing.reverse'],
          ['surety', 'billing.checks'],
        ]).get(input.field),
      )
      for (const row of items(input.rows)) invoice(store.read('entry', row?.id).invoiceId)
      break
  }
}
