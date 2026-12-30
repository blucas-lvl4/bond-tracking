// Create a verifier from a protected password input. Never echo the password.
import { writeFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { hashPassword } from '../server/auth.mjs'

process.umask(0o077)
try {
  const [id, path, days = '7', role = 'Viewer'] = process.argv.slice(2)
  if (
    !id ||
    !/^[A-Za-z0-9_.@-]{1,64}$/.test(id) ||
    !isAbsolute(path) ||
    !/^(?:[1-9]|[12]\d|30)$/.test(days) ||
    !['Viewer', 'Staff'].includes(role) ||
    process.argv.length > 6 ||
    process.stdin.isTTY
  )
    throw new Error()
  let input = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) {
    input += chunk
    if (input.length > 512) throw new Error()
  }
  const password = input.replace(/\r?\n$/, '')
  if (!/^[!-~]{20,256}$/.test(password)) throw new Error()
  const expiresAt = new Date(Date.now() + Number(days) * 86400000).toISOString()
  const viewer = { id, name: id, role, expiresAt, hash: await hashPassword(password) }
  writeFileSync(path, JSON.stringify([viewer]) + '\n', { flag: 'wx', mode: 0o600 })
  console.log(JSON.stringify({ id, role, expiresAt }))
} catch {
  console.error(
    'Provide a demo ID, new absolute output path, 1–30 days, optional Viewer or Staff role and a 20–256 character random password via stdin.',
  )
  process.exitCode = 1
}
