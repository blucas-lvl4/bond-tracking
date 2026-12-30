import type { Bond, Data } from './types'
export const money = (n: number, short = false) =>
  n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: short ? 'compact' : 'standard',
    maximumFractionDigits: short ? 2 : 0,
    minimumFractionDigits: 0,
  })
export const iso = (d = new Date()) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
export const date = (value: string, year = true) =>
  value
    ? new Date(value + 'T12:00:00').toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        ...(year ? { year: 'numeric' } : {}),
      })
    : '—'
export const daysLeft = (value: string) =>
  value ? Math.round((Date.parse(value) - Date.parse(iso())) / 86400000) : Infinity
export const initials = (text: string) =>
  text
    .split(' ')
    .map((n) => n[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
export const active = (b: Bond) => b.status === 'Open'
export const renewalWindow = (data: Data) => (data.staging ? 90 : 30)
export const renewal = (b: Bond, windowDays: number) => active(b) && daysLeft(b.anniversary) <= windowDays
export function hasValue(b: Bond, field: 'amount' | 'premium' | 'suretyPercent'): boolean {
  return b[field] != null && (!b.legacy || b[field] !== 0 || String(b.legacy[field] ?? '').trim() !== '')
}
export function indexData(data: Data) {
  const parties = new Map(data.parties.map((p) => [p.id, p]))
  const bonds = new Map(data.bonds.map((b) => [b.id, b]))
  const entries = new Map<string, number>()
  for (const e of data.entries)
    entries.set(
      e.invoiceId,
      (entries.get(e.invoiceId) || 0) + (e.kind === 'Adjustment' ? e.amount : -e.amount),
    )
  const balance = new Map<string, number>()
  const keywords = new Map<string, string>()
  const add = (id: string, text: string) =>
    keywords.set(id, ((keywords.get(id) || '') + ' ' + text).toLowerCase())
  for (const b of data.bonds) {
    const people = [b.principal, b.obligee, b.attorney, b.paralegal, b.subagent]
      .map((id) => parties.get(id))
      .filter(Boolean)
    add(
      b.id,
      [
        b.number,
        b.caseNumber,
        b.type,
        b.category,
        b.surety,
        b.court,
        b.agent,
        b.underwriter,
        b.office,
        b.description,
        b.dayFile,
        b.mailTo,
        b.legacy?.legacyId,
        b.legacy?.scenario,
        ...(b.legacy?.notes ?? []).map((n) => n.text),
        ...(b.legacy?.files ?? []),
        ...(b.legacy?.parties ?? []).flatMap((p) => Object.values(p)),
        ...(b.legacy?.invoices ?? []).flat(),
        ...(b.legacy?.ledger ?? []).flat(),
        ...people.flatMap((p) => [
          p?.name,
          p?.email,
          p?.phone,
          p?.address,
          p?.company,
          p?.phone.replace(/\D/g, ''),
        ]),
      ].join(' '),
    )
  }
  const invMap = new Map(data.invoices.map((i) => [i.id, i.bondId]))
  for (const e of data.entries) {
    const id = invMap.get(e.invoiceId)
    if (id) add(id, e.reference + ' ' + e.paidBy)
  }
  for (const i of data.invoices) {
    if (i.status === 'Posted')
      balance.set(
        i.bondId,
        Math.round(((balance.get(i.bondId) || 0) + i.amount + (entries.get(i.id) || 0)) * 100) / 100,
      )
    add(i.bondId, i.number + ' ' + i.description)
  }
  for (const n of data.notes) add(n.bondId, n.text)
  for (const file of data.documents) add(file.bondId, file.name)
  return { parties, bonds, balance, keywords }
}
export type Index = ReturnType<typeof indexData>
export type Segment = { label: string; test: (b: Bond) => boolean }
export function downloadCSV(name: string, rows: unknown[][]) {
  const csv = rows
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            String(v ?? '')
              .replace(/^(\s*[=+@-])/, "'$1")
              .replaceAll('"', '""') +
            '"',
        )
        .join(','),
    )
    .join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }))
  a.download = name + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export async function request<T>(path: string, payload?: unknown): Promise<T> {
  const res = await fetch(
    '/api/' + path,
    payload
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
      : {},
  )
  if (!res.ok)
    throw new Error((await res.json().catch(() => null))?.error || 'Unable to access the workspace')
  return res.json()
}
