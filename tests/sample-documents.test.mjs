import assert from 'node:assert/strict'
import { test } from 'node:test'
import { seed } from '../server/seed.mjs'
import { sampleDocumentCount, sampleDocuments, samplePdf } from '../src/sampleDocuments.ts'

const demo = { ...seed(new Date('2026-01-04T10:00:00Z')), demo: true, staging: false }
const example = demo.bonds.find((b) => b.issued && b.flags.includes('Collateral'))

test('generated documents are unavailable for private, imported and staging bonds', () => {
  assert.deepEqual(sampleDocuments({ ...demo, demo: false }, example), [])
  assert.deepEqual(sampleDocuments({ ...demo, staging: true }, example), [])
  const imported = { ...example, legacy: { legacyId: 'example' } }
  assert.deepEqual(sampleDocuments(demo, imported), [])
  assert.equal(sampleDocumentCount(imported), 0)
})

test('every file on each sample bond matches its record, status and migration count', () => {
  const names = new Set()
  for (const bond of demo.bonds) {
    const files = sampleDocuments(demo, bond)
    assert.equal(files.length, sampleDocumentCount(bond))
    const has = (title) => files.some((f) => f.title === title)
    assert.equal(has('Bond copy'), !!bond.issued)
    assert.equal(has('Closing memorandum'), !!bond.closed)
    assert.equal(has('Collateral worksheet'), !bond.closed && bond.flags.includes('Collateral'))
    for (const { name, pages } of files) {
      assert.ok(!names.has(name))
      names.add(name)
      assert.ok(name.startsWith(bond.number + '-'))
      assert.ok(pages.length)
      for (const page of pages) {
        const strings = page.map((run) => run.text)
        assert.ok(strings.includes(bond.number) && strings.includes(bond.caseNumber))
        assert.ok(strings.includes('SAMPLE COPY'))
      }
    }
  }
})

test('PDF packages have accurate byte offsets, page counts, escaped fields and no live links', async () => {
  const source = { ...example, caseNumber: 'Ž (A) \\ B' }
  const pages = sampleDocuments(demo, source).flatMap((f) => f.pages)
  const file = samplePdf(pages)
  assert.equal(file.type, 'application/pdf')
  const text = await file.text()
  assert.ok(text.startsWith('%PDF-1.4\n'))
  assert.ok(text.includes('Z \\(A\\) \\\\ B'))
  assert.equal(text.length, file.size)
  assert.equal(text.match(/\/Type \/Page /g).length, pages.length)
  assert.ok(text.includes('/Count ' + pages.length + ' /Kids'))
  assert.doesNotMatch(text, /\/(?:JavaScript|OpenAction|URI|Launch|EmbeddedFile)\b/)
  const start = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)[1])
  const [header, span, free, ...table] = text.slice(start).split('\n')
  assert.equal(header, 'xref')
  assert.equal(free, '0000000000 65535 f ')
  const count = 5 + 2 * pages.length
  assert.equal(span, '0 ' + count)
  for (let i = 1; i < count; i++) {
    const offset = Number(table[i - 1].slice(0, 10))
    assert.ok(text.startsWith(i + ' 0 obj\n', offset))
  }
})
