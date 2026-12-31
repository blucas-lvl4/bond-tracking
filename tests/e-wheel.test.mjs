import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adjustmentProjection, invoiceBalance, premiumInvoices, wheelCodes } from '../src/wheelRules.ts'
import { defaultCodes } from '../server/code-tables.mjs'

const bond = { id: 'b-123', premium: 150, description: 'Sample', status: 'Open' }
const invoice = {
  id: 'i-123',
  bondId: bond.id,
  amount: 150,
  description: 'Sample',
  issued: '2026-11-12',
  number: 'INV-SAMPLE',
  status: 'Posted',
}
const data = { demo: true, user: { role: 'Staff' }, admin: { codes: defaultCodes() }, invoices: [invoice] }

test('E-Wheel is limited to issued fictional bonds with a matching posted premium invoice', () => {
  const invoices = [
    invoice,
    { ...invoice, id: 'other', bondId: 'other', description: 'Premium' },
    { ...invoice, id: 'draft', description: 'Renewal premium', status: 'Draft' },
    { ...invoice, id: 'manual', description: 'Sample' },
    { ...invoice, id: 'initial', description: 'Initial PREMIUM' },
    { ...invoice, id: 'notPremium', description: 'Premium fee', ledgerCode: '15' },
    { ...invoice, id: 'renewal', description: 'Anything', ledgerCode: '2', issued: '2026-12-01' },
    { ...invoice, id: 'additional', description: 'Additional', ledgerCode: '22', issued: '2026-12-18' },
  ]
  assert.deepEqual(
    premiumInvoices({ ...data, invoices }, bond).map((i) => i.id),
    ['additional', 'renewal', invoice.id, 'initial'],
  )
  assert.deepEqual(premiumInvoices({ ...data, staging: true }, bond), [])
  assert.deepEqual(premiumInvoices({ ...data, demo: false }, bond), [])
  assert.deepEqual(premiumInvoices(data, { ...bond, legacy: {} }), [])
  assert.deepEqual(premiumInvoices(data, { ...bond, status: 'Unissued' }), [])
  assert.deepEqual(premiumInvoices(data, { ...bond, premium: 100 }), [])
})

test('premium codes keep historical identifiers after edits and E-Wheel offers only active codes', () => {
  const codes = defaultCodes().map((c) =>
    c.id === 'ledger-1'
      ? { ...c, code: 'P1', active: false }
      : c.id === 'ledger-4'
        ? { ...c, active: false }
        : c,
  )
  codes.push({
    id: 'custom',
    code: 'X',
    category: 'E-Wheel',
    kind: 'ledger',
    name: 'Sample adjustment',
    active: true,
  })
  const sample = {
    ...data,
    codes,
    invoices: [
      { ...invoice, id: 'oldcode', ledgerCode: '1', description: 'Premium' },
      { ...invoice, id: 'currentcode', ledgerCode: 'P1' },
    ],
  }
  assert.deepEqual(
    premiumInvoices(sample, bond).map((i) => i.id),
    ['currentcode'],
  )
  assert.deepEqual(
    wheelCodes(sample).map((c) => c.code),
    ['30', '31', '32', '33', 'X'],
  )
  assert.deepEqual(wheelCodes({ ...data, admin: undefined }), [])
  const viewer = { ...sample, admin: undefined, codes: undefined, user: { role: 'Viewer' } }
  assert.deepEqual(
    wheelCodes(viewer).map((c) => c.code),
    ['4', '30', '31', '32', '33'],
  )
  assert.deepEqual(
    premiumInvoices(viewer, bond).map((i) => i.id),
    ['oldcode'],
  )
  assert.deepEqual(wheelCodes({ ...viewer, codes: [] }), [])
  assert.deepEqual(wheelCodes({ ...viewer, staging: true }), [])
})

test('the E-Wheel projection works in cents, includes reversals and shows a resulting credit', () => {
  const entry = (kind, amount, invoiceId = invoice.id) => ({ kind, amount, invoiceId })
  const balance = invoiceBalance(invoice, [
    entry('Receipt', 25.01),
    entry('Receipt', -25.01),
    entry('Receipt', 32.02),
    entry('Receipt', 99, 'other'),
    entry('Adjustment', 5.07),
    entry('Adjustment', -1.01),
    entry('Return premium', 11.11),
  ])
  assert.equal(balance, 11093)
  assert.deepEqual(adjustmentProjection(balance, '111.1', 'Decrease'), {
    balance,
    change: -11110,
    after: -17,
  })
  assert.deepEqual(adjustmentProjection(-17, '.17', 'Increase'), { balance: -17, change: 17, after: 0 })
  assert.equal(adjustmentProjection(0, '9999999999999.99', 'Increase').after, 999999999999999)
  for (const input of ['', '0', '0.001', '-2', '+2', '1e2', '10000000000000', 'not a number'])
    assert.equal(adjustmentProjection(balance, input, 'Increase'), null)
  assert.equal(adjustmentProjection(Number.MAX_SAFE_INTEGER, '0.01', 'Increase'), null)
})
