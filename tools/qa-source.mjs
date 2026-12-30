// Only for an operator-authorized QA service. Never use browser cookies or saved link URLs.
const maxPdf = 32 * 1024 * 1024
const maxMetadata = 1024 * 1024
const pathKeys = ['path', 'pathDisplay', 'path_display', 'filePath', 'dropboxPath']
const envelopes = ['data', 'result', 'files', 'items', 'entries']
class ReadError extends Error {}
function requireField(ok) {
  if (!ok) throw new ReadError('invalid')
}

function validateRef({ number, ref }) {
  requireField(typeof number === 'string' && number && number === number.trim() && number.length < 237)
  requireField(typeof ref === 'string' && ref.startsWith('/') && ref.length <= 4096)
  requireField(!/[\\:\x00-\x1f\x7f]/.test(ref))
  const parts = ref.slice(1).split('/')
  requireField(parts.every((p) => p && p === p.trim() && !p.startsWith('.')))
  requireField(parts.at(-1).normalize('NFC').toUpperCase() === number.normalize('NFC').toUpperCase() + '.PDF')
}

// Fail closed on unfamiliar or contradictory JSON. No guessing from partial names.
function values(value, fields, depth = 0) {
  requireField(depth < 7)
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap((x) => values(x, fields, depth + 1))
  requireField(value && typeof value === 'object' && value.success !== false && !value.error)
  const candidates = fields.filter((k) => Object.hasOwn(value, k)).map((k) => value[k])
  const wrapped = envelopes.filter((k) => Object.hasOwn(value, k))
  if (candidates.length) {
    requireField(!wrapped.length)
    requireField(typeof candidates[0] === 'string' && candidates.every((x) => x === candidates[0]))
    return [candidates[0]]
  }
  requireField(wrapped.length === 1)
  return values(value[wrapped[0]], fields, depth + 1)
}

function matchesMetadata(value, record) {
  const paths = values(value, pathKeys)
  const matches = paths.filter(
    (p) => p.normalize('NFC').toUpperCase() === record.ref.normalize('NFC').toUpperCase(),
  )
  requireField(matches.length === 1 && matches[0] === record.ref)
  function checkRow(row) {
    if (!row || typeof row !== 'object') return
    if (Array.isArray(row)) return row.forEach(checkRow)
    if (Object.hasOwn(row, 'bondNumber')) requireField(row.bondNumber === record.number)
    if (pathKeys.some((k) => row[k] === record.ref)) {
      if (Object.hasOwn(row, 'path_lower')) requireField(row.path_lower === record.ref.toLowerCase())
      if (Object.hasOwn(row, 'pathLower')) requireField(row.pathLower === record.ref.toLowerCase())
      for (const k of ['fileName', 'name'])
        if (Object.hasOwn(row, k)) requireField(row[k] === record.ref.split('/').at(-1))
    }
    for (const k of envelopes) if (Object.hasOwn(row, k)) checkRow(row[k])
  }
  checkRow(value)
}

function contentUrl(value, record) {
  // Check any echoed identifiers on the returned link and on Dropbox metadata.
  function checkLink(row, depth = 0) {
    requireField(depth < 7)
    if (!row || typeof row !== 'object') return
    if (Array.isArray(row)) return row.forEach((x) => checkLink(x, depth + 1))
    for (const field of pathKeys) if (Object.hasOwn(row, field)) requireField(row[field] === record.ref)
    if (Object.hasOwn(row, 'path_lower')) requireField(row.path_lower === record.ref.toLowerCase())
    if (Object.hasOwn(row, 'pathLower')) requireField(row.pathLower === record.ref.toLowerCase())
    if (Object.hasOwn(row, 'bondNumber')) requireField(row.bondNumber === record.number)
    for (const field of ['fileName', 'name'])
      if (Object.hasOwn(row, field)) requireField(row[field] === record.ref.split('/').at(-1))
    for (const field of [...envelopes, 'metadata'])
      if (Object.hasOwn(row, field)) checkLink(row[field], depth + 1)
  }
  checkLink(value)
  const links = values(value, ['link', 'temporaryLink', 'temporary_link', 'url'])
  requireField(links.length === 1)
  const url = URL.parse(links[0])
  requireField(url && url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash)
  requireField(/^(?:[a-z0-9-]+\.)*dropboxusercontent\.com$/.test(url.hostname) && url.pathname !== '/')
  return url
}

async function readBounded(response, max) {
  const header = response.headers.get('content-length')
  if (header !== null && (!/^\d+$/.test(header) || Number(header) > max)) {
    await response.body?.cancel()
    throw new ReadError('invalid')
  }
  requireField(response.body)
  const chunks = []
  let total = 0
  for await (const chunk of response.body) {
    total += chunk.byteLength
    requireField(total <= max)
    chunks.push(chunk)
  }
  requireField(total > 0)
  if (header !== null && !response.headers.get('content-encoding')) requireField(Number(header) === total)
  return Buffer.concat(chunks, total)
}

export function qaSource({ origin, token, request = fetch }) {
  const base = URL.parse(origin)
  requireField(
    base &&
      base.protocol === 'https:' &&
      !base.username &&
      !base.password &&
      !base.port &&
      base.pathname === '/' &&
      !base.search &&
      !base.hash,
  )
  requireField(typeof token === 'string' && /^[a-zA-Z0-9._~+/-]+=*$/.test(token) && token.length <= 16384)
  const api = (resource, field, value) => {
    const url = new URL('/api/v1/bonds/' + resource, base.origin)
    url.searchParams.set(field, value)
    return url
  }
  async function read(url, kind) {
    const binary = kind === 'pdf'
    const headers = binary
      ? { Accept: 'application/pdf, application/octet-stream' }
      : { Accept: 'application/json, text/plain', Authorization: 'Bearer ' + token }
    if (!binary) requireField(url.origin === base.origin)
    const r = await request(url, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers,
      signal: AbortSignal.timeout(binary ? 90000 : 20000),
    })
    if (r.status !== 200 || r.redirected) {
      await r.body?.cancel()
      if ([401, 403].includes(r.status)) throw new ReadError('denied')
      if (r.status === 429) throw new ReadError('limited')
      if (r.status === 404) throw new ReadError('missing')
      throw new ReadError('failed')
    }
    const type = r.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (binary) {
      requireField(['application/pdf', 'application/octet-stream'].includes(type))
      const bytes = await readBounded(r, maxPdf)
      requireField(
        /^%PDF-(?:1\.[0-7]|2\.0)\s/.test(bytes.subarray(0, 10).toString('latin1')) &&
          /%%EOF\s*$/.test(bytes.subarray(-1024).toString('latin1')),
      )
      return bytes
    }
    const raw = (await readBounded(r, maxMetadata)).toString('utf8').trim()
    if (type === 'text/plain' && kind === 'link' && raw.startsWith('https://')) return raw
    requireField(type === 'application/json' || type?.endsWith('+json'))
    try {
      return JSON.parse(raw)
    } catch {
      throw new ReadError('invalid')
    }
  }
  return async (record) => {
    try {
      validateRef(record)
      const list = await read(api('get-files', 'bondNumber', record.number), 'metadata')
      matchesMetadata(list, record)
      const link = await read(api('get-file-temporary-link', 'path', record.ref), 'link')
      return await read(contentUrl(link, record), 'pdf')
    } catch (e) {
      // Neither HTTP exceptions nor response text are safe for logs.
      throw new Error(e instanceof ReadError ? e.message : 'failed')
    }
  }
}
