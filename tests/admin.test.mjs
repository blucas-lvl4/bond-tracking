import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readAdmin, saveAdmin } from '../server/admin.mjs'
import { Store } from '../server/store.mjs'
import permissions from '../src/permissions.json' with { type: 'json' }

const editor = { id: 'editor', name: 'Demo editor', role: 'Staff' }

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sample-access-'))
  const key = randomBytes(32)
  const connections = []
  function open() {
    const store = new Store(dir, () => ({ bonds: [{ id: 'sample', office: 'Los Angeles' }] }), key)
    connections.push(store.db)
    return store
  }
  t.after(() => {
    for (const db of connections) if (db.open) db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const store = open()
  const read = () => readAdmin(store)
  const save = (action, record, version = read().version) =>
    saveAdmin(store, editor, action, { record, version })
  return { store, dir, open, read, save }
}

test('only demo editors may change access settings, independent from actual sign-in accounts', (t) => {
  for (const restricted of [{ demo: false }, { demo: true, staging: true }]) {
    assert.throws(() => readAdmin(restricted), { status: 403 })
    assert.throws(() => saveAdmin(restricted, editor, 'adminrole', {}), { status: 403 })
  }
  const { store, read, save } = fixture(t)
  const data = read()
  assert.deepEqual(
    data.offices.map((o) => o.name),
    [
      'Los Angeles',
      'San Diego',
      'Inland Empire',
      'Orange County',
      'Concord',
      'Sacramento',
      'San Jose',
      'Fort Worth',
      'Arizona',
    ],
  )
  assert.ok(data.users.some((u) => !u.active))
  assert.ok(data.users.some((u) => u.roleIds.length > 1 && u.officeIds.length > 1))
  assert.ok(data.users.some((u) => u.tenantId && u.objectId))
  assert.ok(data.roles.some((r) => !r.permissions.length))
  const admin = data.roles.find((r) => r.permissions.includes('system.manage'))
  assert.deepEqual(
    admin.permissions,
    permissions.map((p) => p.id),
  )
  assert.ok(data.users.some((u) => u.allOffices && u.roleIds.includes(admin.id)))
  const payload = { version: data.version, record: { ...admin, name: 'Administrator' } }
  for (const role of ['Viewer', 'admin', undefined]) {
    assert.throws(() => saveAdmin(store, { ...editor, role }, 'adminrole', payload), { status: 403 })
  }
  assert.throws(() => save('constructor', admin), { status: 400 })
  assert.throws(() => save('adminrole', null), { status: 400 })
  assert.throws(() => save('adminrole', { ...admin, id: 'unknown' }), { status: 404 })
  assert.deepEqual(read(), data)
  read().roles[0].permissions.length = 0
  assert.equal(read().roles[0].permissions.length, permissions.length)
  assert.equal(saveAdmin(store, { ...editor, role: 'Administrator' }, 'adminrole', payload), admin.id)
})

test('changes and audit details commit together in encrypted storage and reject stale writers after restart', (t) => {
  const { store, dir, open, read, save } = fixture(t)
  const second = open()
  const { version, users, roles } = readAdmin(second)
  const name = 'Fixture ' + randomUUID()
  const old = users[0]
  const before = store.data(editor)
  const record = { ...old, name }
  assert.equal(save('adminuser', record), old.id)
  assert.deepEqual(store.data(editor), before)
  const event = store.history()[0]
  assert.equal(event.entity, 'adminuser')
  assert.equal(event.entityId, old.id)
  assert.equal(event.actorId, editor.id)
  assert.deepEqual(event.changes, { name: [old.name, name] })
  const stale = { version, record: { ...roles[0], name: 'Stale' } }
  assert.throws(() => saveAdmin(second, editor, 'adminrole', stale), { status: 409 })
  const saved = read()
  assert.equal(saved.version, version + 1)
  assert.equal(save('adminuser', record), old.id)
  assert.deepEqual(read(), saved)
  store.audit = () => {
    throw new Error('Audit unavailable')
  }
  assert.throws(() => save('adminuser', old), /Audit unavailable/)
  assert.deepEqual(read(), saved)
  assert.ok(!readFileSync(join(dir, 'demo.sqlite-wal')).includes(name))
  store.db.close()
  second.db.close()
  assert.ok(!readFileSync(join(dir, 'demo.sqlite')).includes(name))
  const restarted = open()
  assert.deepEqual(readAdmin(restarted), saved)
  assert.throws(() => saveAdmin(restarted, editor, 'adminrole', stale), { status: 409 })
  assert.deepEqual(restarted.history()[0], event)
})

test('profiles preserve explicit directory links, reject duplicate identities and validate role and office assignments', (t) => {
  const { read, save, store } = fixture(t)
  const [linked, scoped] = read().users
  const candidate = { ...scoped, id: '', employeeCode: 'NEW', name: 'New User', email: ' New@Example.org ' }
  for (const patch of [
    { name: ' ' },
    { name: 'a'.repeat(121) },
    { email: 'x' },
    { email: 'a..b@example.org' },
    { email: 'user@-example.org' },
    { active: 1 },
    { allOffices: 'true' },
    { roleIds: [] },
    { roleIds: ['missing'] },
    { roleIds: ['agent', 'agent'] },
    { officeIds: [] },
    { homeOfficeId: 'AZ' },
    { officeIds: ['LA', 'LA'] },
    { officeIds: ['LA', 'missing'] },
    { allOffices: true, homeOfficeId: 'unknown' },
    { homeOfficeId: '' },
    { tenantId: randomUUID() },
    { tenantId: 'x', objectId: randomUUID() },
    { password: 'invalid-field' },
  ]) {
    assert.throws(() => save('adminuser', { ...candidate, ...patch }), { status: 400 })
  }
  assert.throws(() => save('adminuser', { ...candidate, email: linked.email.toUpperCase() }), { status: 409 })
  assert.throws(
    () =>
      save('adminuser', { ...candidate, tenantId: linked.tenantId, objectId: linked.objectId.toUpperCase() }),
    { status: 409 },
  )
  const tenantId = randomUUID()
  const id = save('adminuser', { ...candidate, objectId: linked.objectId, tenantId: tenantId.toUpperCase() })
  const created = read().users.find((u) => u.id === id)
  assert.equal(created.email, 'new@example.org')
  assert.throws(() => save('adminuser', { ...created, email: 'changed@example.org' }), { status: 409 })
  assert.equal(created.tenantId, tenantId)
  const { tenantId: _tenant, objectId: _object, ...basic } = created
  save('adminuser', { ...basic, name: 'Updated user' })
  assert.equal(read().users.at(-1).objectId, linked.objectId)
  save('adminuser', { ...read().users.at(-1), tenantId: '', objectId: '' })
  assert.deepEqual(store.history()[0].changes, { tenantId: [tenantId, ''], objectId: [linked.objectId, ''] })
})

test('role grants come from the catalog and enforce dependencies on the same role', (t) => {
  const { read, save, store } = fixture(t)
  const role = {
    id: '',
    name: 'Document reviewer',
    active: true,
    description: 'Review scanned files.\nRead only.',
    permissions: ['files.read'],
  }
  for (const permissions of [
    ['unknown'],
    ['files.read', 'files.read'],
    ['files.upload'],
    ['billing.invoice'],
    ['billing.ledger'],
    ['reports.read'],
    ['reports.bonds'],
    ['reports.payments'],
    ['reports.exceptions'],
    ['system.manage'],
    null,
  ]) {
    assert.throws(() => save('adminrole', { ...role, permissions }), { status: 400 })
  }
  const id = save('adminrole', role)
  assert.equal(read().roles.at(-1).description, role.description)
  assert.throws(() => save('adminrole', { ...role, name: role.name.toUpperCase() }), { status: 409 })
  const grants = ['files.read', 'files.upload', 'billing.read', 'reports.read']
  save('adminrole', { ...role, id, permissions: grants })
  assert.deepEqual(read().roles.at(-1).permissions, grants)
  assert.deepEqual(store.history()[0].changes, { permissions: [role.permissions, grants] })
})

test('upgrading a saved directory preserves assignments and expands only previous capabilities', (t) => {
  const { store, read, save, open } = fixture(t)
  const { codes, ...saved } = read()
  for (const u of saved.users) {
    delete u.profile
    delete u.employeeCode
  }
  for (const o of saved.offices) delete o.settings
  const broad = [
    'bonds.edit',
    'bonds.issue',
    'bonds.renew',
    'notes.edit',
    'parties.edit',
    'files.read',
    'files.upload',
    'billing.read',
    'billing.invoice',
    'billing.ledger',
    'reports.read',
    'audit.read',
    'maintenance.edit',
    'system.manage',
  ]
  for (const role of saved.roles) role.permissions = role.permissions.filter((id) => broad.includes(id))
  const custom = {
    id: 'existing',
    name: 'Existing custom role',
    description: '',
    active: true,
    permissions: [
      'bonds.edit',
      'notes.edit',
      'parties.edit',
      'maintenance.edit',
      'billing.read',
      'billing.ledger',
    ],
  }
  saved.roles.push(custom)
  const id = randomUUID()
  saved.users.push({
    ...saved.users[2],
    id,
    name: 'Existing staff',
    email: 'other@example.com',
    roleIds: [custom.id],
  })
  saved.version = 12
  const body = JSON.stringify(saved)
  store.db.prepare('INSERT INTO demo_admin(id,body) VALUES(1,?)').run(body)
  const upgraded = read()
  assert.equal(store.db.prepare('SELECT body FROM demo_admin WHERE id=1').get().body, body)
  assert.deepEqual(upgraded.codes, codes)
  assert.equal(upgraded.version, 12)
  assert.deepEqual(
    upgraded.roles[0].permissions,
    permissions.map((p) => p.id),
  )
  const rights = upgraded.roles.at(-1).permissions
  for (const key of [
    ...custom.permissions,
    'bonds.writer',
    'notes.add',
    'parties.legal',
    'maintenance.courts',
    'billing.dates',
  ])
    assert.ok(rights.includes(key), key)
  assert.ok(
    !rights.some((key) =>
      ['admin.', 'system.', 'reports.', 'billing.invoice'].some((prefix) => key.startsWith(prefix)),
    ),
  )
  const person = upgraded.users.at(-1)
  assert.deepEqual(person.roleIds, [custom.id])
  assert.equal(person.employeeCode, id.slice(0, 12).toUpperCase())
  assert.equal(upgraded.offices[0].settings.mailTo, saved.offices[0].address)
  assert.throws(() => save('adminuser', { ...person, employeeCode: 'CHANGED' }), { status: 409 })
  assert.throws(() => save('adminuser', { ...person, id: '', email: 'another@example.com' }), { status: 409 })
  save('adminuser', { ...person, name: 'Updated sample staff' })
  const again = readAdmin(open())
  assert.equal(again.version, 13)
  assert.equal(again.users.at(-1).name, 'Updated sample staff')
  assert.deepEqual(again.roles, upgraded.roles)
  assert.deepEqual(again.codes, codes)
})

test('office edits preserve bond links, unique codes, valid contact data and at least one active office', (t) => {
  const { read, save } = fixture(t)
  const { users, offices } = read()
  const [la, sd] = offices
  for (const patch of [
    { name: 'New name' },
    { code: sd.code.toLowerCase() },
    { name: sd.name.toUpperCase() },
    { active: false },
  ]) {
    assert.throws(() => save('adminoffice', { ...la, ...patch }), { status: 409 })
  }
  for (const patch of [
    { code: '' },
    { code: '-1' },
    { city: 'a\0b' },
    { phone: '123' },
    { state: 'X' },
    { zip: '10000-' },
    { email: 'bad' },
  ]) {
    assert.throws(() => save('adminoffice', { ...sd, ...patch }), { status: 400 })
  }
  const id = save('adminoffice', {
    ...sd,
    id: '',
    code: 'nw-1',
    name: 'North',
    state: 'ca',
    zip: '92222-1234',
  })
  const created = read().offices.at(-1)
  assert.equal(created.id, id)
  assert.equal(created.code, 'NW-1')
  assert.equal(created.state, 'CA')
  save('adminoffice', { ...created, name: 'Northwest' })
  for (const user of users) save('adminuser', { ...user, active: false })
  for (const office of offices) save('adminoffice', { ...office, active: false })
  assert.throws(() => save('adminoffice', { ...created, active: false }), { status: 409 })
})

test('deactivation keeps historical assignments but prevents new or invalid active access', (t) => {
  const { read, save } = fixture(t)
  const { users, roles, offices } = read()
  const sam = users.find((u) => u.id === 'sam')
  const role = roles.find((r) => r.id === 'agent')
  const office = offices.find((o) => o.id === 'OC')
  assert.throws(() => save('adminrole', { ...role, active: false }), { status: 409 })
  const extended = { ...sam, officeIds: [...sam.officeIds, office.id] }
  save('adminuser', extended)
  save('adminoffice', { ...office, active: false })
  save('adminuser', { ...extended, name: 'Assigned user' })
  assert.deepEqual(read().users.find((u) => u.id === sam.id).officeIds, extended.officeIds)
  assert.throws(() => save('adminuser', { ...extended, homeOfficeId: office.id }), { status: 400 })
  assert.throws(() => save('adminuser', { ...extended, id: '', email: 'new@example.com' }), { status: 400 })
  for (const user of read().users.filter((u) => u.roleIds.includes(role.id)))
    save('adminuser', { ...user, active: false })
  save('adminrole', { ...role, active: false })
  const dormant = read().users.find((u) => u.id === sam.id)
  assert.ok(dormant.roleIds.includes(role.id))
  assert.throws(() => save('adminuser', { ...dormant, active: true }), { status: 400 })
  save('adminrole', role)
  save('adminuser', { ...dormant, active: true })
  assert.ok(read().users.find((u) => u.id === sam.id).active)
})
