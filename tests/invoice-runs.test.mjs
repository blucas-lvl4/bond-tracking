import assert from 'node:assert/strict'
import { test } from 'node:test'
import { invoicePlan } from '../src/bondResults.ts'
import { rememberRun, reviewRuns } from '../src/invoiceRuns.ts'

const office = 'Los Angeles'
const user = { id: 'login1', role: 'Staff' }
const access = { id: 'profile1', permissions: ['billing.read'], offices: [office] }
const data = { demo: true, user, access }
const ctx = { data, office }

function bill(id, batch = 'Daily') {
  const bond = { id: 'b' + id, office, mailTo: 'Principal', flags: [] }
  return {
    bond,
    invoice: { id, bondId: bond.id, status: 'Posted', batch, due: '2026-02-10' },
    recipient: { id: 'p' + id, name: 'Sample person', email: 'person@example.org' },
    balance: 10000,
  }
}

test('print review uses the current intersection, preserving order without persisting bill contents', () => {
  for (const batch of ['Daily', 'Bi-monthly', 'Monthly']) {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => bill(id, batch))
    const history = rememberRun([], ctx, 'Print request', [a, b, c, a], false)
    assert.deepEqual(history[0].invoiceIds, ['a', 'b', 'c'])
    assert.doesNotMatch(JSON.stringify(history), /person@example|Sample person|balance/)
    const changed = { ...a, balance: 1300 }
    const runs = reviewRuns(history, ctx, [c, changed, d])
    assert.equal(runs.length, 1)
    assert.equal(runs[0].batch, batch)
    assert.equal(runs[0].outstanding, false)
    assert.deepEqual(runs[0].rows, [changed, c])
    assert.deepEqual(reviewRuns(history, ctx, [d]), [])
    assert.deepEqual(reviewRuns(history, ctx, [{ ...a, bond: { ...a.bond, flags: ['No invoice'] } }]), [])
  }
})

test('a simulated resend evaluates current email policy and never adds previously skipped invoices', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => bill(id))
  rows[3].balance = 0
  const plan = (items) =>
    invoicePlan(
      items.map((b) => b.bond),
      items,
    )
  const history = rememberRun([], ctx, 'Simulated email', plan(rows).eligible, true)
  assert.deepEqual(history[0].invoiceIds, ['a', 'b', 'c'])
  rows[0].balance = 0
  rows[1].recipient.invoiceMail = true
  rows[2].recipient.email = 'new@example.org'
  rows[3].balance = 1000
  const [run] = reviewRuns(history, ctx, rows)
  assert.equal(run.outstanding, true)
  const review = plan(run.rows)
  assert.deepEqual(
    review.eligible.map((b) => b.invoice.id),
    ['c'],
  )
  assert.equal(review.eligible[0].email, 'new@example.org')
  assert.equal(review.skipped.length, 2)
})

test('batch runs stay within the demo login, profile, office and billing permissions', () => {
  const a = bill('a')
  const history = rememberRun([], ctx, 'Print request', [a], true)
  const denied = [
    { ...data, demo: false },
    { ...data, staging: true },
    { ...data, user: { ...user, id: 'login2' } },
    { ...data, access: { ...access, id: 'profile2' } },
    { ...data, access: { ...access, permissions: [] } },
    { ...data, access: { ...access, offices: ['San Diego'] } },
  ]
  for (const current of denied) assert.deepEqual(reviewRuns(history, { office, data: current }, [a]), [])
  assert.deepEqual(reviewRuns(history, { ...ctx, office: '' }, [a]), [])
  const forbidden = [
    { ...a, bond: { ...a.bond, office: 'San Diego' } },
    { ...a, bond: { ...a.bond, legacy: {} } },
    { ...a, invoice: { ...a.invoice, status: 'Draft' } },
    { ...a, invoice: { ...a.invoice, bondId: 'wrong' } },
  ]
  assert.deepEqual(rememberRun([], ctx, 'Print request', forbidden, true), [])
  assert.deepEqual(reviewRuns(history, ctx, forbidden), [])
  let recent = history
  for (let i = 0; i < 20; i++) recent = rememberRun(recent, ctx, 'Simulated email', [a], true)
  assert.equal(recent.length, 20)
  assert.equal(recent.at(-1).id, 2)
})
