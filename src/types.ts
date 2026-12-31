export const offices = [
  'Los Angeles',
  'San Diego',
  'Inland Empire',
  'Orange County',
  'Concord',
  'Sacramento',
  'San Jose',
  'Fort Worth',
  'Arizona',
]
export const classes = ['Probate', 'L&P', 'Lost Note', 'Contract', 'Commercial', 'Civil']
export const statuses = [
  'Open',
  'Unissued',
  'Closed',
  'Collection',
  'In Claim',
  'Informally Closed',
  'Suspense Acct',
  'Earned',
  'No Bill',
  'Favor',
  'Direct Collection (Surety)',
  'Bond Services',
]
export const roles = ['Principal', 'Obligee', 'Attorney', 'Law firm', 'Paralegal', 'Subagent']
export type Party = {
  updatedAt?: string
  archive?: { at: string; by: string; reason: string }
  firstName?: string
  middleName?: string
  lastName?: string
  mobile?: string
  extension?: string
  barNumber?: string
  address2?: string
  notes?: string
  fiduciary?: boolean
  referralSource?: string
  defaultCommission?: number | null
  invoiceFrequency?: 'Daily' | 'Bi-Monthly' | 'Monthly' | ''
  invoiceEmail?: boolean
  invoiceMail?: boolean
  invoiceRecipients?: string[]
  alternateAddresses?: string[]
  labelText?: string
  readOnly?: boolean
  id: string
  name: string
  role: string
  phone: string
  email: string
  address: string
  company: string
  firmId?: string
  title?: string
  branch?: string
  city?: string
  state?: string
  zip?: string
  fax?: string
  inactive?: boolean
}
export type Legacy = {
  legacyId: string
  scenario?: string
  source?: string
  batchId?: string
  notes?: { text: string; author: string; date: string }[]
  ledger?: string[][]
  invoices?: string[][]
  files?: string[]
  parties?: {
    role: string
    name: string
    company?: string
    email?: string
    phone?: string
    address?: string
  }[]
  extra?: Record<string, string>
  [key: string]: unknown
}
export type Bond = {
  legacy?: Legacy
  id: string
  number: string
  caseNumber: string
  status: string
  category: string
  type: string
  office: string
  surety: string
  court: string
  agent: string
  underwriter: string
  amount: number
  premium: number
  issued: string
  effective: string
  anniversary: string
  exonerated: string
  closed: string
  specialNotice: string
  principal: string
  obligee: string
  attorney: string
  paralegal: string
  subagent: string
  subagentCommission?: number | null
  flags: string[]
  mailTo: string
  additionalInfo?: string
  creditScore?: string
  otherRecipient?: string
  accountStatus?: string
  invoiceNote?: string
  terms?: number
  discount?: number
  additionalDate?: string
  additionalLabel?: string
  description: string
  dayFile: string
  suretyPercent: number
  updatedAt: string
}
export type ArchivedBond = Pick<Bond, 'id' | 'office' | 'number' | 'caseNumber' | 'type' | 'updatedAt'> & {
  archive: { at: string; by: string; reason: string }
}
export type Note = {
  legacyIndex?: number
  id: string
  bondId: string
  text: string
  author: string
  at: string
  pinned: boolean
  tag: string
}
export type TermSnapshot = {
  id: string
  kind: 'Issue' | 'Renewal'
  date: string
  effective: string
  anniversary: string
  premium: number
}
export type Invoice = {
  termSnapshot?: TermSnapshot
  ledgerCode?: string
  id: string
  bondId: string
  number: string
  amount: number
  due: string
  issued: string
  description: string
  status: 'Draft' | 'Posted'
  updatedAt?: string
  batch: string
}
export type Entry = {
  ledgerCode?: string
  id: string
  invoiceId: string
  kind: 'Receipt' | 'Adjustment' | 'Return premium'
  amount: number
  date: string
  reference: string
  paidBy: string
  depositDate: string
  postedBy?: string
  postedById?: string
  postedProfileId?: string
  originalDate?: string
  originalDepositDate?: string
  reversalOf?: string
  reversedBy?: string
  reversalReason?: string
  reversalDate?: string
  receiptGroup?: string
  shortPayReview?: boolean
  shortPayChecked?: boolean
  returnCheck?: string
  returnCheckDate?: string
  wheel?: boolean
  refund?: boolean
  suretyDate?: string
  suretyCheck?: string
  checkPayee?: string
  checkPercent?: number
  revision?: string
}
export type SuretyCommission = { category: string; type: string; percent: number }
export type AgencyCode = { office: string; code: string }
export type RateTier = { min: number; max: number; scoreMin: number; scoreMax: number; rate: number }
export type RateCard = {
  category: string
  type: string
  state: string
  minimumPremium: number
  tiers: RateTier[]
}
export type DiscountTier = { years: number; percent: number }
export type MultiYearDiscount = { category: string; type: string; tiers: DiscountTier[] }
export type ProbatePackage = {
  principalType: string
  obligeeType: string
  obligeePortion: string
  estate: string
  testate: '' | 'Testate' | 'Intestate'
  guardianship: boolean
  trust: boolean
  veterans: boolean
}
export type Reference = {
  updatedAt?: string
  archive?: { at: string; by: string; reason: string }
  minEarnedPremium?: number | null
  autoRenew?: boolean
  principalLabel?: string
  probate?: ProbatePackage
  city?: string
  state?: string
  zip?: string
  mailAddress?: string
  mailCity?: string
  mailState?: string
  mailZip?: string
  commission?: boolean
  address2?: string
  bondLine?: string
  notes?: string
  logoImage?: string
  hccAccess?: boolean
  defaultCommission?: number | null
  minimumPremium?: number | null
  commissions?: SuretyCommission[]
  agencyCodes?: AgencyCode[]
  rateCards?: RateCard[]
  discounts?: MultiYearDiscount[]
  id: string
  kind: 'Bond type' | 'Surety' | 'Court'
  name: string
  code: string
  category: string
  term: number
  lead: number
  county?: string
  courtType?: string
  branch?: string
  underwriter?: string
  address?: string
  phone?: string
  fax?: string
  email?: string
  inactive?: boolean
}
export type DocumentMeta = {
  caption?: string
  category?: string
  documentDate?: string
  updatedAt?: string
  id: string
  bondId: string
  name: string
  size: number
  at: string
  author: string
}
export type Audit = {
  id: number
  source: string
  actorId: string
  entity: string
  entityId: string
  actor: string
  at: string
  action: string
  target: string
  bondId: string
  changes: Record<string, [unknown, unknown]>
}
export type User = { id: string; name: string; role: string }
export type Data = {
  archivedReferences?: Reference[]
  archivedParties?: Party[]
  archivedBonds?: ArchivedBond[]
  codes?: AdminCode[]
  ledgerUsage?: Record<string, number>
  officePrint?: Record<string, OfficePrint>
  packageMessages?: Record<string, string>
  noticeSigners?: Record<string, { preparer: string; signatory: string }>
  staffNames?: { name: string; code: string; underwriter: boolean }[]
  commissionRules?: CommissionRule[]

  admin?: AdminData
  access?: Access
  staging?: boolean
  renewals: {
    termSnapshot?: TermSnapshot
    id: string
    bondId: string
    date: string
    premium: number
    previousPremium?: number
    anniversary: string
  }[]
  bonds: Bond[]
  parties: Party[]
  notes: Note[]
  invoices: Invoice[]
  entries: Entry[]
  references: Reference[]
  documents: DocumentMeta[]
  user: User
  demo: boolean
}
export type Save = (action: string, payload: object, success?: string) => Promise<string>
export type Log = (action: string, target: string, bondId?: string) => Promise<void>
export type Context = { data: Data; save: Save; log: Log; openBond: (id: string) => void; office: string }

export type AdminUser = {
  profile?: import('./profileTypes').ProfileSettings
  employeeCode?: string

  id: string
  name: string
  email: string
  active: boolean
  roleIds: string[]
  officeIds: string[]
  homeOfficeId: string
  allOffices: boolean
  tenantId: string
  objectId: string
}
export type AdminRole = {
  id: string
  name: string
  description: string
  active: boolean
  permissions: string[]
}
export type AdminOffice = {
  settings?: import('./officeTypes').OfficeSettings

  id: string
  name: string
  code: string
  address: string
  city: string
  state: string
  zip: string
  phone: string
  email: string
  active: boolean
}
export type OfficePrint = Pick<
  import('./officeTypes').OfficeSettings,
  | 'companyName'
  | 'mailTo'
  | 'mailCity'
  | 'mailState'
  | 'mailZip'
  | 'invoiceTexts'
  | 'paymentRecommendations'
  | 'leftNoteTitle'
  | 'leftNoteDescription'
  | 'rightNoteTitle'
  | 'rightNoteDescription'
  | 'logo'
  | 'logoImage'
>
export type CommissionRule = { name: string; code: string } & Pick<
  import('./profileTypes').ProfileSettings,
  'newPercent' | 'renewalPercent' | 'commissionType' | 'courts'
>
export type AdminCode = {
  id: string
  kind: 'status' | 'court' | 'title' | 'ledger'
  code: string
  name: string
  active: boolean
  category: string
}
export type AdminData = {
  codes: AdminCode[]
  version: number
  users: AdminUser[]
  roles: AdminRole[]
  offices: AdminOffice[]
}
export type Access = {
  preview: boolean
  id: string
  name: string
  roles: string[]
  permissions: string[]
  offices: string[]
  activeOffices: string[]
  homeOffice: string
  allOffices: boolean
}
