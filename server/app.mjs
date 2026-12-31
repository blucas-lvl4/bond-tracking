import { deposit } from './intake.mjs'
import { stagingUser } from './staging.mjs'
import * as imports from './imports.mjs'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { perform } from './actions.mjs'
import {
  actingUser,
  checkBond,
  editableDemo,
  profileHistory,
  profileRecent,
  requireGrant,
  resolveAccess,
  workspace,
} from './access.mjs'
import { check, Problem } from './store.mjs'

const mime = {
  '.js': 'text/javascript',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
}
const anonymous = { id: 'anonymous', name: 'Anonymous' }
const jsonLimit = 44 * 1024 * 1024
const documentPath = /^\/api\/documents\/([a-z0-9-]+)$/i
const demoActions = new Set([
  'adminuser',
  'admincode',
  'adminrole',
  'adminoffice',
  'bond',
  'noticedate',
  'bondarchive',
  'ewheel',
  'party',
  'partyarchive',
  'partymerge',
  'note',
  'issue',
  'renew',
  'document',
  'scanlabel',
  'invoice',
  'entry',
  'receipts',
  'bulkarchive',
  'receiptupdate',
  'ledgerbatch',
  'reference',
  'referencearchive',
])

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function readJson(req, limit = jsonLimit) {
  check(/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type'] ?? ''), 'Send JSON data.', 415)
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    check(size <= limit, 'Request too large.', 413)
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Problem('Invalid JSON.')
  }
}

function staticFile(path, res, dir) {
  // Never serve the project root, a database file, or user uploads as active content.
  if (path === '/favicon.ico' || /^\/apple-touch-icon(?:-[\da-z-]+)?\.png$/.test(path)) {
    res.writeHead(302, { Location: '/shield.svg' })
    return res.end()
  }
  const root = resolve(dir)
  const file = resolve(root, '.' + (extname(path) ? path : '/index.html'))
  const type = mime[extname(file)]
  check(file.startsWith(root + sep) && type, 'File not found.', 404)
  let bytes
  try {
    bytes = readFileSync(file)
  } catch {
    throw new Problem(
      file === resolve(root, 'index.html')
        ? 'Web build not found. Run npm run build.'
        : 'Static resource not found (' + extname(file) + ').',
      404,
    )
  }
  res.writeHead(200, { 'Content-Type': type })
  res.end(bytes)
}

export function app(primary, authenticate, dist = 'dist', editor) {
  let receivingLargeBody = false
  return createServer(async (req, res) => {
    let store = primary
    let holdingUpload = false
    let user = anonymous
    let route = 'request'
    let attempted = ''
    let bondId = ''
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self'" +
        (store.staging || store.preview ? '' : ' wss:') +
        "; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    )
    try {
      const url = new URL(req.url, 'http://localhost')
      route = url.pathname
      if (route === '/health' && req.method === 'GET') return json(res, 200, { ok: true })
      if (store.preview) {
        // The TLS proxy is the only peer allowed to reach the preview listener.
        check(req.headers['x-forwarded-proto'] === 'https', 'HTTPS required.', 403)
        res.setHeader('X-Robots-Tag', 'noindex, nofollow')
      }
      if (route.startsWith('/api/')) {
        const site = req.headers['sec-fetch-site']
        check(!site || site === 'same-origin' || site === 'none', 'Cross-origin request blocked.', 403)
      }
      if (store.staging && route === '/intake') return await deposit(store, req, res)
      if (store.staging) {
        const operator = stagingUser(store, req, res, route)
        if (!operator) return
        user = operator
      } else
        user = (await authenticate(req.headers.authorization, req.headers['x-forwarded-for'])) || anonymous
      if (user === anonymous) {
        res.setHeader('WWW-Authenticate', 'Basic realm="Bond Services", charset="UTF-8"')
        throw new Problem('Sign in to Bond Services.', 401)
      }
      const editing = !!(primary.preview && editor && user.role === 'Staff')
      if (primary.preview) {
        if (editing) store = editor
        check(
          (editing || user.role === 'Viewer') && store.preview && store.demo && !store.staging,
          'Preview access denied.',
          403,
        )
        check(
          route !== '/intake' &&
            (!route.startsWith('/api/') ||
              (editing && documentPath.test(route)) ||
              ['/api/data', '/api/recent', '/api/audit', '/api/action'].includes(route)),
          'Unavailable in preview.',
          403,
        )
      }
      const account = user
      const asProfile = () => {
        const requested = req.headers['x-demo-profile']
        return actingUser(account, resolveAccess(store, account, requested))
      }
      if (route.startsWith('/api/')) user = asProfile()
      if (route === '/api/imports' || route.startsWith('/api/imports/')) {
        check(
          store.staging && !store.demo && user.role === 'Administrator',
          'Staging administrator required.',
          403,
        )
        if (route === '/api/imports' && req.method === 'GET')
          return json(res, 200, imports.history(store, user))
        if (route === '/api/imports/progress' && req.method === 'GET') {
          const { migrationProgress } = await import('./progress.mjs')
          return json(res, 200, migrationProgress(store, user))
        }
        const op = route.split('/').at(-1)
        check(
          ['preview', 'apply', 'rollback'].includes(op) &&
            route === '/api/imports/' + op &&
            req.method === 'POST',
          'Invalid import request.',
          405,
        )
        attempted = op
        return json(res, 200, imports[op](store, user, await readJson(req)))
      }
      if (route === '/api/action' && req.method === 'POST') {
        const limit = store.preview && !editing ? 32 * 1024 : jsonLimit
        const size = Number(req.headers['content-length'])
        check(!Number.isFinite(size) || size <= limit, 'Request too large.', 413)
        // Bound large base64 requests on the small demo host. Short audit and
        // editing requests can still proceed during an upload.
        const large = editing && (!Number.isFinite(size) || size > 512 * 1024)
        if (large) {
          check(!receivingLargeBody, 'Another upload is in progress. Try again shortly.', 429)
          receivingLargeBody = true
          holdingUpload = true
        }
        const body = await readJson(req, limit)
        // A profile can be disabled or reassigned while an upload is arriving.
        user = asProfile()
        const candidate =
          body?.payload?.bondId ||
          (['bond', 'issue', 'renew', 'noticedate'].includes(body?.action) && body?.payload?.id)
        if (typeof candidate === 'string' && candidate.length < 128) bondId = candidate
        if (typeof body?.action === 'string' && /^[a-z]{1,32}$/.test(body.action)) attempted = body.action
        if (store.preview && body?.action !== 'log') {
          check(editing, 'Read-only preview.', 403)
          check(demoActions.has(body?.action), 'Unavailable in this demo.', 403)
        }
        const id = await perform(store, user, body?.action, body?.payload)
        return json(res, 200, { id })
      }
      check(['GET', 'HEAD'].includes(req.method), 'Method not allowed.', 405)
      if (route === '/api/import-index') {
        check(!user.access, 'Index unavailable for a demo profile.', 403)
        const raw = url.searchParams.get('offset') || '0'
        check(/^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)), 'Invalid offset.')
        const offset = Number(raw)
        store.audit(user, 'Read migration index', 'Offset ' + offset)
        return json(res, 200, store.importIndex(user, offset))
      }
      if (route === '/api/data') {
        store.audit(user, 'Viewed workspace', 'Bond Services')
        return json(res, 200, workspace(store, user))
      }
      if (route === '/api/recent') {
        const office = url.searchParams.get('office') || ''
        check(office.length <= 120, 'Invalid office.')
        if (url.searchParams.get('viewed') === '1') {
          const records = store.viewedBonds(user, office)
          store.audit(user, 'Viewed recent bonds', office || 'All offices')
          return json(res, 200, records)
        }
        store.audit(user, 'Viewed recent activity', office || 'All offices')
        return json(res, 200, profileRecent(store, user.access, office))
      }
      if (route === '/api/audit') {
        requireGrant(user.access, 'audit.read')
        if (url.searchParams.has('partyId') || url.searchParams.has('referenceId')) {
          check(editableDemo(store, user), 'Directory history requires the editable demo.', 403)
          requireGrant(user.access, 'system.manage')
          const kind = url.searchParams.has('partyId') ? 'party' : 'reference'
          const id = url.searchParams.get(kind + 'Id')
          check(
            url.searchParams.size === 1 && /^[a-z0-9_-]{1,128}$/i.test(id),
            'Specify one valid directory ID without any other filters.',
          )
          const item = store.read(kind, id)
          store.audit(user, 'Viewed ' + kind + ' history', item.name + ' (' + item.id + ')')
          return json(res, 200, store.directoryHistory(kind, item.id))
        }
        bondId = url.searchParams.get('bondId') || ''
        check(bondId.length <= 128, 'Invalid bond ID.')
        if (bondId) checkBond(store, user.access, bondId)
        const bond = bondId && store.read('bond', bondId)
        store.audit(user, 'Viewed audit log', bond ? bond.number || bond.caseNumber : 'All records', {
          bondId,
        })
        const history = profileHistory(store, user.access, bondId)
        // An unbound viewer can read general sample events but has no access
        // to maintenance-only agency details or rates through their diffs.
        return json(
          res,
          200,
          store.demo && !editableDemo(store, user)
            ? history.filter((e) => e.entity !== 'reference')
            : history,
        )
      }
      const match = route.match(documentPath)
      if (match) {
        requireGrant(user.access, 'files.read')
        const file = store.read('document', match[1])
        bondId = file.bondId
        checkBond(store, user.access, bondId)
        check(!store.read('bond', bondId).archive, 'File unavailable on an archived bond.', 404)
        const content = await store.vault.get(file)
        user = asProfile()
        requireGrant(user.access, 'files.read')
        checkBond(store, user.access, bondId)
        check(!store.read('bond', bondId).archive, 'File unavailable on an archived bond.', 404)
        check(content, 'File not found.', 404)
        store.audit(user, 'Downloaded document', file.name, {
          bondId: file.bondId,
          entity: 'document',
          entityId: file.id,
        })
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition':
            "attachment; filename*=UTF-8''" +
            encodeURIComponent(file.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16)),
        })
        return res.end(content)
      }
      check(!route.startsWith('/api/'), 'Unknown endpoint.', 404)
      if (extname(route) === '.html' || !extname(route))
        store.audit(user, 'Opened application', 'Bond Services')
      staticFile(route, res, dist)
    } catch (error) {
      const status = error instanceof Problem ? error.status : 500
      if (status === 500) console.error('Request failed:', error.code || error.name)
      const message = status === 500 ? 'Unable to complete this operation.' : error.message
      try {
        if (status === 401) {
          if (store.staging) store.audit(anonymous, 'Rejected staging access', 'Bond Services')
          else if (req.headers.authorization) store.audit(anonymous, 'Failed sign-in', 'Bond Services')
        } else if (!store.preview || user !== anonymous) {
          store.audit(user, 'Rejected ' + (attempted || 'request'), message, { bondId: bondId.slice(0, 128) })
        }
      } catch {
        console.error('Failed to record rejected request.')
      }
      if (!res.headersSent) json(res, status, { error: message })
      else res.destroy()
    } finally {
      if (holdingUpload) receivingLargeBody = false
    }
  })
}
