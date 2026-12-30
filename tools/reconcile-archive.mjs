// Local staging only. Compare stable source IDs and complete paths without
// exposing customer identifiers or treating a reference as a downloaded file.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stagingStore } from '../server/staging.mjs'
import { check } from '../server/store.mjs'
import { archiveStatus } from '../server/archive.mjs'

const operator = { id: 'system:archive', name: 'Local migration archive' }

export function reconcileArchive(store, archiveId) {
  check(store.staging === true && store.demo === false, 'Encrypted staging only.', 403)
  return store.transaction(() => {
    const run = archiveStatus(store).find((r) => r.archiveId === archiveId)
    check(run, 'Unknown archive.')
    const counts = store.db
      .prepare(
        `
      WITH snapshots AS NOT MATERIALIZED (
        SELECT legacyId, payload FROM archive_snapshots WHERE archiveId = ? AND held=0
      ), pilot AS NOT MATERIALIZED (
        SELECT body->>'$.legacy.legacyId' AS legacyId, body FROM active_records
        WHERE kind='bond' AND body->>'$.legacy.source'='qa'
      ), matched AS (
        SELECT s.legacyId, s.payload->>'number' AS original, p.body->>'number' AS currentNumber
        FROM snapshots s JOIN pilot p ON s.legacyId=p.legacyId COLLATE NOCASE
      ), refs AS (
        SELECT s.legacyId, f.value AS path FROM snapshots s, json_each(s.payload,'$.files') f
      ), pdfs AS (
        SELECT DISTINCT legacyId, path FROM refs WHERE lower(substr(path,-4))='.pdf'
      ), pilotFiles AS (
        SELECT DISTINCT p.legacyId, f.value AS path FROM pilot p, json_each(p.body,'$.legacy.files') f
        WHERE f.type='text'
      ), allPaths AS (
        SELECT legacyId COLLATE NOCASE AS sourceId, path FROM pdfs
        UNION SELECT legacyId, path FROM pilotFiles
      ), shared AS (
        SELECT path FROM allPaths GROUP BY path HAVING count(*)>1
      )
      SELECT
        (SELECT count(*) FROM snapshots) AS archived,
        (SELECT count(*) FROM pilot) AS pilot,
        (SELECT count(DISTINCT legacyId COLLATE NOCASE) FROM pilot) AS pilotIds,
        (SELECT count(*) FROM matched) AS overlap,
        (SELECT count(*) FROM matched WHERE original IS NOT currentNumber) AS numberDifferences,
        (SELECT count(*) FROM refs) AS referencesTotal,
        (SELECT count(*) FROM refs WHERE lower(substr(path,-4))<>'.pdf') AS otherReferences,
        (SELECT count(*) FROM pdfs) AS uniquePdfLinks,
        (SELECT count(DISTINCT path) FROM pdfs) AS distinctPdfPaths,
        (SELECT count(DISTINCT path) FROM pdfs JOIN shared USING(path)) AS sharedPdfPaths,
        (SELECT count(*) FROM pdfs JOIN shared USING(path)) AS linksNeedingReview,
        (SELECT count(*) FROM pdfs a JOIN pilotFiles p
          ON a.legacyId=p.legacyId COLLATE NOCASE AND a.path=p.path
          WHERE NOT EXISTS (SELECT 1 FROM shared s WHERE s.path=a.path)) AS unsharedPilotLinks
    `,
      )
      .get(archiveId)
    check(counts.pilot === counts.pilotIds, 'Review missing or repeated pilot IDs.')
    check(
      run.captured === counts.archived && run.files === counts.referencesTotal,
      'Archive counters differ.',
    )
    const report = {
      ...counts,
      distinctSourceIds: counts.archived + counts.pilot - counts.overlap,
      repeatedPdfLinks: counts.referencesTotal - counts.otherReferences - counts.uniquePdfLinks,
      heldVersions: run.held,
      recordsWithGaps: run.gaps,
    }
    store.audit(operator, 'Compared archive with pilot', 'Local migration archive', {
      entity: 'archive',
      entityId: archiveId,
      changes: Object.fromEntries(Object.entries(report).map(([k, v]) => [k, [null, v]])),
    })
    return report
  })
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
        existsSync(join(DATA_DIR, 'bonds.sqlite')) &&
        process.argv.length === 3,
      'Existing staging required.',
    )
    store = stagingStore(DATA_DIR)
    console.log(JSON.stringify(reconcileArchive(store, process.argv[2])))
  } catch {
    console.error('Comparison failed. Check the staging database, archive ID, counters and unique pilot IDs.')
    process.exitCode = 1
  } finally {
    store?.db.close()
  }
}
