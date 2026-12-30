import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Store } from '../server/store.mjs'
import { perform } from '../server/actions.mjs'
import { readAdmin } from '../server/admin.mjs'
import { ledgerBalance } from '../server/cash-receipts.mjs'
import { agingAt } from '../src/aging.ts'
import { flatCommission } from '../src/profileTypes.ts'
import { entryLabel } from '../src/ledgerLabels.ts'
import { methods } from '../src/cashReceipt.ts'

const actor = { role: 'Administrator', id: 'test', name: 'Test user' }
const date = '2026-02-01'
const received = (invoiceId, amount, patch = {}) => ({
  kind: 'Receipt',
  invoiceId,
  amount,
  paidBy: 'CHECK',
  reference: 'Sample 123',
  depositDate: date,
  date,
  ledgerCode: '5',
  expectedBalance: 10000,
  ...patch,
})
const receipt = (amount, ...entries) => ({ cashReceipt: { amount, shortPay: true }, entries })
const change = (field, day, ...entries) => ({
  field,
  reason: 'Sample correction',
  date: day,
  rows: entries.map((e) => ({ id: e.id, revision: e.revision ?? '' })),
})
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'acct-demo-'))
  const key = randomBytes(32)
  const invoices = ['i1', 'i2'].map((id, i) => ({
    id,
    number: 'Sample-' + id,
    amount: 100,
    bondId: 'b' + i,
    status: 'Posted',
    issued: '2026-01-01',
    due: '2026-01-15',
  }))
  const bonds = ['b0', 'b1'].map((id, i) => ({
    id,
    office: i ? 'San Diego' : 'Los Angeles',
    subagent: i ? '' : 'sample-agent',
    surety: 'Sample',
    suretyPercent: 10,
  }))
  const open = () => new Store(dir, () => ({ invoices, bonds }), key)
  let store = open()
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    store,
    restart() {
      store.db.close()
      store = open()
    },
    run: (action, body) => perform(store, actor, action, body),
    rows: () => store.data(actor).entries,
    balance: (id) => ledgerBalance(store, store.read('invoice', id)),
    invoices,
  }
}

test('reviewed cash allocations require consistent payment details, matching balances, active codes and an exact total', (t) => {
  const { run, rows, balance, store } = fixture(t)
  const send = (payload) => run('receipts', payload)
  const a = received('i1', 15.05),
    b = received('i2', 25)
  const snapshot = store.history()
  for (const payload of [
    receipt(45, a, b),
    receipt(40, a, b),
    receipt(30.1, a, a),
    receipt(40.05, a, { ...b, expectedBalance: 9000 }),
    receipt(40.05, a, { ...b, date: '2026-04-01' }),
    receipt(40.05, a, { ...b, paidBy: 'ACH' }),
    receipt(40.05, a, { ...b, reference: 'Different' }),
    receipt(40.05, a, { ...b, ledgerCode: '6' }),
    receipt(40.05, a, { ...b, ledgerCode: '' }),
    receipt(15.05, { ...a, reference: '' }),
    receipt(15.05, { ...a, paidBy: 'not a method' }),
    receipt(15.05, { ...a, depositDate: '' }),
    receipt(15.05, { ...a, date: '2026-02-30' }),
    receipt(101, received('i1', 101)),
    { ...receipt(15.05, a), bulkCR: {} },
  ])
    assert.throws(() => send(payload))
  assert.deepEqual(rows(), [])
  assert.deepEqual(store.history(), snapshot)
  const id = send(receipt(40.05, a, b))
  const one = rows().find((e) => e.id === id)
  assert.ok(one.shortPayChecked && one.shortPayReview)
  assert.equal(rows().find((e) => e.invoiceId === 'i2').shortPayReview, false)
  assert.ok(
    rows().every(
      (e) => e.receiptGroup === one.receiptGroup && e.ledgerCode === '5' && e.postedById === actor.id,
    ),
  )
  assert.equal(balance('i1'), 8495)
  assert.equal(balance('i2'), 7500)
  assert.equal(store.history()[0].changes.totalCents[1], 4005)
  assert.throws(() => send(receipt(15.05, { ...a, expectedBalance: 8495, reference: ' sample 123 ' })), {
    status: 409,
  })
  assert.equal(rows().length, 2)
})

test('every displayed payment method posts and disabling the short pay check never changes the balance calculation', (t) => {
  const { run, balance, rows } = fixture(t)
  for (const method of methods) {
    const line = received('i1', 1, {
      expectedBalance: balance('i1'),
      paidBy: method,
      reference: method === 'CHECK' ? 'S-1' : '',
    })
    run('receipts', { entries: [line], cashReceipt: { amount: 1, shortPay: false } })
  }
  assert.equal(balance('i1'), 9300)
  assert.ok(rows().every((e) => !e.shortPayReview && !e.shortPayChecked))
})

test('bank and post dates remain independent, and full reversals preserve posting history and aging cutoffs', (t) => {
  const { store, run, rows, balance, invoices, restart } = fixture(t)
  const id = run('receipts', receipt(100, received('i1', 100)))
  const original = store.read('entry', id)
  const bank = change('bank', '2026-02-04', original)
  run('receiptupdate', bank)
  const corrected = rows()[0]
  assert.equal(corrected.originalDepositDate, date)
  assert.equal(corrected.date, date)
  assert.equal(corrected.depositDate, bank.date)
  assert.throws(() => run('receiptupdate', bank), { status: 409 })
  run('receiptupdate', change('date', '2026-02-02', corrected))
  const posted = rows()[0]
  assert.equal(posted.originalDate, date)
  assert.equal(posted.depositDate, bank.date)
  assert.throws(() => run('receiptupdate', change('reverse', '2026-02-03', posted)), { status: 400 })
  const payload = change('reverse', '2026-02-10', posted)
  run('receiptupdate', payload)
  assert.deepEqual(store.read('entry', id), original)
  assert.equal(balance('i1'), 10000)
  assert.equal(store.history('b0').find((e) => e.action === 'Reversed cash receipt').changes.amount[1], -100)
  restart()
  const [back, base] = rows()
  assert.equal(back.reversalOf, base.id)
  assert.equal(base.reversedBy, back.id)
  assert.equal(back.amount, -base.amount)
  assert.equal(back.depositDate, payload.date)
  assert.equal(back.reversalReason, payload.reason)
  assert.equal(entryLabel(back), 'Receipt reversal')
  assert.equal(entryLabel(base), 'Reversed receipt')
  assert.equal(flatCommission(15.05, 10).estimate + flatCommission(-15.05, 10).estimate, 0)
  const bill = { invoice: invoices[0], entries: rows() }
  assert.equal(agingAt([bill], '2026-02-09').length, 0)
  assert.equal(agingAt([bill], '2026-02-10')[0].balance, 10000)
  for (const line of rows())
    for (const type of ['bank', 'date', 'reverse'])
      assert.throws(() => run('receiptupdate', change(type, '2026-02-11', line)), { status: 409 })
  assert.throws(() => run('entry', received('i1', -5)))
  assert.equal(rows().length, 2)
})

test('batch reversal of a surety-paid receipt rolls back every offset including earlier lines', (t) => {
  const { run, rows, balance, store } = fixture(t)
  run('receipts', receipt(200, received('i1', 100), received('i2', 100)))
  const mark = change('surety', '2026-02-06', rows()[0])
  mark.check = 'sample'
  Object.assign(mark.rows[0], { payee: 'Sample', share: 10 })
  run('receiptupdate', mark)
  const history = store.history()
  assert.throws(() => run('receiptupdate', change('reverse', '2026-02-07', ...rows().reverse())), {
    status: 409,
  })
  assert.equal(balance('i1'), 0)
  assert.equal(balance('i2'), 0)
  assert.deepEqual(store.history(), history)
})

test('adjustment codes and reasons, return and refund checks are specific to each invoice', (t) => {
  const { run, rows, balance } = fixture(t)
  const send = (kind, ...rows) => run('ledgerbatch', { date, kind, rows })
  const a = { invoiceId: 'i1', balance: 10000, amount: 1.05, reason: 'Increase', ledgerCode: '6' }
  const b = { invoiceId: 'i2', balance: 10000, amount: -150, reason: 'Decrease', ledgerCode: '61' }
  for (const patch of [{ reason: '' }, { ledgerCode: '4' }, { ledgerCode: '5' }])
    assert.throws(() => send('Adjustment', a, { ...b, ...patch }))
  assert.equal(rows().length, 0)
  send('Adjustment', a, b)
  assert.equal(rows().find((row) => row.ledgerCode === '61').reference, b.reason)
  const line = { invoiceId: 'i1', balance: 10105, amount: 101.05, check: 'S-1', checkDate: '2026-02-09' }
  assert.throws(() => send('Return premium', { ...line, checkDate: '2026-02-31' }))
  send('Return premium', line)
  send('Refund check', { invoiceId: 'i2', balance: -5000, amount: 50, check: 'S-2', checkDate: '2026-02-12' })
  assert.equal(balance('i1'), 0)
  assert.equal(balance('i2'), 0)
  assert.equal(rows().find((e) => e.ledgerCode === '34').date, '2026-02-09')
  assert.equal(rows().find((e) => e.refund).returnCheck, 'S-2')
  assert.equal(rows().find((e) => e.refund).date, '2026-02-12')
})

test('existing saved roles do not acquire financial authority on upgrade and full admins remain editable', (t) => {
  const { store } = fixture(t)
  const config = readAdmin(store)
  for (const r of config.roles)
    r.permissions = r.permissions.filter((id) => !['billing.bankDates', 'billing.reverse'].includes(id))
  store.db.prepare('INSERT INTO demo_admin(id,body) VALUES(1,?)').run(JSON.stringify(config))
  const next = readAdmin(store)
  for (const id of ['billing.bankDates', 'billing.reverse']) {
    assert.ok(next.roles.find((r) => r.id === 'admin').permissions.includes(id))
    assert.ok(!next.roles.find((r) => r.id === 'accounting').permissions.includes(id))
  }
})
