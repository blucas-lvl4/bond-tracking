import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  checkCandidates,
  checkSelection,
  emailReview,
  noticeOptions,
  validDay,
} from '../src/reportActionRules.ts'

test('report email parses separate To and Cc fields and rejects invalid or duplicate addresses', () => {
  assert.deepEqual(emailReview('a@example.com, b@example.com ; c+staff@example.com', ' d@example.org'), {
    primary: ['a@example.com', 'b@example.com', 'c+staff@example.com'],
    copies: ['d@example.org'],
    count: 4,
    error: '',
  })
  assert.match(emailReview('', 'cc@example.com').error, /To/)
  assert.match(emailReview('a@example.com; bad@-example.org', '').error, /To/)
  assert.match(emailReview('a@example.com', 'b..c@example.com').error, /Cc/)
  assert.match(emailReview('a@example.com', 'A@example.com').error, /once/)
  const list = Array.from({ length: 50 }, (_, k) => k + '@example.com').join(',')
  assert.equal(emailReview(list, '').error, '')
  assert.match(emailReview(list, 'more@example.com').error, /50/)
})

test('report date edits must use a real calendar date', () => {
  assert.equal(validDay('2024-02-29'), true)
  for (const d of ['2025-02-29', '2025-11-31', '', '2025-1-1', '01/01/2025']) assert.equal(validDay(d), false)
})

const sample = {
  id: 'bond1',
  number: 'B-100',
  office: 'South',
  caseNumber: 'CASE-123',
  surety: 'Sample Surety',
  suretyPercent: 10,
}
const bonds = [
  sample,
  { ...sample, id: 'bond2', number: 'B-200', caseNumber: 'CASE-456', specialNotice: '2026-12-01' },
  { ...sample, id: 'bond3', number: 'B-300', office: 'North' },
  { ...sample, id: 'bond4', number: 'B-400', legacy: { legacyId: 'import' } },
]
test('special notice search includes missing dates and respects office and sample scope', () => {
  const find = (query, office = 'South') => noticeOptions(bonds, office, query).map((b) => b.id)
  assert.deepEqual(find(''), ['bond1', 'bond2'])
  assert.deepEqual(find('B-1'), ['bond1'])
  assert.deepEqual(find('case-456'), ['bond2'])
  assert.deepEqual(find('North', ''), ['bond3'])
  assert.deepEqual(find('B-400', ''), [])
})

const invoice = { id: 'invoice', status: 'Posted', bondId: 'bond1', number: 'INV-100' }
const receipt = {
  id: 'receipt',
  invoiceId: 'invoice',
  kind: 'Receipt',
  amount: 15.05,
  date: '2026-12-01',
  reference: 'R-1',
}
const data = { bonds, invoices: [invoice], entries: [receipt] }
test('surety shortcut limits selection to eligible, posted, unreversed and unlinked receipts', () => {
  const invoices = [
    invoice,
    { ...invoice, id: 'draft', status: 'Draft' },
    { ...invoice, id: 'other', bondId: 'bond3' },
    { ...invoice, id: 'import', bondId: 'bond4' },
  ]
  const blocked = [
    { amount: 0 },
    { amount: -1 },
    { reversalOf: 'original' },
    { reversedBy: 'reversal' },
    { kind: 'Adjustment' },
    { suretyCheck: 'CHK1' },
    { suretyDate: '2026-12-02' },
    { invoiceId: 'draft' },
    { invoiceId: 'other' },
    { invoiceId: 'import' },
    { checkPercent: 105 },
  ].map((item, index) => ({ ...receipt, id: 'blocked' + index, ...item }))
  const entries = [receipt, ...blocked]
  const eligible = entries.map((e) => e.id)
  const lines = checkCandidates(
    { bonds, invoices, entries: [...entries, { ...receipt, id: 'outside-filter' }] },
    'South',
    eligible,
  )
  assert.deepEqual(
    lines.map((r) => r.id),
    ['receipt'],
  )
  assert.equal(lines[0].gross, 1505)
  assert.equal(lines[0].estimate, 151)
  assert.equal(lines[0].share, 10)
  assert.deepEqual(checkCandidates(data, 'South', []), [])
})

test('check review detects stale lines, changed payees, duplicate selection, and batch limits', () => {
  const lines = checkCandidates(data, 'South', ['receipt'])
  const [line] = lines
  assert.equal(checkSelection(lines, lines, sample.surety), '')
  assert.match(checkSelection(lines, [], sample.surety), /at least one/)
  assert.match(checkSelection(lines, [line, line], sample.surety), /once/)
  assert.match(checkSelection(lines, lines, 'Other'), /one surety/)
  assert.match(checkSelection([], lines, sample.surety), /changed/)
  for (const change of [
    { revision: 'next' },
    { gross: 20 },
    { payee: 'Other' },
    { share: 40 },
    { bank: '2026-12-02' },
    { ref: 'new' },
  ]) {
    assert.match(checkSelection([{ ...line, ...change }], lines, sample.surety), /changed/)
  }
  const batch = Array.from({ length: 500 }, (_, k) => ({ ...line, id: 'id' + k }))
  assert.equal(checkSelection(batch, batch, sample.surety), '')
  assert.match(checkSelection(batch, [...batch, line], sample.surety), /500/)
})
