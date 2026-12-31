import { encodeCsv } from './csv'
import catalog from './permissions.json'
import { offices, type Bond, type Data } from './types'
import options from './demo-options.json'
export const { accountStatuses, mailTargets } = options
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
        b.additionalInfo,
        b.dayFile,
        b.mailTo,
        b.accountStatus,
        b.invoiceNote,
        b.otherRecipient,
        b.additionalLabel,
        b.legacy?.legacyId,
        b.legacy?.scenario,
        ...(b.legacy?.notes ?? []).map((n) => n.text),
        ...(b.legacy?.files ?? []),
        ...(b.legacy?.parties ?? []).flatMap((p) => Object.values(p)),
        ...(b.legacy?.invoices ?? []).flat(),
        ...(b.legacy?.ledger ?? []).flat(),
        ...people.flatMap((p) => [
          p?.name,
          p?.firstName,
          p?.middleName,
          p?.lastName,
          p?.barNumber,
          p?.email,
          p?.mobile,
          p?.mobile?.replace(/\D/g, ''),
          p?.address2,
          p?.phone,
          p?.address,
          p?.city,
          p?.state,
          p?.zip,
          p?.branch,
          p?.title,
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
  for (const file of data.documents)
    add(
      file.bondId,
      [file.name, file.category, file.caption, file.documentDate, file.author].filter(Boolean).join(' '),
    )
  return { parties, bonds, balance, keywords }
}
export type Index = ReturnType<typeof indexData>
export type Segment = { label: string; test: (b: Bond) => boolean }
export function downloadCSV(name: string, rows: unknown[][]) {
  const csv = encodeCsv(rows)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }))
  a.download = name + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
// This per-tab option lets a demo administrator exercise a sample user's
// permissions. A real account binding is always resolved by the server.
const previewKey = 'bond-demo-profile'
export const previewId = () => sessionStorage.getItem(previewKey) || ''
export function setPreview(id: string) {
  if (id) sessionStorage.setItem(previewKey, id)
  else sessionStorage.removeItem(previewKey)
}
export function accessHeaders(): Record<string, string> {
  const id = previewId()
  return id ? { 'X-Demo-Profile': id } : {}
}
export function can(data: Data, permission: string) {
  if (data.access) return data.access.permissions.includes(permission)
  if (permission === 'system.manage') return !!data.admin
  return (
    data.user.role !== 'Viewer' ||
    [
      'files.read',
      'billing.read',
      'reports.read',
      'reports.bonds',
      'reports.exceptions',
      'reports.payments',
      'audit.read',
    ].includes(permission)
  )
}
export function canEditParty(data: Data, role: string) {
  const permission = catalog.find((p) => p.partyTypes?.includes(role))
  return !!permission && can(data, permission.id)
}
export function officeNames(data: Data, activeOnly = false) {
  if (data.access) return activeOnly ? data.access.activeOffices : data.access.offices
  return data.admin?.offices.filter((o) => !activeOnly || o.active).map((o) => o.name) ?? offices
}
export async function request<T>(path: string, payload?: unknown): Promise<T> {
  const res = await fetch(
    '/api/' + path,
    payload
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...accessHeaders() },
          body: JSON.stringify(payload),
        }
      : { headers: accessHeaders() },
  )
  if (!res.ok)
    throw new Error((await res.json().catch(() => null))?.error || 'Unable to access the workspace')
  return res.json()
}

// Cache on the immutable workspace snapshot and the local day to keep list filters linear.
const aging = new WeakMap<Data, { today: string; oldest: Map<string, string> }>()
export function accountStatusFor(b: Bond, data: Data) {
  if (b.accountStatus) return b.accountStatus
  if (b.status === 'Closed') return 'Closed Bond'
  if (['Unissued', 'Informally Closed', 'In Claim'].includes(b.status)) return b.status
  if (b.status === 'Earned') return 'Earned Premium'
  if (b.status === 'Direct Collection (Surety)') return 'Turned over to Surety'
  let snapshot = aging.get(data)
  const today = iso()
  if (!snapshot || snapshot.today !== today) {
    const oldest = new Map<string, string>()
    const adjustments = new Map<string, number>()
    for (const e of data.entries)
      adjustments.set(
        e.invoiceId,
        (adjustments.get(e.invoiceId) || 0) + (e.kind === 'Adjustment' ? 1 : -1) * Math.round(e.amount * 100),
      )
    for (const i of data.invoices) {
      if (i.status !== 'Posted' || !i.due || Math.round(i.amount * 100) + (adjustments.get(i.id) || 0) <= 0)
        continue
      if (!oldest.has(i.bondId) || oldest.get(i.bondId)! > i.due) oldest.set(i.bondId, i.due)
    }
    snapshot = { today, oldest }
    aging.set(data, snapshot)
  }
  const due = snapshot.oldest.get(b.id)
  if (!due || due > today) return 'Not Due'
  const age = -daysLeft(due)
  return age >= 120
    ? '120+ Days Past Due'
    : age >= 90
      ? '90 Days Past Due'
      : age >= 60
        ? '60 Days Past Due'
        : age >= 30
          ? '30 Days Past Due'
          : 'Due Now'
}
