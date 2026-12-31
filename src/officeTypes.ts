import type { Bond } from './types'
import { sameName } from './maintenanceData.ts'

export type InvoiceText = {
  category: string
  invoiceText: string
  address: string
  emailBody: string
  active: boolean
}

export type PaymentRecommendation = {
  category: string
  type: string
  achCheck: string
  cardGooglePay: string
  active: boolean
}

export type OfficeSettings = {
  companyName: string
  fax: string
  mailTo: string
  mailCity: string
  mailState: string
  mailZip: string
  packageMessage: string
  contactName: string
  contactTitle: string
  officeIp: string
  hccCode: string
  suretecCode: string
  licenseNumber: string
  logo: 'text' | 'shield' | 'building' | 'custom'
  logoImage: string
  noticePreparer: string
  noticeSignatory: string
  monthlySubagentReport: boolean
  monthlyRecipients: string[]
  noticeRecipients: string[]
  invoiceTexts: InvoiceText[]
  leftNoteTitle: string
  leftNoteDescription: string
  rightNoteTitle: string
  rightNoteDescription: string
  paymentRecommendations: PaymentRecommendation[]
}

export const blankOfficeSettings: OfficeSettings = {
  companyName: '',
  fax: '',
  mailTo: '',
  mailCity: '',
  mailState: '',
  mailZip: '',
  packageMessage: '',
  contactName: '',
  contactTitle: '',
  officeIp: '',
  hccCode: '',
  suretecCode: '',
  licenseNumber: '',
  logo: 'text',
  logoImage: '',
  noticePreparer: '',
  noticeSignatory: '',
  monthlySubagentReport: false,
  monthlyRecipients: [],
  noticeRecipients: [],
  invoiceTexts: [],
  leftNoteTitle: '',
  leftNoteDescription: '',
  rightNoteTitle: '',
  rightNoteDescription: '',
  paymentRecommendations: [],
}

export function invoiceSettings(
  settings: Pick<OfficeSettings, 'invoiceTexts' | 'paymentRecommendations'> | undefined,
  bond: Pick<Bond, 'category' | 'type'>,
) {
  const matches = (row: InvoiceText | PaymentRecommendation) => row.active && row.category === bond.category
  const choices = settings?.paymentRecommendations?.filter(matches)
  return {
    invoiceText:
      settings?.invoiceTexts?.find(matches) ??
      settings?.invoiceTexts?.find((row) => row.active && row.category === 'ALL'),
    payment: choices?.find((row) => sameName(row.type, bond.type)) ?? choices?.find((row) => !row.type),
  }
}
