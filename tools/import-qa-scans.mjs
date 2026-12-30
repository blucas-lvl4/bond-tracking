import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { qaSource } from './qa-source.mjs'

const messages = {
  failed: 'QA read or isolated staging job failed.',
  invalid: 'Invalid reference, file, or response format.',
  denied: 'QA or the file provider denied this read. Check approved access.',
  limited: 'Source rate limit or staging memory limit reached.',
  missing: 'Source file missing.',
  access: 'Use an authorized owner-only access file with the API origin and read-only token.',
  usage: 'Provide a QA batch ID and --access-file /absolute/path with optional --sample or --apply.',
}
const reason = (code) => (typeof code === 'string' && Object.hasOwn(messages, code) ? code : 'failed')
const counters = [
  'references',
  'linked',
  'sourceChecked',
  'ready',
  'uploaded',
  'verified',
  'missing',
  'invalid',
  'conflicts',
  'failed',
  'pending',
]

// An approved operator supplies a short-lived credential and its exact service
// origin together. No tokens in argv, environment, Docker, URL, or output.
export async function readAccess(file) {
  let handle
  try {
    if (!isAbsolute(file)) throw new Error()
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const st = await handle.stat()
    if (
      !st.isFile() ||
      st.uid !== process.getuid() ||
      st.mode & 0o077 ||
      st.nlink !== 1 ||
      !st.size ||
      st.size > 20000
    )
      throw new Error()
    const { origin, token } = JSON.parse(await handle.readFile('utf8'))
    if (typeof origin !== 'string' || typeof token !== 'string') throw new Error()
    return qaSource({ origin, token })
  } catch {
    throw new Error('access')
  } finally {
    await handle?.close()
  }
}

export async function relay({ fromStaging, toStaging, source, sample = false }) {
  const lines = createInterface({ input: fromStaging, crlfDelay: Infinity })
  const seen = new Set()
  let report, stopped
  try {
    for await (const line of lines) {
      if (report || line.length > 32000) throw new Error('failed')
      const item = JSON.parse(line)
      if (item.type === 'error') throw new Error(reason(item.reason))
      if (stopped) throw new Error(stopped)
      if (item.type === 'summary') {
        report = {}
        for (const k of counters) {
          const n = item.report?.[k]
          if (!Number.isSafeInteger(n) || n < 0 || n > 85) throw new Error('failed')
          report[k] = n
        }
        if (report.references !== seen.size || report.pending + report.verified !== report.references)
          throw new Error('failed')
        continue
      }
      if (
        item.type !== 'read' ||
        typeof item.number !== 'string' ||
        typeof item.ref !== 'string' ||
        seen.has(item.ref) ||
        seen.size >= (sample ? 1 : 85)
      )
        throw new Error('failed')
      seen.add(item.ref)
      let frame
      try {
        const pdf = await source({ number: item.number, ref: item.ref })
        frame = { type: 'file', base64: pdf.toString('base64') }
        pdf.fill(0)
      } catch (e) {
        const code = reason(e.message)
        frame = { type: 'error', reason: code }
        if (!['missing', 'invalid'].includes(code)) stopped = code
      }
      if (!toStaging.write(JSON.stringify(frame) + '\n')) await once(toStaging, 'drain')
    }
    if (!report) throw new Error(stopped || 'failed')
    return report
  } finally {
    lines.close()
    toStaging.end()
  }
}

async function run() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { 'access-file': { type: 'string' }, sample: { type: 'boolean' }, apply: { type: 'boolean' } },
  })
  if (
    positionals.length !== 1 ||
    !/^[0-9a-f-]{36}$/.test(positionals[0]) ||
    (values.sample && values.apply) ||
    !values['access-file']
  )
    throw new Error('usage')
  if (process.env.NODE_DEBUG || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error('access')
  const source = await readAccess(values['access-file'])
  const child = spawn(
    'docker',
    [
      'compose',
      '-f',
      'compose.staging.yaml',
      '-f',
      'compose.scan-api.yaml',
      'run',
      '--rm',
      '--no-deps',
      '-T',
      'app',
      'node',
      'server/scan-stream.mjs',
      positionals[0],
      ...(values.sample ? ['--sample'] : values.apply ? ['--apply'] : []),
    ],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['pipe', 'pipe', 'ignore'] },
  )
  const exited = new Promise((resolve) => {
    child.once('error', () => resolve(1))
    child.once('close', (code) => resolve(code))
  })
  child.stdin.on('error', () => child.stdout.destroy())
  try {
    const report = await relay({
      fromStaging: child.stdout,
      toStaging: child.stdin,
      source,
      sample: values.sample,
    })
    if ((await exited) !== 0) throw new Error('failed')
    console.log(JSON.stringify(report))
    if (
      report.failed ||
      report.invalid ||
      report.conflicts ||
      report.missing ||
      (values.apply && report.pending)
    )
      process.exitCode = 1
  } finally {
    if (child.exitCode === null) child.kill()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((e) => {
    console.error(messages[reason(e.message)])
    process.exitCode = 1
  })
}
