import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readFile, realpath } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const usage =
  'node tools/import-dropbox.mjs --root <synced-folder> --manifest <mapping.json> --url <origin> [--apply [--allow-demo]]'
const maxSize = 32 * 1024 * 1024
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const normalize = (value) => (typeof value === 'string' ? value.trim().toUpperCase() : '')
class ImportError extends Error {}
class SkipLink extends ImportError {}
function requireValid(condition, message) {
  if (!condition) throw new ImportError(message)
}
function reason(error) {
  // Filesystem and network exceptions can contain paths, secrets or customer data.
  if (error instanceof ImportError) return error.message
  if (error.code === 'ENOENT') return 'file or folder missing'
  if (error.code === 'EACCES') return 'permission denied'
  return 'read or network operation failed'
}

export function client(url, env = process.env, request = fetch) {
  let origin
  try {
    origin = new URL(url)
  } catch {
    throw new ImportError('Provide a valid --url origin.')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  requireValid(
    origin.protocol === 'https:' || (local && origin.protocol === 'http:'),
    'Use HTTPS or an HTTP loopback address.',
  )
  requireValid(
    origin.pathname === '/' && !origin.search && !origin.hash && !origin.username && !origin.password,
    'Use only the origin for --url, without credentials, path, query or fragment.',
  )
  const { BOND_IMPORT_USER: user, BOND_IMPORT_PASSWORD: password } = env
  const headers = {}
  if (user !== undefined || password !== undefined) {
    requireValid(
      user && password && !user.includes(':'),
      'Supply both BOND_IMPORT_USER and BOND_IMPORT_PASSWORD.',
    )
    headers.Authorization = 'Basic ' + Buffer.from(user + ':' + password).toString('base64')
  }
  async function call(path, data) {
    const response = await request(origin.origin + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
      method: data ? 'POST' : 'GET',
      headers: data ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: data && JSON.stringify(data),
    })
    requireValid(response.ok, 'Bond Services returned HTTP ' + response.status)
    return response
  }
  return {
    async workspace() {
      const bonds = []
      const documents = []
      let offset = 0
      let user, demo
      do {
        const page = await (await call('/api/import-index?offset=' + offset)).json()
        requireValid(
          Array.isArray(page.bonds) &&
            Array.isArray(page.documents) &&
            typeof page.demo === 'boolean' &&
            page.user &&
            (page.next === null || (Number.isSafeInteger(page.next) && page.next > offset)),
          'Invalid import index page or offset.',
        )
        if (offset === 0) {
          user = page.user
          demo = page.demo
        } else {
          requireValid(
            page.demo === demo && page.user.id === user.id && page.user.role === user.role,
            'Destination or account changed during pagination.',
          )
        }
        for (const row of page.bonds) bonds.push(row)
        for (const row of page.documents) documents.push(row)
        offset = page.next
      } while (offset !== null)
      return { user, demo, bonds, documents }
    },
    async action(action, payload) {
      return (await call('/api/action', { action, payload })).json()
    },
    async downloadedHash(id) {
      requireValid(
        typeof id === 'string' && /^[a-z0-9-]+$/i.test(id),
        'Invalid document ID returned by server.',
      )
      const response = await call('/api/documents/' + id)
      const digest = createHash('sha256')
      let total = 0
      for await (const chunk of response.body) {
        total += chunk.length
        requireValid(total <= maxSize, 'Downloaded document exceeds 32 MiB.')
        digest.update(chunk)
      }
      return digest.digest('hex')
    },
  }
}

function relativePath(value) {
  requireValid(
    typeof value === 'string' &&
      value &&
      !/[\\:\x00-\x1f]/.test(value) &&
      value.split('/').every((part) => part && part !== '.' && part !== '..'),
    'use a relative path without traversal, drive letters or backslashes',
  )
  const name = basename(value)
  requireValid(name.length <= 240 && name.trim() === name, 'invalid filename or over 240 characters')
  return value
}

async function readSource(root, path) {
  let current = root
  let stat
  for (const part of path.split('/')) {
    current = join(current, part)
    stat = await lstat(current)
    if (stat.isSymbolicLink()) throw new SkipLink('symlink')
  }
  requireValid(stat.isFile(), 'expected a regular file')
  requireValid(stat.size > 0 && stat.size <= maxSize, 'expected a nonempty file up to 32 MiB')
  const file = await open(current, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const opened = await file.stat()
    requireValid(
      opened.isFile() &&
        opened.dev === stat.dev &&
        opened.ino === stat.ino &&
        opened.size === stat.size &&
        (await realpath(current)) === current,
      'path changed or resolved outside source',
    )
    const bytes = Buffer.alloc(opened.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      requireValid(bytesRead, 'source changed while reading')
      offset += bytesRead
    }
    const after = await file.stat()
    requireValid(
      after.size === opened.size && after.mtimeMs === opened.mtimeMs,
      'source changed while reading',
    )
    return bytes
  } finally {
    await file.close()
  }
}

function resolveBond(row, index) {
  requireValid(
    row &&
      typeof row === 'object' &&
      Object.keys(row).every((k) => ['path', 'bondNumber', 'caseNumber'].includes(k)),
    'invalid manifest fields',
  )
  const number = normalize(row.bondNumber)
  const caseNumber = normalize(row.caseNumber)
  requireValid(
    number && (!('caseNumber' in row) || caseNumber),
    'expected nonempty bond and optional case strings',
  )
  const matches = (index.get(number) || []).filter(
    (b) => !caseNumber || normalize(b.caseNumber) === caseNumber,
  )
  requireValid(matches.length, 'unknown bond or case')
  requireValid(matches.length === 1, 'ambiguous bond, include a unique caseNumber')
  requireValid(typeof matches[0].id === 'string' && matches[0].id, 'invalid server bond ID')
  return matches[0].id
}

async function preflight(rows, root, api, stats, report, rejectDemo) {
  const { bonds, documents, user, demo } = await api.workspace()
  requireValid(!(rejectDemo && demo), 'Demo uploads require --allow-demo and synthetic fixtures only.')
  const index = new Map()
  for (const b of bonds) {
    const number = normalize(b.number)
    if (!index.has(number)) index.set(number, [])
    index.get(number).push(b)
  }
  const inventories = new Map()
  for (const doc of documents) {
    if (!inventories.has(doc.bondId)) inventories.set(doc.bondId, [])
    inventories.get(doc.bondId).push(doc)
  }
  const catalog = new Map()
  const destinations = new Map()
  const plans = []
  for (const [i, row] of rows.entries()) {
    const line = i + 1
    try {
      const bondId = resolveBond(row, index)
      const path = relativePath(row.path)
      requireValid(
        !destinations.has(path) || destinations.get(path) === bondId,
        'one path mapped to multiple bonds',
      )
      destinations.set(path, bondId)
      const hash = sha256(await readSource(root, path))
      if (!catalog.has(bondId)) {
        const known = new Map()
        for (const doc of inventories.get(bondId) || []) {
          // Older attachments can lack metadata. Verify their bytes once before deduplicating.
          const key = /^[0-9a-f]{64}$/i.test(doc.sha256)
            ? doc.sha256.toLowerCase()
            : await api.downloadedHash(doc.id)
          known.set(key, doc.id)
        }
        catalog.set(bondId, known)
      }
      const known = catalog.get(bondId)
      const previous = known.get(hash)
      if (known.has(hash)) {
        stats.duplicates++
        report('Row ' + line + ' skipped · ' + (previous ? 'already attached' : 'repeated content'))
        if (previous) plans.push({ line, bondId, path, hash, previous })
      } else {
        stats.planned++
        plans.push({ line, bondId, path, hash })
        report('Row ' + line + ' ready')
      }
      known.set(hash, null)
    } catch (error) {
      if (error instanceof SkipLink) {
        stats.symlinks++
        report('Row ' + line + ' skipped · symlink')
      } else {
        stats.errors++
        report('Row ' + line + ' error · ' + reason(error))
      }
    }
  }
  return { plans, user }
}

export async function migrate(
  { root, manifest, url, apply = false, allowDemo = false },
  { env = process.env, request = fetch, report = console.log } = {},
) {
  const stats = { rows: 0, planned: 0, uploaded: 0, verified: 0, duplicates: 0, symlinks: 0, errors: 0 }
  const write = apply === true
  report(write ? 'Apply · preflight' : 'Dry run · no uploads')
  let line
  try {
    requireValid(root && manifest && url, usage)
    const api = client(url, allowDemo === true ? {} : env, request)
    const directory = await lstat(resolve(root))
    requireValid(
      directory.isDirectory() && !directory.isSymbolicLink(),
      'Select a directory without a symlink at its root.',
    )
    const canonical = await realpath(resolve(root))
    const mapping = await lstat(manifest)
    requireValid(mapping.isFile() && !mapping.isSymbolicLink(), 'The manifest must be a regular file.')
    const source = await readFile(manifest, 'utf8')
    let rows
    try {
      rows = JSON.parse(source)
    } catch {
      throw new ImportError('Invalid manifest JSON.')
    }
    requireValid(Array.isArray(rows) && rows.length, 'Expected a nonempty manifest array.')
    stats.rows = rows.length
    const { plans, user } = await preflight(rows, canonical, api, stats, report, write && allowDemo !== true)
    if (write && stats.errors) report('Preflight failed · no uploads')
    if (write && !stats.errors && plans.length) {
      requireValid(user?.role !== 'Viewer', 'An account with upload permissions is required.')
      const run = randomUUID()
      const log = (action, target, bondId = '') =>
        api.action('log', { action: 'Dropbox import · ' + action, target: run + ' · ' + target, bondId })
      await log('started', stats.rows + ' rows, ' + stats.planned + ' new files')
      for (const plan of plans) {
        line = plan.line
        let id = plan.previous
        if (!id) {
          const bytes = await readSource(canonical, plan.path)
          requireValid(sha256(bytes) === plan.hash, 'source changed since preflight')
          const result = await api.action('document', {
            name: basename(plan.path),
            bondId: plan.bondId,
            base64: bytes.toString('base64'),
          })
          id = result.id
          stats.uploaded++
        }
        requireValid(
          (await api.downloadedHash(id)) === plan.hash,
          'download verification failed, investigate before retrying',
        )
        stats.verified++
        if (!plan.previous) await log('verified', 'row ' + line + ' · document ' + id, plan.bondId)
        report('Row ' + line + ' verified · ' + (plan.previous ? 'existing' : 'uploaded'))
      }
      line = undefined
      await log('completed', stats.uploaded + ' uploaded, ' + stats.verified + ' verified')
    }
  } catch (error) {
    stats.errors++
    report((line ? 'Row ' + line + ' ' : '') + 'error · ' + reason(error))
    if (write && line) report('Stopped · earlier uploads may be committed. Resolve the error and rerun.')
  }
  report(
    'Summary · ' +
      Object.entries(stats)
        .map(([k, v]) => k + '=' + v)
        .join(' ') +
      ' skipped=' +
      (stats.duplicates + stats.symlinks) +
      ' pending=' +
      (stats.planned - stats.uploaded),
  )
  return stats
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({
      options: {
        root: { type: 'string' },
        manifest: { type: 'string' },
        url: { type: 'string' },
        apply: { type: 'boolean', default: false },
        'allow-demo': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h' },
      },
    })
    if (values.help) console.log(usage)
    else if ((await migrate({ ...values, allowDemo: values['allow-demo'] })).errors) process.exitCode = 1
  } catch {
    console.error(usage)
    process.exitCode = 1
  }
}
