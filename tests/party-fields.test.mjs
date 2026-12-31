import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { perform } from '../server/actions.mjs'
import { sampleDetails } from '../server/demo-workflows.mjs'
import { Store } from '../server/store.mjs'

for (const key of Object.keys(process.env)) if (key.startsWith('BOND_')) delete process.env[key]
const admin = { id: 'operator', name: 'Sample operator', role: 'Administrator' }
function fixture(t, parties = []) {
  const dir = mkdtempSync(join(tmpdir(), 'sample-parties-'))
  const store = new Store(dir, () => ({ parties }), randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(dir, { force: true, recursive: true })
  })
  const save = (kind) => (row) => store.read(kind, perform(store, admin, kind, row))
  return { store, party: save('party'), bond: save('bond') }
}

test('structured party and invoice preferences support older single names, audited edits and explicit clears', (t) => {
  const original = { id: 'sample', name: 'Example Family Trust', role: 'Principal' }
  const { store, party } = fixture(t, [original])
  const saved = party({
    ...original,
    firstName: ' Morgan ',
    middleName: 'T',
    lastName: 'Example',
    mobile: '555-0101',
    address2: 'Suite 10',
    fiduciary: true,
    labelText: ' Example Family Trust\nSuite 10 ',
    notes: 'Sample note',
    invoiceFrequency: 'Bi-Monthly',
    invoiceEmail: true,
    invoiceMail: true,
    invoiceRecipients: ['Team@example.com ', 'office@example.org'],
  })
  const edits = store.history()[0]
  assert.equal(edits.entityId, original.id)
  assert.equal(edits.actorId, admin.id)
  assert.deepEqual(edits.changes.invoiceFrequency, [null, 'Bi-Monthly'])
  assert.deepEqual(saved.invoiceRecipients, ['team@example.com', 'office@example.org'])
  assert.equal(saved.name, original.name)
  assert.equal(saved.firstName, 'Morgan')
  assert.equal(saved.labelText, 'Example Family Trust\nSuite 10')
  assert.ok(saved.invoiceMail && saved.invoiceEmail && saved.fiduciary)
  // An edit by a client that only knows about the old fields preserves new options.
  const next = party({ ...original, updatedAt: saved.updatedAt, phone: '555-0102' })
  assert.equal(next.mobile, '555-0101')
  assert.deepEqual(next.invoiceRecipients, saved.invoiceRecipients)
  assert.equal(next.address2, 'Suite 10')
  assert.equal(next.middleName, 'T')
  assert.equal(next.lastName, 'Example')
  const cleared = party({
    ...next,
    invoiceRecipients: [],
    invoiceFrequency: '',
    invoiceMail: false,
    invoiceEmail: false,
    fiduciary: false,
    notes: '',
  })
  for (const key of [
    'invoiceRecipients',
    'invoiceFrequency',
    'invoiceMail',
    'invoiceEmail',
    'fiduciary',
    'notes',
  ])
    assert.equal(cleared[key], undefined)
  assert.deepEqual(store.history()[0].changes.notes, ['Sample note', null])
})

test('firm transfers use the selected firm ID and preserve attorney details, while role changes drop incompatible fields', (t) => {
  const { store, party } = fixture(t, [
    { id: 'archived', name: 'Archived firm', role: 'Law firm', archive: { reason: 'Closed' } },
  ])
  const firm = party({
    role: 'Law firm',
    name: 'Example Law',
    branch: 'Main',
    alternateAddresses: ['Alternate office\nSuite 100 ', 'Second office'],
  })
  const target = party({ role: 'Law firm', name: 'Sample Law' })
  assert.deepEqual(firm.alternateAddresses, ['Alternate office\nSuite 100', 'Second office'])
  const attorney = party({
    name: 'Sample Counsel',
    role: 'Attorney',
    firmId: firm.id,
    company: 'Wrong firm',
    barNumber: 'EX-123',
  })
  assert.equal(attorney.company, firm.name)
  assert.throws(() => party({ ...attorney, firmId: 'archived' }), /law firm/i)
  const transfer = party({ ...attorney, firmId: target.id })
  assert.equal(transfer.company, target.name)
  assert.equal(store.history()[0].action, 'Transferred attorney')
  assert.equal(transfer.barNumber, 'EX-123')
  assert.deepEqual(store.history()[0].changes.firmId, [firm.id, target.id])
  assert.deepEqual(store.history()[0].changes.company, [firm.name, target.name])
  const paralegal = party({ ...transfer, role: 'Paralegal', extension: '201' })
  assert.equal(paralegal.extension, '201')
  assert.equal(paralegal.barNumber, undefined)
  const principal = party({ ...paralegal, role: 'Principal', firmId: undefined })
  assert.equal(principal.firmId, undefined)
  assert.equal(principal.extension, undefined)
})

test('invalid party options fail before a record or audit update is committed', (t) => {
  const { store, party } = fixture(t)
  const count = store.history().length
  for (const fields of [
    { firstName: 'x'.repeat(81) },
    { role: 'Attorney', barNumber: 'x'.repeat(41) },
    { role: 'Paralegal', extension: 'x'.repeat(13) },
    { role: 'Law firm', alternateAddresses: [' '] },
    { role: 'Law firm', alternateAddresses: ['x'.repeat(501)] },
    { role: 'Law firm', alternateAddresses: Array(11).fill('Office') },
    { role: 'Subagent', inactive: 'false' },
    { role: 'Subagent', referralSource: 'x'.repeat(161) },
    { notes: 'x'.repeat(2001) },
    { labelText: 'x'.repeat(1001) },
    { fiduciary: 'true' },
    { invoiceFrequency: 'Weekly' },
    { invoiceEmail: 1 },
    { invoiceMail: 'No' },
    { invoiceRecipients: 'person@example.com' },
    { invoiceRecipients: ['person@example.com', 'PERSON@example.com'] },
    { invoiceRecipients: ['person@invalid'] },
    { invoiceRecipients: ['person@example.com\nBcc: team@example.com'] },
    { invoiceRecipients: Array.from({ length: 11 }, (_, i) => i + '@example.com') },
  ])
    assert.throws(() => party({ name: 'Sample Entity', role: 'Principal', ...fields }), { status: 400 })
  assert.equal(store.data(admin).parties.length, 0)
  assert.equal(store.history().length, count)
})

test('subagent commission is captured on assignment and remains independent of later defaults', (t) => {
  const { store, party, bond } = fixture(t)
  const agent = party({
    role: 'Subagent',
    name: 'Sample Referral',
    referralSource: 'Example office',
    defaultCommission: 7.25,
  })
  const second = party({ role: 'Subagent', name: 'Example Agency', defaultCommission: 10 })
  const sample = {
    principal: party({ role: 'Principal', name: 'Example applicant' }).id,
    subagent: agent.id,
    number: 'DEMO-1',
    caseNumber: 'CASE-1',
    office: 'San Diego',
    status: 'Unissued',
    type: 'Administrator',
    category: 'Probate',
    flags: [],
    amount: 1000,
    premium: 20,
    suretyPercent: 60,
  }
  const first = bond(sample)
  assert.equal(first.subagentCommission, 7.25)
  for (const invalid of [-1, 100.01, 5.145, '10', false]) {
    assert.throws(() => party({ ...agent, defaultCommission: invalid }), /commission/)
    assert.throws(() => bond({ ...first, subagentCommission: invalid }), /commission/)
  }
  const updated = party({ ...agent, defaultCommission: 15 })
  assert.equal(updated.referralSource, 'Example office')
  const saved = bond({ ...first, subagentCommission: undefined })
  assert.equal(saved.subagentCommission, 7.25)
  assert.equal(bond({ ...sample, number: 'DEMO-2' }).subagentCommission, 15)
  const override = bond({ ...saved, subagentCommission: 0 })
  assert.equal(override.subagentCommission, 0)
  assert.deepEqual(store.history(first.id)[0].changes.subagentCommission, [7.25, 0])
  const reassigned = bond({ ...override, subagent: second.id, subagentCommission: undefined })
  assert.equal(reassigned.subagentCommission, 10)
  const cleared = bond({ ...reassigned, subagentCommission: null })
  assert.equal(bond(cleared).subagentCommission, undefined)
  const inactive = party({ ...updated, inactive: true, defaultCommission: null })
  assert.equal(inactive.defaultCommission, undefined)
  assert.throws(() => bond({ ...sample, number: 'DEMO-3' }), /active subagent/)
  const manual = bond({ ...sample, number: 'DEMO-3', subagent: second.id, subagentCommission: 100 })
  assert.equal(manual.subagentCommission, 100)
  assert.equal(bond({ ...manual, subagent: '' }).subagentCommission, undefined)
})

test('party and subagent fields are ignored outside the fictional demo', () => {
  for (const mode of [{ demo: false }, { demo: true, staging: true }]) {
    const before = { role: 'Subagent' }
    const row = { ...before }
    sampleDetails(mode, 'party', row, { defaultCommission: 20, notes: 'Example' }, null, {})
    assert.deepEqual(row, before)
    const bond = { subagent: 'sample' }
    sampleDetails(mode, 'bond', bond, { subagentCommission: 10 }, null, {})
    assert.deepEqual(bond, { subagent: 'sample' })
  }
})
