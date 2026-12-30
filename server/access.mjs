import { check } from './store.mjs'
import { readAdmin } from './admin.mjs'
import catalog from '../src/permissions.json' with { type: 'json' }

const partyFields = ['principal', 'obligee', 'attorney', 'paralegal', 'subagent']
const rights = new Map(
  Object.entries({
    bond: 'bonds.edit',
    issue: 'bonds.issue',
    renew: 'bonds.renew',
    party: 'parties.edit',
    note: 'notes.edit',
    document: 'files.upload',
    invoice: 'billing.invoice',
    entry: 'billing.ledger',
    receipts: 'billing.ledger',
    receiptupdate: 'billing.ledger',
    ledgerbatch: 'billing.ledger',
    reference: 'maintenance.edit',
    adminuser: 'system.manage',
    adminrole: 'system.manage',
    adminoffice: 'system.manage',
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
    grants.delete('maintenance.edit')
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
    if (!['Attorney', 'Paralegal'].includes(p.role)) continue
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
  if (editableDemo(store, user) && (!access || access.permissions.includes('system.manage')))
    data.admin = readAdmin(store)
  if (!access) return data
  data.access = access
  data.parties = scopedParties(data.parties, data.bonds, access)
  data.bonds = data.bonds.filter((b) => visible(access, b))
  const ids = new Set(data.bonds.map((b) => b.id))
  const linked = (r) => ids.has(r.bondId)
  data.notes = data.notes.filter(linked)
  data.renewals = data.renewals.filter(linked)
  data.documents = access.permissions.includes('files.read') ? data.documents.filter(linked) : []
  data.invoices = access.permissions.includes('billing.read') ? data.invoices.filter(linked) : []
  const invoices = new Set(data.invoices.map((i) => i.id))
  data.entries = data.entries.filter((e) => invoices.has(e.invoiceId))
  return data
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
        access.allOffices && access.permissions.includes('billing.ledger') && e.action === 'Posted Bulk CR'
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
      .prepare("SELECT id FROM active_records WHERE kind='bond' AND (?='' OR body->>'office'=?)")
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
  requireGrant(a, rights.get(action))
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
      if (old) inScope(visible(a, old))
      inScope(a.offices.includes(input.office))
      if (String(input.status).trim() === 'Open' && old?.status !== 'Open') requireGrant(a, 'bonds.issue')
      if (!a.allOffices) {
        const parties = contacts()
        for (const k of partyFields) if (input[k]) inScope(parties.has(input[k]))
      }
      break
    }
    case 'party': {
      if (!a.allOffices) {
        const parties = contacts()
        if (input.id) inScope(parties.has(input.id) && !parties.get(input.id).readOnly)
        if (input.firmId) inScope(parties.has(input.firmId))
      }
      break
    }
    case 'issue':
    case 'renew':
      bond(input.id)
      break
    case 'document':
      bond(input.bondId)
      break
    case 'note':
    case 'invoice':
      bond(input.bondId)
      if (input.id) bond(store.read(action, input.id).bondId)
      break
    case 'entry':
      invoice(input.invoiceId)
      break
    case 'receipts':
      for (const row of items(input.entries)) invoice(row?.invoiceId)
      break
    case 'ledgerbatch':
      for (const row of items(input.rows)) invoice(row?.invoiceId)
      break
    case 'receiptupdate':
      for (const row of items(input.rows)) invoice(store.read('entry', row?.id).invoiceId)
      break
  }
}
