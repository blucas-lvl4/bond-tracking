import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { check, Problem } from './store.mjs'

// Explicit mappings only. Never infer a status or office from the bond number.
const offices = {
  LA: 'Los Angeles',
  SD: 'San Diego',
  IE: 'Inland Empire',
  OC: 'Orange County',
  CON: 'Concord',
  SAC: 'Sacramento',
  SJ: 'San Jose',
  FW: 'Fort Worth',
  PX: 'Arizona',
}
const statuses = {
  A: 'Collection',
  B: 'Bond Services',
  C: 'Closed',
  D: 'Direct Collection (Surety)',
  E: 'Earned',
  F: 'Favor',
  I: 'In Claim',
  N: 'No Bill',
  O: 'Open',
  Q: 'Informally Closed',
  S: 'Suspense Acct',
  U: 'Unissued',
}
const categories = ['Probate', 'L&P', 'Lost Note', 'Contract', 'Commercial', 'Civil']
const roles = ['Principal', 'Obligee', 'Attorney', 'Paralegal', 'Subagent']
const textFields = 'number caseNumber type surety court agent underwriter description dayFile mailTo'.split(
  ' ',
)
const dates = 'issued effective anniversary exonerated closed specialNotice'.split(' ')
const numbers = ['amount', 'premium', 'suretyPercent']
const fields = new Set([
  'legacyId',
  'category',
  'office',
  'status',
  'scenario',
  ...textFields,
  ...dates,
  ...numbers,
  ...roles.map((role) => role.toLowerCase()),
])
const lists = ['notes', 'parties', 'flags', 'files', 'ledger', 'invoices']

function authorize(store, user) {
  check(
    !store.demo && user?.role === 'Administrator',
    'Imports require an administrator in a private workspace.',
    403,
  )
}

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => String(value ?? '').trim()
const key = (value) => text(value).toUpperCase()
const valid = (value, limit = 500) =>
  typeof value === 'string' && value.length <= limit && !value.includes('\0')

function validateRow(raw) {
  check(object(raw), 'Expected a bond object.')
  for (const [name, value] of Object.entries(raw)) {
    if (fields.has(name)) {
      check(
        valid(value, name === 'description' ? 4000 : 500) ||
          (Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER),
        'Invalid ' + name + '.',
      )
    } else if (lists.includes(name)) {
      check(Array.isArray(value), 'Expected an array for ' + name + '.')
    } else if (name === 'extra') {
      check(
        object(value) &&
          Object.entries(value).every(
            ([k, v]) => valid(k) && !['__proto__', 'constructor', 'prototype'].includes(k) && valid(v, 20000),
          ),
        'Extra fields must contain text.',
      )
    } else throw new Problem('Unexpected field. Put additional source fields in extra.')
  }

  const flags = raw.flags ?? []
  check(flags.length <= 30 && flags.every((v) => valid(v, 80)), 'Invalid flags.')
  check(
    (raw.files ?? []).every((v) => valid(v, 4096) && text(v)),
    'File references must be nonempty text.',
  )
  for (const grid of [raw.ledger, raw.invoices]) {
    check(
      (grid ?? []).every((row) => Array.isArray(row) && row.every((v) => valid(v, 20000))),
      'Historical grids require arrays of text cells.',
    )
  }
  for (const [list, allowed] of [
    ['notes', ['text', 'author', 'date']],
    ['parties', ['role', 'name', 'company', 'email', 'phone', 'address']],
  ]) {
    check(
      (raw[list] ?? []).every(
        (item) =>
          object(item) &&
          Object.entries(item).every(([k, v]) => allowed.includes(k) && valid(v, k === 'text' ? 20000 : 500)),
      ),
      'Invalid fields in ' + list + '.',
    )
  }
}

function mapped(map, value, label) {
  const code = key(value)
  const result = Object.hasOwn(map, code) ? map[code] : Object.values(map).find((v) => key(v) === code)
  check(result, 'Missing or unrecognized ' + label + '.')
  return result
}

// Keep date-only values date-only. Do not infer centuries or time zones.
function date(value) {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text(value))
  const iso = us ? us[3] + '-' + us[1].padStart(2, '0') + '-' + us[2].padStart(2, '0') : text(value)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(Date.parse(iso))) return ''
  return new Date(iso).toISOString().slice(0, 10) === iso ? iso : ''
}

function noteDate(value) {
  const stamp = text(value)
  if (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(stamp) &&
    date(stamp.slice(0, 10)) &&
    Number.isFinite(Date.parse(stamp))
  )
    return new Date(stamp).toISOString()
  return date(stamp)
}

function numeric(value, field) {
  const s = text(value)
  if (!s) return 0
  const percent = field === 'suretyPercent'
  const format = percent ? /^\d+(\.\d+)?%?$/ : /^\$?(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/
  const n = Number(s.replace(/[$,%]/g, ''))
  check(
    format.test(s) && (percent ? n <= 100 : n < 1e13 && n === Math.round(n * 100) / 100),
    'Invalid ' + field + '. Check the value and decimal places.',
  )
  return n
}

function convert(raw, warn) {
  validateRow(raw)
  const legacyId = text(raw.legacyId)
  check(legacyId, 'Legacy ID is required.')
  const bond = Object.fromEntries(textFields.map((field) => [field, text(raw[field])]))
  check(bond.number || bond.caseNumber, 'Provide a bond number or case number.')
  bond.status = mapped(statuses, raw.status, 'status')
  bond.office = mapped(offices, raw.office, 'office')
  bond.category = categories.find((v) => key(v) === key(raw.category)) ?? text(raw.category)
  bond.flags = [...new Set((raw.flags ?? []).map(text).filter(Boolean))]
  for (const field of dates) {
    bond[field] = date(raw[field])
    if (text(raw[field]) && !bond[field]) warn('Unrecognized ' + field + ' date kept in source history only.')
  }
  for (const field of numbers) bond[field] = numeric(raw[field], field)

  // A party belongs to this import row only. Names are never identity keys across bonds.
  const parties = []
  const provided = raw.parties ?? []
  let matched = 0
  for (const role of roles) {
    const field = role.toLowerCase()
    const name = text(raw[field])
    const candidates = provided.filter(
      (p) => key(p.role) === key(role) && text(p.name) && (!name || key(p.name) === key(name)),
    )
    const party = candidates.length === 1 ? candidates[0] : undefined
    bond[field] = ''
    if (!party && !name) continue
    if (party) matched++
    parties.push({
      role,
      name: name || text(party.name),
      company: text(party?.company),
      phone: text(party?.phone),
      email: text(party?.email),
      address: text(party?.address),
    })
  }
  if (matched < provided.length) warn('Unmatched or ambiguous party details kept in source history only.')
  const notes = []
  for (const [legacyIndex, note] of (raw.notes ?? []).entries()) {
    const at = noteDate(note.date)
    if (at && text(note.text))
      notes.push({ text: note.text, author: text(note.author), at, tag: '', pinned: false, legacyIndex })
  }
  if (notes.length < (raw.notes ?? []).length)
    warn('Notes without a reliable date or text kept in source history only.')
  const missing = numbers.filter((field) => !text(raw[field]))
  if (missing.length) warn('Missing ' + missing.join(', ') + '.')
  const legacy = { ...raw, legacyId, scenario: text(raw.scenario) }
  return { legacy, bond, parties, notes }
}

// Sort object keys but preserve source row order and the order of historical grids.
const canonical = (value) =>
  JSON.stringify(value, (_, v) =>
    object(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
const digest = (value) => createHash('sha256').update(value).digest('hex')
const previewKeys = new WeakMap()

function plan(store, user, payload) {
  check(object(payload) && ['qa', 'manual'].includes(payload.source), 'Choose a supported import source.')
  check(valid(payload.label, 120) && text(payload.label), 'Provide a batch label up to 120 characters.')
  check(
    Array.isArray(payload.rows) && payload.rows.length && payload.rows.length <= 500,
    'Include 1 to 500 bonds.',
  )
  const source = payload.source
  const label = text(payload.label)
  const report = { token: '', ready: 0, skipped: 0, skippedRows: [], errors: [], warnings: [] }
  const pending = []
  const byId = new Map()
  const usedNumbers = new Set()

  // Apply recomputes this under the same write lock that protects all saves. A
  // preview expires on restart, a changed payload or a changed destination.
  if (!previewKeys.has(store)) previewKeys.set(store, randomBytes(32))
  const state = createHmac('sha256', previewKeys.get(store))
  const { revision } = store.db
    .prepare(
      `SELECT max(id) AS revision FROM audit
    WHERE source='server' AND entity!='' AND changes!='{}'`,
    )
    .get()
  state.update(canonical([revision, user.id, source, label]))
  const active = store.db.prepare("SELECT body FROM active_records WHERE kind='bond' ORDER BY id")
  for (const { body } of active.iterate()) {
    state.update(body)
    const { number, legacy } = JSON.parse(body)
    if (number) usedNumbers.add(key(number))
    if (legacy) {
      const { batchId, ...original } = legacy
      byId.set(key(legacy.legacyId), digest(canonical(original)))
    }
  }
  for (const [index, raw] of payload.rows.entries()) {
    const row = index + 1
    const warn = (message) => report.warnings.push({ row, message })
    try {
      const item = convert(raw, warn)
      const id = key(item.legacy.legacyId)
      const number = key(item.bond.number)
      const fingerprint = digest(canonical({ ...item.legacy, source }))
      state.update(fingerprint)
      if (byId.has(id)) {
        check(byId.get(id) === fingerprint, 'Legacy ID already exists with different data.')
        report.skipped++
        report.skippedRows.push(row)
        continue
      }
      check(!number || !usedNumbers.has(number), 'Bond number already belongs to another record.')
      byId.set(id, fingerprint)
      if (number) usedNumbers.add(number)
      pending.push(item)
    } catch (error) {
      if (!(error instanceof Problem)) throw error
      report.errors.push({ row, message: error.message })
    }
  }
  report.ready = pending.length
  if (!report.errors.length) report.token = state.digest('hex')
  return { label, source, pending, report }
}

export function preview(store, user, payload) {
  authorize(store, user)
  return store.transaction(() => {
    const { label, report } = plan(store, user, payload)
    store.audit(user, 'Previewed bond import', label, {
      changes: {
        ready: [null, report.ready],
        skipped: [null, report.skipped],
        errors: [null, report.errors.length],
      },
    })
    return report
  })
}

function ensureBatches(store) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS import_batches (
      id TEXT PRIMARY KEY, label TEXT NOT NULL, source TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL,
      count INTEGER NOT NULL, skipped INTEGER NOT NULL, rolledBack INTEGER NOT NULL DEFAULT 0,
      auditId INTEGER NOT NULL, members TEXT NOT NULL CHECK(json_valid(members))
    )`)
}

export function apply(store, user, payload) {
  authorize(store, user)
  return store.transaction(() => {
    const { label, source, pending, report } = plan(store, user, payload)
    check(!report.errors.length, 'Correct all row errors before importing.', 409)
    check(
      report.token === payload.token,
      'Preview this batch again. The data or workspace may have changed.',
      409,
    )
    if (!pending.length) {
      store.audit(user, 'Skipped duplicate bond import', label, {
        changes: { skipped: [null, report.skipped] },
      })
      return report
    }

    ensureBatches(store)
    const at = new Date().toISOString()
    const batchId = randomUUID()
    const members = []
    for (const { legacy, bond, parties, notes } of pending) {
      const bondId = randomUUID()
      const target = bond.number || bond.caseNumber
      function add(kind, record) {
        const id = store.save(user, kind, null, record, 'Imported ' + kind, target, bondId)
        members.push({ kind, id, bondId, digest: digest(JSON.stringify(record)) })
        return id
      }
      for (const party of parties)
        bond[party.role.toLowerCase()] = add('party', { id: randomUUID(), ...party })
      add('bond', { id: bondId, ...bond, updatedAt: at, legacy: { ...legacy, source, batchId } })
      for (const note of notes) add('note', { id: randomUUID(), bondId, ...note })
    }
    store.audit(user, 'Imported bond batch', label, {
      at,
      entity: 'import',
      entityId: batchId,
      changes: { source: [null, source], count: [null, pending.length], skipped: [null, report.skipped] },
    })
    store.db
      .prepare(
        `INSERT INTO import_batches(id,label,source,actor,at,count,skipped,auditId,members)
      VALUES(?,?,?,?,?,?,?,(SELECT max(id) FROM audit),?)`,
      )
      .run(batchId, label, source, user.name, at, pending.length, report.skipped, JSON.stringify(members))
    return { ...report, batchId }
  })
}

export function history(store, user) {
  authorize(store, user)
  ensureBatches(store)
  store.audit(user, 'Viewed import history', 'Bond imports')
  return store.db
    .prepare(
      `SELECT id,label,source,actor,at,count,skipped,rolledBack
    FROM import_batches ORDER BY rowid DESC`,
    )
    .all()
    .map((b) => ({ ...b, rolledBack: !!b.rolledBack }))
}

function checkRollback(store, batch, members) {
  const guard = (ok) => check(ok, 'This batch has edits or linked records and cannot be rolled back.', 409)
  const ids = new Set(members.map((item) => item.id))
  const read = store.db.prepare('SELECT body FROM active_records WHERE kind=? AND id=?')
  for (const item of members) {
    const row = read.get(item.kind, item.id)
    guard(row && digest(row.body) === item.digest)
  }

  // Detect even edits subsequently reverted. Ignore navigation and client activity.
  const changes = store.db.prepare(`SELECT entityId, bondId FROM audit
    WHERE id>? AND source='server' AND entity!='' AND changes!='{}'`)
  for (const change of changes.iterate(batch.auditId))
    guard(!ids.has(change.entityId) && !ids.has(change.bondId))

  // Another bond can reference an imported party without changing that party.
  for (const { body } of store.db.prepare('SELECT body FROM active_records').iterate()) {
    const record = JSON.parse(body)
    if (ids.has(record.id)) continue
    guard(!ids.has(record.bondId))
    if (roles.some((role) => ids.has(record[role.toLowerCase()]))) guard(false)
  }
}

export function rollback(store, user, payload) {
  authorize(store, user)
  check(valid(payload?.batchId, 128) && payload.batchId, 'Provide a batch ID.')
  return store.transaction(() => {
    ensureBatches(store)
    const batch = store.db.prepare('SELECT * FROM import_batches WHERE id=?').get(payload.batchId)
    check(batch, 'Batch not found.', 404)
    check(!batch.rolledBack, 'Batch already rolled back.', 409)
    const members = JSON.parse(batch.members)
    checkRollback(store, batch, members)
    const hide = store.db.prepare('INSERT INTO hidden_imports(kind,id,batch) VALUES(?,?,?)')
    // Leave all original fields intact but release the unique number for a corrected import.
    const archive = store.db.prepare(
      `UPDATE records SET body=json_set(body,'$.archivedBy',?) WHERE kind='bond' AND id=?`,
    )
    for (const item of members) {
      hide.run(item.kind, item.id, batch.id)
      if (item.kind === 'bond') archive.run(batch.id, item.id)
      store.audit(user, 'Hid imported ' + item.kind, batch.label, {
        entity: item.kind,
        entityId: item.id,
        bondId: item.bondId,
        changes: { archivedBy: [null, batch.id] },
      })
    }
    store.db.prepare('UPDATE import_batches SET rolledBack=1 WHERE id=?').run(batch.id)
    store.audit(user, 'Rolled back bond batch', batch.label, {
      entity: 'import',
      entityId: batch.id,
      changes: { rolledBack: [false, true] },
    })
    return { batchId: batch.id, count: batch.count }
  })
}
