import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sampleResults, invoicePlan, emailGroups, billingDestination } from '../src/bondResults.ts'

const local = { id: 'b1', office: 'Los Angeles', mailTo: 'Attorney', flags: [] }
const second = { ...local, id: 'b2' }
const remote = { ...local, id: 'b3', office: 'San Diego' }
const imported = { ...local, id: 'b4', legacy: {} }
const lawyer = { id: 'a1', name: 'Sample lawyer', email: 'Sample+test@Example.org' }
const bill = (bond, id, extra = {}) => ({
  bond,
  balance: 12075,
  recipient: lawyer,
  principal: { email: 'wrong@example.com' },
  invoice: { bondId: bond.id, id, due: '2026-01-01', status: 'Posted' },
  ...extra,
})

test('print and email keep every matching page in sort order and exclude other offices and imports', () => {
  const rows = Array.from({ length: 43 }, (_, i) => ({ ...local, id: 's' + i }))
  const selected = sampleResults([remote, ...rows, imported], local.office)
  assert.deepEqual(selected, rows)
  const bills = rows.map((b) => bill(b, b.id)).reverse()
  const plan = invoicePlan(selected, [
    ...bills,
    bills[0],
    bill(remote, 'remote'),
    bill(imported, 'imported'),
    bill(local, 'filtered-out'),
  ])
  assert.deepEqual(
    plan.eligible.map((r) => r.bond.id),
    rows.map((r) => r.id),
  )
  assert.equal(plan.skipped.length, 0)
  assert.equal(plan.noInvoices, 0)
})

test('statement and simulated QuickBooks delivery use billing preferences without a primary-email bypass', () => {
  const contact = {
    ...lawyer,
    invoiceEmail: true,
    invoiceRecipients: ['one@example.org', 'TWO@example.net', 'one@example.org'],
  }
  assert.equal(billingDestination(local, contact).email, 'one@example.org, two@example.net')
  assert.equal(
    billingDestination({ ...local, mailTo: 'Other', otherRecipient: 'other@example.org' }, contact).email,
    'other@example.org',
  )
  for (const override of [
    { invoiceEmail: false, invoiceMail: true },
    { inactive: true },
    { archive: {} },
    { invoiceRecipients: ['one@example.org', 'wrong@invalid.invalid'] },
  ]) {
    const to = billingDestination(local, { ...contact, ...override })
    assert.ok(to.reason)
    assert.equal(to.email, '')
  }
})

test('eligibility uses the actual billing party, a sample address and an unpaid posted balance', () => {
  const skip = [
    bill(local, 'draft', { invoice: { bondId: local.id, id: 'draft', status: 'Draft', due: '2026-01-01' } }),
    bill(local, 'credit', { balance: -101 }),
    bill(local, 'paid', { balance: 0 }),
    bill({ ...local, flags: ['No invoice'] }, 'disabled'),
    bill(local, 'missing', { recipient: undefined }),
    bill(local, 'inactive', { recipient: { ...lawyer, inactive: true } }),
    bill(local, 'blank', { recipient: { ...lawyer, email: '' } }),
    bill(local, 'invalid', { recipient: { ...lawyer, email: 'sample@example.org.invalid' } }),
    bill(local, 'multi', { recipient: { ...lawyer, email: 'a@example.org,b@example.org' } }),
  ]
  const { eligible, skipped, noInvoices } = invoicePlan([local, second], [bill(local, 'eligible'), ...skip])
  assert.equal(eligible.length, 1)
  assert.equal(eligible[0].email, 'sample+test@example.org')
  assert.equal(eligible[0].name, lawyer.name)
  assert.equal(noInvoices, 1)
  assert.deepEqual(
    skipped.map((r) => r.reason),
    [
      'Draft',
      'Credit balance',
      'Paid in full',
      'Invoicing disabled',
      'Missing recipient',
      'Inactive recipient',
      'Missing email',
      'Use a sample address',
      'Use a sample address',
    ],
  )
  assert.deepEqual(emailGroups(skipped, new Set(skipped.map((r) => r.invoice.id))), [])
})

test('simulated emails group selected invoices by billing party and office, including separate Other destinations', () => {
  const otherA = { ...local, id: 'x', mailTo: 'Other', otherRecipient: 'one@example.invalid' }
  const otherB = { ...otherA, id: 'y' }
  const bills = [
    bill(local, 'one'),
    bill(local, 'omit'),
    bill(second, 'two'),
    bill(remote, 'three'),
    bill(local, 'four', { recipient: { ...lawyer, id: 'a2' } }),
    bill(otherA, 'five', { recipient: undefined }),
    bill(otherB, 'six', { recipient: undefined }),
  ]
  const { eligible } = invoicePlan([local, second, remote, otherA, otherB], bills)
  const groups = emailGroups(eligible, new Set(['one', 'two', 'three', 'four', 'five', 'six', 'unknown']))
  assert.deepEqual(
    groups.map((group) => group.map((r) => r.invoice.id)),
    [['one', 'two'], ['four'], ['three'], ['five'], ['six']],
  )
  assert.equal(groups[3][0].email, 'one@example.invalid')
  assert.equal(
    groups.flat().reduce((n, r) => n + r.balance, 0),
    72450,
  )
  assert.deepEqual(emailGroups(eligible, new Set()), [])
})

test('the preview uses office invoice wording and separates distinct class templates', () => {
  const offices = {
    'Los Angeles': {
      invoiceTexts: [
        { active: true, category: 'ALL', emailBody: 'Standard sample text' },
        { active: true, category: 'Civil', emailBody: 'Civil sample text' },
        { active: false, category: 'Probate', emailBody: 'Inactive text' },
      ],
    },
  }
  const civil = { ...local, category: 'Civil' },
    probate = { ...second, category: 'Probate' }
  const { eligible } = invoicePlan([civil, probate], [bill(civil, 'one'), bill(probate, 'two')], offices)
  const groups = emailGroups(eligible, new Set(['one', 'two']))
  assert.deepEqual(
    groups.map((g) => g[0].message),
    ['Civil sample text', 'Standard sample text'],
  )
})

test('simulated invoice groups follow the selected party delivery list and mail-only preference', () => {
  const recipient = {
    ...lawyer,
    invoiceEmail: true,
    invoiceRecipients: ['one@example.org', 'two@example.net'],
  }
  const rows = invoicePlan(
    [local],
    [
      bill(local, 'invoice-a', { recipient }),
      bill(local, 'invoice-b', { recipient: { ...recipient, invoiceEmail: false, invoiceMail: true } }),
      bill(local, 'invoice-c', {
        recipient: { ...recipient, invoiceRecipients: ['one@example.org', 'other@invalid.test'] },
      }),
    ],
  )
  assert.deepEqual(
    rows.eligible.map((r) => r.email),
    ['one@example.org, two@example.net'],
  )
  assert.deepEqual(
    rows.skipped.map((r) => r.reason),
    ['Mail only', 'Use a sample address'],
  )
})
