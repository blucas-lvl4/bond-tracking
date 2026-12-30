import { stagingStore } from './staging.mjs'
import { check } from './store.mjs'
import { pathToFileURL } from 'node:url'

// Return fixed aggregate fields only. Never print paths, free text, or member IDs.
export function verifyBatch(store, batchId) {
  check(store.staging && !store.demo && typeof batchId === 'string', 'Staging batch required.')
  return store.transaction(() => {
    const batch = store.db.prepare('SELECT count,rolledBack FROM import_batches WHERE id=?').get(batchId)
    check(batch && !batch.rolledBack, 'Select an active batch.')
    const { bonds, parties, notes, documents, invoices, entries } = store.data({})
    const sample = bonds.filter((b) => b.legacy?.batchId === batchId)
    const source = sample.map((b) => b.legacy)
    const ids = new Set(sample.map((b) => b.id))
    const assigned = new Set(parties.map((p) => p.id))
    const rows = (field) => source.reduce((total, r) => total + Math.max(0, (r[field]?.length || 0) - 1), 0)
    const files = source.flatMap((r) => r.files ?? [])
    const audit = store.db
      .prepare(
        `SELECT count(DISTINCT a.bondId) AS n FROM audit a JOIN active_records r ON r.kind='bond' AND r.id=a.bondId
      WHERE a.action='Imported bond' AND a.source='server' AND json_extract(r.body,'$.legacy.batchId')=?`,
      )
      .get(batchId)
    const result = {
      expected: batch.count,
      active: ids.size,
      uniqueSourceIds: new Set(source.map((r) => r.legacyId)).size,
      uniqueNumbers: new Set(sample.map((b) => b.number).filter(Boolean)).size,
      offices: new Set(sample.map((b) => b.office)).size,
      scenarios: new Set(source.map((r) => r.scenario).filter(Boolean)).size,
      missingCases: sample.filter((b) => !b.caseNumber).length,
      linkedPrincipals: sample.filter((b) => assigned.has(b.principal)).length,
      sourceNotes: source.reduce((n, r) => n + (r.notes?.length || 0), 0),
      importedNotes: notes.filter((n) => ids.has(n.bondId) && n.legacyIndex !== undefined).length,
      missingAuthors: source.flatMap((r) => r.notes ?? []).filter((n) => !n.author).length,
      invoiceRows: rows('invoices'),
      ledgerRows: rows('ledger'),
      mismatchedLedgers: source.filter(
        (r) =>
          r.extra?.['Ledger row count'] &&
          Number(r.extra['Ledger row count']) !== Math.max(0, (r.ledger?.length || 0) - 1),
      ).length,
      references: files.length,
      uniquePaths: new Set(files).size,
      referencedBonds: source.filter((r) => r.files?.length).length,
      uploadedFiles: documents.filter((d) => ids.has(d.bondId)).length,
      localInvoices: invoices.filter((i) => ids.has(i.bondId)).length,
      localEntries: entries.filter((e) => invoices.some((i) => i.id === e.invoiceId && ids.has(i.bondId)))
        .length,
      auditedBonds: audit.n,
      databaseIntegrity: store.db.pragma('quick_check', { simple: true }) === 'ok',
    }
    store.audit(
      { id: 'system:verify', name: 'Local verification' },
      'Verified staging import',
      'Batch counts',
      { entity: 'import', entityId: batchId },
    )
    return result
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  if (process.env.BOND_STAGING !== '1') throw new Error('Staging only.')
  const store = stagingStore(process.env.DATA_DIR)
  try {
    console.log(JSON.stringify(verifyBatch(store, process.argv[2])))
  } finally {
    store.db.close()
  }
}
