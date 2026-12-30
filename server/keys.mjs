import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes, hkdfSync } from 'node:crypto'
import { join } from 'node:path'

export function storageKey(dir, demo) {
  let path = process.env.BOND_KEY_FILE
  if (!path) {
    if (!demo) throw new Error('Authenticated storage requires BOND_KEY_FILE.')
    const keys = process.env.DEMO_KEY_DIR || './.secrets'
    path = join(keys, 'demo.key')
    if (!existsSync(path)) {
      if (existsSync(join(dir, 'demo.sqlite')))
        throw new Error('Restore the existing demo key before starting.')
      mkdirSync(keys, { recursive: true, mode: 0o700 })
      writeFileSync(path, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
    }
  }
  const value = readFileSync(path, 'utf8').trim()
  if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error('Expected a 32-byte hex storage key.')
  return Buffer.from(value, 'hex')
}

export function subkey(root, demo, purpose) {
  if (!Buffer.isBuffer(root) || root.length !== 32) throw new Error('Missing storage key')
  return Buffer.from(hkdfSync('sha256', root, 'bond-services-v1', (demo ? 'demo:' : 'live:') + purpose, 32))
}
