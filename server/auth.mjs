import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { check } from './store.mjs'

const derive = promisify(scrypt)
const cost = { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }
const roles = ['Administrator', 'Staff', 'Viewer']

export async function hashPassword(password) {
  check(password.length >= 12, 'Use at least 12 characters.')
  const salt = randomBytes(16)
  const key = await derive(password, salt, 64, cost)
  return 'scrypt-v1:' + salt.toString('hex') + ':' + key.toString('hex')
}

export function authenticator(filename, { preview = false, demoEditing = false, now = Date.now } = {}) {
  if (preview) check(filename, 'Preview requires a user directory.')
  if (filename === undefined) return () => ({ id: 'demo', name: 'Avery Ellis', role: 'Administrator' })
  const users = JSON.parse(readFileSync(filename, 'utf8'))
  check(Array.isArray(users) && users.length, 'Provide a non-empty list of users.')
  const byId = new Map()
  for (const { id, name, role, hash, expiresAt, demoProfile } of users) {
    check(
      typeof id === 'string' &&
        /^[a-zA-Z0-9_.@-]{1,128}$/.test(id) &&
        !byId.has(id) &&
        typeof name === 'string' &&
        name.trim() &&
        roles.includes(role) &&
        /^scrypt-v1:[0-9a-f]{32}:[0-9a-f]{128}$/.test(hash),
      'Check user ID, name, role and password hash.',
    )
    // A deployment can bind an expiring demo Staff login to a directory ID.
    // Never silently treat an invalid or unsupported binding as an operator.
    if (demoProfile !== undefined)
      check(
        preview &&
          demoEditing &&
          role === 'Staff' &&
          typeof demoProfile === 'string' &&
          /^[a-zA-Z0-9_-]{1,64}$/.test(demoProfile),
        'Invalid demo profile binding.',
      )
    let expiry = Infinity
    if (preview || expiresAt !== undefined) {
      expiry = Date.parse(expiresAt)
      check(
        typeof expiresAt === 'string' &&
          Number.isFinite(expiry) &&
          new Date(expiry).toISOString() === expiresAt &&
          (!preview ||
            ((role === 'Viewer' || (demoEditing === true && role === 'Staff')) &&
              expiry <= now() + 30 * 86400000)),
        'Check account expiration and preview permissions.',
      )
    }
    const [, salt, key] = hash.split(':')
    byId.set(id, {
      user: { id, name, role, ...(demoProfile ? { demoProfile } : {}) },
      expiry,
      salt: Buffer.from(salt, 'hex'),
      key: Buffer.from(key, 'hex'),
    })
  }

  // Do not keep plaintext credentials. A process-local verifier avoids repeating
  // the full password KDF for each browser request after a successful challenge.
  const secret = randomBytes(32)
  let inFlight = 0
  return async (authorization = '') => {
    if (!/^Basic [a-z0-9+/=]+$/i.test(authorization)) return null
    const plain = Buffer.from(authorization.slice(6), 'base64').toString('utf8')
    const separator = plain.indexOf(':')
    if (separator < 1) return null
    const account = byId.get(plain.slice(0, separator))
    const digest = createHmac('sha256', secret).update(plain).digest()
    if (account?.digest && timingSafeEqual(account.digest, digest))
      return now() < account.expiry ? account.user : null
    check(inFlight < 2, 'Server busy. Please try again.', 429)
    inFlight++
    try {
      const params = account ?? byId.values().next().value
      const key = await derive(plain.slice(separator + 1), params.salt, 64, cost)
      if (!timingSafeEqual(key, params.key) || !account || now() >= account.expiry) return null
      account.digest = digest
      return account.user
    } finally {
      inFlight--
    }
  }
}
