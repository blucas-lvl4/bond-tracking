import { archiveStatus } from './archive.mjs'
import { check } from './store.mjs'

// An archive and an operational pilot can describe the same source records.
// Report them separately. Never add their counts or infer a match by filename.
export function migrationProgress(store, user) {
  check(
    store.staging && !store.demo && user?.role === 'Administrator',
    'Staging administrator required.',
    403,
  )
  const archives = archiveStatus(store).map((row) => ({
    label: row.label,
    expected: row.expected,
    captured: row.captured,
    remaining: row.remaining,
    nextOrdinal: row.nextOrdinal,
    notes: row.notes,
    ledger: row.ledger,
    invoices: row.invoices,
    files: row.files,
    gaps: row.gaps,
    held: row.held,
    updatedAt: row.updatedAt,
  }))
  // A matched path alone is not proof of an attachment. Count the most recent
  // server verification only if its document is still active on that exact bond.
  const pilot = store.db
    .prepare(
      `
    WITH pilot AS (
      SELECT id, body FROM active_records
      WHERE kind = 'bond' AND body->>'$.legacy.source' = 'qa'
    ), refs AS (
      SELECT DISTINCT b.id AS bondId, f.value AS path
      FROM pilot b, json_each(b.body, '$.legacy.files') f
      WHERE f.type = 'text' AND lower(substr(f.value, -4)) = '.pdf'
    ), latest AS (
      SELECT a.bondId, a.target, max(a.id) AS event
      FROM audit a
      WHERE a.source = 'server' AND a.actorId = 'system:pilot-scans'
        AND a.action IN ('Verified pilot scan','Pilot scan verification failed','Browser scan verification failed')
      GROUP BY a.bondId, a.target
    )
    SELECT (SELECT count(*) FROM pilot) AS bonds, count(*) AS referenced, count(d.id) AS verified
    FROM refs r
    LEFT JOIN latest l ON l.bondId = r.bondId AND l.target = r.path
    LEFT JOIN audit a ON a.id = l.event AND a.action = 'Verified pilot scan' AND a.entity = 'document'
    LEFT JOIN active_records d ON d.kind = 'document' AND d.id = a.entityId AND d.body->>'bondId' = r.bondId
      AND lower(substr(r.path, -length(d.body->>'name') - 1)) = '/' || lower(d.body->>'name')
  `,
    )
    .get()
  store.audit(user, 'Viewed migration progress', 'Bond imports')
  return { archives, pilot }
}
