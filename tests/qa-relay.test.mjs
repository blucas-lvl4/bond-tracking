import test from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync, chmodSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../server/store.mjs'
import { preview, apply } from '../server/imports.mjs'
import { scanStream } from '../server/scan-stream.mjs'
import { relay, readAccess } from '../tools/import-qa-scans.mjs'
import { qaSource } from '../tools/qa-source.mjs'

for (const k of ['BOND_S3_REGION', 'BOND_S3_BUCKET', 'BOND_S3_ENDPOINT']) delete process.env[k]
const operator = { id: 'system:pilot-scans', name: 'Synthetic operator', role: 'Administrator' }
const origin = 'https://qa-api.example.test'
const token = 'fixture-only'
const bytes = (n) => Buffer.from('%PDF-1.7\nSynthetic PDF fixture ' + n + '\n%%EOF\n')

function demo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-relay-fixtures-'))
  const store = new Store(dir, null, randomBytes(32))
  store.staging = true
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const rows = Array.from({ length: 52 }, (_, i) => {
    const number = 'TEST-' + i
    return {
      legacyId: 'case-' + i,
      number,
      caseNumber: i ? 'CASE-' + i : '',
      office: 'LA',
      status: 'O',
      files: ['/Test documents/' + number + '.pdf'],
    }
  })
  const payload = { label: 'Fixture', source: 'qa', rows }
  const { batchId } = apply(store, operator, { ...payload, token: preview(store, operator, payload).token })
  for (const b of store.data(operator).bonds)
    store.audit(operator, 'Confirmed QA scan reference', b.legacy.files[0], {
      entity: 'import',
      entityId: batchId,
      bondId: b.id,
    })
  async function run(options = {}, failureAt = 0) {
    const input = new PassThrough(),
      output = new PassThrough()
    let calls = 0
    const source = qaSource({
      origin,
      token,
      request: async (url) => {
        calls++
        if (calls === failureAt) return new Response(null, { status: 401 })
        const num = url.searchParams.get('bondNumber')
        if (num)
          return Response.json({ files: [{ path: '/Test documents/' + num + '.pdf', bondNumber: num }] })
        const path = url.searchParams.get('path')
        if (path)
          return Response.json({
            link: 'https://files.dropboxusercontent.com/' + path.split('/').at(-1),
            metadata: { path_display: path },
          })
        return new Response(bytes(url.pathname.slice(1, -4)), {
          headers: { 'content-type': 'application/pdf' },
        })
      },
    })
    const job = scanStream(store, batchId, { input, output, ...options }).finally(() => output.end())
    const [ok, report] = await Promise.all([
      job,
      relay({ fromStaging: output, toStaging: input, source, sample: options.sample }),
    ])
    assert.ok(ok)
    assert.doesNotMatch(JSON.stringify(report), /Test documents|TEST-|fixture-only|dropboxusercontent/)
    return { report, calls }
  }
  return { store, run, dir }
}

test('API relay checks one sample, then attaches and reads back all 52 synthetic scans on the right bonds', async (t) => {
  const { store, run } = demo(t)
  const sample = await run({ sample: true })
  assert.equal(sample.calls, 3)
  assert.equal(sample.report.ready, 1)
  assert.equal(store.data(operator).documents.length, 0)
  const reads = () => store.history().filter((e) => e.action === 'Read QA scan from API')
  assert.equal(reads().length, 1)
  const result = await run({ apply: true })
  assert.equal(result.calls, 52 * 3)
  assert.equal(result.report.uploaded, 52)
  assert.equal(result.report.verified, 52)
  assert.equal(result.report.pending, 0)
  assert.equal(reads().length, 53)
  assert.equal(new Set(reads().map((e) => e.bondId)).size, 52)
  for (const doc of store.data(operator).documents) {
    const bond = store.read('bond', doc.bondId)
    assert.equal(doc.name, bond.number + '.pdf')
    assert.deepEqual(await store.vault.get(doc), bytes(bond.number))
  }
  const repeat = await run({ apply: true })
  assert.equal(repeat.report.verified, 52)
  assert.equal(repeat.report.uploaded, 0)
  assert.equal(store.data(operator).documents.length, 52)
})

test('mid-batch access denial stops before any encrypted attachment is committed', async (t) => {
  const { store, run } = demo(t)
  await assert.rejects(run({ apply: true }, 8), /^Error: denied$/)
  assert.equal(store.data(operator).documents.length, 0)
  assert.equal(store.history().filter((e) => e.action === 'QA scan read failed').length, 1)
})

test('credential reader accepts a protected local file only, without printing credentials', async (t) => {
  const { dir } = demo(t)
  const path = join(dir, 'access.json')
  writeFileSync(path, JSON.stringify({ origin, token }), { mode: 0o600 })
  assert.equal(typeof (await readAccess(path)), 'function')
  symlinkSync(path, path + '.symlink')
  await assert.rejects(readAccess(path + '.symlink'), /^Error: access$/)
  chmodSync(path, 0o644)
  await assert.rejects(readAccess(path), /^Error: access$/)
})
