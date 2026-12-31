import type { Bond, Party } from './types'

export function invoicePartyId(bond: Bond): string
export function preferredBatch(party?: Party): 'Daily' | 'Bi-monthly' | 'Monthly' | ''
