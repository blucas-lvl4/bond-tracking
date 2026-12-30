import assert from 'node:assert/strict'
import test from 'node:test'
import { balanceMatches, refundBalance, searchMatcher } from '../src/demoSearch.ts'

const bond = {
  id: 'b1',
  number: 'B-101',
  caseNumber: 'CASE-01',
  dayFile: 'DF-7',
  type: 'Performance',
  mailTo: 'Principal',
  principal: 'p',
  obligee: 'o',
  attorney: 'a',
  paralegal: 'pl',
  issued: '2026-01-04',
  effective: '2026-01-05',
  anniversary: '2027-01-05',
  specialNotice: '2026-12-01',
  additionalDate: '2026-04-10',
  closed: '',
  flags: ['Qualified', 'Collateral'],
  amount: 1234.56,
  premium: 56.12,
  description: 'Initial charge',
  invoiceNote: 'Requested paper copy',
}
const contact = (id, role, name, extra) => ({
  id,
  role,
  name,
  company: '',
  email: id + '@example.com',
  ...extra,
})
const people = [
  contact('p', 'Principal', 'Sample One', { address: '1 Test St, Berkeley', state: 'CA', zip: '94701' }),
  contact('o', 'Obligee', 'Sample Two', { city: 'Alameda' }),
  contact('a', 'Attorney', 'Sample Counsel', { firmId: 'f', company: 'Old name', city: 'Fresno' }),
  contact('pl', 'Paralegal', 'Sample Assistant'),
  contact('f', 'Law firm', 'Example Law', { city: 'Oakland' }),
]
const receipt = (invoiceId, reference, date, extra) => ({
  invoiceId,
  reference,
  date,
  kind: 'Receipt',
  ...extra,
})
const data = {
  demo: true,
  parties: people,
  notes: [
    { bondId: 'b1', text: 'Reviewed renewal' },
    { bondId: 'b2', text: 'Closed yesterday' },
  ],
  invoices: [
    { id: 'i1', bondId: 'b1', number: 'INV-01', description: 'Renewal', status: 'Posted' },
    { id: 'i2', bondId: 'b1', number: 'INV-02', description: 'Fee', status: 'Posted' },
    { id: 'i3', bondId: 'b1', number: 'INV-03', description: 'Pending', status: 'Draft' },
    { id: 'i4', bondId: 'b2', number: 'INV-04', description: 'Other bond', status: 'Posted' },
  ],
  entries: [
    receipt('i1', 'PAY-1', '2026-03-02', { suretyCheck: 'S-7', depositDate: '2026-03-04' }),
    receipt('i1', 'PAY-2', '2026-03-09', { suretyCheck: 'S-8' }),
    receipt('i2', 'PAY-3', '2026-03-03'),
    receipt('i3', 'PAY-4', '2026-03-05'),
    receipt('i4', 'PAY-5', '2026-03-06'),
    receipt('i2', 'ADJ', '2026-03-07', { kind: 'Adjustment' }),
    receipt('i2', 'RETURN', '2026-03-08', { kind: 'Return premium' }),
  ],
}
function makeSearch(parties = people) {
  return searchMatcher(
    { ...data, parties },
    {
      parties: new Map(parties.map((p) => [p.id, p])),
      accountStatusFor: (b) => b.accountStatus ?? 'Due Now',
      hasValue: (b, field) => b[field] != null,
    },
  )
}
const matches = makeSearch()

test('bond fields combine partial text, exact selections, linked notes and all requested flags', () => {
  const criteria = {
    number: ' b-10 ',
    caseNumber: 'Case-0',
    type: 'Performance',
    dayFile: 'df-7',
    notes: 'REVIEWED',
    mailTo: 'Principal',
    invoiceNote: 'paper',
    accountStatus: 'Due Now',
    'flag.Qualified': 'yes',
    'flag.Collateral': 'yes',
  }
  assert.ok(matches(criteria)(bond))
  assert.ok(!matches({ ...criteria, type: 'Perf' })(bond))
  assert.ok(!matches({ ...criteria, notes: 'yesterday' })(bond))
  assert.ok(!matches({ ...criteria, 'flag.JC': 'yes' })(bond))
  assert.ok(!matches(criteria)({ ...bond, accountStatus: '1st Reminder' }))
  assert.ok(matches({ 'flag.No invoice': 'yes' })({ ...bond, flags: ['No invoice'] }))
})

test('entity fields match one linked party, including city in older combined addresses', () => {
  const principal = { 'entity.role': 'Principal', 'entity.name': 'ONE', 'entity.city': 'berk' }
  assert.ok(matches({ ...principal, 'entity.state': 'ca', 'entity.zip': '947' })(bond))
  assert.ok(!matches({ ...principal, 'entity.city': 'Alameda' })(bond))
  assert.ok(!matches({ 'entity.name': 'one', 'entity.email': 'o@example.com' })(bond))
  assert.ok(!matches(principal)({ ...bond, principal: '' }))
})

test('explicit law firm links take precedence and fallback by name requires a unique firm', () => {
  const attorney = { 'attorney.name': 'counsel', 'attorney.company': 'example law', paralegal: 'assistant' }
  assert.ok(matches({ ...attorney, 'attorney.city': 'Fresno' })(bond))
  assert.ok(!matches({ ...attorney, 'attorney.city': 'Oakland' })(bond))
  assert.ok(!matches({ ...attorney, 'attorney.company': 'Old name' })(bond))
  const firm = { 'entity.role': 'Law firm', 'entity.city': 'Oakland' }
  const legacy = people.map((p) => (p.id === 'a' ? { ...p, firmId: '', company: ' EXAMPLE law ' } : p))
  const branch = contact('branch', 'Law firm', 'Example Law', { city: 'San Diego' })
  assert.ok(makeSearch(legacy)(firm)(bond))
  assert.ok(!makeSearch([...legacy, branch])(firm)(bond))
  assert.ok(makeSearch([...people, branch])(firm)(bond))
})

test('multiple date windows are inclusive and missing dates never satisfy a bound', () => {
  const dates = {
    'issued.from': bond.issued,
    'issued.to': bond.issued,
    'effective.to': bond.effective,
    'anniversary.from': bond.anniversary,
    'specialNotice.to': bond.specialNotice,
    'additionalDate.from': bond.additionalDate,
  }
  assert.ok(matches(dates)(bond))
  assert.ok(!matches({ ...dates, 'effective.to': bond.issued })(bond))
  assert.ok(!matches({ ...dates, 'anniversary.from': '2027-01-06' })(bond))
  assert.ok(!matches({ 'closed.to': '2027-01-01' })(bond))
  assert.ok(!matches(dates)({ ...bond, additionalDate: undefined }))
})

test('invoice number, description, checks and posting dates must agree on one invoice and receipt', () => {
  const payment = {
    invoice: 'inv-01',
    description: 'renew',
    reference: 'pay-1',
    suretyCheck: 's-7',
    'payment.from': '2026-03-02',
    'payment.to': '2026-03-02',
  }
  assert.ok(matches(payment)(bond))
  assert.ok(!matches({ invoice: 'INV-01', description: 'fee' })(bond))
  assert.ok(!matches({ invoice: 'INV-01', reference: 'PAY-3' })(bond))
  assert.ok(!matches({ reference: 'PAY-1', suretyCheck: 'S-8' })(bond))
  assert.ok(!matches({ reference: 'PAY-1', 'payment.from': '2026-03-09' })(bond))
  assert.ok(matches({ description: 'initial' })(bond))
  assert.ok(matches({ invoice: 'INV-03', description: 'pending' })(bond))
})

test('payment filters exclude deposit dates, drafts, other bonds, adjustments and return premiums', () => {
  assert.ok(!matches({ 'payment.from': '2026-03-04', 'payment.to': '2026-03-08' })(bond))
  for (const reference of ['PAY-4', 'PAY-5', 'ADJ', 'RETURN'])
    assert.ok(!matches({ reference })(bond), reference)
})

test('amount and premium ranges preserve cents and distinguish missing, zero and refund balances', () => {
  const amounts = { 'amount.from': '1234.56', 'premium.to': '56.12', 'due.from': '0', 'due.to': '0.01' }
  assert.ok(matches(amounts)(bond, 0.01))
  assert.ok(matches(amounts)(bond, 0))
  assert.ok(!matches(amounts)(bond, 0.02))
  assert.ok(!matches(amounts)(bond, undefined))
  assert.ok(!matches(amounts)({ ...bond, premium: 56.13 }, 0))
  assert.ok(!matches(amounts)({ ...bond, amount: 1234.55 }, 0))
  assert.ok(matches({ balance: refundBalance })(bond, -0.01))
  assert.ok(!matches({ balance: refundBalance })(bond, 0))
  assert.ok(matches({ balance: 'Amount due' })(bond, 0.01))
  assert.ok(matches({ balance: 'Zero balance' })(bond, 0))
  assert.ok(!matches({ balance: 'Zero balance' })(bond))
  assert.ok(balanceMatches('Credit', -0.01))
})
