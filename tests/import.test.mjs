import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from '../tools/import-dropbox.mjs'

const data = Buffer.from([0, 1, 2, 9, 127, 255])
const sample = { path: 'a/example.bin', bondNumber: 'SYN-01' }
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'synthetic-import-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = join(directory, 'archive')
  const manifest = join(directory, 'mapping.json')
  await mkdir(join(root, 'a'), { recursive: true })
  await writeFile(join(root, sample.path), data)
  const server = {
    bonds: [
      { id: 'b-1', number: 'SYN-01', caseNumber: 'CASE-A' },
      { id: 'b-2', number: 'SYN-02', caseNumber: 'CASE-B' },
    ],
    documents: [],
    content: new Map(),
    calls: [],
    events: [],
    role: 'Staff',
    demo: false,
  }
  const url = 'https://destination.example'
  const reports = []
  async function request(address, options) {
    server.calls.push({ address, ...options })
    const route = new URL(address).pathname
    if (route === '/api/import-index') {
      const offset = Number(new URL(address).searchParams.get('offset'))
      return Response.json({
        user: { role: server.role },
        demo: server.demo,
        ...(server.page?.(offset) ?? { bonds: server.bonds, documents: server.documents, next: null }),
      })
    }
    if (route === '/api/action') {
      const { action, payload } = JSON.parse(options.body)
      if (action === 'log') {
        server.events.push(payload)
        if (payload.action.endsWith('started')) await server.onStart?.()
        return Response.json({ id: '' })
      }
      if (action === 'document') {
        const { bondId, name, base64 } = payload
        const bytes = Buffer.from(base64, 'base64')
        const id = 'd-' + server.documents.length
        server.documents.push({ id, bondId, name, sha256: digest(bytes) })
        server.content.set(id, bytes)
        if (server.interrupt) throw new Error('response lost')
        return Response.json({ id })
      }
    }
    if (route.startsWith('/api/documents/')) {
      const bytes = server.content.get(route.split('/').at(-1))
      return bytes ? new Response(server.corrupt ? 'damaged' : bytes) : new Response(null, { status: 404 })
    }
    return new Response(null, { status: 404 })
  }
  async function run(rows = [sample], options = {}, env = {}) {
    await writeFile(manifest, JSON.stringify(rows))
    return migrate(
      { root, manifest, url, ...options },
      { env, request, report: (message) => reports.push(message) },
    )
  }
  return { run, server, root, manifest, reports, directory }
}

test('default dry run reads workspace only and redacts local data', async (t) => {
  const { run, server, reports, root } = await fixture(t)
  const env = { BOND_IMPORT_USER: 'test', BOND_IMPORT_PASSWORD: 'dummy' }
  const result = await run([sample], {}, env)
  assert.equal(result.errors, 0)
  assert.equal(result.planned, 1)
  assert.deepEqual(
    server.calls.map((c) => c.method),
    ['GET'],
  )
  assert.equal(server.calls[0].address, 'https://destination.example/api/import-index?offset=0')
  assert.equal(server.calls[0].redirect, 'error')
  assert.equal(server.calls[0].headers.Authorization, 'Basic ' + Buffer.from('test:dummy').toString('base64'))
  const text = reports.join('\n')
  for (const sensitive of ['dummy', sample.path, sample.bondNumber, root])
    assert.ok(!text.includes(sensitive))
  assert.match(text, /skipped=0 pending=1/)
})

test('collects bond and document indexes across offsets and rejects stalled pagination', async (t) => {
  const { run, server } = await fixture(t)
  server.page = (offset) => ({
    bonds: offset === 7 ? server.bonds : [],
    documents: offset === 12 ? [{ id: 'd-0', bondId: 'b-1', sha256: digest(data) }] : [],
    next: offset === 0 ? 7 : offset === 7 ? 12 : null,
  })
  const result = await run()
  assert.equal(result.duplicates, 1)
  assert.equal(result.errors, 0)
  assert.deepEqual(
    server.calls.map((c) => new URL(c.address).search),
    ['?offset=0', '?offset=7', '?offset=12'],
  )
  server.page = (offset) => ({ bonds: [], documents: [], next: offset })
  assert.equal((await run([sample], { apply: true })).errors, 1)
  assert.ok(server.calls.every((c) => c.method === 'GET'))
})

test('demo permits previews and requires explicit credential-free synthetic imports', async (t) => {
  const { run, server, reports } = await fixture(t)
  server.demo = true
  assert.equal((await run()).planned, 1)
  assert.equal((await run([sample], { apply: true })).errors, 1)
  assert.match(reports.join('\n'), /--allow-demo/)
  assert.ok(server.calls.every((c) => c.method === 'GET'))
  const env = { BOND_IMPORT_USER: 'test', BOND_IMPORT_PASSWORD: 'dummy' }
  const result = await run([sample], { apply: true, allowDemo: true }, env)
  assert.equal(result.verified, 1)
  assert.equal(result.errors, 0)
  assert.ok(server.calls.every((c) => !c.headers.Authorization))
})

test('apply verifies bytes, skips duplicates per bond, and is restartable', async (t) => {
  const { run, root, server } = await fixture(t)
  await writeFile(join(root, 'copy.bin'), data)
  await writeFile(join(root, 'other.bin'), data)
  const rows = [sample, { ...sample, path: 'copy.bin' }, { path: 'other.bin', bondNumber: 'SYN-02' }]
  const result = await run(rows, { apply: true })
  assert.deepEqual(result, {
    rows: 3,
    planned: 2,
    uploaded: 2,
    verified: 2,
    duplicates: 1,
    symlinks: 0,
    errors: 0,
  })
  assert.deepEqual(
    server.documents.map((d) => [d.name, d.bondId]),
    [
      ['example.bin', 'b-1'],
      ['other.bin', 'b-2'],
    ],
  )
  assert.deepEqual(server.content.get('d-0'), data)
  assert.equal(server.events.filter((e) => e.action === 'Dropbox import · verified').length, 2)
  assert.ok(server.calls.every((c) => c.redirect === 'error'))
  const retry = await run(rows, { apply: true })
  assert.equal(retry.errors, 0)
  assert.equal(retry.duplicates, 3)
  assert.equal(retry.verified, 2)
  assert.equal(server.documents.length, 2)
  delete server.documents[0].sha256
  assert.equal((await run([sample])).duplicates, 1)
})

test('unknown and ambiguous mappings block all writes, including otherwise valid rows', async (t) => {
  const { run, server } = await fixture(t)
  server.bonds.push({ id: 'b-3', number: 'syn-01', caseNumber: 'CASE-C' })
  const good = { ...sample, bondNumber: ' syn-01 ', caseNumber: 'case-c' }
  const bad = [
    sample,
    { ...sample, bondNumber: 'missing' },
    { ...sample, caseNumber: 'no match' },
    { ...sample, bondNumber: '' },
    { ...sample, caseNumber: 2 },
    { ...sample, typo: true },
    null,
  ]
  const preflight = await run([...bad, good], { apply: true })
  assert.equal(preflight.errors, bad.length)
  assert.equal(preflight.planned, 1)
  assert.ok(server.calls.every((c) => c.method === 'GET'))
  assert.equal((await run([good, { ...sample, bondNumber: 'SYN-02' }], { apply: true })).errors, 1)
  assert.equal((await run([good], { apply: true })).verified, 1)
  assert.equal(server.documents[0].bondId, 'b-3')
})

test('refuses traversal, missing, empty, oversized and irregular paths, skipping symlinks', async (t) => {
  const { run, server, root, directory } = await fixture(t)
  const external = join(directory, 'outside.bin')
  await writeFile(external, data)
  await symlink(external, join(root, 'link.bin'))
  await symlink(directory, join(root, 'escape'))
  await writeFile(join(root, 'empty.bin'), '')
  await writeFile(join(root, 'huge.bin'), '')
  await truncate(join(root, 'huge.bin'), 32 * 1024 * 1024 + 1)
  const paths = [
    '../outside.bin',
    external,
    'a/../a/example.bin',
    'a//example.bin',
    'a',
    'a/./example.bin',
    'C:/a',
    '..\\outside.bin',
    'a/\0bad',
    'missing',
    'empty.bin',
    'huge.bin',
  ]
  const result = await run(
    [...paths, 'link.bin', 'escape/outside.bin'].map((path) => ({ ...sample, path })),
    { apply: true },
  )
  assert.equal(result.errors, paths.length)
  assert.equal(result.symlinks, 2)
  assert.ok(server.calls.every((c) => c.method === 'GET'))
  assert.equal((await run([sample], { root: join(root, 'escape') })).errors, 1)
})

test('preflight and upload source must agree', async (t) => {
  const { run, server, root } = await fixture(t)
  server.onStart = () => writeFile(join(root, sample.path), 'changed')
  assert.equal((await run([sample], { apply: true })).errors, 1)
  assert.equal(server.documents.length, 0)
})

test('stops on bad download, verifies on restart without copying again', async (t) => {
  const { run, server } = await fixture(t)
  server.corrupt = true
  const first = await run([sample], { apply: true })
  assert.equal(first.errors, 1)
  assert.equal(first.uploaded, 1)
  assert.equal(first.verified, 0)
  assert.equal((await run([sample], { apply: true })).errors, 1)
  server.corrupt = false
  assert.equal((await run([sample], { apply: true })).verified, 1)
  assert.equal(server.documents.length, 1)
})

test('lost upload response deduplicates on next run', async (t) => {
  const { run, server } = await fixture(t)
  server.interrupt = true
  assert.equal((await run([sample], { apply: true })).errors, 1)
  server.interrupt = false
  const retried = await run([sample], { apply: true })
  assert.equal(retried.verified, 1)
  assert.equal(retried.uploaded, 0)
  assert.equal(server.documents.length, 1)
})

test('rejects untrusted transports, URL credentials, incomplete auth, bad manifests, viewer writes', async (t) => {
  const { run, server } = await fixture(t)
  for (const url of [
    'http://remote.example',
    'https://name:secret@remote.example',
    'https://remote.example/path',
    'http://localhost.example',
    'file:///tmp/a',
  ]) {
    assert.equal((await run([sample], { url })).errors, 1)
  }
  assert.equal((await run([sample], {}, { BOND_IMPORT_USER: 'missing-password' })).errors, 1)
  assert.equal((await run([])).errors, 1)
  assert.equal(server.calls.length, 0)
  for (const url of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000']) {
    assert.equal((await run([sample], { url })).planned, 1)
  }
  server.role = 'Viewer'
  assert.equal((await run([sample], { apply: true })).errors, 1)
  assert.ok(server.calls.every((c) => c.method === 'GET'))
})
