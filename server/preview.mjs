// Separate entry point for expiring accounts on synthetic data only.
import { existsSync } from 'node:fs'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app } from './app.mjs'
import { authenticator } from './auth.mjs'
import { storageKey, subkey } from './keys.mjs'
import { seed } from './seed.mjs'
import { Store, check } from './store.mjs'

// The private proxy supplies the final address. Bound memory even for many clients.
export function limitPreviewAttempts(authenticate, now = Date.now) {
  const failures = new Map()
  return async (authorization, forwardedFor = '') => {
    if (!authorization) return null
    const time = now()
    const ip = forwardedFor.split(',').at(-1).trim()
    if (failures.size >= 1024) {
      for (const [id, item] of failures) if (item.until <= time) failures.delete(id)
    }
    const id = isIP(ip) && (failures.size < 1024 || failures.has(ip)) ? ip : 'other'
    const previous = failures.get(id)
    check(!previous || previous.until <= time || previous.count < 6, 'Try again later.', 429)
    const user = await authenticate(authorization)
    if (user) failures.delete(id)
    else {
      const entry = failures.get(id)
      if (entry && entry.until > time) entry.count++
      else failures.set(id, { count: 1, until: time + 60000 })
    }
    return user
  }
}

export function previewServer(dir, dist = 'dist') {
  const { BOND_USERS_FILE, BOND_KEY_FILE, BOND_STAGING, BOND_S3_BUCKET, BOND_S3_REGION, BOND_S3_ENDPOINT } =
    process.env
  check(
    dir &&
      BOND_USERS_FILE &&
      BOND_KEY_FILE &&
      !BOND_STAGING &&
      !BOND_S3_BUCKET &&
      !BOND_S3_REGION &&
      !BOND_S3_ENDPOINT,
    'Set dedicated preview credentials, key and storage.',
  )
  check(
    !existsSync(join(dir, 'demo.sqlite')) && !existsSync(join(dir, 'bonds.sqlite')),
    'Use a separate preview volume.',
  )
  const demoEditing = process.env.BOND_DEMO_EDITING === '1'
  const authenticate = limitPreviewAttempts(authenticator(BOND_USERS_FILE, { preview: true, demoEditing }))
  const key = storageKey(dir, false)
  const store = new Store(join(dir, 'preview'), seed, subkey(key, true, 'viewer-preview'))
  store.preview = true
  let editor
  try {
    // No editor writes, file metadata or audit details enter the viewer database.
    if (demoEditing) {
      editor = new Store(join(dir, 'editor'), seed, subkey(key, true, 'editor-preview'))
      editor.preview = true
    }
    const server = app(store, authenticate, dist, editor)
    server.on('close', () => {
      store.db.close()
      editor?.db.close()
    })
    return server
  } catch (error) {
    store.db.close()
    editor?.db.close()
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  try {
    const { HOST = '127.0.0.1', PORT = '3000', DATA_DIR } = process.env
    const server = previewServer(DATA_DIR)
    server.listen(Number(PORT), HOST, () => console.log('Bond Services sample preview started.'))
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close())
  } catch {
    // Configuration errors can include portions of the user directory or local paths.
    console.error('Preview failed to start. Check the viewer accounts, key and dedicated data directory.')
    process.exitCode = 1
  }
}
