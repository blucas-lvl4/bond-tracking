import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from 'csv-parse/sync'
import { encodeCsv } from '../src/csv.ts'
import { availableReports, catalog, matchingReports, names, reportPeriod } from '../src/reportCatalog.ts'
import { reportTypes } from '../src/standardReports.ts'
import { commissionNames } from '../src/commissionMath.ts'

test('the report catalog lists every implementation once and restricts each workspace and role', () => {
  assert.deepEqual([...names].sort(), [...Object.keys(reportTypes), ...commissionNames].sort())
  assert.equal(names.length, 16)
  assert.deepEqual(
    availableReports(true, () => true),
    names,
  )
  assert.deepEqual(availableReports(false, () => true).sort(), Object.keys(reportTypes).sort())
  assert.deepEqual(
    availableReports(true, (p) => p !== 'billing.read'),
    [],
  )
  const allowed = (right) => availableReports(true, (p) => p === 'billing.read' || p === right)
  assert.deepEqual(allowed('reports.payments'), ['Surety Payments Report'])
  assert.deepEqual(allowed('reports.bonds'), [
    'Bonds issued',
    'Bond renewals',
    'Renewal schedule',
    'Bond exoneration',
    'Special notice',
  ])
  assert.deepEqual(allowed('reports.exceptions'), ['Daily renewal exceptions', 'Surety detail unpaid 120+'])
  assert.equal(allowed('reports.read').length, 8)
  assert.equal(
    new Set(['reports.read', 'reports.payments', 'reports.bonds', 'reports.exceptions'].flatMap(allowed))
      .size,
    names.length,
  )
})

test('search recognizes original report titles and keywords without exposing hidden options', () => {
  for (const name of names) assert.ok(matchingReports(names, catalog[name].title).includes(name))
  assert.deepEqual(matchingReports(names, '   90  COLLECTIONS '), ['Aging'])
  assert.deepEqual(matchingReports(names, 'Surety detail not paid 120+'), ['Surety detail unpaid 120+'])
  assert.deepEqual(matchingReports(names, 'all assigned courts'), [
    'Sales Commissions by Underwriter (All Assigned Courts)',
  ])
  assert.deepEqual(matchingReports(['Aging'], 'cash'), [])
})

test('report presets are inclusive calendar periods across a leap day and a year boundary', () => {
  assert.deepEqual(reportPeriod('Last month', '2024-03-31'), ['2024-02-01', '2024-02-29'])
  assert.deepEqual(reportPeriod('This month', '2026-12-30'), ['2026-12-01', '2026-12-31'])
  assert.deepEqual(reportPeriod('Last month', '2027-01-18'), ['2026-12-01', '2026-12-31'])
  assert.deepEqual(reportPeriod('Last 30 days', '2027-01-01'), ['2026-12-03', '2027-01-01'])
  assert.deepEqual(reportPeriod('Year to date', '2027-01-01'), ['2027-01-01', '2027-01-01'])
  assert.deepEqual(reportPeriod('All dates', '2026-12-30'), ['', ''])
})

test('CSV preserves signed numbers, quotes and line breaks, escaping formula-like text', () => {
  const encoded = encodeCsv([[-123.45, 0, '-1', ' =3+4', '\t+5', '@test', 'Bond "A",\nline']])
  assert.ok(encoded.startsWith('-123.45,0,'))
  assert.deepEqual(parse(encoded), [['-123.45', '0', "'-1", "' =3+4", "'\t+5", "'@test", 'Bond "A",\nline']])
})
