import { readFileSync } from 'node:fs'
import { hashPassword } from './auth.mjs'

if (process.stdin.isTTY) {
  console.error('Pipe a password to stdin. Do not pass passwords as arguments.')
  process.exitCode = 1
} else {
  console.log(await hashPassword(readFileSync(0, 'utf8').replace(/\r?\n$/, '')))
}
