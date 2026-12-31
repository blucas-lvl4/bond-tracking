import assert from 'node:assert/strict'
import test from 'node:test'
import { bondQuery, quickResults } from '../src/quickSearch.ts'
import { searchMatcher } from '../src/demoSearch.ts'
import { matchesAuditCategory } from '../src/auditCategories.ts'
import { invoiceSettings } from '../src/officeTypes.ts'
import { officeNameLock, usedBy } from '../src/maintenanceData.ts'

const base = {
  number: 'BT-007',
  caseNumber: 'EX-99',
  status: 'Open',
  accountStatus: 'Not Due',
  category: 'Probate',
  office: 'Example West',
  type: 'Trustee',
  flags: [],
  updatedAt: '2026-01-01',
}
const bonds = [
  { ...base, id: 'new', number: 'BT-0075', caseNumber: 'EX-990', updatedAt: '2026-03-01' },
  { ...base, id: 'exact' },
  { ...base, id: 'case', caseNumber: 'BT-007', number: 'OTHER', updatedAt: '2026-02-01' },
]
const keywords = new Map(
  bonds.map((b) => [b.id, (b.caseNumber + ' ' + b.number + ' Sample contact').toLowerCase()]),
)
const predicate = searchMatcher(
  { notes: [], invoices: [], entries: [], parties: [] },
  {
    parties: new Map(),
    accountStatusFor: (b) => b.accountStatus,
    hasValue: () => true,
  },
)
const find = (filters, visible = bonds, index = keywords) =>
  quickResults(visible, filters, index, predicate(filters)).map((b) => b.id)

test('Exact bond and case identifiers beat substring hits, then results use newest first', () => {
  assert.deepEqual(find({ query: '  bt-007  ' }), ['exact', 'case', 'new'])
  assert.deepEqual(find({ number: 'bt-007' }), ['exact', 'new'])
  assert.deepEqual(find({ caseNumber: ' EX-99 ' }), ['exact', 'new'])
  assert.deepEqual(find({ query: 'CONTACT  Sample' }), ['new', 'case', 'exact'])
  assert.deepEqual(find({}), ['new', 'case', 'exact'])
  assert.deepEqual(find({ query: 'unknown' }), [])
})

test('Quick search combines the six filters, text and assigned workspace limits', () => {
  const criteria = {
    number: 'bt',
    caseNumber: '99',
    status: 'Open',
    category: 'Probate',
    accountStatus: 'Not Due',
    office: 'Example West',
    query: 'sample',
  }
  assert.deepEqual(find(criteria), ['new', 'exact'])
  for (const key of Object.keys(criteria))
    assert.deepEqual(find({ ...criteria, [key]: 'Different' }), [], key)
  assert.deepEqual(find(criteria, [bonds[1]]), ['exact'])
  assert.deepEqual(find({}, []), [])
})

test('Refreshing the directory re-evaluates the original query against the current keyword index', () => {
  const criteria = { query: 'contact sample' }
  assert.equal(find(criteria).length, 3)
  const next = new Map([
    ['new', 'sample record'],
    ['added', 'sample contact'],
  ])
  const visible = [...bonds, { ...base, id: 'added' }]
  const directory = bondQuery(criteria, next)
  assert.deepEqual(
    visible
      .filter(directory.matches)
      .sort(directory.compare)
      .map((b) => b.id),
    ['added'],
  )
  assert.deepEqual(find(criteria, visible, next), ['added'])
})

test('Historical office and type locks include only dependencies present in this workspace', () => {
  const office = base.office
  const type = { kind: 'Bond type', name: base.type, category: base.category }
  const data = { references: [type] }
  assert.equal(officeNameLock(data, office, 0), '')
  assert.match(officeNameLock(data, office, 1), /1 bond references/)
  assert.equal(usedBy(data, type), '')
  const archived = { ...data, archivedBonds: [{ type: ' TRUSTEE ', office }] }
  assert.match(officeNameLock(archived, office, 0), /archived bond/)
  assert.equal(usedBy(archived, type), 'an archived bond')
  const company = {
    kind: 'Surety',
    agencyCodes: [{ office, code: 'DEMO' }],
    commissions: [{ type: 'Trustee', category: 'Probate' }],
  }
  assert.match(officeNameLock({ references: [company] }, office, 0), /agency code/)
  const history = { ...data, archivedReferences: [company] }
  assert.match(officeNameLock(history, office, 0), /archived surety/)
  assert.match(usedBy(history, type), /archived surety/)
  assert.equal(usedBy(history, { ...type, category: 'Civil' }), '')
  assert.equal(officeNameLock(history, 'Elsewhere', 0), '')
})

test('Invoice recommendations match normalized types and still enforce activity and class', () => {
  const general = { type: '', category: 'Probate', active: true }
  const specific = { ...general, type: 'Trustee' }
  const settings = { paymentRecommendations: [general, { ...specific, active: false }, specific] }
  assert.equal(invoiceSettings(settings, { ...base, type: '  trustee ' }).payment, specific)
  assert.equal(invoiceSettings(settings, { ...base, type: 'Other' }).payment, general)
  assert.equal(invoiceSettings(settings, { ...base, category: 'Civil' }).payment, undefined)
})

test('Audit categories match record changes and demo actions without searching names and addresses', () => {
  const matches = (key, action, entity = '', target = '') =>
    matchesAuditCategory({ entity, action, target, source: entity ? 'server' : 'client' }, key)
  assert.ok(matches('maintenance', 'Archived bond type', 'reference'))
  assert.ok(matches('maintenance', 'Edited draft commission'))
  assert.ok(matches('maintenance', 'Viewed maintenance section'))
  assert.ok(matches('parties', 'Transferred Attorney', 'party'))
  assert.ok(matches('parties', 'Viewed party directory'))
  assert.ok(matches('phone', 'Test · Ended call · Completed'))
  assert.ok(matches('phone', 'Opened softphone'))
  assert.ok(matches('quickbooks', 'QuickBooks demo · Simulated payment'))
  assert.equal(matches('quickbooks', 'Viewed party', 'party', 'QuickBooks'), false)
  assert.ok(matches('access', 'Updated office', 'adminoffice'))
  assert.ok(matches('accounting', 'Posted invoice', 'invoice'))
  assert.equal(matches('maintenance', 'Commission report'), false)
})
