import type { Bond, Data, DocumentMeta } from './types'

export const defaultScanFilters = { query: '', category: '', from: '', through: '' }
export type ScanFilters = typeof defaultScanFilters
export const uncategorized = 'Uncategorized'

export function demoScans(data: Pick<Data, 'demo' | 'staging' | 'user'>, bond: Pick<Bond, 'legacy'>) {
  return data.demo && !data.staging && !bond.legacy && ['Staff', 'Administrator'].includes(data.user.role)
}
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' })
function dates(value: Date) {
  if (!Number.isFinite(value.getTime())) return ''
  const month = value.getMonth() + 1,
    day = value.getDate(),
    year = value.getFullYear()
  const iso = [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-')
  return [
    iso,
    iso.slice(5).replace('-', '/') + '/' + year,
    month + '/' + day + '/' + year,
    dateFormat.format(value),
  ].join(' ')
}

export function scanList(documents: DocumentMeta[], bondId: string, filters: ScanFilters, checked: string[]) {
  const files = documents.filter((d) => d.bondId === bondId).sort((a, b) => b.at.localeCompare(a.at))
  const { query, category, from, through } = filters
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const visible = files.filter((f) => {
    const label = f.category || uncategorized
    if (category && label !== category) return false
    if (from && (!f.documentDate || f.documentDate < from)) return false
    if (through && (!f.documentDate || f.documentDate > through)) return false
    if (!terms.length) return true
    const text = [
      f.name,
      f.caption,
      f.author,
      label,
      f.at,
      dates(new Date(f.at)),
      f.documentDate && dates(new Date(f.documentDate + 'T12:00:00')),
    ]
      .join(' ')
      .toLowerCase()
    return terms.every((t) => text.includes(t))
  })
  const chosen = new Set(checked)
  const selected = files.filter((file) => chosen.has(file.id))
  const shown = visible.filter((file) => chosen.has(file.id)).length
  return { files, visible, selected, shown, hidden: selected.length - shown }
}

// Selecting or clearing the filtered results leaves hidden selections intact.
export function selectScans(checked: string[], rows: DocumentMeta[], add: boolean) {
  const next = new Set(checked)
  for (const file of rows)
    if (add) next.add(file.id)
    else next.delete(file.id)
  return [...next]
}

export function scanLabel(
  file: DocumentMeta,
  fields: Pick<DocumentMeta, 'caption' | 'category' | 'documentDate'>,
) {
  return {
    id: file.id,
    bondId: file.bondId,
    updatedAt: file.updatedAt || '',
    caption: fields.caption?.trim() || '',
    category: fields.category || '',
    documentDate: fields.documentDate || '',
  }
}
