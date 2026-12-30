import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { spawnSync } from 'node:child_process'
import { stagingStore } from '../server/staging.mjs'
import { deposit, review } from '../server/intake.mjs'
import { acceptReceipts, archiveStatus, initArchive, loadArchive } from '../server/archive.mjs'
import { reconcileArchive } from '../tools/reconcile-archive.mjs'

for (const k of Object.keys(process.env)) if (k.startsWith('BOND_')) delete process.env[k]
const label = 'Synthetic archive'
const make = (i) => ({
  ordinal: i,
  legacyId: 'LEGACY-' + i,
  number: '000' + i,
  caseNumber: '',
  fields: [
    { label: 'Office', value: 'LA' },
    { label: 'Detail', value: '  private-fixture  ' },
  ],
  notes: [
    ['Date', 'Body'],
    ['Unknown', 'source\ntext'],
  ],
  ledger: [['Amount'], ['1.00']],
  invoices: [],
  files: ['/Synthetic/' + i + '.pdf'],
  gaps: [],
  extra: { other: [41, null, 'test'] },
})

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'archive-fixture-'))
  process.env.BOND_KEY_FILE = join(root, 'synthetic.key')
  const dir = join(root, 'db')
  const store = stagingStore(dir)
  t.after(() => {
    if (store.db.open) store.db.close()
    delete process.env.BOND_KEY_FILE
    rmSync(root, { recursive: true, force: true })
  })
  const invoke = (args, input = '', enabled = true) => {
    const res = spawnSync(process.execPath, ['server/archive.mjs', ...args], {
      env: { BOND_STAGING: enabled ? '1' : '0', DATA_DIR: dir, BOND_KEY_FILE: process.env.BOND_KEY_FILE },
      input,
      encoding: 'utf8',
      timeout: 15000,
    })
    assert.doesNotMatch(res.stdout + res.stderr, /private-fixture|Synthetic archive|LEGACY-|\.pdf/)
    return { code: res.status, value: res.stdout ? JSON.parse(res.stdout) : null }
  }
  return { store, dir, invoke }
}

test('archive reconciliation separates shared paths, repeat links and true pilot overlap', (t) => {
  const { store } = fixture(t)
  const { archiveId } = initArchive(store, label, 4)
  const actor = { id: 'test', name: 'Synthetic' }
  const save = (id, legacyId, files) =>
    store.save(
      actor,
      'bond',
      null,
      { id, number: id, legacy: { source: 'qa', legacyId, files } },
      'Imported bond',
      'Synthetic',
    )
  save('0001', 'legacy-1', ['/same.pdf', '/shared.pdf'])
  save('0003', 'LEGACY-9', ['/other.PDF', '/different/1.pdf'])
  const first = { ...make(1), files: ['/same.pdf', '/same.pdf', '/shared.pdf', '/note.txt'] }
  loadArchive(store, archiveId, [
    first,
    { ...make(2), files: ['/shared.pdf', '/other.PDF', '/one/1.pdf'] },
    { ...make(3), files: [], gaps: ['Missing notes'] },
    { ...first, files: ['/conflict.pdf'] },
  ])
  const report = reconcileArchive(store, archiveId)
  assert.deepEqual(report, {
    archived: 3,
    pilot: 2,
    pilotIds: 2,
    overlap: 1,
    numberDifferences: 0,
    referencesTotal: 7,
    otherReferences: 1,
    uniquePdfLinks: 5,
    distinctPdfPaths: 4,
    sharedPdfPaths: 2,
    linksNeedingReview: 3,
    unsharedPilotLinks: 1,
    distinctSourceIds: 4,
    repeatedPdfLinks: 1,
    heldVersions: 1,
    recordsWithGaps: 1,
  })
  assert.equal(store.db.prepare("SELECT count(*) n FROM active_records WHERE kind='document'").get().n, 0)
  assert.equal(
    store.db.prepare("SELECT count(*) n FROM audit WHERE action='Compared archive with pilot'").get().n,
    1,
  )
  assert.throws(() => reconcileArchive(store, 'unknown'), /Unknown archive/)
  save('0004', 'LEGACY-1', [])
  assert.throws(() => reconcileArchive(store, archiveId), /pilot IDs/)
  store.staging = false
  assert.throws(() => reconcileArchive(store, archiveId), /staging/)
})

async function queue(store, rows) {
  const req = Readable.from([Buffer.from(new URLSearchParams({ rows: JSON.stringify(rows) }).toString())])
  req.method = 'POST'
  req.headers = {
    host: 'bond-staging.localhost:4291',
    origin: 'http://bond-staging.localhost:4291',
    'sec-fetch-site': 'same-origin',
    'content-type': 'application/x-www-form-urlencoded',
  }
  let html
  await deposit(store, req, {
    writeHead(status) {
      assert.equal(status, 200)
    },
    end(s) {
      html = s
    },
  })
  return html.match(/Receipt ([0-9a-f-]{36})/)[1]
}

test('archive requires active staging and does not add source captures to operational records', (t) => {
  const { store, dir } = fixture(t)
  assert.deepEqual(archiveStatus(store), [])
  store.staging = false
  assert.throws(() => initArchive(store, label, 2), /staging/)
  store.staging = true
  store.demo = true
  assert.throws(() => archiveStatus(store), /staging/)
  assert.throws(() => loadArchive(store, 'x', []), /staging/)
  assert.throws(() => acceptReceipts(store, 'x', []), /staging/)
  store.demo = false
  const actor = { id: 'fixture', name: 'Synthetic' }
  store.save(
    actor,
    'bond',
    null,
    { id: 'old', number: '0001', legacy: { legacyId: 'LEGACY-1' } },
    'Imported bond',
    'Fixture',
  )
  const before = store.data(actor)
  const { archiveId: id } = initArchive(store, label, 3)
  const row = { ...make(3), gaps: ['Notes pending', 'History incomplete'] }
  row.fields[1].value += 'z'.repeat(30000)
  const result = loadArchive(store, id, [row])
  assert.equal(result.nextOrdinal, 1)
  assert.equal(result.captured, 1)
  assert.equal(result.gaps, 1)
  assert.equal(loadArchive(store, id, [make(1)]).nextOrdinal, 2)
  const all = loadArchive(store, id, [make(2)])
  assert.equal(all.nextOrdinal, null)
  assert.equal(all.remaining, 0)
  assert.equal(all.notes, 6)
  assert.equal(all.ledger, 6)
  assert.equal(all.files, 3)
  assert.equal(all.invoices, 0)
  assert.equal(all.held, 0)
  assert.deepEqual(store.data(actor), before)
  const actual = store.db.prepare('SELECT payload,digest FROM archive_snapshots WHERE ordinal=3').get()
  assert.deepEqual(JSON.parse(actual.payload), row)
  assert.match(actual.digest, /^[a-f0-9]{64}$/)
  assert.throws(
    () => store.db.exec("UPDATE archive_snapshots SET legacyId='test' WHERE ordinal=3"),
    /append-only/,
  )
  assert.throws(() => store.db.exec('DELETE FROM archive_snapshots'), /append-only/)
  assert.doesNotMatch(JSON.stringify(store.history()), /private-fixture/)
  store.db.close()
  const reopened = stagingStore(dir)
  try {
    assert.equal(archiveStatus(reopened)[0].captured, 3)
    for (const name of readdirSync(dir).filter((n) => n.startsWith('bonds.sqlite')))
      assert.ok(!readFileSync(join(dir, name)).includes('private-fixture'))
  } finally {
    reopened.db.close()
  }
})

test('replays ignore key order, preserve array order and retain distinct conflicting versions once', (t) => {
  const { store } = fixture(t)
  const { archiveId: id } = initArchive(store, label, 3)
  const row = make(1)
  const reordered = Object.fromEntries(Object.entries(row).reverse())
  const first = loadArchive(store, id, [row, reordered])
  assert.equal(first.added, 1)
  assert.equal(first.replayed, 1)
  const variants = [
    { ...row, ordinal: 2 },
    { ...make(2), ordinal: 1 },
    { ...row, fields: [...row.fields].reverse() },
    { ...row, legacyId: row.legacyId.toLowerCase() },
    { ...row, extra: { changed: true } },
  ]
  const held = loadArchive(store, id, variants)
  assert.equal(held.held, 5)
  assert.equal(held.conflicts, 5)
  assert.equal(held.captured, 1)
  assert.equal(held.nextOrdinal, 2)
  const repeated = loadArchive(store, id, variants)
  assert.equal(repeated.replayed, 5)
  assert.equal(repeated.held, 5)
  assert.equal(repeated.conflicts, 5)
  assert.deepEqual(
    store.db
      .prepare('SELECT payload FROM archive_snapshots ORDER BY rowid')
      .all()
      .map((r) => JSON.parse(r.payload)),
    [row, ...variants],
  )
  assert.equal(loadArchive(store, id, [make(2)]).added, 1)
  const second = initArchive(store, 'Independent', 2)
  assert.equal(loadArchive(store, second.archiveId, [row]).added, 1)
  assert.deepEqual(
    archiveStatus(store).map((a) => a.captured),
    [1, 2],
  )
})

test('invalid or excessive batches and credential fields reject atomically before persisting any row', (t) => {
  const { store } = fixture(t)
  for (const size of [0, -1, 1.4, Number.POSITIVE_INFINITY])
    assert.throws(() => initArchive(store, label, size))
  const { archiveId: id } = initArchive(store, label, 501)
  for (const bad of [
    { ordinal: 0 },
    { ordinal: 502 },
    { ordinal: 1.2 },
    { legacyId: ' ' },
    { number: 1 },
    { caseNumber: null },
    { notes: [['test', 7]] },
    { ledger: [], invoices: ['one'] },
    { fields: [{ value: 'no label' }] },
    { fields: [{ label: 'Token', value: 'x' }] },
    { extra: { headers: ['Office', 'Access Token'] } },
    { files: [''] },
    { files: ['https://example.test/test.pdf'] },
    { gaps: null },
    { extra: { deep: { 'API Key': 'synthetic' } } },
    { notes: [['Password'], ['value']] },
    { notes: [['Message'], ['Authorization: Bearer fixture']] },
    { extra: { private_key: 'x' } },
    { extra: 'x'.repeat(8 * 1024 * 1024) },
  ])
    assert.throws(() => loadArchive(store, id, [make(1), { ...make(2), ...bad }]))
  assert.throws(() =>
    loadArchive(
      store,
      id,
      Array.from({ length: 501 }, (_, i) => make(i + 1)),
    ),
  )
  assert.equal(archiveStatus(store)[0].captured, 0)
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM archive_snapshots').get().n, 0)
})

test('only fresh receipts are consumed, in the same transaction as their archive and audit', async (t) => {
  const { store } = fixture(t)
  review(store, 'open')
  const { archiveId: id } = initArchive(store, label, 2)
  const a = await queue(store, [make(1)])
  const b = await queue(store, [make(2)])
  const c = await queue(store, [{ ...make(1), fields: {} }])
  const left = () => store.db.prepare("SELECT count(*) AS n FROM intake WHERE id!='open'").get().n
  assert.throws(() => acceptReceipts(store, id, [a, a]))
  assert.throws(() => acceptReceipts(store, id, [a, c]))
  store.db.prepare('UPDATE intake SET expires=? WHERE id=?').run(Date.now() - 1, c)
  assert.throws(() => acceptReceipts(store, id, [a, c]), /expired/)
  assert.equal(left(), 3)
  assert.equal(archiveStatus(store)[0].captured, 0)
  store.db.exec(
    "CREATE TRIGGER abort_receipt BEFORE DELETE ON intake BEGIN SELECT RAISE(ABORT,'blocked'); END;",
  )
  assert.throws(() => acceptReceipts(store, id, [a, b]), /blocked/)
  store.db.exec('DROP TRIGGER abort_receipt')
  assert.equal(archiveStatus(store)[0].captured, 0)
  assert.equal(left(), 3)
  const result = acceptReceipts(store, id, [a, b])
  assert.equal(result.added, 2)
  assert.equal(result.held, 0)
  assert.equal(left(), 1)
  assert.throws(() => acceptReceipts(store, id, [a]), /expired/)
  const d = await queue(store, [{ ...make(1), caseNumber: 'CHANGE' }])
  assert.equal(acceptReceipts(store, id, [d]).conflicts, 1)
  assert.equal(left(), 1)
  const logs = store.history().filter((l) => l.action === 'Archived local intake')
  assert.equal(logs.length, 2)
  assert.equal(logs[1].changes.rows[1], 2)
  assert.equal(logs[0].changes.conflicts[1], 1)
  review(store, 'close')
})

test('CLI handles a 500-row export, receipt, replay, malformed input and conflict with count-only output', async (t) => {
  const { store, invoke } = fixture(t)
  assert.equal(invoke(['init', label, '501'], '', false).code, 1)
  const { archiveId: id } = invoke(['init', label, '501']).value
  const data = JSON.stringify(Array.from({ length: 500 }, (_, i) => make(i + 1)))
  assert.equal(invoke(['load', id], data).value.added, 500)
  assert.equal(invoke(['load', id], data).value.replayed, 500)
  assert.equal(invoke(['load', id], 'private-fixture {bad json').code, 1)
  assert.equal(invoke(['status', id]).value.nextOrdinal, 501)
  review(store, 'open')
  const receipt = await queue(store, [make(501)])
  assert.equal(invoke(['accept', id, receipt]).value.added, 1)
  const held = invoke(['load', id], JSON.stringify([{ ...make(1), number: 'CHANGE' }]))
  assert.equal(held.code, 2)
  assert.equal(held.value.held, 1)
  const [summary] = invoke(['status']).value
  assert.equal(summary.captured, 501)
  assert.equal(summary.nextOrdinal, null)
  assert.equal(summary.remaining, 0)
  assert.ok(!('label' in summary))
})
