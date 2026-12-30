import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
  readFileSync,
  readdirSync,
  lstatSync,
  symlinkSync,
  linkSync,
  truncateSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../server/store.mjs'
import { preview, apply, rollback } from '../server/imports.mjs'
import { pilotScans } from '../server/pilot-scans.mjs'
import { perform, uploadBrowserScan } from '../server/actions.mjs'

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

function browserFixture(t, count = 3, reconcile = true) {
  const rows = Array.from({ length: count }, (_, i) => sample(i + 1))
  rows[0].caseNumber = ''
  const f = fixture(t, rows)
  const { store, batchId } = f
  const root = join(f.root, 'browser')
  mkdirSync(root)
  const bonds = store.data(user).bonds
  const confirm = (bond, overrides = {}) =>
    store.audit(
      { id: 'system:pilot-scans', name: 'Synthetic matcher' },
      'Confirmed QA scan reference',
      bond.legacy.files[0],
      {
        entity: 'import',
        entityId: batchId,
        bondId: bond.id,
        ...overrides,
      },
    )
  const path = (bond) => {
    const tuple = JSON.stringify([batchId, bond.id, bond.legacy.files[0]])
    return join(root, createHash('sha256').update(tuple).digest('hex').slice(0, 24) + '.pdf')
  }
  for (const bond of bonds) {
    if (reconcile) confirm(bond)
    writeFileSync(path(bond), pdf(bond.number))
  }
  return {
    ...f,
    bonds,
    confirm,
    root,
    path,
    browser: (options) => f.run({ root, browser: true, ...options }),
  }
}

test('browser scans require the entire batch to be reconciled before reading even one PDF', async (t) => {
  const { store, run, root, browser, bonds, confirm } = browserFixture(t, 2, false)
  await assert.rejects(run({ browser: true }), /--root/)
  await assert.rejects(browser({ readPdf: async () => pdf(0) }), /--root/)
  await assert.rejects(browser({ sample: true }), /sample/)
  await assert.rejects(fixture(t, [sample()], 'manual').run({ root, browser: true }), /active QA/)
  confirm(bonds[0])
  confirm(bonds[1], { source: 'client' })
  confirm(bonds[1], { entityId: 'other-batch' })
  confirm(bonds[1], { bondId: bonds[0].id })
  await assert.rejects(browser({ apply: true }), /Unconfirmed/)
  confirm(bonds[1])
  const update = store.db.prepare("UPDATE records SET body=? WHERE kind='bond' AND id=?")
  const bond = bonds.find((b) => b.caseNumber)
  for (const field of ['number', 'caseNumber']) {
    update.run(JSON.stringify({ ...bond, [field]: bond[field].toLowerCase() }), bond.id)
    await assert.rejects(browser({ apply: true }), /Unconfirmed/)
  }
  assert.equal(store.history().filter((e) => e.action.startsWith('Read QA scan')).length, 0)
  assert.equal(store.data(user).documents.length, 0)
})

test('browser downloads use opaque filenames, preserve bond mappings and verify all 52 on replay', async (t) => {
  const { store, browser, path, bonds } = browserFixture(t, 52)
  const dry = await browser()
  assert.equal(dry.ready, 52)
  assert.equal(dry.sourceChecked, 52)
  assert.equal(store.data(user).documents.length, 0)
  const result = await browser({ apply: true })
  assert.equal(result.uploaded, 52)
  assert.equal(result.verified, 52)
  assert.equal(result.pending, 0)
  assert.doesNotMatch(JSON.stringify(result), /Scans|EX-|\.pdf|[a-f0-9]{24}/)
  const docs = store.data(user).documents
  assert.equal(docs.length, 52)
  for (const bond of bonds) {
    const doc = docs.find((d) => d.bondId === bond.id)
    assert.equal(doc.name, bond.legacy.files[0].split('/').at(-1))
    assert.deepEqual(await store.vault.get(doc), pdf(bond.number))
    assert.deepEqual(readFileSync(path(bond)), pdf(bond.number))
    const events = store.history(bond.id)
    assert.equal(
      events.filter(
        (e) => e.action === 'Read QA scan from browser download' && e.target === bond.legacy.files[0],
      ).length,
      2,
    )
    assert.equal(events.filter((e) => e.action.includes('from API')).length, 0)
  }
  const replay = await browser({ apply: true })
  assert.equal(replay.uploaded, 0)
  assert.equal(replay.verified, 52)
})

test('browser imports hold the whole batch for missing, extra, malformed or conflicting downloads', async (t) => {
  const { browser, root, store, path, bonds } = browserFixture(t)
  const last = path(bonds.at(-1))
  const held = async (field, amount, action) => {
    const report = await browser({ apply: true })
    assert.equal(report[field], amount)
    assert.equal(report.uploaded, 0)
    assert.equal(store.data(user).documents.length, 0)
    assert.ok(store.history().some((e) => e.action === action))
  }
  const extra = join(root, 'unexpected.crdownload')
  writeFileSync(extra, pdf(0))
  await held('invalid', 1, 'Unexpected browser scan directory entries')
  rmSync(extra)
  writeFileSync(last, pdf(bonds[0].number))
  await held('conflicts', 2, 'Held conflicting browser scan')
  writeFileSync(last, Buffer.from('Not a PDF'))
  await held('invalid', 1, 'Rejected browser scan')
  rmSync(last)
  await held('missing', 1, 'Browser scan missing')
  symlinkSync(path(bonds[0]), last)
  await held('invalid', 1, 'Rejected browser scan')
  rmSync(last)
  writeFileSync(last.replace(/\.pdf$/, '.PDF'), pdf(bonds.at(-1).number))
  await held('missing', 1, 'Browser scan missing')
})

test('browser retries verify stored files before uploading any missing attachments', async (t) => {
  const { browser, store, bonds, run, save, root } = browserFixture(t)
  const last = bonds.at(-1)
  save(last.number.slice(3), pdf(last.number))
  const previous = await run({ root: join(root, '..'), apply: true })
  assert.equal(previous.uploaded, 1)
  store.vault.get = async () => {
    throw new Error('unreadable')
  }
  const result = await browser({ apply: true })
  assert.equal(result.failed, 1)
  assert.equal(result.uploaded, 0)
  assert.equal(store.data(user).documents.length, 1)
  assert.ok(store.history(last.id).some((e) => e.action === 'Browser scan verification failed'))
})

test('only offline browser scans may exceed 32 MiB and large vault files verify without their sources', async (t) => {
  const { browser, store, run, root, save, path, bonds } = browserFixture(t, 1)
  const [bond] = bonds
  const bytes = Buffer.alloc(32 * 1024 * 1024 + 1, 32)
  bytes.write('%PDF-1.7\n% Synthetic large scan\n')
  bytes.write('%%EOF\n', bytes.length - 6)
  save(1, bytes)
  const local = await run({ root: join(root, '..'), apply: true })
  assert.equal(local.invalid, 1)
  await assert.rejects(run({ readPdf: async () => bytes, apply: true }), /Invalid PDF/)
  await assert.rejects(
    perform(store, user, 'document', {
      bondId: bond.id,
      name: 'test.pdf',
      base64: bytes.toString('base64'),
      browser: true,
    }),
    /32 MiB/,
  )
  assert.equal(store.data(user).documents.length, 0)
  writeFileSync(path(bond), bytes)
  assert.equal((await browser()).ready, 1)
  const applied = await browser({ apply: true })
  assert.equal(applied.uploaded, 1)
  assert.equal(applied.verified, 1)
  const [doc] = store.data(user).documents
  assert.equal(doc.size, bytes.length)
  assert.equal(doc.sha256, createHash('sha256').update(bytes).digest('hex'))
  assert.ok((await store.vault.get(doc)).equals(bytes))
  rmSync(path(bond))
  const checked = await run()
  assert.equal(checked.verified, 1)
  assert.equal(checked.pending, 0)
})

test('an oversized sparse browser PDF holds all new attachments', async (t) => {
  const { browser, store, path, bonds } = browserFixture(t, 2)
  const file = path(bonds.at(-1))
  truncateSync(file, 128 * 1024 * 1024 - 6)
  appendFileSync(file, '\n%%EOF\n')
  assert.equal(lstatSync(file).size, 128 * 1024 * 1024 + 1)
  const result = await browser({ apply: true })
  assert.equal(result.invalid, 1)
  assert.equal(result.uploaded, 0)
  assert.equal(store.data(user).documents.length, 0)
})

test('the in-process scan writer enforces staging, permissions, target and PDF validation', async (t) => {
  const { store, bonds } = browserFixture(t, 1)
  const operator = { ...user, id: 'system:pilot-scans' }
  const target = { bondId: bonds[0].id, name: 'scan.pdf' }
  const write = (actor, input = target, content = pdf(1)) => uploadBrowserScan(store, actor, input, content)
  await assert.rejects(write(user), /Staging pilot/)
  await assert.rejects(write({ ...operator, role: 'Viewer' }), /read-only/)
  store.staging = false
  await assert.rejects(write(operator), /Staging pilot/)
  store.staging = true
  await assert.rejects(write(operator, { ...target, id: 'existing' }), /Upload a new document/)
  await assert.rejects(write(operator, { ...target, name: '../scan.pdf' }), /Invalid file name/)
  await assert.rejects(write(operator, { ...target, name: 'bad.txt' }), /PDF/)
  await assert.rejects(write(operator, target, Buffer.from('invalid')), /PDF/)
  await assert.rejects(write(operator, target, pdf(1).toString('base64')), /PDF/)
  assert.throws(() => perform(store, user, 'uploadBrowserScan', target), /Unknown action/)
  assert.equal(store.data(user).documents.length, 0)
})
