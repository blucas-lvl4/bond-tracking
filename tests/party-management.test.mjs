import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { actingUser, workspace } from '../server/access.mjs'
import { perform } from '../server/actions.mjs'
import { app } from '../server/app.mjs'
import { Store } from '../server/store.mjs'

for (const name of Object.keys(process.env)) if (name.startsWith('BOND_')) delete process.env[name]
const operator = { id: 'test', name: 'Example Operator', role: 'Administrator' }
const viewer = { ...operator, role: 'Viewer' }
const forbidden = { status: 403 }
const conflict = { status: 409 }
const sample = {
  number: 'DEMO-01',
  caseNumber: 'SAMPLE',
  category: 'Probate',
  type: 'Administrator',
  office: 'San Diego',
  status: 'Unissued',
  amount: 10000,
  premium: 100,
  suretyPercent: 50,
  flags: [],
}

function profile(permissions, allOffices = true, id = 'operator') {
  return actingUser(operator, { id, name: 'Sample profile', permissions, allOffices, offices: ['San Diego'] })
}

function fixture(t, seed = () => ({})) {
  const directory = mkdtempSync(join(tmpdir(), 'sample-parties-'))
  const store = new Store(directory, seed, randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const run = (action, input, user = operator) => perform(store, user, action, input)
  const read = (id) => store.read('party', id)
  const add = (role, name, extra = {}, user) => read(run('party', { role, name, ...extra }, user))
  const archive = (party, extra = {}, user) =>
    run(
      'partyarchive',
      {
        id: party.id,
        updatedAt: party.updatedAt || '',
        restore: !!party.archive,
        reason: ' Reviewed ',
        ...extra,
      },
      user,
    )
  const data = (user = operator) => workspace(store, user)
  return { store, run, read, add, archive, data }
}

function merge(source, target, contacts) {
  return {
    id: source.id,
    updatedAt: source.updatedAt || '',
    targetId: target.id,
    targetUpdatedAt: target.updatedAt || '',
    reason: 'Duplicate listing',
    contactIds: contacts.map((p) => p.id),
  }
}

test('archive and restore are versioned, credited to the actor, and outside normal party lists', (t) => {
  const { store, add, data, read, run, archive } = fixture(t)
  const party = add('Principal', 'Sample principal')
  const id = party.id
  for (const reason of ['', '  ', 'why\nwhy', 'x'.repeat(241)]) {
    assert.throws(() => archive(party, { reason }), { status: 400 })
  }
  assert.throws(() => archive(party, { restore: 'false' }), conflict)
  assert.throws(() => archive(party, {}, viewer), forbidden)
  assert.equal(archive(party, { by: 'spoofed' }), id)
  const hidden = read(id)
  assert.deepEqual(hidden.archive, { at: hidden.updatedAt, by: operator.name, reason: 'Reviewed' })
  assert.deepEqual(data().parties, [])
  assert.deepEqual(data().archivedParties, [hidden])
  assert.equal(data(viewer).archivedParties, undefined)
  assert.deepEqual(data(viewer).parties, [])
  assert.throws(() => run('party', { ...hidden, archive: undefined, name: 'Override' }), conflict)
  assert.throws(() => run('bond', { ...sample, principal: id }), conflict)
  assert.throws(() => archive(party), conflict)
  assert.throws(() => archive(hidden, { updatedAt: '' }), conflict)
  assert.equal(archive(hidden, { reason: 'Requested reinstatement' }), id)
  const restored = read(id)
  assert.ok(restored.updatedAt > hidden.updatedAt)
  assert.equal(restored.archive, undefined)
  assert.deepEqual(data().parties, [restored])
  assert.equal(data().archivedParties, undefined)
  assert.throws(() => run('party', party), conflict)
  const [restore, hide] = store.history()
  assert.equal(restore.entityId, id)
  assert.match(restore.target, /Requested reinstatement/)
  assert.deepEqual(restore.changes.archive, [hidden.archive, null])
  assert.deepEqual(hide.changes.archive, [null, hidden.archive])
})

test('all five party links remain protected even on archived bonds', (t) => {
  const { store, add, archive, run } = fixture(t)
  const people = ['Principal', 'Obligee', 'Attorney', 'Paralegal', 'Subagent'].map((role) =>
    add(role, 'Test ' + role),
  )
  const links = Object.fromEntries(people.map((p) => [p.role.toLowerCase(), p.id]))
  const id = run('bond', { ...sample, ...links })
  for (const p of people) assert.throws(() => archive(p), /linked to a bond/)
  run('bondarchive', {
    bondId: id,
    updatedAt: store.read('bond', id).updatedAt,
    archived: true,
    reason: 'Withdrawn',
  })
  for (const p of people) assert.throws(() => archive(p), /linked to a bond/)
})

test('first edit of an unversioned contact and later transfers reject stale writes, archived firms and out-of-scope targets', (t) => {
  const { add, archive, run, read } = fixture(t, () => ({
    parties: [{ id: 'legacy', role: 'Principal', name: 'Sample' }],
  }))
  const old = read('legacy')
  run('party', { ...old, phone: '555-1234' })
  assert.ok(read('legacy').updatedAt)
  assert.throws(() => run('party', old), conflict)
  const owner = profile(['parties.legal'], false)
  const source = add('Law firm', 'First', {}, owner)
  const target = add('Law firm', 'Second')
  const contact = add('Attorney', 'Sample attorney', { firmId: source.id }, owner)
  assert.throws(() => archive(source), conflict)
  assert.throws(() => run('party', { ...contact, firmId: target.id }, owner), forbidden)
  archive(target)
  assert.throws(() => run('party', { ...contact, firmId: target.id }), /Choose a law firm/)
  archive(read(target.id))
  run('party', { ...contact, firmId: target.id, company: 'Spoofed' })
  assert.equal(read(contact.id).company, target.name)
  assert.throws(() => run('party', contact), conflict)
  archive(source)
  assert.throws(() => add('Paralegal', 'Assistant', { firmId: source.id }), /Choose a law firm/)
})

test('archive projections and restore authorization follow the stored party role and office profile', (t) => {
  const { data, add, read, archive } = fixture(t)
  const owner = profile(['parties.subagent'], false)
  const other = profile(['parties.subagent'], false, 'another')
  const noGrant = profile(['parties.edit'])
  const party = add('Subagent', 'Sample subagent', {}, owner)
  assert.throws(() => archive(party, { role: 'Principal' }, noGrant), forbidden)
  assert.throws(() => archive(party, {}, other), forbidden)
  archive(party, {}, owner)
  const hidden = read(party.id)
  assert.equal(hidden.archive.by, owner.name)
  assert.equal(data(noGrant).archivedParties, undefined)
  assert.equal(data(other).archivedParties, undefined)
  assert.deepEqual(data(owner).archivedParties, [hidden])
  assert.throws(() => archive(hidden, {}, noGrant), forbidden)
  assert.throws(() => archive(hidden, {}, other), forbidden)
  archive(hidden, {}, owner)
  assert.equal(data(owner).parties[0].id, party.id)
})

test('firm merge reassigns explicit and unique legacy contacts, preserves bond IDs and audits each party', (t) => {
  const { store, add, run, archive, read, data } = fixture(t)
  const source = add('Law firm', 'Example & Partners')
  const target = add('Law firm', 'Sample Office')
  const attorney = add('Attorney', 'Sample attorney', { company: ' EXAMPLE & Partners ' })
  const assistant = add('Paralegal', 'Sample assistant', { firmId: source.id })
  const unrelated = add('Principal', 'Sample client', { company: source.name })
  const bondId = run('bond', {
    ...sample,
    principal: unrelated.id,
    attorney: attorney.id,
    paralegal: assistant.id,
  })
  const bond = store.read('bond', bondId)
  const payload = merge(source, target, [attorney, assistant])
  const allowed = profile(['parties.legal', 'parties.paralegal'])
  assert.throws(() => run('partymerge', payload, viewer), forbidden)
  assert.throws(() => run('partymerge', payload, profile(allowed.access.permissions, false)), forbidden)
  assert.throws(() => run('partymerge', payload, profile(['parties.paralegal'])), forbidden)
  assert.throws(() => run('partymerge', payload, profile(['parties.legal'])), forbidden)
  assert.equal(run('partymerge', payload, allowed), target.id)
  assert.deepEqual(store.read('bond', bondId), bond)
  assert.deepEqual(read(unrelated.id), unrelated)
  assert.ok(read(target.id).updatedAt)
  const hidden = read(source.id)
  assert.equal(hidden.archive.reason, payload.reason)
  assert.deepEqual(data().archivedParties, [hidden])
  for (const previous of [attorney, assistant]) {
    const updated = read(previous.id)
    assert.ok(updated.updatedAt)
    assert.deepEqual(updated, {
      ...previous,
      updatedAt: updated.updatedAt,
      firmId: target.id,
      company: target.name,
    })
    assert.throws(() => run('party', { ...previous, firmId: target.id }), conflict)
  }
  const audit = store.history().slice(0, 4)
  assert.deepEqual(
    new Set(audit.map((e) => e.entityId)),
    new Set([source.id, target.id, attorney.id, assistant.id]),
  )
  assert.ok(
    audit.every((e) => e.actor === allowed.name && e.entity === 'party' && e.target.includes(payload.reason)),
  )
  assert.throws(() => run('partymerge', payload), conflict)
  archive(hidden)
  assert.equal(read(assistant.id).firmId, target.id)
  assert.equal(read(attorney.id).firmId, target.id)
})

test('stale or invalid merges leave both firms, contacts and audit untouched, even after a mid-merge failure', (t) => {
  const { store, run, add, data, read } = fixture(t)
  const source = add('Law firm', 'Origin')
  const target = add('Law firm', 'Destination')
  const person = add('Attorney', 'Test attorney', { firmId: source.id })
  const payload = merge(source, target, [person])
  const before = data().parties
  const history = store.history()
  for (const patch of [
    { targetId: source.id },
    { id: person.id },
    { updatedAt: 'stale' },
    { targetUpdatedAt: 'stale' },
    { targetUpdatedAt: undefined },
    { reason: '' },
    { contactIds: [] },
    { contactIds: [target.id] },
    { contactIds: [person.id, person.id] },
    { contactIds: undefined },
  ])
    assert.throws(() => run('partymerge', { ...payload, ...patch }))
  store.db.exec(
    "CREATE TRIGGER test_failure BEFORE UPDATE ON records WHEN OLD.body->>'name'='Destination' BEGIN SELECT RAISE(ABORT, 'test failure'); END",
  )
  assert.throws(() => run('partymerge', payload), /test failure/)
  assert.deepEqual(data().parties, before)
  assert.deepEqual(store.history(), history)
  store.db.exec('DROP TRIGGER test_failure')
  run('party', { ...target, phone: '555-0100' })
  assert.throws(() => run('partymerge', payload), conflict)
  run('party', { ...source, phone: '555-0200' })
  assert.throws(() => run('partymerge', { ...payload, targetUpdatedAt: read(target.id).updatedAt }), conflict)
})

test('legacy names must resolve uniquely, and hidden contacts cannot be silently moved', (t) => {
  const { add, archive, read, run } = fixture(t)
  const firm = add('Law firm', 'Legacy Firm')
  const target = add('Law firm', 'Other Firm')
  const person = add('Attorney', 'Sample contact', { company: 'Legacy FIRm' })
  assert.throws(() => archive(firm), conflict)
  assert.throws(() => run('party', { ...firm, name: 'Changed' }), conflict)
  add('Law firm', 'legacy firm')
  assert.throws(() => archive(firm), /Multiple firms/)
  assert.throws(() => run('partymerge', merge(firm, target, [person])), /Multiple firms/)
  assert.throws(() => run('partymerge', merge(target, firm, [])), /Multiple firms/)
  run('party', { ...person, firmId: firm.id })
  archive(read(person.id))
  assert.throws(() => archive(firm), conflict)
  assert.throws(() => run('partymerge', merge(firm, target, [])), conflict)
  archive(read(person.id))
  run('partymerge', merge(firm, target, [person]))
  assert.equal(read(person.id).firmId, target.id)
})

test('party management actions require the editable demo, including when used by an administrator', (t) => {
  const { run, store } = fixture(t, null)
  for (const action of ['partymerge', 'partyarchive']) assert.throws(() => run(action, {}), forbidden)
  store.staging = true
  for (const action of ['partymerge', 'partyarchive']) assert.throws(() => run(action, {}), forbidden)
})

test('party history only returns that party’s server changes to demo operators and administrators', async (t) => {
  const { store, add, run, archive, read } = fixture(t)
  const first = add('Attorney', 'Sample attorney')
  const second = add('Attorney', 'Sample attorney')
  run('party', { ...first, phone: '555-0100' })
  archive(read(first.id))
  store.audit(operator, 'Client action', first.name, {
    source: 'client',
    entity: 'party',
    entityId: first.id,
  })
  store.audit(operator, 'Unrelated action', first.name, { entity: 'bond', entityId: first.id })
  const server = app(store, (who) => (who === 'viewer' ? viewer : operator))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  async function audit(query, expected, profile, authorization = 'operator') {
    const headers = { authorization }
    if (profile) headers['x-demo-profile'] = profile
    const response = await fetch(origin + '/api/audit?' + query, { headers })
    assert.equal(response.status, expected)
    return response.json()
  }
  const filter = 'partyId=' + first.id
  const changes = await audit(filter, 200)
  assert.deepEqual(
    changes.map((row) => row.action),
    ['Archived party', 'Updated party', 'Created party'],
  )
  assert.ok(changes.every((row) => row.entityId === first.id && row.source === 'server'))
  assert.deepEqual(changes[1].changes.phone, ['', '555-0100'])
  const [viewed] = store.history()
  assert.equal(viewed.action, 'Viewed party history')
  assert.ok(viewed.target.includes(first.id))
  assert.deepEqual(await audit(filter, 200, 'alex'), changes)
  await audit(filter, 403, 'avery')
  await audit(filter, 403, 'zoe')
  await audit(filter, 403, '', 'viewer')
  await audit('partyId=missing', 404)
  for (const invalid of [
    'partyId=',
    'partyId=bad%20id',
    'partyId=' + 'a'.repeat(129),
    filter + '&bondId=',
    filter + '&partyId=' + second.id,
  ])
    await audit(invalid, 400)
  store.demo = false
  await audit(filter, 403)
})
