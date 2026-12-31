// Use the same recipient for the displayed bill, manual draft and lifecycle drafts.
// A missing linked role or a free-form recipient has no directory preference.
export function invoicePartyId(bond) {
  switch (bond.mailTo || 'Default') {
    case 'Default':
    case 'Principal':
      return bond.principal || ''
    case 'Obligee':
      return bond.obligee || ''
    case 'Attorney':
      return bond.attorney || ''
    case 'Paralegal':
      return bond.paralegal || ''
    case 'Subagent':
      return bond.subagent || ''
    default:
      return ''
  }
}

export function preferredBatch(party) {
  if (!party || party.inactive || party.archive) return ''
  switch (party.invoiceFrequency) {
    case 'Bi-Monthly':
      return 'Bi-monthly'
    case 'Daily':
    case 'Monthly':
      return party.invoiceFrequency
    default:
      return ''
  }
}
