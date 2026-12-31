import test from 'node:test'
import assert from 'node:assert/strict'
import {
  blankProbate,
  exampleRates,
  findBondType,
  inRenewalPeriod,
  locationText,
  matchesReference,
  newReference,
  principalLabel,
  referenceBonds,
  usedBy,
} from '../src/maintenanceData.ts'
import { sampleDocumentCount, sampleDocuments, samplePdf } from '../src/sampleDocuments.ts'

const type = {
  ...newReference([], 'Bond type'),
  id: 'sample-type',
  name: 'Trustee',
  principalLabel: 'Trustee of record',
  probate: {
    ...blankProbate,
    principalType: 'Successor trustee',
    obligeeType: 'Beneficiaries',
    obligeePortion: 'Subject to the trust order',
    estate: 'Example Family Trust',
    testate: 'Testate',
    trust: true,
  },
}
const court = {
  ...newReference([], 'Court'),
  id: 'sample-court',
  name: 'Central Probate Court',
  courtType: 'Superior Court',
  branch: 'West Annex',
  county: 'Example',
  underwriter: 'Sample Writer',
  address: '12 Main St',
  city: 'Oak',
  state: 'CA',
  zip: '90001',
  mailAddress: 'PO Box 33',
  mailCity: 'Pine',
  mailState: 'CA',
  mailZip: '90002',
  phone: '(213) 555-0123',
  fax: '(213) 555-0124',
}
const surety = {
  ...newReference([], 'Surety'),
  id: 'sample-surety',
  name: 'Example Mutual',
  address: '10 First St',
  address2: 'Room 1',
  city: 'Oak',
  state: 'CA',
  bondLine: 'Signed by example counsel',
  agencyCodes: [{ office: 'Los Angeles', code: 'AG-015' }],
}
const bond = {
  id: 'demo-bond',
  number: 'TEST-11',
  caseNumber: 'DEMO-42',
  type: type.name,
  category: type.category,
  court: court.name,
  surety: surety.name,
  office: 'Los Angeles',
  status: 'Open',
  issued: '2026-04-02',
  effective: '2026-04-02',
  anniversary: '2027-04-02',
  flags: [],
  principal: 'trustee',
  obligee: 'beneficiary',
  mailTo: 'Principal',
  amount: 100000,
  premium: 900,
  suretyPercent: 70,
}
const demo = {
  demo: true,
  staging: false,
  references: [type, court, surety],
  parties: [
    { id: 'trustee', name: 'Sample Trustee' },
    { id: 'beneficiary', name: 'Sample Beneficiary' },
  ],
}

test('suggested maintenance codes skip reserved numbers in the same directory, including archived entries', () => {
  const records = [
    { ...type, code: ' b001 ' },
    { ...type, code: 'B002', archive: { reason: 'Example' } },
    { ...type, code: 'B004' },
    { ...court, code: 'B003' },
  ]
  const next = newReference(records, 'Bond type')
  assert.equal(next.code, 'B003')
  assert.equal(next.category, 'Probate')
  assert.equal(next.term, 1)
  assert.equal(next.lead, 30)
  assert.equal(newReference(records, 'Court').code, 'C001')
  assert.equal(newReference([surety], 'Surety').code, 'S002')
})

test('linked bonds resolve only the selected kind by full normalized name and retain the input scope', () => {
  const second = { ...bond, id: 'second', type: ' trustee ', court: '', surety: 'Another Mutual' }
  const partial = {
    ...bond,
    id: 'third',
    type: 'Trustee (special)',
    court: 'Another Court',
    surety: ' Example MUTUAL ',
  }
  const local = [bond, second, partial]
  assert.deepEqual(referenceBonds('Bond type', local)(type), [bond, second])
  assert.deepEqual(referenceBonds('Court', local)(court), [bond])
  assert.deepEqual(referenceBonds('Surety', local)(surety), [bond, partial])
  assert.deepEqual(referenceBonds('Surety', [second])(surety), [])
  assert.deepEqual(referenceBonds('Court', local)({ ...court, name: '' }), [])
})

test('directory search accepts partial and combined branch, mailing, phone, label and agency fields', () => {
  assert.equal(locationText(court), '12 Main St, Oak, CA 90001')
  assert.equal(locationText(court, true), 'PO Box 33, Pine, CA 90002')
  assert.equal(locationText(surety), '10 First St, Room 1, Oak, CA')
  assert.equal(locationText(surety, true), '')
  for (const query of ['   ', 'PINE   west 90002', 'Superior Writer Annex', '2135550123', '213.555.0124'])
    assert.ok(matchesReference(court, query), query)
  assert.ok(matchesReference(type, 'of record'))
  assert.ok(matchesReference(surety, 'angeles ag-015'))
  assert.equal(matchesReference(court, 'West Annex incorrect'), false)
  assert.equal(matchesReference(court, 'xx2135550123'), false)
})

test('maintenance dependency hints use employee IDs and class-specific office and surety rules', () => {
  const users = [{ profile: { courts: [{ courtId: court.id }], nonBSSuretyId: surety.id } }]
  const exact = { category: 'PROBATE', type: ' trustee ' }
  const offices = [{ settings: { paymentRecommendations: [exact] } }]
  const full = { ...demo, admin: { users, offices } }
  assert.equal(usedBy(full, court), 'an employee court assignment')
  assert.equal(usedBy(full, surety), 'an employee profile')
  assert.equal(usedBy(full, { ...court, id: 'not-linked' }), '')
  assert.equal(usedBy(full, type), 'an office payment recommendation')
  assert.equal(usedBy(demo, court), '')
  for (const kind of ['discounts', 'commissions', 'rateCards']) {
    const dependency = (row) => usedBy({ ...demo, references: [type, { ...surety, [kind]: [row] }] }, type)
    assert.equal(dependency(exact), 'a surety rule')
    assert.equal(dependency({ ...exact, category: 'Contract' }), '')
    assert.equal(dependency({ ...exact, type: '' }), '')
  }
})

test('example rates fill only unconfigured sureties, preserving agency codes and existing schedules', () => {
  const sample = exampleRates(surety)
  assert.equal(surety.rateCards, undefined)
  assert.deepEqual(sample.agencyCodes, surety.agencyCodes)
  assert.equal(sample.rateCards[0].category, 'Probate')
  assert.equal(sample.rateCards[0].type, '')
  const [first, second] = sample.rateCards[0].tiers
  assert.equal(first.max + 1, second.min)
  assert.ok(sample.discounts[0].tiers.length && sample.commissions[0].percent > 0)
  assert.deepEqual(exampleRates(court), court)
  for (const key of ['rateCards', 'commissions', 'discounts']) {
    const configured = { ...surety, [key]: sample[key] }
    assert.deepEqual(exampleRates(configured), configured)
  }
})

const application = (data, b = bond) => sampleDocuments(data, b).find((f) => f.category === 'Application')
const textOf = (pages) => pages.flatMap((page) => page.filter((run) => 'text' in run).map((run) => run.text))

test('demo application and invoice label use the selected probate type, mailing destination and surety line', async () => {
  const wrong = {
    ...type,
    category: 'Civil',
    principalLabel: 'Wrong class',
    probate: { ...type.probate, estate: 'Wrong estate' },
  }
  const data = { ...demo, references: [wrong, ...demo.references] }
  assert.equal(principalLabel(data, bond), 'Trustee of record')
  assert.equal(principalLabel(data, { ...bond, type: 'Unknown' }), 'Principal')
  const files = sampleDocuments(data, bond)
  assert.equal(files.length, sampleDocumentCount(bond))
  const document = application(data)
  const lines = textOf(document.pages.slice(1))
  for (const value of [
    'Filing details',
    'Successor trustee',
    'Beneficiaries',
    'Subject to the trust order',
    'Example Family Trust',
    'Testate',
    'TRUST BOND',
    'Yes',
    surety.bondLine,
    locationText(court, true),
  ])
    assert.ok(lines.includes(value), value)
  for (const value of [
    'Wrong estate',
    'CONSERVATOR OR GUARDIAN',
    'VETERANS ADMINISTRATION',
    locationText(court),
  ])
    assert.equal(lines.includes(value), false, value)
  const pdf = await samplePdf(document.pages).text()
  assert.ok(pdf.includes(locationText(court, true)))
  assert.ok(pdf.includes(surety.bondLine))
  assert.equal(
    files.filter((f) => f.category !== 'Application').some((f) => textOf(f.pages).includes('Filing details')),
    false,
  )
})

test('lead time and auto renewal queues include overdue and boundary dates without changing fixed windows', () => {
  const refs = [{ ...type, lead: 45, autoRenew: true }]
  for (const days of [-1, 0, 45]) {
    assert.ok(inRenewalPeriod('automatic', days, refs, bond))
    assert.ok(inRenewalPeriod('lead', days, refs, bond))
  }
  assert.equal(inRenewalPeriod(30, 45, refs, bond), false)
  assert.equal(inRenewalPeriod(-1, 0, refs, bond), false)
  assert.equal(inRenewalPeriod('lead', 46, refs, bond), false)
  assert.equal(inRenewalPeriod('automatic', 10, [type], bond), false)
  assert.equal(inRenewalPeriod('lead', 0, [], bond), false)
  assert.equal(inRenewalPeriod('lead', 0, refs, { ...bond, legacy: {} }), false)
})

test('free-text bond fields consistently select the saved term, invoice label and filing details', () => {
  const b = {
    ...bond,
    type: '  TRUSTee ',
    court: court.name.toUpperCase(),
    surety: surety.name.toLowerCase(),
  }
  const refs = [{ ...type, term: 2 }, court, surety]
  assert.equal(findBondType(refs, b).term, 2)
  assert.equal(findBondType(refs, { ...b, category: 'Civil' }), undefined)
  assert.equal(principalLabel(demo, b), type.principalLabel)
  const lines = textOf(application(demo, b).pages.slice(1))
  for (const value of [locationText(court, true), surety.bondLine, type.probate.principalType])
    assert.ok(lines.includes(value))
})

test('expanded probate fields preserve later filing details across pages and empty mailing falls back to physical address', () => {
  const expanded = { ...type, probate: { ...type.probate, guardianship: true, veterans: true } }
  const physical = { ...court, mailAddress: '', mailCity: '', mailState: '', mailZip: '' }
  const pages = application({ ...demo, references: [expanded, physical, surety] }).pages
  assert.ok(pages.length >= 3)
  const filing = textOf(pages.slice(1))
  for (const value of [
    'CONSERVATOR OR GUARDIAN',
    'VETERANS ADMINISTRATION',
    locationText(court),
    surety.bondLine,
  ])
    assert.ok(filing.includes(value), value)
  assert.equal(filing.includes(locationText(court, true)), false)
  for (const page of pages) assert.ok(textOf([page]).includes(bond.number))
})

test('long filing details wrap without losing the mailing ZIP or a long surety identifier', async () => {
  const destination = { ...court, mailAddress: '1234 Example Court Annex Building, Suite 200' }
  const company = { ...surety, bondLine: 'X'.repeat(45) + 'FINAL' }
  const pages = application({ ...demo, references: [type, destination, company] }).pages.slice(1)
  const lines = textOf(pages)
  assert.ok(lines.includes('X'.repeat(33)))
  assert.ok(lines.includes('X'.repeat(12) + 'FINAL'))
  assert.ok(lines.some((s) => s.endsWith(destination.mailZip)))
  assert.ok((await samplePdf(pages).text()).includes('FINAL'))
})

test('non-probate and empty references do not generate unrelated package fields', () => {
  const civil = { ...bond, category: 'Civil' }
  const data = { ...demo, references: [{ ...type, category: 'Civil' }, court, surety] }
  const filing = textOf(application(data, civil).pages.slice(1))
  assert.ok(filing.includes(surety.bondLine))
  assert.equal(filing.includes(type.probate.estate), false)
  assert.equal(application({ ...demo, references: [{ ...type, probate: blankProbate }] }).pages.length, 1)
  assert.equal(principalLabel({ ...demo, references: [] }, bond), 'Principal')
})

test('private, staging and imported records bypass demo invoice labels and maintenance sample files', () => {
  for (const [data, b] of [
    [{ ...demo, demo: false }, bond],
    [{ ...demo, staging: true }, bond],
    [demo, { ...bond, legacy: { legacyId: 'fake' } }],
  ]) {
    assert.equal(principalLabel(data, b), 'Principal')
    assert.deepEqual(sampleDocuments(data, b), [])
  }
})
