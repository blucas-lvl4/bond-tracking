import { createHash } from 'node:crypto'
import Database from 'better-sqlite3-multiple-ciphers'
import { subkey } from './keys.mjs'
import { createVault } from './vault.mjs'
import { isDeepStrictEqual } from 'node:util'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export const auditValue = (field, value) =>
  field === 'logoImage' && value
    ? {
        bytes: Buffer.byteLength(value.split(',')[1], 'base64'),
        sha256: createHash('sha256').update(value.split(',')[1], 'base64').digest('hex'),
      }
    : (value ?? null)

const collections = {
  bond: 'bonds',
  party: 'parties',
  note: 'notes',
  invoice: 'invoices',
  entry: 'entries',
  reference: 'references',
  document: 'documents',
  renewal: 'renewals',
}

export class Problem extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

export function check(condition, message, status) {
  if (!condition) throw new Problem(message, status)
}

export class Store {
  constructor(dir, seed, key) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.demo = !!seed
    this.vault = createVault({ dir, key: subkey(key, this.demo, 'documents'), demo: this.demo })
    this.db = new Database(join(dir, seed ? 'demo.sqlite' : 'bonds.sqlite'))
    try {
      this.db.pragma("cipher='chacha20'")
      if (this.db.pragma('cipher', { simple: true }) !== 'chacha20')
        throw new Error('Encrypted database unavailable.')
      this.db.key(subkey(key, this.demo, 'database'))
      this.db.prepare('SELECT count(*) FROM sqlite_master').get()
    } catch (error) {
      this.db.close()
      throw error
    }
    this.db.exec(`
      PRAGMA temp_store = MEMORY;
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA recursive_triggers = ON;
      CREATE TABLE IF NOT EXISTS records (
        kind TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL CHECK (json_valid(body)),
        PRIMARY KEY(kind,id)
      );
      CREATE TABLE IF NOT EXISTS hidden_imports (
        kind TEXT NOT NULL,id TEXT NOT NULL,batch TEXT NOT NULL,PRIMARY KEY(kind,id)
      );
      CREATE VIEW IF NOT EXISTS active_records AS
        SELECT r.rowid AS rowid,r.kind,r.id,r.body FROM records r
        WHERE NOT EXISTS (SELECT 1 FROM hidden_imports h WHERE h.kind=r.kind AND h.id=r.id);
      CREATE UNIQUE INDEX IF NOT EXISTS active_record_number ON records(kind,upper(body->>'number'))
        WHERE kind IN ('bond','invoice') AND body->>'number' != '' AND body->>'archivedBy' IS NULL;
      DROP INDEX IF EXISTS record_number;
      CREATE INDEX IF NOT EXISTS ledger_by_invoice ON records(kind,body->>'invoiceId');
      CREATE UNIQUE INDEX IF NOT EXISTS documents_by_bond_digest
        ON records(body->>'bondId',body->>'sha256') WHERE kind='document';
      CREATE TABLE IF NOT EXISTS audit(
        id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL,
        actorId TEXT NOT NULL, actor TEXT NOT NULL, source TEXT NOT NULL,
        action TEXT NOT NULL, target TEXT NOT NULL, bondId TEXT NOT NULL,
        entity TEXT NOT NULL, entityId TEXT NOT NULL,
        changes TEXT NOT NULL CHECK(json_valid(changes))
      );
      CREATE INDEX IF NOT EXISTS history_by_bond ON audit(bondId,id);
      CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit
        BEGIN SELECT RAISE(ABORT, 'Audit history is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit
        BEGIN SELECT RAISE(ABORT, 'Audit history is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS records_no_delete BEFORE DELETE ON records
        BEGIN SELECT RAISE(ABORT, 'Record deletion is disabled'); END;
      CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON records
        WHEN OLD.kind IN ('entry','renewal') OR (OLD.kind = 'invoice' AND OLD.body->>'status' = 'Posted')
        BEGIN SELECT RAISE(ABORT, 'Posted items cannot be edited'); END;
    `)
    if (this.demo)
      this.db.exec(
        `CREATE INDEX IF NOT EXISTS history_by_directory ON audit(entity,entityId,id) WHERE source='server';
         CREATE INDEX IF NOT EXISTS viewed_by_login ON audit(actorId,actor,id DESC,bondId)
          WHERE source='client' AND action='Viewed bond';`,
      )
    this.transaction(() => {
      if (this.db.prepare('PRAGMA user_version').get().user_version) return
      this.audit(
        { id: 'system', name: 'System' },
        seed ? 'Loaded sample data' : 'Created workspace',
        'Bond Services',
        { source: 'system' },
      )
      if (seed) {
        const data = seed()
        const insert = this.db.prepare('INSERT INTO records(kind,id,body) VALUES(?,?,?)')
        for (const [kind, key] of Object.entries(collections)) {
          for (const row of data[key] ?? []) insert.run(kind, row.id, JSON.stringify(row))
        }
        for (const event of (data.history ?? []).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
          this.audit({ id: 'sample:' + event.actor, name: event.actor }, event.action, event.target, {
            at: event.at,
            source: 'sample',
            changes: event.changes,
            bondId: event.bondId,
          })
        }
      }
      this.db.exec('PRAGMA user_version = 1')
    })
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  read(kind, id) {
    check(typeof id === 'string' && id, 'Missing ' + kind + ' ID.')
    const row = this.db.prepare('SELECT body FROM active_records WHERE kind=? AND id=?').get(kind, id)
    check(row, 'Could not find that ' + kind + '.', 404)
    return JSON.parse(row.body)
  }

  data(user) {
    const data = { user, demo: this.demo, staging: !!this.staging }
    for (const collection of Object.values(collections)) data[collection] = []
    const corrections = new Map()
    for (const row of this.db.prepare('SELECT kind,body FROM active_records ORDER BY rowid DESC').iterate()) {
      if (this.demo && row.kind === 'receiptInfo') {
        const info = JSON.parse(row.body)
        corrections.set(info.id, info)
        continue
      }
      data[collections[row.kind]].push(JSON.parse(row.body))
    }
    for (const e of data.entries) {
      const corrected = corrections.get(e.id)
      if (corrected)
        Object.assign(e, {
          originalDate: e.date,
          date: corrected.date,
          originalDepositDate: e.depositDate || '',
          depositDate: corrected.depositDate ?? e.depositDate,
          reversedBy: corrected.reversedBy,
          reversalDate: corrected.reversalDate,
          reversalReason: corrected.reversalReason,
          suretyCheck: corrected.suretyCheck,
          checkPayee: corrected.checkPayee,
          checkPercent: corrected.checkPercent,
          suretyDate: corrected.suretyDate,
          revision: corrected.revision,
        })
    }
    return data
  }

  // Expose only the keys used for reconciliation. Resolve pages in insertion
  // order so later uploads cannot reorder existing page boundaries.
  importIndex(user, offset) {
    const size = 2000
    const bonds = this.db
      .prepare(
        `SELECT id, body->>'number' AS number,
        body->>'caseNumber' AS caseNumber FROM active_records
        WHERE kind='bond' ORDER BY rowid LIMIT ? OFFSET ?`,
      )
      .all(size + 1, offset)
    const documents = this.db
      .prepare(
        `SELECT id, body->>'bondId' AS bondId,
        body->>'sha256' AS sha256 FROM active_records
        WHERE kind='document' ORDER BY rowid LIMIT ? OFFSET ?`,
      )
      .all(size + 1, offset)
    const next = bonds.length > size || documents.length > size ? offset + size : null
    return { user, demo: this.demo, bonds: bonds.slice(0, size), documents: documents.slice(0, size), next }
  }

  // Recheck the current record and office scope on every read. The verified actor
  // display includes the preview/profile ID, keeping role previews separate.
  viewedBonds(user, office) {
    check(this.demo && !this.staging, 'Recent bonds require the sample workspace.', 403)
    const scope = user.access ? JSON.stringify(user.access.offices) : ''
    const rows = this.db
      .prepare(
        `
      SELECT a.bondId, a.at
      FROM audit a JOIN active_records r ON r.id=a.bondId AND r.kind='bond'
      WHERE a.source='client' AND a.action='Viewed bond' AND a.actorId=? AND a.actor=?
        AND r.body->>'archive' IS NULL AND r.body->>'legacy' IS NULL
        AND (?='' OR r.body->>'office'=?)
        AND (?='' OR r.body->>'office' IN (SELECT value FROM json_each(?)))
      ORDER BY a.id DESC
    `,
      )
      .iterate(user.id, user.name, office, office, scope, scope || '[]')
    const unique = new Map()
    for (const row of rows) {
      if (!unique.has(row.bondId)) unique.set(row.bondId, row)
      if (unique.size === 20) break
    }
    return [...unique.values()]
  }

  recent(office) {
    return this.db
      .prepare(
        `
      SELECT a.id,a.actor,a.action,a.at,a.bondId,a.source
      FROM audit a JOIN active_records r ON r.id=a.bondId AND r.kind='bond'
      WHERE a.source IN ('server','sample') AND a.action NOT LIKE 'Viewed %'
        AND r.body->>'archive' IS NULL AND (?='' OR r.body->>'office'=?)
      ORDER BY a.id DESC LIMIT 6`,
      )
      .all(office, office)
  }

  history(bondId) {
    const query = 'SELECT * FROM audit' + (bondId ? ' WHERE bondId=?' : '') + ' ORDER BY id DESC'
    return this.db
      .prepare(query)
      .all(...(bondId ? [bondId] : []))
      .map((row) => ({ ...row, changes: JSON.parse(row.changes) }))
  }

  directoryHistory(kind, id) {
    return this.db
      .prepare("SELECT * FROM audit WHERE source='server' AND entity=? AND entityId=? ORDER BY id DESC")
      .all(kind, id)
      .map((row) => ({ ...row, changes: JSON.parse(row.changes) }))
  }

  audit(
    user,
    action,
    target,
    {
      at = new Date().toISOString(),
      bondId = '',
      source = 'server',
      entity = '',
      entityId = '',
      changes = {},
    } = {},
  ) {
    this.db
      .prepare(
        `INSERT INTO audit(at,actorId,actor,source,action,target,bondId,entity,entityId,changes)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(at, user.id, user.name, source, action, target, bondId, entity, entityId, JSON.stringify(changes))
  }

  save(user, kind, old, next, action, target, bondId) {
    const changes = {}
    for (const field of new Set([...Object.keys(old ?? {}), ...Object.keys(next)])) {
      if (!isDeepStrictEqual(old?.[field], next[field])) {
        changes[field] = [auditValue(field, old?.[field]), auditValue(field, next[field])]
      }
    }
    try {
      const body = JSON.stringify(next)
      if (old) {
        this.db.prepare('UPDATE records SET body=? WHERE kind=? AND id=?').run(body, kind, next.id)
      } else {
        this.db.prepare('INSERT INTO records(kind,id,body) VALUES(?,?,?)').run(kind, next.id, body)
      }
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE')
        throw new Problem('That ' + kind + ' number is already in use.', 409)
      throw error
    }
    this.audit(user, action, target, { changes, bondId, entity: kind, entityId: next.id })
    return next.id
  }
}
