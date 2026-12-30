// Append-only source snapshots, separate from operational records and the pilot.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stagingStore } from './staging.mjs'
import { check } from './store.mjs'

const operator = { id: 'system:archive', name: 'Local migration archive' }
const maxBatch = 32 * 1024 * 1024
const maxRow = 8 * 1024 * 1024
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const text = (v) => typeof v === 'string' && !v.includes('\0')
const nonempty = (v) => text(v) && !!v.trim()
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const positive = (n) => Number.isSafeInteger(n) && n >= 1

function guard(store) {
  check(store.staging === true && store.demo === false, 'Encrypted staging only.', 403)
}

function schema(store) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS archive_runs(
      archiveId TEXT PRIMARY KEY, label TEXT NOT NULL, expected INTEGER NOT NULL CHECK(expected>0),
      captured INTEGER NOT NULL DEFAULT 0, nextOrdinal INTEGER DEFAULT 1,
      notes INTEGER NOT NULL DEFAULT 0, ledger INTEGER NOT NULL DEFAULT 0, invoices INTEGER NOT NULL DEFAULT 0,
      files INTEGER NOT NULL DEFAULT 0, gaps INTEGER NOT NULL DEFAULT 0, held INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_snapshots(
      archiveId TEXT NOT NULL REFERENCES archive_runs(archiveId), ordinal INTEGER NOT NULL,
      legacyId TEXT NOT NULL COLLATE NOCASE, digest TEXT NOT NULL, held INTEGER NOT NULL CHECK(held IN (0,1)),
      payload TEXT NOT NULL CHECK(json_valid(payload)), capturedAt TEXT NOT NULL,
      PRIMARY KEY(archiveId,digest)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS archive_position ON archive_snapshots(archiveId,ordinal) WHERE held=0;
    CREATE UNIQUE INDEX IF NOT EXISTS archive_identity ON archive_snapshots(archiveId,legacyId) WHERE held=0;
    CREATE TRIGGER IF NOT EXISTS archive_no_update BEFORE UPDATE ON archive_snapshots
      BEGIN SELECT RAISE(ABORT, 'Source archive is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS archive_no_delete BEFORE DELETE ON archive_snapshots
      BEGIN SELECT RAISE(ABORT, 'Source archive is append-only'); END;
  `)
}

// Materialized counters keep the progress view independent of payload size.
const summary = 'SELECT *, expected-captured AS remaining FROM archive_runs'
export function archiveStatus(store) {
  guard(store)
  if (!store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='archive_runs'").get())
    return []
  return store.db.prepare(summary + ' ORDER BY rowid DESC').all()
}

function status(store, id) {
  check(typeof id === 'string' && uuid.test(id), 'Invalid archive ID.')
  const run = store.db.prepare(summary + ' WHERE archiveId=?').get(id)
  check(run, 'Unknown archive.')
  return run
}

function audit(store, archiveId, action, counts) {
  store.audit(operator, action, 'Local migration archive', {
    entity: 'archive',
    entityId: archiveId,
    changes: Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, [null, v]])),
  })
}

export function initArchive(store, label, expected) {
  guard(store)
  check(nonempty(label) && label.length <= 120 && !/[\r\n]/.test(label), 'Use a short scope label.')
  check(positive(expected), 'Expected total must be a positive integer.')
  return store.transaction(() => {
    schema(store)
    const id = randomUUID()
    const now = new Date().toISOString()
    store.db
      .prepare('INSERT INTO archive_runs(archiveId,label,expected,createdAt,updatedAt) VALUES(?,?,?,?,?)')
      .run(id, label, expected, now, now)
    audit(store, id, 'Started migration archive', { expected })
    return status(store, id)
  })
}

// Reject credential fields even in extra source metadata. Only permanent references belong here.
function safeLabel(value) {
  const k = value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  check(
    !/(password|passwd|passphrase|passcode|token|apikey|privatekey|accesskey|secret(?!ary)|cookie|credential|sessionid|bearer|signedurl|temporarylink|authorizationheader)/.test(
      k,
    ) && !['auth', 'authorization', 'pin', 'pwd', 'session', 'otp'].includes(k),
    'Omit credential columns.',
  )
}

function inspect(value, depth = 0) {
  check(depth <= 20, 'Snapshot nesting limit exceeded.')
  if (typeof value === 'string') {
    check(
      text(value) &&
        !/(?:^|\s)(?:bearer\s+\S+|(?:authorization|cookie|set-cookie)\s*:)|-----BEGIN [^\n]*PRIVATE KEY-----|[?&](?:token|access_token|sig|signature|x-amz-signature)=|https?:\/\/(?:[a-z0-9-]+\.)*dropboxusercontent\.com\//i.test(
          value,
        ),
      'Omit credentials and temporary URLs.',
    )
  } else if (Array.isArray(value)) {
    for (const item of value) inspect(item, depth + 1)
  } else if (object(value)) {
    for (const [k, v] of Object.entries(value)) {
      check(nonempty(k) && !['__proto__', 'constructor', 'prototype'].includes(k), 'Invalid metadata key.')
      safeLabel(k)
      if (/^(label|column|header)s?$/i.test(k)) {
        if (text(v)) safeLabel(v)
        if (Array.isArray(v)) for (const field of v) if (text(field)) safeLabel(field)
      }
      inspect(v, depth + 1)
    }
  } else
    check(
      value === null ||
        typeof value === 'boolean' ||
        (Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER),
      'Invalid metadata value.',
    )
}

function snapshot(row, expected) {
  check(object(row) && positive(row.ordinal) && row.ordinal <= expected, 'Invalid source ordinal.')
  check(
    nonempty(row.legacyId) &&
      row.legacyId.length <= 512 &&
      row.legacyId.trim() === row.legacyId &&
      text(row.number) &&
      text(row.caseNumber),
    'Use text identifiers.',
  )
  check(
    Array.isArray(row.fields) && row.fields.every((f) => object(f) && nonempty(f.label) && text(f.value)),
    'Use ordered fields with labels and text values.',
  )
  for (const grid of [row.notes, row.ledger, row.invoices]) {
    check(
      Array.isArray(grid) && grid.every((r) => Array.isArray(r) && r.length && r.every(text)),
      'Use ordered history rows with text cells.',
    )
    for (const cell of grid[0] ?? []) safeLabel(cell)
  }
  for (const list of [row.files, row.gaps])
    check(Array.isArray(list) && list.every(nonempty), 'Use lists of text references and gaps.')
  check(
    row.files.every((ref) => !/^[a-z]+:\/\//i.test(ref.trim())),
    'Use permanent source paths only.',
  )
  inspect(row)
  const payload = JSON.stringify(row)
  check(Buffer.byteLength(payload) <= maxRow, 'Snapshot exceeds 8 MiB.')
  // Ignore object key ordering on retry. Preserve all array ordering, whitespace and original values.
  const canonical = JSON.stringify(row, (_, v) =>
    object(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
  return { payload, digest: createHash('sha256').update(canonical).digest('hex') }
}

function ingest(store, id, rows, receipts) {
  const run = status(store, id)
  check(Array.isArray(rows) && rows.length && rows.length <= 500, 'Supply 1–500 records.')
  const db = store.db
  const lookup = db.prepare('SELECT held FROM archive_snapshots WHERE archiveId=? AND digest=?')
  const byOrdinal = db.prepare('SELECT 1 FROM archive_snapshots WHERE archiveId=? AND ordinal=? AND held=0')
  const byId = db.prepare('SELECT 1 FROM archive_snapshots WHERE archiveId=? AND legacyId=? AND held=0')
  const insert =
    db.prepare(`INSERT INTO archive_snapshots(archiveId,ordinal,legacyId,digest,held,payload,capturedAt)
    VALUES(?,?,?,?,?,?,?)`)
  const now = new Date().toISOString()
  const counts = { added: 0, replayed: 0, conflicts: 0 }
  let size = 1
  for (const row of rows) {
    const { digest, payload } = snapshot(row, run.expected)
    size += Buffer.byteLength(payload) + 1
    check(size <= maxBatch, 'Batch too large.')
    const replay = lookup.get(id, digest)
    if (replay) {
      counts.replayed++
      if (replay.held) counts.conflicts++
      continue
    }
    const held = !!(byOrdinal.get(id, row.ordinal) || byId.get(id, row.legacyId))
    insert.run(id, row.ordinal, row.legacyId, digest, +held, payload, now)
    if (held) {
      run.held++
      counts.conflicts++
      continue
    }
    run.captured++
    counts.added++
    for (const k of ['notes', 'ledger', 'invoices', 'files']) run[k] += row[k].length
    if (row.gaps.length) run.gaps++
  }
  // Advance a contiguous watermark with indexed lookups, even when pages arrived out of order.
  let next = run.nextOrdinal
  while (next !== null && next <= run.expected && byOrdinal.get(id, next)) next++
  db.prepare(
    `UPDATE archive_runs SET captured=?,nextOrdinal=?,notes=?,ledger=?,invoices=?,files=?,gaps=?,
    held=?,updatedAt=? WHERE archiveId=?`,
  ).run(
    run.captured,
    next > run.expected ? null : next,
    run.notes,
    run.ledger,
    run.invoices,
    run.files,
    run.gaps,
    run.held,
    now,
    id,
  )
  audit(store, id, receipts ? 'Archived local intake' : 'Archived offline export', {
    ...counts,
    receipts,
    rows: rows.length,
  })
  return { ...status(store, id), ...counts }
}

export function loadArchive(store, id, rows) {
  guard(store)
  return store.transaction(() => ingest(store, id, rows, 0))
}

export function acceptReceipts(store, id, receipts) {
  guard(store)
  check(
    Array.isArray(receipts) &&
      receipts.length &&
      receipts.length <= 16 &&
      receipts.every((r) => typeof r === 'string' && uuid.test(r)) &&
      new Set(receipts).size === receipts.length,
    'Supply distinct intake receipts.',
  )
  return store.transaction(() => {
    const get = store.db.prepare('SELECT payload FROM intake WHERE id=? AND expires>?')
    const rows = []
    let size = 0
    for (const receipt of receipts) {
      const payload = get.get(receipt, Date.now())?.payload
      check(payload, 'Missing or expired receipt.')
      size += Buffer.byteLength(payload)
      check(size <= maxBatch, 'Batch too large.')
      const items = JSON.parse(payload)
      check(Array.isArray(items) && items.length && items.length <= 85, 'Invalid receipt.')
      rows.push(...items)
    }
    const result = ingest(store, id, rows, receipts.length)
    const consume = store.db.prepare('DELETE FROM intake WHERE id=? AND expires>?')
    for (const receipt of receipts)
      check(consume.run(receipt, Date.now()).changes === 1, 'Missing or expired receipt.')
    return result
  })
}

async function readInput() {
  check(!process.stdin.isTTY, 'Use a protected input stream.')
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    check(size <= maxBatch, 'Batch too large.')
    chunks.push(chunk)
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  let store
  try {
    const { DATA_DIR, BOND_KEY_FILE, BOND_STAGING } = process.env
    check(
      BOND_STAGING === '1' &&
        DATA_DIR &&
        BOND_KEY_FILE &&
        existsSync(BOND_KEY_FILE) &&
        existsSync(join(DATA_DIR, 'bonds.sqlite')),
      'Existing staging required.',
    )
    const [op, ...args] = process.argv.slice(2)
    store = stagingStore(DATA_DIR)
    let result
    if (op === 'init' && args.length === 2 && /^\d+$/.test(args[1]))
      result = initArchive(store, args[0], Number(args[1]))
    else if (op === 'accept') result = acceptReceipts(store, args[0], args.slice(1))
    else if (op === 'load' && args.length === 1) result = loadArchive(store, args[0], await readInput())
    else if (op === 'status' && args.length <= 1)
      result = args.length ? status(store, args[0]) : archiveStatus(store)
    else throw new Error()
    console.log(JSON.stringify(result, (k, v) => (k === 'label' ? undefined : v)))
    if (result.conflicts) process.exitCode = 2
  } catch {
    console.error('Archive command failed. Check staging, receipt lifetime, arguments and source row format.')
    process.exitCode = 1
  } finally {
    store?.db.close()
  }
}
