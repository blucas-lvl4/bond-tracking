import assert from 'node:assert/strict'
import test from 'node:test'
import {
  defaultScanFilters,
  demoScans,
  scanLabel,
  scanList,
  selectScans,
  uncategorized,
} from '../src/scanFilters.ts'

const legacy = {
  id: 'one',
  bondId: 'bond',
  name: 'receipt.png',
  author: 'Grace Lee',
  at: '2025-11-01T10:00:00.000Z',
  size: 300,
}
const order = {
  ...legacy,
  id: 'two',
  name: 'scan.pdf',
  author: 'Casey Gray',
  at: '2026-04-01T10:00:00.000Z',
  category: 'Court filing',
  caption: 'Superior Court order',
  documentDate: '2026-03-15',
  updatedAt: '2026-04-02T10:00:00.000Z',
}
const invoice = {
  ...order,
  id: 'three',
  name: 'second.pdf',
  category: 'Invoice',
  caption: 'Short pay',
  at: '2026-05-02T10:00:00.000Z',
  documentDate: '2026-03-28',
}
const files = [legacy, order, { ...invoice, id: 'another', bondId: 'different' }, invoice]
const list = (filters = {}, selected = []) =>
  scanList(files, 'bond', { ...defaultScanFilters, ...filters }, selected)

test('saved scan search stays on the current bond and matches metadata, original names and dates', () => {
  assert.deepEqual(list().files, [invoice, order, legacy])
  for (const query of [
    '  scan.PDF   GRAY   ',
    'court order',
    'FILING superior',
    '2026-03-15',
    '03/15/2026',
    '3/15/2026',
    'Mar 15, 2026',
    '2026-04-01',
  ]) {
    assert.deepEqual(list({ query }).visible, [order], query)
  }
  assert.deepEqual(list({ query: 'GRACE' }).visible, [legacy])
  assert.deepEqual(list({ query: 'missing' }).visible, [])
  assert.deepEqual(list({ category: uncategorized }).visible, [legacy])
  assert.deepEqual(list({ category: 'Invoice', query: 'pay' }).visible, [invoice])
  assert.deepEqual(list({ category: 'Invoice', query: 'order' }).visible, [])
  assert.equal(files[0], legacy)
})

test('document-date filters are inclusive and exclude undated files even when uploaded in range', () => {
  assert.deepEqual(list({ from: '2026-03-15', through: '2026-03-28' }).visible, [invoice, order])
  assert.deepEqual(list({ through: '2026-03-15' }).visible, [order])
  assert.deepEqual(list({ from: '2026-03-28' }).visible, [invoice])
  assert.deepEqual(list({ from: '2025-01-01' }).visible, [invoice, order])
  assert.deepEqual(list({ from: '2026-03-16', through: '2026-03-15' }).visible, [])
})

test('selecting visible scans preserves hidden choices, without including another bond in the email', () => {
  const filter = { category: 'Court filing' }
  const previous = ['one', 'another']
  const filtered = list(filter, previous)
  assert.equal(filtered.shown, 0)
  assert.equal(filtered.hidden, 1)
  const next = selectScans(previous, filtered.visible, true)
  assert.deepEqual(next, ['one', 'another', 'two'])
  assert.deepEqual(selectScans(next, filtered.visible, true), next)
  assert.deepEqual(selectScans(next, filtered.visible, false), previous)
  const current = list(filter, next)
  assert.deepEqual(current.selected, [order, legacy])
  assert.equal(current.shown, 1)
  assert.equal(current.hidden, 1)
  assert.equal(list({}, next).hidden, 0)
  assert.equal(list({ query: 'no match' }, next).hidden, 2)
})

test('scan labels contain only trusted document identity, original version and editable fields', () => {
  const forged = {
    id: 'different-id',
    bondId: 'other',
    name: 'overwritten.pdf',
    updatedAt: 'invented',
    size: 0,
    base64: 'injected',
    caption: ' Sample ',
    category: 'Invoice',
    documentDate: '2026-03-02',
  }
  assert.deepEqual(scanLabel(legacy, forged), {
    id: 'one',
    bondId: 'bond',
    updatedAt: '',
    caption: 'Sample',
    category: 'Invoice',
    documentDate: '2026-03-02',
  })
  assert.deepEqual(scanLabel(order, {}), {
    id: 'two',
    bondId: 'bond',
    updatedAt: order.updatedAt,
    caption: '',
    category: '',
    documentDate: '',
  })
})

test('the stored scan workspace supports local demo administrators and preview staff only', () => {
  const data = { demo: true, user: { role: 'Administrator' } }
  assert.equal(demoScans(data, {}), true)
  assert.equal(demoScans({ ...data, user: { role: 'Staff' } }, {}), true)
  assert.equal(demoScans({ ...data, user: { role: 'Viewer' } }, {}), false)
  assert.equal(demoScans({ ...data, demo: false }, {}), false)
  assert.equal(demoScans({ ...data, staging: true }, {}), false)
  assert.equal(demoScans(data, { legacy: {} }), false)
})
