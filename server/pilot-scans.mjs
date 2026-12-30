import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { browserScanLimit, isScanPdf, perform, uploadBrowserScan } from './actions.mjs'
import { stagingStore } from './staging.mjs'
import { check } from './store.mjs'

const operator = { id: 'system:pilot-scans', name: 'Local pilot scan import', role: 'Staff' }
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const browserName = (batchId, { bond, ref }) =>
  hash(JSON.stringify([batchId, bond.id, ref])).slice(0, 24) + '.pdf'
const key = (value) =>
  String(value ?? '')
    .normalize('NFC')
    .trim()
    .toUpperCase()
const limit = 32 * 1024 * 1024

function counts(values) {
  const map = new Map()
  for (const value of values) map.set(value, (map.get(value) || 0) + 1)
  return map
}

function validReference({ bond, ref, name }, numbers) {
  const legacy = bond.legacy
  const number = key(bond.number)
  const parts = ref.slice(1).split('/')
  return (
    legacy.source === 'qa' &&
    key(legacy.legacyId) &&
    number &&
    key(legacy.number) === number &&
    (!key(legacy.caseNumber) || key(legacy.caseNumber) === key(bond.caseNumber)) &&
    ref.startsWith('/') &&
    !/[\\:\x00-\x1f\x7f]/.test(ref) &&
    parts.every((p) => p && p.trim() === p && !p.startsWith('.')) &&
    parts.slice(0, -1).every((p) => !numbers.has(key(p)) || key(p) === number) &&
    name.length <= 240 &&
    /\.pdf$/i.test(name) &&
    name.slice(0, -4).normalize('NFC').toUpperCase() === number
  )
}

// Only resolve the exact path of a validated reference. No directory search or source writes.
async function source(root, ref, maxSize = limit) {
  let path = root,
    info
  for (const part of ref.slice(1).split('/')) {
    path = join(path, part)
    info = await lstat(path)
    if (info.isSymbolicLink()) return null
  }
  if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > maxSize) return null
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const same = (stat) =>
      stat.isFile() &&
      stat.nlink === 1 &&
      info.dev === stat.dev &&
      info.ino === stat.ino &&
      info.size === stat.size &&
      info.mtimeMs === stat.mtimeMs &&
      info.ctimeMs === stat.ctimeMs
    if (!same(await file.stat()) || (await realpath(path)) !== path) return null
    const bytes = Buffer.alloc(info.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) return null
      offset += bytesRead
    }
    return same(await file.stat()) && same(await lstat(path)) && isScanPdf(bytes) ? bytes : null
  } finally {
    await file.close()
  }
}

async function verify(store, plan, id, original) {
  const meta = store.read('document', id)
  check(meta.bondId === plan.bond.id && key(meta.name) === key(plan.name), 'Attachment mismatch.')
  check(meta.size <= browserScanLimit, 'File exceeds scan limit.')
  const bytes = await store.vault.get(meta)
  check(isScanPdf(bytes) && (!original || bytes.equals(original)), 'File verification failed.')
  store.audit(operator, 'Verified pilot scan', plan.ref, {
    bondId: meta.bondId,
    entity: 'document',
    entityId: id,
  })
}

export async function pilotScans(
  store,
  batchId,
  { root, apply = false, readPdf, sample: one = false, browser = false } = {},
) {
  check(store.staging && !store.demo, 'Staging only.')
  check(!browser || (typeof root === 'string' && root && !readPdf), 'Browser mode requires --root only.')
  check(readPdf === undefined || (typeof readPdf === 'function' && root === undefined), 'Use one source.')
  check(!one || (readPdf && !apply), 'A sample is read-only.')
  check(typeof batchId === 'string' && batchId && (!apply || root || readPdf), 'Use --root for an import.')
  const batch = store.db
    .prepare("SELECT count FROM import_batches WHERE id=? AND source='qa' AND rolledBack=0")
    .get(batchId)
  check(batch, 'Select an active QA batch.')
  const { bonds, documents } = store.data(operator)
  const sample = bonds.filter((b) => b.legacy?.batchId === batchId)
  check(sample.length === batch.count, 'Incomplete batch.')
  const numbers = counts(bonds.map((b) => key(b.number)))
  const ids = counts(bonds.map((b) => key(b.legacy?.legacyId)))
  const paths = counts(bonds.flatMap((b) => (b.legacy?.files ?? []).map(key)))
  const links = sample.flatMap((bond) =>
    (bond.legacy.files ?? []).map((ref) => ({ bond, ref, name: ref.split('/').at(-1) })),
  )
  // A stored filename must identify a single reference on retries.
  const names = counts(links.map((link) => key(link.name)))
  const stats = {
    references: links.length,
    linked: 0,
    sourceChecked: 0,
    ready: 0,
    uploaded: 0,
    verified: 0,
    missing: 0,
    invalid: 0,
    conflicts: 0,
    failed: 0,
  }
  const run = { entity: 'import', entityId: batchId }
  const target = browser ? 'QA browser downloads' : 'QA scans'
  const auditLink = (link, action) => {
    if (readPdf || browser) store.audit(operator, action, link.ref, { ...run, bondId: link.bond.id })
  }
  store.audit(operator, apply ? 'Started pilot scan import' : 'Checked pilot scan links', target, run)

  // Reconcile the entire batch before requesting any API data or opening any browser downloads.
  const confirmed =
    (readPdf || browser) &&
    store.db.prepare(`SELECT 1 FROM audit WHERE source='server'
    AND actorId='system:pilot-scans' AND action='Confirmed QA scan reference'
    AND entity='import' AND entityId=? AND bondId=? AND target=?`)
  const eligible = []
  for (const link of links) {
    const { bond, ref, name } = link
    if (!validReference(link, numbers)) {
      if (browser) auditLink(link, 'Invalid browser scan reference')
      stats.invalid++
      continue
    }
    const matches = documents.filter((d) => key(d.name) === key(name))
    if (
      ids.get(key(bond.legacy.legacyId)) !== 1 ||
      numbers.get(key(bond.number)) !== 1 ||
      paths.get(key(ref)) !== 1 ||
      names.get(key(name)) !== 1 ||
      matches.some((d) => d.bondId !== bond.id) ||
      matches.length > 1
    ) {
      if (browser) auditLink(link, 'Conflicting browser scan reference')
      stats.conflicts++
      continue
    }
    if (confirmed) {
      const reconciled =
        bond.number === bond.legacy.number &&
        (!bond.legacy.caseNumber || bond.caseNumber === bond.legacy.caseNumber) &&
        confirmed.get(batchId, bond.id, ref)
      if (!reconciled && browser) auditLink(link, 'Unconfirmed browser scan reference')
      check(reconciled, 'Unconfirmed scan reference.')
    }
    eligible.push({ ...link, existing: matches[0] })
  }
  if (confirmed)
    check(
      eligible.length > 0 && eligible.length <= 85 && eligible.length === links.length,
      'Check the QA references.',
    )
  if (one) {
    eligible.length = 1
    stats.references = 1
  }
  stats.linked = eligible.length
  let base, entries
  if (root !== undefined) {
    try {
      if (root && (await lstat(resolve(root))).isDirectory()) base = await realpath(resolve(root))
    } catch {}
    check(base, 'Choose a readable source directory.')
  }
  if (browser) {
    const expected = new Set(eligible.map((link) => browserName(batchId, link)))
    check(expected.size === eligible.length, 'Browser scan name collision.')
    entries = new Set(await readdir(base))
    for (const name of entries) if (!expected.has(name)) stats.invalid++
    if (stats.invalid) store.audit(operator, 'Unexpected browser scan directory entries', target, run)
  }
  const read = async (link) => {
    const { bond, ref } = link
    if (!readPdf && !browser) return base ? source(base, ref) : null
    const current = store.read('bond', bond.id)
    check(current.updatedAt === bond.updatedAt && current.legacy?.batchId === batchId, 'Bond changed.')
    if (browser) {
      const name = browserName(batchId, link)
      // Require exact spelling, even on case-insensitive filesystems.
      if (!entries.has(name)) throw Object.assign(new Error('Missing browser scan.'), { code: 'ENOENT' })
      return source(base, '/' + name, browserScanLimit)
    }
    const bytes = await readPdf({ number: bond.number, ref })
    if (bytes === null) return null
    check(isScanPdf(bytes) && bytes.length <= limit, 'Invalid PDF.')
    return bytes
  }

  const plans = []
  // Finish the entire preflight before any upload so duplicate content is held on both sides.
  for (const link of eligible) {
    const { existing } = link
    let bytes
    if (base || readPdf) {
      try {
        bytes = await read(link)
        if (!bytes) {
          auditLink(link, browser ? 'Rejected browser scan' : 'Rejected QA scan response')
          stats.invalid++
          continue
        }
        auditLink(link, browser ? 'Read QA scan from browser download' : 'Read QA scan from API')
        stats.sourceChecked++
      } catch (error) {
        const label = browser ? 'Browser scan' : 'QA scan'
        auditLink(link, label + (error.code === 'ENOENT' ? ' missing' : ' read failed'))
        if (error.code === 'ENOENT') stats.missing++
        else if (readPdf) throw error
        else stats.failed++
        continue
      }
    }
    if (!bytes && !existing) continue
    const digest = bytes ? hash(bytes) : existing.sha256
    plans.push({ ...link, digest })
  }
  const digests = counts(plans.map((p) => p.digest))
  const accepted = plans.filter((plan) => {
    const { existing, digest } = plan
    if (
      digests.get(digest) !== 1 ||
      (existing && existing.sha256 !== digest) ||
      documents.some((d) => d.sha256 === digest && d.id !== existing?.id)
    ) {
      stats.conflicts++
      auditLink(plan, browser ? 'Held conflicting browser scan' : 'Held conflicting QA scan')
      return false
    }
    return true
  })
  // Browser imports require a complete, unambiguous set. Verify any previously stored
  // copies before allowing the first new attachment, even if the retry order differs.
  if (browser) accepted.sort((a, b) => Number(!a.existing) - Number(!b.existing))
  for (const plan of accepted) {
    const { bond, name, ref, existing, digest } = plan
    if (!existing) {
      stats.ready++
      if (!apply) continue
      if (
        browser &&
        (stats.invalid ||
          stats.missing ||
          stats.failed ||
          stats.conflicts ||
          accepted.length !== links.length)
      )
        continue
    }
    try {
      const bytes = await read(plan)
      check(!(base || readPdf) || (bytes && hash(bytes) === digest), 'Source changed.')
      const current = store.read('bond', bond.id)
      check(current.updatedAt === bond.updatedAt && current.legacy?.batchId === batchId, 'Bond changed.')
      let id = existing?.id
      if (!id) {
        const target = { bondId: bond.id, name }
        id = browser
          ? await uploadBrowserScan(store, operator, target, bytes)
          : await perform(store, operator, 'document', { ...target, base64: bytes.toString('base64') })
        stats.uploaded++
      }
      await verify(store, plan, id, bytes)
      stats.verified++
    } catch {
      stats.failed++
      if (browser) auditLink(plan, 'Browser scan verification failed')
      else store.audit(operator, 'Pilot scan verification failed', ref, { bondId: bond.id })
      if (apply) break
    }
  }
  stats.pending = stats.references - stats.verified
  store.audit(operator, apply ? 'Finished pilot scan import' : 'Finished pilot scan check', target, {
    ...run,
    changes: Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, [null, v]])),
  })
  return stats
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  let store
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: { root: { type: 'string' }, apply: { type: 'boolean' }, browser: { type: 'boolean' } },
    })
    check(process.env.BOND_STAGING === '1' && positionals.length === 1, 'Staging batch required.')
    store = stagingStore(process.env.DATA_DIR)
    const report = await pilotScans(store, positionals[0], values)
    console.log(JSON.stringify(report))
    if (
      report.missing ||
      report.invalid ||
      report.conflicts ||
      report.failed ||
      (values.apply && report.pending)
    )
      process.exitCode = 1
  } catch {
    console.error('Pilot scan check failed. Check staging, active QA batch and read-only source directory.')
    process.exitCode = 1
  } finally {
    store?.db.close()
  }
}
