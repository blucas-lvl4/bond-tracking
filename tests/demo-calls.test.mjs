import assert from 'node:assert/strict'
import test from 'node:test'
import { seed } from '../server/seed.mjs'
import {
  callerDirectory,
  callSummary,
  canSaveCallNote,
  findCallers,
  linkedSampleBond,
  normalized,
} from '../src/demoCalls.ts'

const principal = {
  id: 'one',
  name: 'Sample Principal',
  role: 'Principal',
  phone: '(213) 555-0101',
  mobile: '+1 213 555 0101',
}
const attorney = {
  id: 'two',
  name: 'Sample Attorney',
  role: 'Attorney',
  phone: '(213) 555-0102',
  mobile: '213.555.0103',
}
const shared = { id: 'shared', name: 'Shared', role: 'Obligee', phone: attorney.phone }
const bond = {
  id: 'a',
  number: 'BT-09',
  office: 'Example',
  principal: principal.id,
  attorney: attorney.id,
  obligee: shared.id,
}
const sample = {
  demo: true,
  user: { role: 'Staff' },
  access: { offices: ['Example'], permissions: ['notes.add'] },
  parties: [
    { id: 'none', name: 'Unassigned', phone: '2135550100', role: 'Principal' },
    shared,
    principal,
    attorney,
  ],
  bonds: [bond, { ...bond, id: 'b', number: 'BT-10', principal: 'other' }],
}
const recap = {
  number: principal.phone,
  name: principal.name,
  partyIds: [principal.id],
  at: Date.UTC(2026, 1, 1),
  duration: '3:04',
  outbound: false,
  bondId: bond.id,
  outcome: 'Follow-up needed',
}

test('Demo callers prefer verified single and multiple bond links on the current portfolio', () => {
  const people = callerDirectory(sample)
  const [one, many] = findCallers(people, '')
  assert.equal(one.id, principal.id)
  assert.equal(one.shared, false)
  assert.equal(one.count, 1)
  assert.equal(many.id, attorney.id)
  assert.equal(many.phone, attorney.mobile)
  assert.equal(many.shared, false)
  assert.equal(many.count, 2)
  const work = findCallers(people, '5550102')
  assert.equal(work.length, 2)
  assert.equal(
    work.every((p) => p.shared && p.count === 2),
    true,
  )
  assert.equal(people.filter((p) => p.id === principal.id).length, 1)
  assert.equal(findCallers(people, 'unassigned')[0].count, 0)
  assert.equal(findCallers(people, 'nonexistent').length, 0)
  assert.equal(
    findCallers(callerDirectory({ ...sample, bonds: [bond] }), '').every((p) => p.count <= 1),
    true,
  )
})

test('Default fictional portfolio supports the single-principal and multiple-attorney walkthrough', () => {
  const data = { ...seed(new Date('2026-01-14T00:00:00Z')), demo: true }
  const [one, many] = findCallers(callerDirectory(data), '')
  assert.equal(one.role, 'Principal')
  assert.equal(one.count, 1)
  assert.equal(one.shared, false)
  assert.equal(many.role, 'Attorney')
  assert.ok(many.count > 1)
  assert.equal(many.shared, false)
})

test('Only linked, in-scope demo editors with note creation can save a call once', () => {
  assert.equal(linkedSampleBond(sample, recap), bond)
  assert.ok(canSaveCallNote(sample, recap))
  assert.ok(canSaveCallNote({ ...sample, user: { role: 'Administrator' }, access: undefined }, recap))
  for (const attributes of [
    { user: { role: 'Viewer' } },
    { demo: false },
    { staging: true },
    { access: { permissions: ['notes.edit'], offices: [bond.office] } },
    { access: { permissions: ['notes.add'], offices: ['Elsewhere'] } },
    { bonds: [] },
    { bonds: [{ ...bond, legacy: {} }] },
    { bonds: [{ ...bond, principal: 'different' }] },
    { parties: [{ ...principal, phone: '2135550122', mobile: '' }] },
    { parties: [{ ...principal, archive: {} }] },
  ])
    assert.equal(canSaveCallNote({ ...sample, ...attributes }, recap), false)
  for (const fields of [
    { noteId: 'existing' },
    { bondId: '' },
    { partyIds: [] },
    { number: 'Unknown caller' },
    { number: '5550101' },
  ])
    assert.equal(canSaveCallNote(sample, { ...recap, ...fields }), false)
})

test('Unlinked or reassigned phone numbers cannot move a call to a new party', () => {
  assert.equal(normalized('+1 (213) 555-0101'), '2135550101')
  assert.equal(normalized('+44 213 555 0101'), '')
  const reassigned = {
    ...sample,
    parties: [{ ...principal, id: 'new' }],
    bonds: [{ ...bond, principal: 'new' }],
  }
  assert.equal(linkedSampleBond(reassigned, recap), undefined)
  assert.equal(canSaveCallNote(reassigned, recap), false)
  assert.deepEqual(callerDirectory({ ...sample, staging: true }), [])
  assert.deepEqual(callerDirectory({ ...sample, demo: false }), [])
})

test('Call notes show direction, duration and outcome without copying the number', () => {
  const text = callSummary(recap)
  assert.match(text, /Simulated inbound call/)
  assert.match(text, /Follow-up needed/)
  assert.match(text, /3:04/)
  assert.equal(text.includes(recap.number), false)
  assert.match(callSummary({ ...recap, outbound: true }), /Simulated outbound call/)
})
