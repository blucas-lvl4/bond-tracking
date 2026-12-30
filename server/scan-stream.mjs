// Staging's only connection to the host importer is a private request/response pipe.
// Never pass API credentials, source URLs, or a staging login over this protocol.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, fstatSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { pilotScans } from './pilot-scans.mjs'
import { stagingStore } from './staging.mjs'

const maxFile = 32 * 1024 * 1024
const maxFrame = 4 * Math.ceil(maxFile / 3) + 128
const maxCache = 256 * 1024 * 1024

class StreamFailure extends Error {
  constructor(reason) {
    super(reason)
    this.reason = reason
  }
}
function requireFrame(ok) {
  if (!ok) throw new StreamFailure('invalid')
}

function decode(line) {
  let frame
  try {
    frame = JSON.parse(line)
  } catch {
    throw new StreamFailure('invalid')
  }
  requireFrame(frame && typeof frame === 'object' && Object.keys(frame).length === 2)
  if (frame.type === 'error') {
    if (frame.reason === 'missing') throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    if (frame.reason === 'invalid') return null
    requireFrame(['denied', 'failed', 'limited'].includes(frame.reason))
    throw new StreamFailure(frame.reason)
  }
  requireFrame(frame.type === 'file' && typeof frame.base64 === 'string')
  const bytes = Buffer.from(frame.base64, 'base64')
  requireFrame(bytes.length && bytes.length <= maxFile && frame.base64 === bytes.toString('base64'))
  return bytes
}

// One response line per request, with a bound enforced before JSON parsing.
async function receive(reader) {
  const chunks = []
  let size = 0
  while (true) {
    const { value, done } = await reader.next()
    requireFrame(!done && Buffer.isBuffer(value))
    size += value.length
    requireFrame(size <= maxFrame)
    const end = value.indexOf(10)
    chunks.push(value)
    if (end < 0) continue
    requireFrame(end === value.length - 1)
    return decode(Buffer.concat(chunks, size).toString('utf8'))
  }
}

function send(output, body) {
  return new Promise((resolve, reject) => {
    output.write(JSON.stringify(body) + '\n', (error) => (error ? reject(error) : resolve()))
  })
}

export async function scanStream(
  store,
  batchId,
  { input, output, apply = false, sample = false, cacheLimit = maxCache },
) {
  const reader = input.iterator({ destroyOnReturn: false })
  const cache = new Map()
  const key = randomBytes(32)
  let remaining = Math.min(maxCache, cacheLimit)
  // The preflight must see the full batch before committing any document. Cache only
  // authenticated ciphertext so no API re-fetch or plaintext temporary files are needed.
  async function readPdf({ number, ref }) {
    const aad = Buffer.from(JSON.stringify([batchId, number, ref]))
    const entry = cache.get(ref)
    if (entry) {
      cache.delete(ref)
      const cipher = createDecipheriv('aes-256-gcm', key, entry.iv)
      cipher.setAAD(aad)
      cipher.setAuthTag(entry.tag)
      return Buffer.concat([cipher.update(entry.encrypted), cipher.final()])
    }
    await send(output, { type: 'read', number, ref })
    const bytes = await receive(reader)
    if (bytes === null) return null
    remaining -= bytes.length + 28
    if (!(remaining >= 0)) throw new StreamFailure('limited')
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(aad)
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()])
    cache.set(ref, { iv, encrypted, tag: cipher.getAuthTag() })
    return bytes
  }
  try {
    const report = await pilotScans(store, batchId, { apply, sample, readPdf })
    await send(output, { type: 'summary', report })
    return true
  } catch (error) {
    const reason = error instanceof StreamFailure ? error.reason : 'failed'
    if (store.staging && !store.demo) {
      store.audit(
        { id: 'system:pilot-scans', name: 'Local pilot scan import' },
        'Aborted pilot scan stream',
        reason,
        { entity: 'import', entityId: batchId },
      )
    }
    await send(output, { type: 'error', reason })
    return false
  } finally {
    cache.clear()
    key.fill(0)
    await reader.return()
  }
}

function privatePipe(stream) {
  if (stream.isTTY) return false
  const stat = fstatSync(stream.fd)
  return stat.isFIFO() || stat.isSocket()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  let store
  process.stdout.on('error', () => {
    process.exitCode = 1
  })
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: { apply: { type: 'boolean' }, sample: { type: 'boolean' } },
    })
    requireFrame(privatePipe(process.stdin) && privatePipe(process.stdout))
    requireFrame(positionals.length === 1 && !(values.apply && values.sample))
    const { BOND_STAGING, DATA_DIR, BOND_KEY_FILE } = process.env
    requireFrame(
      BOND_STAGING === '1' &&
        DATA_DIR &&
        BOND_KEY_FILE &&
        existsSync(BOND_KEY_FILE) &&
        existsSync(join(DATA_DIR, 'bonds.sqlite')),
    )
    store = stagingStore(DATA_DIR)
    if (
      !(await scanStream(store, positionals[0], { input: process.stdin, output: process.stdout, ...values }))
    )
      process.exitCode = 1
  } catch (error) {
    process.exitCode = 1
    await send(process.stdout, {
      type: 'error',
      reason: error instanceof StreamFailure ? error.reason : 'failed',
    }).catch(() => {})
  } finally {
    process.stdin.destroy()
    store?.db.close()
  }
}
