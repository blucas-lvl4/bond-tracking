import { statuses, type AdminCode, type Data } from './types'

export const ledgerCategories = [
  'Invoice',
  'Adjustments',
  'Cash Receipt',
  'E-Wheel',
  'Sub-Agent Commission',
  'Refund',
]
export const fixedStatus = (row: AdminCode) => row.kind === 'status' && statuses.includes(row.name)
export const tableCodes = (data: Data) => data.codes ?? data.admin?.codes ?? []
export function codeUsage(data: Data, row: AdminCode) {
  const same = (name?: string) => name?.trim().toLowerCase() === row.name.toLowerCase()
  switch (row.kind) {
    case 'status':
      return data.bonds.filter((b) => same(b.status)).length
    case 'court':
      return data.references.filter((r) => r.kind === 'Court' && same(r.courtType)).length
    case 'title':
      return data.parties.filter((p) => same(p.title)).length
    case 'ledger':
      if (data.ledgerUsage) return data.ledgerUsage[row.code] ?? 0
      return (
        data.entries.filter((e) => e.ledgerCode === row.code).length +
        data.invoices.filter((i) => i.ledgerCode === row.code).length
      )
  }
}
export function bondStatuses(data: Data, current?: string) {
  const rows = tableCodes(data).filter((c) => c.kind === 'status')
  return rows.length
    ? [
        ...new Set([
          ...rows.filter((c) => c.active || current === undefined).map((c) => c.name),
          ...(current ? [current] : []),
        ]),
      ]
    : statuses
}
export function ledgerOptions(data: Data, kind: string, current = '') {
  const category =
    kind === 'Receipt'
      ? 'Cash Receipt'
      : kind === 'Return premium'
        ? 'Refund'
        : kind === 'Adjustment'
          ? 'Adjustments'
          : 'Invoice'
  return tableCodes(data).filter(
    (c) =>
      c.kind === 'ledger' &&
      (c.code === current ||
        (c.active &&
          (c.category === category ||
            (category === 'Adjustments' && c.category === 'E-Wheel') ||
            (category === 'Invoice' && c.category === 'Sub-Agent Commission')))),
  )
}
