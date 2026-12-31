import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../server/store.mjs'
import { actingUser } from '../server/access.mjs'
import { prorate, availableRates, compareRates, exampleSurety, parseDollars } from '../src/bondCalculators.ts'

const start = {
  mode: 'Reduction',
  start: '2026-01-01',
  change: '2026-07-01',
  years: '1',
  original: '1200',
  replacement: '900',
  paid: '1200',
}
test('proration keeps premium movement separate from payment and rounds once over actual days', () => {
  assert.deepEqual(prorate(start).result, {
    end: '2027-01-01',
    days: 365,
    elapsed: 181,
    remaining: 184,
    premium: 1048.77,
    adjustment: -151.23,
    balance: -151.23,
  })
  const extra = prorate({ ...start, mode: 'Additional', replacement: '1500', paid: '100' }).result
  assert.equal(extra.premium, 1351.23)
  assert.equal(extra.balance, 1251.23)
  assert.equal(extra.adjustment, 151.23)
  const cancel = prorate({ ...start, mode: 'Cancellation', paid: '0', replacement: '' }).result
  assert.equal(cancel.premium, 595.07)
  assert.equal(cancel.balance, 595.07)
})
test('proration supports full-term and same-day changes and leap years across multiple terms', () => {
  const cancel = { ...start, mode: 'Cancellation', change: start.start }
  assert.equal(prorate(cancel).result.balance, -1200)
  assert.equal(prorate({ ...cancel, change: '2027-01-01' }).result.balance, 0)
  const leap = prorate({ ...start, start: '2024-02-29', change: '2024-03-01', years: '2' }).result
  assert.equal(leap.end, '2026-02-28')
  assert.equal(leap.elapsed, 1)
  assert.equal(leap.days, 730)
  assert.equal(
    prorate({ ...start, start: '2024-01-01', change: '2024-07-02', original: '0.03', replacement: '0.02' })
      .result.premium,
    0.03,
  )
})
test('invalid dates, reversed amounts, bad modes and unsupported precision stop a proration', () => {
  for (const invalid of [
    { start: '2026-02-29' },
    { mode: 'other' },
    { change: '2027-01-02' },
    { change: '2025-12-31' },
    { years: '0' },
    { years: '1.5' },
    { mode: 'Additional' },
    { replacement: '1300' },
    { paid: '' },
    { original: '2.555' },
  ]) {
    assert.ok(prorate({ ...start, ...invalid }).error, JSON.stringify(invalid))
  }
  for (const n of ['-10', '0x12', 'Infinity', '1.123', '', '10000000000'])
    assert.ok(Number.isNaN(parseDollars(n)))
})
test('premium comparison keeps demonstration rates distinct and respects type and company activity', () => {
  const card = { ...exampleSurety.rateCards[0], state: 'CA', type: 'Executor' }
  const a = { ...exampleSurety, id: 'a', name: 'A', rateCards: [card] }
  const refs = [
    a,
    { ...a, id: 'b', inactive: true },
    { ...a, id: 'c', archive: {} },
    { ...a, id: 'd', kind: 'Court' },
  ]
  assert.deepEqual(availableRates(refs, 'Probate', 'Executor', false), [exampleSurety])
  assert.deepEqual(availableRates(refs, 'Civil', 'Executor', true), [])
  assert.deepEqual(availableRates(refs, 'Probate', 'Other', true), [exampleSurety])
  const allowed = availableRates(refs, 'Probate', 'executor ', true)
  assert.deepEqual(allowed, [a, exampleSurety])
  const rows = compareRates(allowed, {
    category: 'Probate',
    type: 'Executor',
    amount: 50000,
    score: null,
    state: '',
    termYears: 1,
    terms: 2,
  })
  assert.equal(rows[0].quote, null)
  assert.equal(rows[1].quote.premium, 1140)
})
test('recently viewed is login and profile specific, distinct, current office scoped and capped after filtering', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sample-recents-'))
  const bonds = Array.from({ length: 27 }, (_, i) => ({
    id: 'b' + i,
    office: i < 23 ? 'West' : 'East',
    ...(i === 24 ? { archive: {} } : i === 25 ? { legacy: {} } : {}),
  }))
  const store = new Store(root, () => ({ bonds }), randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(root, { force: true, recursive: true })
  })
  const login = { id: 'agent', name: 'Sample user', role: 'Staff' }
  const profile = { id: 'demo-2', name: 'Sample profile', preview: true, offices: ['West'] }
  const actor = actingUser(login, profile)
  const view = (user, bondId, action = 'Viewed bond') =>
    store.audit(user, action, 'Sensitive label', { source: 'client', bondId })
  for (const b of bonds) view(actor, b.id)
  view(actor, 'b7')
  view(actor, 'b8', 'Viewed bond notes')
  view({ ...actor, id: 'other' }, 'b4')
  assert.deepEqual(store.viewedBonds(login, ''), [])
  assert.deepEqual(store.viewedBonds(actor, 'East'), [])
  const west = store.viewedBonds(actor, '')
  assert.equal(west.length, 20)
  assert.equal(west[0].bondId, 'b7')
  assert.equal(west[1].bondId, 'b22')
  assert.equal(new Set(west.map((v) => v.bondId)).size, 20)
  assert.deepEqual(Object.keys(west[0]).sort(), ['at', 'bondId'])
  assert.deepEqual(
    store.viewedBonds({ ...actor, access: { ...profile, offices: ['East'] } }, 'East').map((v) => v.bondId),
    ['b26', 'b23'],
  )
  store.staging = true
  assert.throws(() => store.viewedBonds(login, ''), { status: 403 })
})
