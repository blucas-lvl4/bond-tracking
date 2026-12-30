import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { mapDropbox } from '../tools/map-dropbox.mjs'
import { migrate } from '../tools/import-dropbox.mjs'

const sample = [
  { id: 'one', number: 'A-01', caseNumber: 'C-1' },
  { id: 'two', number: '002', caseNumber: 'C-2' },
  { id: 'three', number: '', caseNumber: 'C-3' },
]
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const tool = fileURLToPath(new URL('../tools/map-dropbox.mjs', import.meta.url))
function fixture(t, bonds = sample) {
  const dir = mkdtempSync(join(tmpdir(), 'bond-map-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const options = { root: join(dir, 'source'), bonds: join(dir, 'bonds.json'), out: join(dir, 'out') }
  mkdirSync(options.root)
  writeFileSync(options.bonds, JSON.stringify(bonds))
  const file = (path, contents = 'x') => {
    const result = join(options.root, path)
    mkdirSync(dirname(result), { recursive: true })
    writeFileSync(result, contents)
    return result
  }
  const links = (rows) => {
    options.links = join(dir, 'links.json')
    writeFileSync(options.links, JSON.stringify(rows))
  }
  return {
    options,
    file,
    links,
    dir,
    manifest: join(options.out, 'manifest.json'),
    report: join(options.out, 'exceptions.json'),
  }
}

test('exact parent and stem matches produce a dry-run compatible, private manifest', async (t) => {
  const { options, file, manifest, report } = fixture(t, { bonds: sample })
  file('a-01/deep/file.pdf', 'one')
  file('elsewhere/002.pdf', 'two')
  file('A-01/A-01.jpg', 'three')
  const summary = await mapDropbox(options)
  assert.equal(summary.exceptions, 0)
  assert.equal(summary.inferred, 3)
  assert.equal(summary.bytes, 11)
  assert.equal(summary.mappedBytes, 11)
  assert.deepEqual(json(report), { exceptions: [], summary })
  assert.equal(statSync(options.out).mode & 0o077, 0)
  assert.equal(statSync(manifest).mode & 0o077, 0)
  assert.equal(statSync(report).mode & 0o077, 0)
  assert.deepEqual(
    json(manifest).find((row) => row.bondNumber === '002'),
    { path: 'elsewhere/002.pdf', bondNumber: '002', caseNumber: 'C-2' },
  )
  const stats = await migrate(
    { root: options.root, manifest, url: 'https://example.test' },
    {
      env: {},
      report: () => {},
      request: async (url, options) => {
        assert.equal(options.method, 'GET')
        return Response.json({
          user: { role: 'Viewer' },
          demo: false,
          bonds: sample,
          documents: [],
          next: null,
        })
      },
    },
  )
  assert.equal(stats.planned, 3)
  assert.equal(stats.errors, 0)
})

test('unknowns, partial names, nested conflicts, case-only matches and duplicate numbers are held', async (t) => {
  const { options, file, manifest, report } = fixture(t, [
    ...sample,
    { id: 'other', number: 'a-01', caseNumber: 'C-4' },
  ])
  for (const path of [
    'A-01.pdf',
    '002-renewed.pdf',
    'C-3.pdf',
    'memo/002.jpg.old',
    'A-01/002/test.pdf',
    '002/A-01.pdf',
  ])
    file(path)
  const summary = await mapDropbox(options)
  assert.deepEqual(json(manifest), [])
  assert.deepEqual(summary.reasons, { 'ambiguous-bond': 1, 'conflicting-bonds': 2, unresolved: 3 })
  assert.equal(summary.unmappedBytes, 6)
  assert.equal(json(report).exceptions.length, 6)
})

test('legacy links resolve exact cases only, with no fallback on bad or conflicting links', async (t) => {
  const { options, file, links, manifest } = fixture(t, [
    ...sample,
    { id: 'other', number: 'a-01', caseNumber: 'C-4' },
  ])
  for (const path of ['legacy/file.pdf', '002/scan.pdf', '002/note.pdf', '002/wrong.pdf', 'conflict'])
    file(path)
  links([
    { path: 'legacy/file.pdf', bondNumber: 'A-01', caseNumber: 'c-4' },
    { path: '002/scan.pdf', bondNumber: '002', caseNumber: 'wrong' },
    { path: '002/note.pdf', bondNumber: '' },
    { path: '002/wrong.pdf', bondNumber: 'A-01', caseNumber: 'C-1' },
    { path: 'conflict', bondNumber: '002' },
    { path: 'conflict', bondNumber: 'A-01' },
    { path: 'missing.pdf', bondNumber: '002' },
  ])
  const summary = await mapDropbox(options)
  assert.deepEqual(json(manifest), [{ path: 'legacy/file.pdf', bondNumber: 'a-01', caseNumber: 'C-4' }])
  assert.equal(summary.explicit, 1)
  assert.deepEqual(summary.reasons, {
    'unknown-bond-or-case': 1,
    'invalid-link': 1,
    'conflicting-bonds': 1,
    'conflicting-links': 1,
    'link-not-found': 1,
  })
})

test('source remains untouched and links, protected folders, metadata and unsafe files are never mapped', async (t) => {
  const { options, file, dir, manifest } = fixture(t)
  const normal = file('002/normal.pdf', 'preserved')
  file('002/.secrets/ignore.pdf')
  file('002/.env.local')
  file('002/.DS_Store')
  file('002/empty', '')
  file('002/bad:name.pdf')
  const limit = 32 * 1024 * 1024
  truncateSync(file('002/large.pdf'), limit + 1)
  truncateSync(file('002/boundary.pdf'), limit)
  const other = join(dir, 'other')
  writeFileSync(other, 'private')
  symlinkSync(other, join(options.root, '002', 'symlink'))
  symlinkSync(dir, join(options.root, '002', 'loop'))
  linkSync(other, join(options.root, '002', 'hardlink'))
  const before = readdirSync(join(options.root, '002'))
  const summary = await mapDropbox(options)
  assert.deepEqual(readdirSync(join(options.root, '002')), before)
  assert.equal(readFileSync(normal, 'utf8'), 'preserved')
  assert.equal(summary.mappedBytes, limit + 9)
  assert.equal(summary.bytes, summary.mappedBytes + summary.unmappedBytes)
  assert.deepEqual(summary.reasons, {
    'private-path': 2,
    metadata: 1,
    empty: 1,
    'invalid-path': 1,
    oversized: 1,
    symlink: 2,
    'hard-link': 1,
  })
  assert.deepEqual(
    json(manifest).map((r) => r.path),
    ['002/boundary.pdf', '002/normal.pdf'],
  )
})

test('output never goes inside source or overwrites a directory or file', async (t) => {
  const { options, file, dir, manifest } = fixture(t)
  file('002.pdf')
  const redirect = join(dir, 'alias')
  symlinkSync(options.root, redirect)
  await assert.rejects(mapDropbox({ ...options, root: redirect }), /symlink/)
  const paths = [options.root, redirect]
  if (existsSync(join(dir, 'SOURCE'))) paths.push(join(dir, 'SOURCE'))
  for (const path of paths) {
    await assert.rejects(mapDropbox({ ...options, out: join(path, 'new') }), /outside the source/)
    assert(!existsSync(join(options.root, 'new')))
  }
  await assert.rejects(
    mapDropbox({ ...options, out: join(dirname(tool), 'accidental-output') }),
    /outside this project/,
  )
  await mapDropbox(options)
  const first = readFileSync(manifest)
  file('A-01.pdf')
  await assert.rejects(mapDropbox(options), { code: 'EEXIST' })
  assert.deepEqual(readFileSync(manifest), first)
})

test('mis-cased legacy paths cannot fall through to a different inferred bond', async (t) => {
  const { options, file, links, manifest } = fixture(t)
  file('002/scan.pdf')
  links([{ path: '002/SCAN.pdf', bondNumber: 'A-01' }])
  const summary = await mapDropbox(options)
  assert.deepEqual(json(manifest), [])
  assert.deepEqual(summary.reasons, { 'link-spelling-mismatch': 1, 'link-not-found': 1 })
})

test('invalid links and unsafe inputs fail before output creation', async (t) => {
  const { options, links, file } = fixture(t)
  const inside = file('002.json', JSON.stringify(sample))
  await assert.rejects(mapDropbox({ ...options, bonds: inside }), /outside the source/)
  for (const path of ['../file', '/private/file', 'hello//file', 'file\\path', 'C:/file']) {
    links([{ path, bondNumber: '002' }])
    await assert.rejects(mapDropbox(options), /unsafe relative path/)
  }
  assert(!existsSync(options.out))
})

test('API mode reads each authenticated page and never saves unrelated workspace details', async (t) => {
  const { options, file, manifest, report } = fixture(t)
  file('002.pdf')
  const seen = []
  const env = { BOND_IMPORT_USER: 'viewer', BOND_IMPORT_PASSWORD: 'dummy-example' }
  const url = 'https://example.test'
  const request = async (uri, init) => {
    seen.push({ uri, init })
    return Response.json({
      user: { id: 'viewer', role: 'Viewer' },
      demo: false,
      documents: [],
      other: 'private-workspace-data',
      bonds: seen.length === 1 ? sample.slice(0, 1) : sample.slice(1),
      next: seen.length === 1 ? 1 : null,
    })
  }
  await mapDropbox({ ...options, bonds: undefined, url }, { env, request })
  assert.equal(seen.length, 2)
  assert.equal(json(manifest)[0].bondNumber, '002')
  for (const [i, { uri, init }] of seen.entries()) {
    assert.equal(uri, url + '/api/import-index?offset=' + i)
    assert.equal(init.method, 'GET')
    assert.equal(init.redirect, 'error')
    assert.match(init.headers.Authorization, /^Basic /)
  }
  for (const p of [manifest, report])
    assert.doesNotMatch(readFileSync(p, 'utf8'), /dummy-example|private-workspace-data/)
})

test('CLI returns 2 for exceptions, 1 on failure and prints only anonymous counts', (t) => {
  const { options, file } = fixture(t)
  file('private-file.pdf')
  const run = () =>
    spawnSync(
      process.execPath,
      [tool, '--root', options.root, '--bonds', options.bonds, '--out', options.out],
      { encoding: 'utf8' },
    )
  const first = run()
  assert.equal(first.status, 2)
  assert.equal(JSON.parse(first.stdout).exceptions, 1)
  assert(!first.stdout.includes('private-file'))
  const retry = run()
  assert.equal(retry.status, 1)
  assert(!retry.stderr.includes(options.out))
})
