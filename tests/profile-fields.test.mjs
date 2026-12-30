import assert from 'node:assert/strict'
import test from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { profileSettings } from '../server/profile-fields.mjs'
import { blankProfileSettings, estimateCommission, splitProfileName } from '../src/profileTypes.ts'

function fixture(t) {
  const db = new Database(':memory:')
  t.after(() => db.close())
  db.exec('CREATE TABLE active_records(kind TEXT, id TEXT, body TEXT)')
  const insert = db.prepare("INSERT INTO active_records VALUES('reference',?,?)")
  for (const [id, kind, inactive] of [
    ['one', 'Court'],
    ['two', 'Court'],
    ['past', 'Court', true],
    ['insurer', 'Surety'],
    ['former', 'Surety', true],
  ]) {
    insert.run(id, JSON.stringify({ kind, inactive }))
  }
  return (fields, old) => profileSettings(fields, old, { db })
}

test('new and older profiles share defaults and can be edited one field at a time', () => {
  assert.deepEqual(profileSettings(), blankProfileSettings)
  assert.deepEqual(splitProfileName(' Sample '), { firstName: 'Sample', middleName: '', lastName: '' })
  const name = splitProfileName('   Test   Demo D.   Example  ')
  assert.deepEqual(name, { firstName: 'Test', middleName: 'Demo D.', lastName: 'Example' })
  const saved = profileSettings({
    ...name,
    isUnderwriter: true,
    phone: '(213) 555-0100',
    zip: '12345-6789',
    state: 'ca',
    messageBody: ' Line one\nLine two ',
    startDate: '2040-02-29',
    terminationDate: '2040-03-01',
    newPercent: 12.34,
    renewalPercent: 0,
  })
  assert.equal(saved.state, 'CA')
  assert.equal(saved.messageBody, 'Line one\nLine two')
  assert.deepEqual(profileSettings(undefined, saved), saved)
  assert.deepEqual(profileSettings({ newPercent: null }, saved), { ...saved, newPercent: null })
})

test('profile validation rejects invalid text, dates, rates and unexpected fields', () => {
  for (const fields of [
    null,
    1,
    [],
    { firstName: false },
    { middleName: 'a\nb' },
    { lastName: 'a'.repeat(121) },
    { licenseNumber: 'x\0x' },
    { messageBody: '<b>Example</b>' },
    { messageBody: 'x'.repeat(4001) },
    { state: 'AB1' },
    { zip: 'ABCDE' },
    { phone: '123' },
    { birthDate: '2041-02-29' },
    { startDate: '2040-1-2' },
    { terminationDate: '2040-13-01' },
    { birthDate: '2040-02-02', startDate: '2040-02-01' },
    { startDate: '2040-02-02', terminationDate: '2040-02-01' },
    { isUnderwriter: 1 },
    { commissionType: 'premium' },
    { roles: [] },
    { newPercent: -1 },
    { newPercent: '10' },
    { renewalPercent: 100.01 },
    { renewalPercent: 2.001 },
    { newPercent: NaN },
    { renewalPercent: Infinity },
  ]) {
    assert.throws(() => profileSettings(fields), { status: 400 })
  }
})

test('profile assignments require active, unique references of the right kind', (t) => {
  const save = fixture(t)
  for (const fields of [
    { nonBSSuretyId: 'one' },
    { nonBSSuretyId: 'former' },
    { nonBSSuretyId: 'missing' },
    { courts: null },
    { courts: [{}] },
    { courts: [null] },
    { courts: [{ courtId: 'past' }] },
    { courts: [{ courtId: 'insurer' }] },
    { courts: [{ courtId: 'missing' }] },
    { courts: [{ courtId: 'one' }, { courtId: ' one ' }] },
    { courts: [{ courtId: 'one', newPercent: 101 }] },
    { courts: [{ courtId: 'one', renewalPercent: -1 }] },
    { courts: [{ courtId: 'one', branch: 'Unexpected' }] },
  ]) {
    assert.throws(() => save(fields), { status: 400 })
  }
  const saved = save({
    nonBSSuretyId: 'insurer',
    courts: [
      { courtId: 'one', newPercent: 0 },
      { courtId: 'two', renewalPercent: 100 },
    ],
  })
  assert.deepEqual(saved.courts, [
    { courtId: 'one', newPercent: 0, renewalPercent: null },
    { courtId: 'two', newPercent: null, renewalPercent: 100 },
  ])
  const updated = save({ courts: [{ courtId: 'one', renewalPercent: 1.25 }] }, saved)
  assert.deepEqual(updated.courts, [{ courtId: 'one', newPercent: 0, renewalPercent: 1.25 }])
  assert.deepEqual(save({ courts: [] }, saved).courts, [])
  const dormant = { ...saved, nonBSSuretyId: 'former', courts: [{ ...saved.courts[0], courtId: 'past' }] }
  assert.deepEqual(save({ city: 'Example' }, dormant), { ...dormant, city: 'Example' })
})

test('commission estimates round each line to cents and use separate new and renewal rates', () => {
  const profile = { ...blankProfileSettings, newPercent: 10, renewalPercent: 5.25 }
  const sample = { premium: 100.05, retained: 25.03 }
  assert.deepEqual(estimateCommission(profile, sample), { base: 10005, rate: 10, estimate: 1001 })
  assert.deepEqual(estimateCommission(profile, { ...sample, renewal: true }), {
    base: 10005,
    rate: 5.25,
    estimate: 525,
  })
  const bs = { ...profile, commissionType: '% of BS Commission' }
  assert.deepEqual(estimateCommission(bs, sample), { base: 2503, rate: 10, estimate: 250 })
  assert.equal(estimateCommission(blankProfileSettings, sample), undefined)
  assert.equal(estimateCommission({ ...profile, newPercent: 0.001 }, sample), undefined)
  assert.equal(estimateCommission(bs, { ...sample, retained: NaN }), undefined)
})

test('a blank court rate inherits its default while an explicit zero overrides it', () => {
  const profile = {
    ...blankProfileSettings,
    commissionType: '% of BS Commission',
    newPercent: 10,
    renewalPercent: 5,
    courts: [
      { courtId: 'one', newPercent: 0, renewalPercent: null },
      { courtId: 'two', newPercent: null, renewalPercent: 15.25 },
    ],
  }
  const estimate = (courtId, renewal) =>
    estimateCommission(profile, { premium: 100, retained: 30, courtId, renewal }).estimate
  assert.equal(estimate('one', false), 0)
  assert.equal(estimate('one', true), 150)
  assert.equal(estimate('two', false), 300)
  assert.equal(estimate('two', true), 458)
  assert.equal(estimate('other', false), 300)
})
