import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { client } from './import-dropbox.mjs'

const usage =
  'node tools/map-dropbox.mjs --root DIR (--bonds FILE | --url ORIGIN) [--links FILE] --out NEW_DIR'
// Native resolution also returns actual path casing on case-insensitive macOS volumes.
const canonical = realpathSync.native
const project = canonical(fileURLToPath(new URL('../', import.meta.url)))
const pathKey = (path) => path.normalize('NFC').toUpperCase()
const key = (value) => (typeof value === 'string' ? value.trim().toUpperCase() : '')
const maxBytes = 32 * 1024 * 1024
const privateName =
  /^(?:\.git|\.svn|\.secrets|\.ssh|\.aws|\.gnupg|\.env(?:\..*)?|users\.json|credentials\.json|.*\.(?:pem|p12|pfx|key))$/i
const metadata = /^(?:\.dropbox(?:\.cache)?|\.DS_Store|\._.*|Thumbs\.db|desktop\.ini)$/i
class MappingError extends Error {}
function check(condition, message) {
  if (!condition) throw new MappingError(message)
}
function inside(parent, child) {
  const path = relative(parent, child)
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}
function destination(root, out) {
  const directory = resolve(out)
  // Canonicalize the existing parent before any writes, including mkdir.
  const target = join(canonical(dirname(directory)), basename(directory))
  check(!inside(root, target), 'Choose an output directory outside the source.')
  check(
    !inside(project, target) || inside(join(project, '.secrets'), target),
    'Use .secrets/ or an output directory outside this project.',
  )
  return target
}
function loadJson(path, root, label) {
  const stat = lstatSync(path)
  check(
    stat.isFile() && stat.nlink === 1 && !inside(root, canonical(path)),
    label + ' must be a regular file outside the source.',
  )
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new MappingError('Cannot read ' + label + ' as JSON.')
  }
}
function validPath(path) {
  return (
    typeof path === 'string' &&
    path &&
    !/[\\:\x00-\x1f]/.test(path) &&
    path.split('/').every((part) => part && part !== '.' && part !== '..') &&
    basename(path).length <= 240 &&
    basename(path).trim() === basename(path)
  )
}

function bondIndex(bonds) {
  check(Array.isArray(bonds), 'Expected an array of bonds or an object with a bonds array.')
  const index = new Map()
  const ids = new Set()
  for (const b of bonds) {
    check(
      key(b?.id) &&
        !ids.has(b.id) &&
        typeof b.number === 'string' &&
        (b.caseNumber === undefined || typeof b.caseNumber === 'string'),
      'Check bond fields and unique IDs.',
    )
    ids.add(b.id)
    const n = key(b.number)
    if (!n) continue // Unissued records without numbers cannot be addressed by the importer.
    if (!index.has(n)) index.set(n, [])
    index.get(n).push({ number: b.number, caseNumber: b.caseNumber })
  }
  check(index.size, 'There are no numbered bonds in this workspace.')
  return index
}
function linkIndex(links) {
  check(Array.isArray(links), 'Expected an array of explicit links.')
  const map = new Map()
  for (const [i, row] of links.entries()) {
    check(
      validPath(row?.path) && Object.keys(row).every((k) => ['path', 'bondNumber', 'caseNumber'].includes(k)),
      'Invalid fields or unsafe relative path in link ' + (i + 1) + '.',
    )
    // Preserve invalid or conflicting links as exceptions. Never silently fall back to inference.
    const n = key(row.bondNumber)
    const c = key(row.caseNumber)
    const previous = map.get(row.path)
    if (previous && (previous.number !== n || previous.caseNumber !== c)) {
      map.set(row.path, { reason: 'conflicting-links' })
    } else if (!n || ('caseNumber' in row && !c)) {
      map.set(row.path, { reason: 'invalid-link' })
    } else {
      map.set(row.path, { number: n, caseNumber: c })
    }
  }
  return map
}
function match(path, link, index) {
  if (link?.reason) return link
  const parts = path.split('/')
  const name = parts.pop()
  const stem = basename(name, extname(name))
  // All recognized components must agree, even across nested folders.
  const numbers = new Set([...parts, stem].map(key).filter((n) => index.has(n)))
  if (link) numbers.add(link.number)
  if (numbers.size > 1) return { reason: 'conflicting-bonds' }
  if (!numbers.size) return { reason: 'unresolved' }
  const number = numbers.values().next().value
  const candidates = (index.get(number) || []).filter(
    (b) => !link?.caseNumber || key(b.caseNumber) === link.caseNumber,
  )
  if (candidates.length !== 1)
    return { reason: candidates.length ? 'ambiguous-bond' : 'unknown-bond-or-case' }
  const b = candidates[0]
  return { path, bondNumber: b.number, ...(key(b.caseNumber) ? { caseNumber: b.caseNumber } : {}) }
}

// Stream the two JSON arrays so the number of discovered files need not fit in memory.
// The final closing bracket is written only after traversal finishes successfully.
function sink(file, prefix) {
  const fd = openSync(file, 'wx', 0o600)
  let first = true
  function write(text) {
    writeFileSync(fd, text)
  }
  try {
    write(prefix + '[')
  } catch (e) {
    closeSync(fd)
    throw e
  }
  return {
    add(row) {
      write((first ? '\n' : ',\n') + JSON.stringify(row))
      first = false
    },
    finish(suffix = '') {
      write('\n]' + suffix + '\n')
    },
    close() {
      closeSync(fd)
    },
  }
}
function inventory(root, index, links, manifest, report) {
  // If a legacy export differs only in casing or Unicode representation, hold
  // that file for review rather than silently ignoring the supplied mapping.
  const spellings = new Set([...links.keys()].map(pathKey))
  const counts = {
    files: 0,
    bytes: 0,
    mapped: 0,
    mappedBytes: 0,
    explicit: 0,
    inferred: 0,
    unmapped: 0,
    unmappedBytes: 0,
    exceptions: 0,
    reasons: {},
  }
  function skip(path, reason, bytes, code) {
    counts.exceptions++
    counts.reasons[reason] = (counts.reasons[reason] || 0) + 1
    if (bytes !== undefined) {
      counts.unmapped++
      counts.unmappedBytes += bytes
    }
    report.add({ path, reason, bytes, code })
  }
  function walk(directory) {
    const source = join(root, directory)
    let names
    try {
      if (canonical(source) !== source) return skip(directory || '.', 'directory-changed')
      names = readdirSync(source, { encoding: 'buffer' }).sort(Buffer.compare)
    } catch (e) {
      return skip(directory || '.', 'directory-error', undefined, e.code)
    }
    for (const raw of names) {
      const name = raw.toString('utf8')
      const path = directory ? directory + '/' + name : name
      if (!Buffer.from(name).equals(raw)) {
        skip(path, 'invalid-encoding')
        continue
      }
      const link = links.get(path)
      links.delete(path)
      let stat
      try {
        stat = lstatSync(join(root, path))
      } catch (e) {
        skip(path, 'stat-error', undefined, e.code)
        continue
      }
      if (stat.isSymbolicLink()) {
        skip(path, 'symlink')
        continue
      }
      const bytes = stat.isFile() ? stat.size : undefined
      if (stat.isFile()) {
        counts.files++
        counts.bytes += bytes
      }
      if (privateName.test(name)) {
        skip(path, 'private-path', bytes)
        continue
      }
      if (metadata.test(name)) {
        skip(path, 'metadata', bytes)
        continue
      }
      if (stat.isDirectory()) {
        if (link) skip(path, 'link-to-directory')
        walk(path)
        continue
      }
      if (!stat.isFile()) {
        skip(path, 'not-regular')
        continue
      }
      if (!validPath(path)) {
        skip(path, 'invalid-path', bytes)
        continue
      }
      if (!link && spellings.has(pathKey(path))) {
        skip(path, 'link-spelling-mismatch', bytes)
        continue
      }
      if (stat.nlink > 1) {
        skip(path, 'hard-link', bytes)
        continue
      }
      if (!bytes) {
        skip(path, 'empty', bytes)
        continue
      }
      if (bytes > maxBytes) {
        skip(path, 'oversized', bytes)
        continue
      }
      const row = match(path, link, index)
      if (row.reason) {
        skip(path, row.reason, bytes)
        continue
      }
      manifest.add(row)
      counts.mapped++
      counts.mappedBytes += bytes
      if (link) counts.explicit++
      else counts.inferred++
    }
  }
  walk('')
  for (const path of links.keys()) skip(path, 'link-not-found')
  return counts
}

export async function mapDropbox(
  { root, bonds, url, links, out },
  { env = process.env, request = fetch } = {},
) {
  check(
    root &&
      out &&
      (bonds || url) &&
      (bonds === undefined) !== (url === undefined) &&
      (links === undefined || links),
    usage,
  )
  check(lstatSync(resolve(root)).isDirectory(), 'Select a directory without a symlink at its root.')
  const source = canonical(resolve(root))
  check(!privateName.test(basename(source)) && !metadata.test(basename(source)), 'Select a document folder.')
  const target = destination(source, out)
  const explicit = linkIndex(links ? loadJson(links, source, '--links') : [])
  let input
  if (url) {
    try {
      input = await client(url, env, request).workspace()
    } catch {
      throw new MappingError(
        'Cannot load the import index. Check the origin, credentials and server availability.',
      )
    }
  } else input = loadJson(bonds, source, '--bonds')
  const index = bondIndex(Array.isArray(input) ? input : input?.bonds)
  input = undefined
  check(destination(source, out) === target, 'The output path changed during preparation.')
  mkdirSync(target, { mode: 0o700 })
  const manifest = sink(join(target, 'manifest.json'), '')
  let report
  try {
    report = sink(join(target, 'exceptions.json'), '{"exceptions":')
    const summary = inventory(source, index, explicit, manifest, report)
    report.finish(',"summary":' + JSON.stringify(summary) + '}')
    manifest.finish()
    return summary
  } finally {
    report?.close()
    manifest.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({
      options: {
        root: { type: 'string' },
        bonds: { type: 'string' },
        url: { type: 'string' },
        links: { type: 'string' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    })
    if (values.help) console.log(usage)
    else {
      const summary = await mapDropbox(values)
      console.log(JSON.stringify(summary, null, 2))
      if (summary.exceptions) process.exitCode = 2
    }
  } catch (e) {
    // Do not put names, supplied arguments, URLs or credentials on the terminal.
    console.error(
      e instanceof MappingError
        ? e.message
        : e.code === 'EEXIST'
          ? 'Output already exists. Choose a new directory.'
          : e.code?.startsWith('ERR_PARSE_ARGS')
            ? usage
            : 'Mapping failed. Check inputs, paths, permissions and available space.',
    )
    process.exitCode = 1
  }
}
