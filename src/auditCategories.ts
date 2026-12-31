import type { Audit } from './types'

export const adminEvents = ['adminuser', 'adminrole', 'adminoffice', 'admincode']
export const accountingEvents = ['entry', 'invoice', 'receiptInfo', 'receiptBatch', 'bulkArchive']
export function matchesAuditCategory(
  event: Pick<Audit, 'action' | 'source' | 'entity' | 'target'>,
  category: string,
) {
  if (!category) return true
  if (category === 'maintenance')
    return (
      event.entity === 'reference' ||
      /\b(maintenance|surety (?:estimate|logo|rules)|agency code|rate card|court address)\b/i.test(
        event.action,
      ) ||
      /^((Reviewed removal of|Started|Opened|Removed from draft|Added draft|Edited draft|Searched|Filtered by class for|Reset filters for|Viewed tiers for|Cancelled) (commission|discount)|Reviewed (archive|restore) (court|surety|bond type))$/i.test(
        event.action,
      ) ||
      (event.action === 'Viewed page' && event.target === 'Maintenance')
    )
  if (category === 'parties')
    return (
      event.entity === 'party' ||
      /\b(party|parties|firm contacts|mailing (?:address|format)|address label)\b/i.test(event.action) ||
      (event.action === 'Viewed page' && event.target === 'Bond parties')
    )
  if (category === 'phone') return /\b(softphone|phone|calls?|callers?|callback)\b/i.test(event.action)
  if (category === 'quickbooks') return /\bQuickBooks\b/i.test(event.action)
  if (category === 'access') return adminEvents.includes(event.entity)
  if (category === 'reporting')
    return (
      /\breports?\b|special notice date|surety checks?/i.test(event.action) ||
      (event.action === 'Print requested' && event.target.startsWith('Report · '))
    )
  if (category === 'accounting')
    return (
      accountingEvents.includes(event.entity) ||
      /invoice batch|batch invoice|sample proration/i.test(event.action)
    )
  if (category === 'uploads')
    return event.entity === 'bulkArchive' || (event.source === 'server' && event.action === 'Posted Bulk CR')
  return event.entity === category
}
