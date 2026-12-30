import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import { stagingStore } from '../server/staging.mjs'
import { apply, preview, rollback } from '../server/imports.mjs'
import { pilotScans } from '../server/pilot-scans.mjs'
import { scanStream } from '../server/scan-stream.mjs'

for (const name of Object.keys(process.env)) if (name.startsWith('BOND_')) delete process.env[name]

const operator = { id: 'test', name: 'Example', role: 'Administrator' }
const matching = { id: 'system:pilot-scans', name: 'Local scan verification' }
const pdf = (number) => Buffer.from('%PDF-1.6\nSynthetic scan ' + number + '\n%%EOF\n')
const file = ({ number }) => ({ type: 'file', base64: pdf(number).toString('base64') })
const error = (reason) => ({ type: 'error', reason })
const line = (v) => JSON.stringify(v) + '\n'

function fixture(t, count = 2, confirm = true) {
  const dir = mkdtempSync(join(tmpdir(), 'sample-pdf-'))
  process.env.BOND_KEY_FILE = join(dir, 'fixture.key')
  const store = stagingStore(dir)
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
    delete process.env.BOND_KEY_FILE
  })
  const rows = Array.from({ length: count }, (_, i) => ({
    legacyId: 'test-' + i,
    number: 'EX-' + i,
    caseNumber: i ? 'CASE-' + i : '',
    office: 'LA',
    status: 'O',
    files: ['/Scans/EX-' + i + '.pdf'],
  }))
  const payload = { label: 'Synthetic QA', source: 'qa', rows }
  const { token } = preview(store, operator, payload)
  const { batchId } = apply(store, operator, { ...payload, token })
  const bonds = store.data(operator).bonds
  const evidence = (b, overrides = {}) =>
    store.audit(matching, 'Confirmed QA scan reference', b.legacy.files[0], {
      entity: 'import',
      entityId: batchId,
      bondId: b.id,
      ...overrides,
    })
  if (confirm) for (const b of bonds) evidence(b)
  const run = async (options = {}, respond = (req) => file(req)) => {
    const input = new PassThrough()
    const messages = []
    const output = new Writable({
      write(buf, enc, done) {
        const msg = JSON.parse(buf.toString())
        messages.push(msg)
        if (msg.type === 'read') {
          const reply = respond(msg, messages.length)
          if (reply === undefined) input.end()
          else if (typeof reply === 'string') input.end(reply)
          else {
            const [first, ...rest] = line(reply)
            input.write(first)
            setImmediate(() => input.write(rest.join('')))
          }
        }
        done()
      },
    })
    const success = await scanStream(store, batchId, { input, output, ...options })
    input.destroy()
    output.end()
    return { success, messages, last: messages.at(-1) }
  }
  return { dir, batchId, bonds, store, run, evidence }
}

test('the pipe fetches each linked scan once, encrypts and verifies it, and replays without duplicates', async (t) => {
  const { dir, store, run, bonds } = fixture(t, 52)
  const sample = await run({ sample: true })
  assert.equal(sample.messages.length, 2)
  assert.equal(sample.last.report.references, 1)
  assert.equal(sample.last.report.ready, 1)
  const dry = await run()
  assert.equal(dry.last.report.ready, 52)
  assert.equal(store.data(operator).documents.length, 0)
  const result = await run({ apply: true })
  assert.equal(result.success, true)
  assert.equal(result.messages.length, 53)
  assert.equal(result.last.type, 'summary')
  assert.equal(result.last.report.uploaded, 52)
  assert.equal(result.last.report.verified, 52)
  assert.equal(result.last.report.pending, 0)
  for (const [i, b] of bonds.entries())
    assert.deepEqual(result.messages[i], { type: 'read', number: b.number, ref: b.legacy.files[0] })
  assert.doesNotMatch(JSON.stringify(result.last), /Scans|CASE-|EX-|base64|test-/)
  const data = store.data(operator)
  assert.equal(data.documents.length, 52)
  for (const doc of data.documents) {
    const b = bonds.find((b) => b.id === doc.bondId)
    assert.equal(doc.name, b.number + '.pdf')
    assert.deepEqual(await store.vault.get(doc), pdf(b.number))
    assert.ok(store.history(b.id).some((e) => e.action === 'Verified pilot scan' && e.entityId === doc.id))
  }
  const names = readdirSync(dir, { recursive: true })
  assert.equal(names.filter((x) => x.endsWith('.bsv')).length, 52)
  for (const name of names.filter((x) => x.endsWith('.bsv')))
    assert.ok(!readFileSync(join(dir, name)).includes('Synthetic scan'))
  assert.equal(names.filter((x) => x.endsWith('.pdf')).length, 0)
  const replay = await run({ apply: true })
  assert.equal(replay.last.report.uploaded, 0)
  assert.equal(replay.last.report.verified, 52)
  assert.equal(replay.messages.length, 53)
})

test('all mapping and audit checks complete before exposing the first request', async (t) => {
  const { store, run, bonds, batchId, evidence } = fixture(t, 2, false)
  const blocked = async () => {
    const r = await run({ sample: true })
    assert.equal(r.success, false)
    assert.deepEqual(r.messages, [error('failed')])
  }
  evidence(bonds[0])
  evidence(bonds[1], { source: 'client' })
  evidence(bonds[1], { entityId: 'different batch' })
  evidence(bonds[1], { bondId: bonds[0].id })
  await blocked()
  evidence(bonds[1])
  const b = bonds.find((b) => b.caseNumber)
  const update = store.db.prepare("UPDATE records SET body=? WHERE kind='bond' AND id=?")
  for (const field of ['number', 'caseNumber']) {
    update.run(JSON.stringify({ ...b, [field]: b[field].toLowerCase() }), b.id)
    await blocked()
  }
  update.run(JSON.stringify(b), b.id)
  assert.equal((await run({ sample: true })).success, true)
  await assert.rejects(pilotScans(store, batchId, { root: '/', readPdf: file }), /one source/)
  await assert.rejects(pilotScans(store, batchId, { readPdf: file, apply: true, sample: true }), /read-only/)
  rollback(store, operator, { batchId })
  await blocked()
})

test('pipeline halts on denied, limited, and failed reads without uploading the earlier successful rows', async (t) => {
  const { store, run } = fixture(t, 3)
  for (const reason of ['denied', 'limited', 'failed']) {
    const r = await run({ apply: true }, (request, i) => (i === 2 ? error(reason) : file(request)))
    assert.equal(r.success, false)
    assert.equal(r.messages.length, 3)
    assert.deepEqual(r.last, error(reason))
  }
  const limited = await run({ apply: true, cacheLimit: 90 })
  assert.deepEqual(limited.last, error('limited'))
  assert.equal(store.data(operator).documents.length, 0)
  assert.ok(store.history().some((e) => e.action === 'Aborted pilot scan stream' && e.target === 'denied'))
})

test('missing and explicitly invalid files are held and matching digests prevent cross-bond assignment', async (t) => {
  const { store, run } = fixture(t, 4)
  const r = await run({ apply: true }, (_, i) =>
    i === 1 ? error('missing') : i === 2 ? error('invalid') : file({ number: 'same' }),
  )
  assert.equal(r.success, true)
  assert.equal(r.last.report.missing, 1)
  assert.equal(r.last.report.invalid, 1)
  assert.equal(r.last.report.conflicts, 2)
  assert.equal(r.last.report.pending, 4)
  assert.equal(store.data(operator).documents.length, 0)
})

test('reject malformed, non-canonical, truncated, oversized or non-PDF responses with fixed errors', async (t) => {
  const { store, run } = fixture(t, 2)
  for (const reply of [
    undefined,
    '\n',
    '{broken\n',
    '{}',
    line(file({ number: 'extra' })) + line(error('failed')),
    { type: 'file', base64: '' },
    { type: 'file', base64: 'abcd==' },
    { type: 'file', base64: Buffer.from('<html>').toString('base64') },
    { type: 'file', base64: Buffer.from('%PDF-1.4\ntruncated').toString('base64') },
    { type: 'file', base64: 42 },
    { type: 'file', base64: 'abcd', secret: 'confidential' },
    error('secret-value'),
    { type: 'unknown', reason: 'missing' },
  ]) {
    const r = await run({ apply: true }, (req, i) => (i === 2 ? reply : file(req)))
    assert.equal(r.success, false)
    assert.ok(['failed', 'invalid'].includes(r.last.reason))
    assert.deepEqual(r.last, error(r.last.reason))
  }
  const huge = new PassThrough()
  const blocks = Buffer.alloc(1024 * 1024, 65)
  const output = []
  const sink = new Writable({
    write(buf, enc, done) {
      const m = JSON.parse(buf.toString())
      output.push(m)
      if (m.type === 'read') for (let i = 0; i < 44; i++) huge.write(blocks)
      done()
    },
  })
  const result = await scanStream(store, store.data(operator).bonds[0].legacy.batchId, {
    input: huge,
    output: sink,
  })
  assert.equal(result, false)
  assert.deepEqual(output.at(-1), error('invalid'))
  huge.destroy()
  sink.end()
  assert.equal(store.data(operator).documents.length, 0)
})

test('CLI only accepts private pipes and encrypted staging mode and shuts down without waiting for EOF', async (t) => {
  const { dir, batchId, store } = fixture(t)
  const exec = async (args, staging = true) => {
    const proc = spawn(process.execPath, ['server/scan-stream.mjs', batchId, ...args], {
      env: { BOND_STAGING: staging ? '1' : '0', DATA_DIR: dir, BOND_KEY_FILE: process.env.BOND_KEY_FILE },
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 10000,
    })
    let pending = '',
      errors = ''
    const results = []
    proc.stderr.on('data', (b) => {
      errors += b
    })
    proc.stdout.on('data', (b) => {
      pending += b
      while (pending.includes('\n')) {
        const split = pending.indexOf('\n')
        const msg = JSON.parse(pending.slice(0, split))
        results.push(msg)
        pending = pending.slice(split + 1)
        if (msg.type === 'read') proc.stdin.write(line(file(msg)))
      }
    })
    const [status] = await once(proc, 'close')
    assert.equal(errors, '')
    assert.equal(pending, '')
    return { status, results }
  }
  const denied = await exec([], false)
  assert.deepEqual(denied, { status: 1, results: [error('invalid')] })
  assert.equal((await exec(['--sample', '--apply'])).status, 1)
  assert.equal((await exec(['--sample'])).results.at(-1).report.ready, 1)
  assert.equal(store.data(operator).documents.length, 0)
  const success = await exec(['--apply'])
  assert.equal(success.status, 0)
  assert.equal(success.results.at(-1).report.verified, 2)
  assert.equal(store.data(operator).documents.length, 2)
})
