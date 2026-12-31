import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { actingUser, workspace } from '../server/access.mjs'
import { perform } from '../server/actions.mjs'
import { readAdmin, saveAdmin } from '../server/admin.mjs'
import { app } from '../server/app.mjs'
import { Store } from '../server/store.mjs'

for (const name of Object.keys(process.env)) if (name.startsWith('BOND_')) delete process.env[name]
const operator = { id: 'demo', name: 'Demo operator', role: 'Administrator' }
const viewer = { ...operator, role: 'Viewer' }
const conflict = { status: 409 }
const forbidden = { status: 403 }
const invalid = { status: 400 }
const logoImage =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const type = { kind: 'Bond type', category: 'Probate', name: 'Administrator' }
const court = { kind: 'Court', name: 'Example court' }
const surety = { kind: 'Surety', name: 'Example surety' }
const scope = { category: type.category, type: type.name }
const tier = { min: 0, max: 1000, scoreMin: 0, scoreMax: 640, rate: 0.2312 }
const card = {
  ...scope,
  state: 'CA',
  minimumPremium: 12.34,
  tiers: [tier, { ...tier, scoreMin: 641, scoreMax: 850 }],
}
const rules = {
  commissions: [
    { ...scope, percent: 55.12 },
    { ...scope, type: '', percent: 0 },
  ],
  rateCards: [card],
  discounts: [{ ...scope, tiers: [{ years: 2, percent: 25 }] }],
  agencyCodes: [{ office: 'San Diego', code: 'XYZ' }],
}
function profile(permissions, allOffices = true) {
  return actingUser(operator, {
    id: 'demo',
    name: 'Example profile',
    permissions,
    allOffices,
    offices: ['San Diego'],
  })
}
function fixture(t, seed = () => ({})) {
  const dir = mkdtempSync(join(tmpdir(), 'sample-maintenance-'))
  const store = new Store(dir, seed, randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = (action, input, user = operator) => perform(store, user, action, input)
  const read = (id) => store.read('reference', id)
  const save = (row, user) => read(run('reference', { term: 1, lead: 30, ...row }, user))
  const archive = (row, user, overrides = {}) =>
    read(
      run(
        'referencearchive',
        {
          id: row.id,
          updatedAt: row.updatedAt || '',
          restore: !!row.archive,
          reason: ' Reviewed ',
          ...overrides,
        },
        user,
      ),
    )
  const admin = (action, record) =>
    saveAdmin(store, operator, action, { record, version: readAdmin(store).version })
  const data = (user = operator) => workspace(store, user)
  return { store, run, read, save, archive, admin, data }
}

test('a missing bond type code can be assigned once and stays fixed on later edits', (t) => {
  const { save } = fixture(t)
  const row = save(type)
  const assigned = save({ ...row, code: 'B019' })
  assert.throws(() => save({ ...assigned, code: 'B020' }), conflict)
  assert.equal(save({ ...assigned, lead: 75 }).code, 'B019')
})

test('maintenance preserves old rows and captures updates, including nested rates and logo digest', (t) => {
  const { save, store, read } = fixture(t)
  const probate = {
    principalType: 'Trustee',
    obligeeType: 'Clerk',
    obligeePortion: 'Full',
    estate: 'Decedent',
    testate: 'Intestate',
    guardianship: true,
    trust: false,
    veterans: true,
  }
  const bondType = save({
    ...type,
    principalLabel: 'Executor',
    minEarnedPremium: 59.99,
    autoRenew: true,
    probate,
  })
  assert.deepEqual(bondType.probate, probate)
  assert.equal(bondType.minEarnedPremium, 59.99)
  assert.equal(bondType.autoRenew, true)
  const original = save(court)
  const updated = save({
    ...original,
    commission: true,
    city: 'Sacramento',
    mailAddress: 'PO Box 1',
    mailZip: '99888',
    email: 'City@Example.org',
  })
  assert.equal(updated.email, 'city@example.org')
  assert.equal(updated.commission, true)
  assert.equal(updated.mailAddress, 'PO Box 1')
  assert.equal(updated.mailZip, '99888')
  assert.throws(() => save(original), conflict)
  assert.deepEqual(read(updated.id), updated)
  const row = save({
    ...surety,
    ...rules,
    logoImage,
    notes: 'Internal\nnotes',
    defaultCommission: 0,
    minimumPremium: 0,
    hccAccess: true,
    bondLine: 'Probate',
    address2: 'Suite 2',
  })
  for (const [k, v] of Object.entries(rules)) assert.deepEqual(row[k], v)
  assert.equal(row.logoImage, logoImage)
  const rates = [{ ...card, state: 'ca', tiers: [{ ...tier, rate: 1.2345 }] }]
  const next = save({ ...surety, id: row.id, rateCards: rates })
  assert.equal(next.rateCards[0].state, 'CA')
  assert.equal(next.rateCards[0].tiers[0].rate, 1.2345)
  assert.deepEqual(next.discounts, row.discounts)
  assert.equal(next.notes, row.notes)
  const cleared = save({
    ...next,
    notes: '',
    logoImage: '',
    agencyCodes: [],
    rateCards: [],
    defaultCommission: null,
  })
  assert.ok(cleared.updatedAt > next.updatedAt)
  for (const k of ['notes', 'logoImage', 'defaultCommission']) assert.equal(cleared[k], undefined)
  assert.deepEqual(cleared.agencyCodes, [])
  const history = store.directoryHistory('reference', row.id)
  assert.deepEqual(history[1].changes.rateCards, [row.rateCards, next.rateCards])
  assert.match(history[2].changes.logoImage[1].sha256, /^[a-f0-9]{64}$/)
  assert.ok(history[2].changes.logoImage[1].bytes > 0)
  assert.ok(!JSON.stringify(history).includes(logoImage))
})

test('invalid maintenance fields, pricing and overlapping tier ranges leave the record and audit intact', (t) => {
  const { save, store, read } = fixture(t)
  save(type)
  const row = save({ ...surety, ...rules })
  const before = store.history()
  for (const bad of [
    { name: 'N'.repeat(251) },
    { code: 'C'.repeat(81) },
    { logoImage: '<svg/>' },
    { email: 'invalid' },
    { notes: 'a'.repeat(2001) },
    { zip: '1'.repeat(21) },
    { hccAccess: 'yes' },
    { minimumPremium: -1 },
    { defaultCommission: 100.01 },
    { defaultCommission: 1.001 },
    { defaultCommission: '1' },
    { agencyCodes: [{ office: 'San Diego', code: ' ' }] },
    { agencyCodes: [...rules.agencyCodes, ...rules.agencyCodes] },
    { agencyCodes: [{ office: 'Missing', code: 'A' }] },
    { agencyCodes: [{ office: 'San Diego', code: 'A'.repeat(81) }] },
    { commissions: Array(101).fill(rules.commissions[0]) },
    { commissions: [...rules.commissions, ...rules.commissions] },
    { commissions: [{ ...scope, percent: 50, type: 'Missing' }] },
    { commissions: [{ ...scope, category: 'Civil', percent: 10 }] },
    { commissions: [{ ...scope, percent: 50, arbitrary: true }] },
    { commissions: [{ ...scope, percent: 1.123 }] },
    { rateCards: [card, { ...card, state: 'ca' }] },
    { rateCards: [{ ...card, state: '0A' }] },
    { rateCards: [{ ...card, state: 'ZZ' }] },
    {
      discounts: [
        {
          ...scope,
          tiers: [
            { years: 2, percent: 5 },
            { years: 2, percent: 10 },
          ],
        },
      ],
    },
    { discounts: [{ ...scope, tiers: [{ years: 1, percent: 10 }] }] },
    { discounts: [{ ...scope, tiers: [{ years: 100, percent: 101 }] }] },
    ...[
      [],
      Array(51).fill(tier),
      [tier, { ...tier, min: 1000, scoreMin: 640 }],
      ...[
        { min: -1 },
        { max: 1e10 },
        { min: 0.01 },
        { max: -1 },
        { scoreMax: 851 },
        { scoreMin: 641 },
        { rate: 100.1 },
        { rate: 1.00001 },
      ].map((patch) => [{ ...tier, ...patch }]),
    ].map((tiers) => ({ rateCards: [{ ...card, tiers }] })),
  ])
    assert.throws(() => save({ ...row, ...bad }), invalid)
  for (const bad of [
    { probate: { testate: 'Invalid' } },
    { probate: { veterans: 1 } },
    { minEarnedPremium: 0.001 },
    { autoRenew: 0 },
  ])
    assert.throws(() => save({ ...type, ...bad }), invalid)
  assert.deepEqual(store.history(), before)
  assert.deepEqual(read(row.id), row)
})

test('archives and restores require the current version and reason, and reserve names and codes', (t) => {
  const { save, archive, data, run, store } = fixture(t)
  const row = save({ ...court, code: 'C1' })
  assert.throws(() => save({ ...row, kind: 'Surety' }), conflict)
  for (const reason of ['  ', 'a'.repeat(241)])
    assert.throws(() => archive(row, operator, { reason }), invalid)
  const archived = archive(row)
  assert.deepEqual(archived.archive, { at: archived.updatedAt, by: operator.name, reason: 'Reviewed' })
  assert.deepEqual(data().references, [])
  assert.deepEqual(data().archivedReferences, [archived])
  assert.throws(() => save(archived), conflict)
  assert.throws(() => archive(row), conflict)
  assert.throws(() => archive(archived, operator, { restore: false }), conflict)
  assert.throws(() => save(court), conflict)
  assert.throws(() => save({ ...court, name: 'Second', code: 'c1' }), conflict)
  assert.throws(() => run('bond', { court: row.name }), /inactive/)
  const restored = archive(archived)
  assert.equal(restored.archive, undefined)
  assert.deepEqual(data().references, [restored])
  assert.throws(() => archive(archived), conflict)
  assert.deepEqual(
    store.directoryHistory('reference', row.id).map((h) => h.action),
    ['Restored court', 'Archived court', 'Created court'],
  )
})

test('active and archived bond links block reference changes while inactive types stay on historical bonds', (t) => {
  const { save, archive, run, store } = fixture(t)
  const principal = run('party', { role: 'Principal', name: 'Sample' })
  const bond = {
    ...scope,
    principal,
    court: court.name,
    surety: surety.name,
    caseNumber: 'Example',
    office: 'San Diego',
    status: 'Unissued',
    amount: 10000,
    premium: 100,
    suretyPercent: 10,
    flags: [],
  }
  const rows = [save(type), save(court), save(surety)]
  const id = run('bond', bond)
  function linked() {
    for (const row of rows) {
      assert.throws(() => archive(row), conflict)
      assert.throws(() => save({ ...row, name: 'New' }), conflict)
    }
  }
  linked()
  rows[0] = save({ ...rows[0], inactive: true })
  assert.throws(() => run('bond', bond), /inactive/)
  run('bond', { ...store.read('bond', id), caseNumber: 'Edited' })
  const stored = store.read('bond', id)
  store.save(
    operator,
    'bond',
    stored,
    { ...stored, archive: { reason: 'Historical' } },
    'Archived',
    'Example',
    id,
  )
  linked()
})

test('surety rules, employee profiles, agency codes and payment recommendations protect dependencies', (t) => {
  const { store, save, archive, admin } = fixture(t)
  const bt = save(type)
  const sc = save({ ...surety, ...rules })
  const c = save(court)
  const { offices, users } = readAdmin(store)
  const office = offices.find((o) => o.name === 'San Diego')
  assert.throws(() => admin('adminoffice', { ...office, name: 'New office' }), /agency code/)
  assert.throws(() => archive(bt), /surety rules/)
  assert.throws(() => save({ ...bt, category: 'Civil' }), /surety rules/)
  const inactive = save({ ...bt, inactive: true })
  assert.throws(() => save({ ...surety, name: 'Other', ...rules }), /active bond type/)
  const next = save({ ...sc, city: 'Sacramento' })
  assert.deepEqual(next.rateCards, rules.rateCards)
  save({ ...next, commissions: [], rateCards: [], discounts: [] })
  const active = save({ ...inactive, inactive: false })
  admin('adminoffice', { ...office, settings: { paymentRecommendations: [{ ...scope, achCheck: 'Test' }] } })
  assert.throws(() => archive(active), /payment recommendation/)
  assert.throws(() => save({ ...active, name: 'Other' }), /payment recommendation/)
  const employee = users.find((u) => u.id === 'alex')
  admin('adminuser', { ...employee, profile: { courts: [{ courtId: c.id }], nonBSSuretyId: sc.id } })
  assert.throws(() => archive(c), /employee assignment/)
  assert.throws(() => save({ ...c, name: 'Other' }), /employee assignment/)
  assert.throws(() => archive(store.read('reference', sc.id)), /employee assignment/)
})

test('shared permissions are kind-specific and sensitive fields are limited to managers and pricing users', (t) => {
  const { save, archive, data } = fixture(t)
  const manager = profile(['maintenance.sureties'])
  const clerk = profile(['maintenance.courts'])
  const scoped = profile(['maintenance.sureties'], false)
  const underwriter = profile(['bonds.share'])
  const bt = save({ ...type, minEarnedPremium: 30 })
  const sc = save(
    {
      ...surety,
      ...rules,
      logoImage,
      hccAccess: true,
      notes: 'Internal',
      minimumPremium: 15,
      defaultCommission: 35,
    },
    manager,
  )
  const c = save(court, clerk)
  for (const user of [viewer, clerk, underwriter, scoped]) {
    assert.throws(() => save(sc, user), forbidden)
    assert.throws(() => archive(sc, user), forbidden)
    const { references } = data(user)
    const projected = references.find((r) => r.id === sc.id)
    for (const key of ['logoImage', 'hccAccess', 'notes', 'agencyCodes']) assert.ok(!(key in projected))
    for (const key of ['minimumPremium', 'defaultCommission', 'commissions', 'rateCards', 'discounts'])
      assert.equal(key in projected, user === underwriter)
    assert.equal('minEarnedPremium' in references.find((r) => r.id === bt.id), user === underwriter)
  }
  assert.deepEqual(
    data(manager).references.find((r) => r.id === sc.id),
    sc,
  )
  assert.throws(() => save({ ...sc, kind: 'Court' }, clerk), forbidden)
  archive(sc, manager)
  archive(c, clerk)
  assert.equal(data(manager).archivedReferences[0].id, sc.id)
  assert.equal(data(clerk).archivedReferences[0].id, c.id)
  assert.equal(data(viewer).archivedReferences, undefined)
  assert.equal(data(underwriter).archivedReferences, undefined)
})

test('maintenance archives require an editable demo', (t) => {
  const { store, run } = fixture(t, null)
  assert.throws(() => run('referencearchive', {}), forbidden)
  store.staging = true
  assert.throws(() => run('referencearchive', {}), forbidden)
})

test('reference audit requires an authorized demo administrator and excludes client or unrelated entries', async (t) => {
  const { store, save, archive } = fixture(t)
  const row = save({ ...surety, logoImage, notes: 'Internal' })
  const second = save(court)
  archive(row)
  store.audit(operator, 'Client action', row.name, {
    source: 'client',
    entity: 'reference',
    entityId: row.id,
  })
  store.audit(operator, 'Unrelated', row.name, { entity: 'party', entityId: row.id })
  const server = app(store, (who) => (who === 'viewer' ? viewer : operator))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  async function audit(query, expected, profile, authorization = 'operator') {
    const headers = { authorization }
    if (profile) headers['x-demo-profile'] = profile
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/audit?' + query, {
      headers,
    })
    assert.equal(response.status, expected)
    return response.json()
  }
  const filter = 'referenceId=' + row.id
  const rows = await audit(filter, 200)
  assert.deepEqual(
    rows.map((r) => r.action),
    ['Archived surety', 'Created surety'],
  )
  assert.ok(rows.every((r) => r.entityId === row.id && r.source === 'server'))
  assert.ok(!JSON.stringify(rows).includes(logoImage))
  assert.equal(store.history()[0].action, 'Viewed reference history')
  assert.deepEqual(await audit(filter, 200, 'alex'), rows)
  await audit(filter, 403, 'avery')
  await audit(filter, 403, 'zoe')
  await audit(filter, 403, '', 'viewer')
  assert.ok(!(await audit('', 200, '', 'viewer')).some((e) => e.entity === 'reference'))
  await audit('referenceId=missing', 404)
  for (const bad of [
    'referenceId=',
    'referenceId=bad%20id',
    filter + '&bondId=',
    filter + '&partyId=',
    filter + '&referenceId=' + second.id,
  ])
    await audit(bad, 400)
  store.demo = false
  await audit(filter, 403)
})
