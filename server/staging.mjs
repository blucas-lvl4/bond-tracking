import { randomBytes, createHash } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { storageKey } from './keys.mjs'
import { Store, check } from './store.mjs'

const cookie = '__Host-bond-pilot'
const digest = (value) => createHash('sha256').update(value).digest('hex')
const lifetime = 12 * 60 * 60
export function stagingStore(dir) {
  const { BOND_KEY_FILE: key, BOND_USERS_FILE, BOND_S3_BUCKET } = process.env
  if (!key || BOND_USERS_FILE !== undefined || BOND_S3_BUCKET)
    throw new Error('Use isolated staging settings.')
  if (!existsSync(key)) {
    if (existsSync(join(dir, 'bonds.sqlite'))) throw new Error('Restore the staging key.')
    writeFileSync(key, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
  }
  const store = new Store(dir, null, storageKey(dir, false))
  store.staging = true
  store.db.exec(`CREATE TABLE IF NOT EXISTS browsers(
    id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, actor TEXT, expires INTEGER NOT NULL
  )`)
  return store
}

export function approve(store, id, actor) {
  check(
    store.staging && /^[a-f0-9]{12}$/.test(id || '') && /^[a-zA-Z0-9_.@-]{1,64}$/.test(actor || ''),
    'Provide the displayed request ID and your operator name.',
  )
  store.transaction(() => {
    const result = store.db
      .prepare('UPDATE browsers SET actor=?,expires=? WHERE id=? AND actor IS NULL AND expires>?')
      .run(actor, Date.now() + lifetime * 1000, id, Date.now())
    check(result.changes === 1, 'Unknown, approved or expired request.')
    store.audit({ id: 'stage:' + actor, name: actor }, 'Approved staging browser', id)
  })
}

export function stagingUser(store, req, res, route) {
  check(req.headers.host === 'bond-staging.localhost:4291', 'Use the local staging address.', 403)
  const now = Date.now()
  const token = req.headers.cookie
    ?.split(/;\s*/)
    .find((item) => item.startsWith(cookie + '='))
    ?.slice(cookie.length + 1)
  const device =
    token &&
    store.db.prepare('SELECT id,actor FROM browsers WHERE digest=? AND expires>?').get(digest(token), now)
  const user = device?.actor
    ? { id: 'stage:' + device.actor, name: device.actor, role: 'Administrator' }
    : null
  if (user && route === '/api/signout' && req.method === 'POST') {
    store.db.prepare('DELETE FROM browsers WHERE id=?').run(device.id)
    store.audit(user, 'Signed out of staging', device.id)
    res.setHeader('Set-Cookie', cookie + '=; HttpOnly; Secure; Path=/; SameSite=Strict; Max-Age=0')
    res.writeHead(204)
    res.end()
    return null
  }
  if (user) return user
  check(route === '/' && req.method === 'GET', 'Open the staging home page to pair this browser.', 401)
  const id = device?.id || randomBytes(6).toString('hex')
  if (!device) {
    const secret = randomBytes(32).toString('hex')
    store.db.prepare('DELETE FROM browsers WHERE expires<=?').run(now)
    store.db
      .prepare('INSERT INTO browsers(id,digest,expires) VALUES(?,?,?)')
      .run(id, digest(secret), now + 600000)
    store.audit({ id: 'anonymous', name: 'Anonymous' }, 'Requested staging access', id)
    res.setHeader(
      'Set-Cookie',
      cookie + '=' + secret + '; HttpOnly; Secure; Path=/; SameSite=Strict; Max-Age=' + lifetime,
    )
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Pair browser · Bond Services</title>
    <style>body{background:#0e1827;color:#e9f1ff;font:16px/1.6 system-ui;max-width:38rem;margin:15vh auto;padding:2em}b{color:#75dbca}code{display:block;overflow-wrap:anywhere;padding:1em;background:#17293f;border-radius:10px}a{display:inline-block;margin-top:2em;background:#75dbca;padding:.5em 1em;text-decoration:none;color:#0e1827;font-weight:600;border-radius:8px}</style>
    <b>BOND SERVICES &nbsp; / &nbsp; STAGING</b><h1>Pair this browser</h1>
    <p>Request <b>${id}</b> expires in 10 minutes. Run this command from the project folder. Replace YOUR_NAME with your operator name for the audit log. This grants staging administrator access for up to 12 hours.</p>
    <code>docker compose -f compose.staging.yaml exec app node server/approve.mjs ${id} YOUR_NAME</code>
    <a href="/">Continue to staging</a></html>`)
  return null
}
