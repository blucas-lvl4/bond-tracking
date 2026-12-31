import { requireGrant } from './access.mjs'
import { check } from './store.mjs'

export function activeParty(party) {
  check(!party.archive, 'Restore this archived party before using it.', 409)
  return party
}

export function linkedToBond(store, id) {
  // Archived applications can still be restored with their original party IDs.
  return store.db
    .prepare(
      "SELECT 1 FROM active_records WHERE kind='bond' AND ? IN " +
        "(body->>'principal',body->>'obligee',body->>'attorney',body->>'paralegal',body->>'subagent')",
    )
    .get(id)
}

function currentParty(party, version) {
  check(version === (party.updatedAt || ''), 'This party changed. Refresh before continuing.', 409)
}

const key = (name) => name?.trim().toLowerCase()

function directory(store) {
  return store.db
    .prepare("SELECT body FROM active_records WHERE kind='party'")
    .all()
    .map(({ body }) => JSON.parse(body))
}

function contactsOf(parties, firm) {
  const name = key(firm.name)
  const unique = !parties.some(
    (p) => p.id !== firm.id && !p.archive && p.role === 'Law firm' && key(p.name) === name,
  )
  return parties.filter((p) => {
    if (p.firmId) return p.firmId === firm.id
    if (!['Attorney', 'Paralegal'].includes(p.role) || key(p.company) !== name) return false
    // A text-only legacy relationship can only be resolved against the full
    // directory. Removing a duplicate could silently change the inferred firm.
    check(unique, 'Multiple firms match a company name. Assign each contact to a specific firm first.', 409)
    return true
  })
}

export function validatePartyEdit(store, old, row, input) {
  activeParty(old)
  // Existing sample records and newly created contacts have no initial version.
  currentParty(old, input.updatedAt ?? '')
  if (old.role === 'Law firm' && (key(row.name) !== key(old.name) || row.role !== old.role)) {
    check(
      !contactsOf(directory(store), old).length,
      'Reassign the linked contacts before changing this firm name or role.',
      409,
    )
  }
}

function reasonFor(input, string) {
  const reason = string(input.reason, 'reason', 240)
  check(reason && !/[\x00-\x1f]/.test(reason), 'Enter a reason on one line.')
  return reason
}

function archived(party, user, updatedAt, reason) {
  return { ...party, updatedAt, archive: { at: updatedAt, by: user.name, reason } }
}

export function archiveParty(store, user, input, { nextVersion, string }) {
  const old = store.read('party', input.id)
  currentParty(old, input.updatedAt)
  check(
    typeof input.restore === 'boolean' && input.restore === !!old.archive,
    'The archive status has changed.',
    409,
  )
  const reason = reasonFor(input, string)
  let next
  if (input.restore) {
    if (old.firmId) activeParty(store.read('party', old.firmId))
    next = { ...old, updatedAt: nextVersion(old) }
    delete next.archive
  } else {
    check(!linkedToBond(store, old.id), 'A party linked to a bond cannot be archived.', 409)
    if (old.role === 'Law firm') {
      check(
        !contactsOf(directory(store), old).length,
        'Reassign the linked contacts before archiving this firm.',
        409,
      )
    }
    next = archived(old, user, nextVersion(old), reason)
  }
  return store.save(
    user,
    'party',
    old,
    next,
    input.restore ? 'Restored party' : 'Archived party',
    old.name + ' · ' + reason,
  )
}

// Called inside the action transaction. Check the exact membership reviewed
// by the operator before moving anyone, including contacts on archived bonds.
export function mergeFirms(store, user, input, { nextVersion, string }) {
  const source = activeParty(store.read('party', input.id))
  const target = activeParty(store.read('party', input.targetId))
  check(
    source.id !== target.id && source.role === 'Law firm' && target.role === 'Law firm',
    'Choose two different law firms.',
  )
  currentParty(source, input.updatedAt)
  currentParty(target, input.targetUpdatedAt)
  const reason = reasonFor(input, string)
  check(!linkedToBond(store, source.id), 'A party linked to a bond cannot be archived.', 409)
  const parties = directory(store)
  const contacts = contactsOf(parties, source)
  contactsOf(parties, target)
  check(
    contacts.every((p) => ['Attorney', 'Paralegal'].includes(p.role) && !p.archive),
    'Resolve or restore all linked contacts before merging these firms.',
    409,
  )
  if (contacts.some((p) => p.role === 'Paralegal')) requireGrant(user.access, 'parties.paralegal')
  check(Array.isArray(input.contactIds), 'Include the contact list reviewed for this merge.')
  const ids = input.contactIds.length === contacts.length ? new Set(input.contactIds) : null
  check(
    ids?.size === contacts.length && contacts.every((p) => ids.has(p.id)),
    'The contact list changed. Review it again before merging.',
    409,
  )
  const summary = source.name + ' (' + source.id + ') → ' + target.name + ' (' + target.id + ') · ' + reason
  for (const old of contacts) {
    const next = { ...old, firmId: target.id, company: target.name, updatedAt: nextVersion(old) }
    store.save(user, 'party', old, next, 'Transferred ' + old.role.toLowerCase(), old.name + ' · ' + summary)
  }
  store.save(
    user,
    'party',
    source,
    archived(source, user, nextVersion(source), reason),
    'Archived merged law firm',
    summary,
  )
  return store.save(
    user,
    'party',
    target,
    { ...target, updatedAt: nextVersion(target) },
    'Merged law firms',
    summary,
  )
}
