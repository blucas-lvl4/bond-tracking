export const commissionTypes = ['% of Bond Premium', '% of BS Commission'] as const

export type CourtCommission = {
  courtId: string
  newPercent: number | null
  renewalPercent: number | null
}

export type ProfileSettings = {
  isUnderwriter: boolean
  firstName: string
  middleName: string
  lastName: string
  address: string
  city: string
  state: string
  zip: string
  phone: string
  licenseNumber: string
  messageBody: string
  nonBSSuretyId: string
  startDate: string
  birthDate: string
  terminationDate: string
  commissionType: (typeof commissionTypes)[number]
  newPercent: number | null
  renewalPercent: number | null
  courts: CourtCommission[]
}

export const blankProfileSettings: ProfileSettings = {
  isUnderwriter: false,
  firstName: '',
  middleName: '',
  lastName: '',
  address: '',
  city: '',
  state: '',
  zip: '',
  phone: '',
  licenseNumber: '',
  messageBody: '',
  nonBSSuretyId: '',
  startDate: '',
  birthDate: '',
  terminationDate: '',
  commissionType: commissionTypes[0],
  newPercent: null,
  renewalPercent: null,
  courts: [],
}

export function splitProfileName(name: string) {
  const [firstName, ...rest] = name.trim().split(/\s+/)
  const lastName = rest.pop() ?? ''
  return { firstName, middleName: rest.join(' '), lastName }
}

type Terms = Pick<ProfileSettings, 'commissionType' | 'newPercent' | 'renewalPercent' | 'courts'>
type Sample = { premium: number; retained: number; courtId?: string; renewal?: boolean }

// Round each line to cents before adding it to group and report totals.
export function flatCommission(dollars: number, percent: number) {
  const base = Math.round(dollars * 100)
  const basisPoints = Math.round(percent * 100)
  // A reversal must exactly offset the original even at a half-cent boundary.
  const rounded = Math.round((Math.abs(base) * basisPoints) / 10000)
  return { base, rate: basisPoints / 100, estimate: base < 0 && rounded ? -rounded : rounded }
}

// Samples use dollars. Reports aggregate the returned base and estimate in whole cents.
export function estimateCommission(profile: Terms, sample: Sample) {
  const key = sample.renewal ? 'renewalPercent' : 'newPercent'
  const court = profile.courts.find((row) => row.courtId === sample.courtId)
  const rate = court?.[key] ?? profile[key]
  if (rate == null || rate < 0 || rate > 100 || Math.round(rate * 100) / 100 !== rate) return
  const dollars = profile.commissionType === '% of BS Commission' ? sample.retained : sample.premium
  if (!Number.isFinite(dollars) || dollars < 0) return
  return flatCommission(dollars, rate)
}
