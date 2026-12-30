import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
  readFileSync,
  readdirSync,
  lstatSync,
  symlinkSync,
  linkSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../server/store.mjs'
import { preview, apply, rollback } from '../server/imports.mjs'
import { pilotScans } from '../server/pilot-scans.mjs'

for (const key of ['BOND_S3_REGION', 'BOND_S3_ENDPOINT', 'BOND_S3_BUCKET']) delete process.env[key]
const user = { id: 'tester', name: 'Synthetic', role: 'Administrator' }
const pdf = (n) => Buffer.from('%PDF-1.7\n% Synthetic data ' + n + '\n%%EOF\n')
const sample = (n = 1) => ({
  legacyId: 'fixture-' + n,
  number: 'EX-' + n,
  caseNumber: 'CASE-' + n,
  office: 'LA',
  status: 'O',
  files: ['/Scans/ex-' + n + '.PDF'],
})
function fixture(t, rows = [sample()], source = 'qa') {
  const folder = mkdtempSync(join(tmpdir(), 'synthetic-scan-'))
  const root = join(folder, 'source'),
    dir = join(folder, 'staging')
  mkdirSync(join(root, 'Scans'), { recursive: true })
  const store = new Store(dir, null, randomBytes(32))
  store.staging = true
  t.after(() => {
    store.db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const batch = { rows, source, label: 'Test batch' }
  const { token } = preview(store, user, batch)
  const { batchId } = apply(store, user, { ...batch, token })
  const path = (n) => join(root, 'Scans', 'ex-' + n + '.PDF')
  const save = (n, bytes = pdf(n)) => writeFileSync(path(n), bytes)
  return { store, batchId, dir, root, path, save, run: (options) => pilotScans(store, batchId, options) }
}

test('pilot verification requires staging, active QA batch and a root for writes', async (t) => {
  const { store, batchId, run } = fixture(t)
  store.staging = false
  await assert.rejects(run(), /Staging only/)
  store.staging = true
  await assert.rejects(run({ apply: true }), /--root/)
  await assert.rejects(fixture(t, [sample()], 'manual').run(), /active QA/)
  await run()
  rollback(store, user, { batchId })
  await assert.rejects(run(), /active QA/)
})

test('52 exact references copy through the encrypted vault, preserve sources and verify on replay', async (t) => {
  const rows = Array.from({ length: 52 }, (_, i) => sample(i + 1))
  rows[0].caseNumber = ''
  const { store, root, dir, path, save, run } = fixture(t, rows)
  for (let i = 1; i <= 52; i++) save(i)
  const before = rows.map((_, i) => lstatSync(path(i + 1)).mtimeMs)
  writeFileSync(join(root, 'Scans', 'not-linked.pdf'), pdf(0))
  const links = await run()
  assert.equal(links.linked, 52)
  assert.equal(links.sourceChecked, 0)
  assert.equal(links.pending, 52)
  const dry = await run({ root })
  assert.equal(dry.ready, 52)
  assert.equal(dry.sourceChecked, 52)
  assert.equal(store.data(user).documents.length, 0)
  const result = await run({ root, apply: true })
  assert.equal(result.uploaded, 52)
  assert.equal(result.verified, 52)
  assert.equal(result.pending, 0)
  assert.doesNotMatch(JSON.stringify(result), /fixture|EX-|Scans|PDF|\.pdf|Synthetic/)
  const { documents, bonds } = store.data(user)
  assert.equal(documents.length, 52)
  for (const d of documents) {
    const { number, legacy } = bonds.find((b) => b.id === d.bondId)
    const n = Number(number.slice(3))
    assert.equal(d.name, 'ex-' + n + '.PDF')
    assert.deepEqual(await store.vault.get(d), pdf(n))
    assert.deepEqual(readFileSync(path(n)), pdf(n))
    assert.equal(lstatSync(path(n)).mtimeMs, before[n - 1])
    assert.ok(
      store
        .history(d.bondId)
        .some(
          (e) => e.action === 'Verified pilot scan' && e.target === legacy.files[0] && e.entityId === d.id,
        ),
    )
  }
  assert.equal(readdirSync(join(root, 'Scans')).length, 53)
  const objects = join(dir, 'objects')
  const blobs = readdirSync(objects, { recursive: true }).filter((n) => n.endsWith('.bsv'))
  assert.equal(blobs.length, 52)
  for (const file of blobs) {
    const bytes = readFileSync(join(objects, file))
    assert.equal(bytes.subarray(0, 4).toString(), 'BSV1')
    assert.ok(!bytes.includes('Synthetic data'))
  }
  const replay = await run({ root, apply: true })
  assert.equal(replay.uploaded, 0)
  assert.equal(replay.verified, 52)
  assert.equal((await run()).verified, 52)
  assert.equal(store.data(user).documents.length, 52)
})

test('unsafe paths, inconsistent identity, duplicate paths and conflicting folders stay out', async (t) => {
  const rows = [
    'Scans/ex-1.pdf',
    '//Scans/ex-2.pdf',
    '/../ex-3.pdf',
    '/Scans/wrong.pdf',
    '/Scans/ex-5.png',
    '/EX-1/ex-6.pdf',
    '/Scans/ex-7.PDF',
    '/Scans/ex-8.PDF',
    '/Scans/ex-9.PDF',
  ].map((ref, i) => ({ ...sample(i + 1), files: [ref] }))
  rows[6].files.push('/scans/EX-7.pdf')
  rows[6].files.push('/other/EX-7.pdf')
  const { store, root, save, run } = fixture(t, rows)
  save(7)
  save(8)
  save(9)
  for (const b of store.data(user).bonds) {
    if (b.number === 'EX-8') b.caseNumber = 'WRONG'
    if (b.number === 'EX-9') b.legacy.legacyId = ''
    store.db.prepare("UPDATE records SET body=? WHERE kind='bond' AND id=?").run(JSON.stringify(b), b.id)
  }
  const report = await run({ root, apply: true })
  assert.equal(report.invalid, 8)
  assert.equal(report.conflicts, 3)
  assert.equal(report.linked, 0)
  assert.equal(report.uploaded, 0)
})

test('only exact safe content is eligible, holding missing, unsafe or identical scans across bonds', async (t) => {
  const { store, root, path, save, run } = fixture(
    t,
    Array.from({ length: 10 }, (_, i) => sample(i + 1)),
  )
  save(1)
  save(2, Buffer.from('<html>login</html>'))
  save(3, Buffer.from('%PDF-1.4\ntruncated'))
  save(4, Buffer.alloc(0))
  save(5, pdf(6))
  save(6)
  symlinkSync(path(1), path(7))
  save(8)
  linkSync(path(8), path(9))
  const result = await run({ root, apply: true })
  assert.equal(result.uploaded, 1)
  assert.equal(result.verified, 1)
  assert.equal(result.conflicts, 2)
  assert.equal(result.invalid, 6)
  assert.equal(result.missing, 1)
  assert.equal(result.pending, 9)
  assert.equal(store.data(user).documents[0].name, 'ex-1.PDF')
})

test('a changed PDF or failed decryption never causes a second upload', async (t) => {
  const { store, root, save, run } = fixture(t)
  save(1)
  await run({ root, apply: true })
  save(1, pdf(2))
  const changed = await run({ root, apply: true })
  assert.equal(changed.conflicts, 1)
  assert.equal(changed.verified, 0)
  save(1)
  store.vault.get = async () => {
    throw new Error('sensitive details')
  }
  const report = await run({ root, apply: true })
  assert.equal(report.failed, 1)
  assert.equal(report.uploaded, 0)
  assert.doesNotMatch(JSON.stringify(report), /sensitive/)
  assert.equal(store.data(user).documents.length, 1)
})
