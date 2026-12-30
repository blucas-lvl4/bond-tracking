import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { perform } from '../server/actions.mjs'
import { Store } from '../server/store.mjs'
import {
  previousUploads,
  receiptFileName,
  rejectionReport,
  previewReceipts,
  readReceipts,
} from '../src/receiptCsv.ts'

const posting = {
  id: 41,
  at: '2026-11-22T23:05:02.000Z',
  actor: 'Sample editor',
  source: 'server',
  entity: 'entry',
  action: 'Posted Bulk CR',
  changes: {
    settlement: [null, '2026-11-21'],
    totalCents: [null, 1020],
    posted: [null, 1],
    rejected: [null, [{ row: 3, code: 'invoice' }]],
  },
}

function change(entityId, flag) {
  return {
    source: 'server',
    entity: 'bulkArchive',
    entityId: String(entityId),
    action: flag ? 'Archived Bulk CR' : 'Restored Bulk CR',
    changes: { archived: [!flag, flag] },
  }
}

test('CSV display names keep only the filename, remove hidden controls and fit the server limit', () => {
  assert.equal(receiptFileName('C:\\Users\\sample\\demo.csv'), 'demo.csv')
  assert.equal(receiptFileName('/local/\u202edemo\t.csv'), 'demo.csv')
  assert.equal(receiptFileName(' .csv'), 'receipts.csv')
  assert.equal(receiptFileName('a'.repeat(160) + '.csv'), 'a'.repeat(156) + '.csv')
  assert.equal(receiptFileName('a'.repeat(155) + '🌎.csv'), 'a'.repeat(155) + '.csv')
})

test('history projects the newest archive state per upload, ignoring client activity and preserving pre-upgrade posts', () => {
  const clean = {
    ...posting,
    id: 42,
    changes: {
      ...posting.changes,
      fileName: [null, 'sample.csv'],
      status: [null, 'Completed'],
      rejected: [null, []],
    },
  }
  const history = [
    { ...change(41, true), source: 'client' },
    change(41, false),
    change(42, true),
    change(41, true),
    { ...posting, source: 'client' },
    clean,
    posting,
  ]
  const [newer, older, other] = previousUploads(history)
  assert.equal(other, undefined)
  assert.equal(newer.fileName, 'sample.csv')
  assert.equal(newer.status, 'Completed')
  assert.equal(newer.archived, true)
  assert.equal(older.fileName, '')
  assert.equal(older.status, 'Processed')
  assert.equal(older.archived, false)
  assert.equal(older.total, 1020)
  assert.deepEqual(older.rejected, [{ row: 3, code: 'invoice' }])
})

test('combined history CSV pairs rejected rows with their original batches without including payment inputs', () => {
  const other = {
    ...posting,
    id: 52,
    changes: {
      ...posting.changes,
      fileName: [null, 'sample.csv'],
      rejected: [
        null,
        [
          { row: 3, code: 'reference', reference: 'PRIVATE' },
          { row: 8, code: 'draft' },
        ],
      ],
    },
  }
  const report = rejectionReport(previousUploads([other, posting]))
  assert.equal(report.length, 4)
  assert.deepEqual(report[1], [
    'CR-52',
    'sample.csv',
    other.at,
    '2026-11-21',
    3,
    'A payment reference is required.',
  ])
  assert.equal(report[2][4], 8)
  assert.equal(report[3][0], 'CR-41')
  assert.equal(report[3][4], 3)
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/)
})

test('archive and restore keep receipts, rejected row summaries and original file names intact', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'demo-upload-history-'))
  const staff = { id: 'demo', name: 'Demo editor', role: 'Staff' }
  const bond = { id: 'bond', number: 'B-1', office: 'Los Angeles' }
  const invoice = { id: 'i1', number: 'INV-1', status: 'Posted', amount: 10, bondId: bond.id }
  const store = new Store(dir, () => ({ invoices: [invoice], bonds: [bond] }), randomBytes(32))
  store.preview = true
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const file = new File(['Invoice,Amount,Reference\nINV-1,5.25,TEST\nUNKNOWN,1,PRIVATE'], 'batch.csv')
  const settlement = '2026-11-21'
  const { entries, rejected } = previewReceipts(
    await readReceipts(file),
    [{ bond, invoice, balance: 1000, entries: [] }],
    settlement,
  )
  const bulkCR = { settlement, rejected, fileName: receiptFileName(file.name) }
  const send = (action, input) => perform(store, staff, action, input)
  const [entry] = entries
  assert.throws(() => send('receipts', { entries, bulkCR: { ...bulkCR, fileName: 'folder/batch.csv' } }))
  send('receipts', { entries, bulkCR })
  send('receipts', {
    entries: [{ ...entry, reference: 'SECOND', amount: 2 }],
    bulkCR: { settlement, rejected: [], fileName: 'done.csv' },
  })
  const uploads = () => previousUploads(store.history())
  const [second, first] = uploads()
  const unchanged = store.data(staff).entries
  assert.equal(first.fileName, file.name)
  assert.equal(first.status, 'Processed')
  assert.equal(second.status, 'Completed')
  const ids = [first, second].map((b) => String(b.id))
  const archive = (ids, archived) => send('bulkarchive', { ids, archived })
  assert.throws(() => archive([ids[0], '999999'], true))
  assert.deepEqual(uploads(), [second, first])
  archive(ids, true)
  assert.deepEqual(
    uploads().map((b) => b.archived),
    [true, true],
  )
  assert.throws(() => archive(ids, true), { status: 409 })
  archive(ids, false)
  assert.deepEqual(uploads(), [second, first])
  assert.deepEqual(store.data(staff).entries, unchanged)
  assert.doesNotMatch(JSON.stringify(store.history()), /PRIVATE/)
})
