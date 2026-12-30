import type { ReportName } from './standardReports'
import type { Name as CommissionName } from './commissionMath'

export type Selection = ReportName | CommissionName
export const sections = [
  'Accounting',
  'Bond processing',
  'Exceptions',
  'Commissions',
  'Surety payments',
] as const
type Section = (typeof sections)[number]
type Summary = { section: Section; label: string; title: string; keywords: string }
export const catalog = {
  Aging: {
    section: 'Accounting',
    label: 'Aging',
    title: 'Aging report',
    keywords: 'collections overdue over 60 90 days law firm principal outstanding balances',
  },
  'Business summary': {
    section: 'Accounting',
    label: 'Business summary',
    title: 'Business summary report',
    keywords: 'office premium class issued open',
  },
  'Cash receipts': {
    section: 'Accounting',
    label: 'Cash receipts',
    title: 'Cash receipts report',
    keywords: 'cash payments deposits posting bank date new renewal surety company',
  },
  'Ledger summary': {
    section: 'Accounting',
    label: 'Ledger summary',
    title: 'Ledger summary report',
    keywords: 'accounting codes credits debits adjustments cash',
  },
  'Bonds issued': {
    section: 'Bond processing',
    label: 'Bonds issued',
    title: 'Bonds issued report',
    keywords: 'new class issue premium',
  },
  'Bond renewals': {
    section: 'Bond processing',
    label: 'Bond renewals',
    title: 'Bond renewals report',
    keywords: 'renewed county premium history',
  },
  'Renewal schedule': {
    section: 'Bond processing',
    label: 'Renewal schedule',
    title: 'Renewal schedule',
    keywords: 'upcoming anniversaries dates due',
  },
  'Bond exoneration': {
    section: 'Bond processing',
    label: 'Bond exoneration',
    title: 'Bond exoneration report',
    keywords: 'exonerated released',
  },
  'Special notice': {
    section: 'Bond processing',
    label: 'Special notice',
    title: 'Special notice report',
    keywords: 'signatory notice date bond number',
  },
  'Daily renewal exceptions': {
    section: 'Exceptions',
    label: 'Daily renewal exceptions',
    title: 'Daily bond renewal exception report',
    keywords: 'anniversary past due overdue',
  },
  'Surety detail unpaid 120+': {
    section: 'Exceptions',
    label: 'Surety unpaid 120+',
    title: 'Surety detail not paid 120+ report',
    keywords: 'unpaid outstanding aged overdue surety',
  },
  'Sales Commissions Report': {
    section: 'Commissions',
    label: 'Sales commissions',
    title: 'Sales commissions report',
    keywords: 'county office bond type agent',
  },
  'Sales Commissions by Underwriter': {
    section: 'Commissions',
    label: 'By underwriter',
    title: 'Sales commissions by underwriter report',
    keywords: 'writer sales',
  },
  'Sales Commissions by Underwriter (All Assigned Courts)': {
    section: 'Commissions',
    label: 'All assigned courts',
    title: 'Sales commissions by underwriter (all assigned courts)',
    keywords: 'commission by underwriter all courts',
  },
  'Subagent Commission Report': {
    section: 'Commissions',
    label: 'Subagent commissions',
    title: 'Subagent commission report',
    keywords: 'sub-agent deposit receipt',
  },
  'Surety Payments Report': {
    section: 'Surety payments',
    label: 'Surety payments',
    title: 'Surety payments report',
    keywords: 'checks principal address adjustments paid',
  },
} as const satisfies Record<Selection, Summary>

const grants: Record<Section, string> = {
  Accounting: 'reports.read',
  'Bond processing': 'reports.bonds',
  Exceptions: 'reports.exceptions',
  Commissions: 'reports.read',
  'Surety payments': 'reports.payments',
}
export const names = Object.keys(catalog) as Selection[]
export function availableReports(sample: boolean, can: (grant: string) => boolean) {
  if (!can('billing.read')) return []
  return names.filter((name) => {
    const { section } = catalog[name]
    return (sample || (section !== 'Commissions' && section !== 'Surety payments')) && can(grants[section])
  })
}
export function matchingReports(choices: Selection[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/)
  return choices.filter((name) => {
    const entry = catalog[name]
    const text = [name, entry.title, entry.label, entry.keywords, entry.section].join(' ').toLowerCase()
    return words.every((word) => text.includes(word))
  })
}
export const periods = [
  'All dates',
  'This month',
  'Last month',
  'Last 30 days',
  'Year to date',
  'Custom',
] as const
export type Period = (typeof periods)[number]
export function reportPeriod(period: Period, today: string): [string, string] {
  const [y, m, d] = today.split('-').map(Number)
  const day = (month: number, date: number) =>
    new Date(Date.UTC(y, month - 1, date)).toISOString().slice(0, 10)
  switch (period) {
    case 'This month':
      return [day(m, 1), day(m + 1, 0)]
    case 'Last month':
      return [day(m - 1, 1), day(m, 0)]
    case 'Last 30 days':
      return [day(m, d - 29), today]
    case 'Year to date':
      return [day(1, 1), today]
    default:
      return ['', '']
  }
}
