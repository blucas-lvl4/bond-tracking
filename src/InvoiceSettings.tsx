import { Building2, Mail, ShieldCheck } from 'lucide-react'
import type { Bond, Data, OfficePrint } from './types'
import { invoiceSettings } from './officeTypes'
import './invoice-settings.css'

export function InvoiceHeading({ office, bond, demo }: { office?: OfficePrint; bond: Bond; demo: boolean }) {
  const Logo = office?.logo === 'shield' ? ShieldCheck : office?.logo === 'building' ? Building2 : null
  const stateZip = [office?.mailState, office?.mailZip].filter(Boolean).join(' ')
  const city = [office?.mailCity, stateZip].filter(Boolean).join(', ')
  const address = [office?.mailTo, city].filter(Boolean).join('\n')
  return (
    <header className="invoice-heading">
      <div>
        <strong>
          {office?.logo === 'custom' && office.logoImage && (
            <img src={office.logoImage} alt="Office logo" className="custom-office-logo" />
          )}
          {Logo && <Logo size={21} aria-hidden="true" />}
          {office?.companyName || 'Bond Services'}
          {demo && ' · Sample invoice'}
        </strong>
        {address && <p>{address}</p>}
      </div>
      <b>{bond.office}</b>
    </header>
  )
}

function TextBlock({ title, text }: { title?: string; text?: string }) {
  if (!title && !text) return null
  return (
    <div className="invoice-text">
      {title && <b>{title}</b>}
      {text && <p>{text}</p>}
    </div>
  )
}

export function InvoiceInstructions({
  office,
  bond,
  preview = false,
}: {
  office: OfficePrint
  bond: Bond
  preview?: boolean
}) {
  const { invoiceText, payment } = invoiceSettings(office, bond)
  const left = office.leftNoteTitle || office.leftNoteDescription
  const right = office.rightNoteTitle || office.rightNoteDescription
  return (
    <>
      <TextBlock text={invoiceText?.invoiceText} />
      {invoiceText?.address && <TextBlock title="Invoice address" text={invoiceText.address} />}
      {payment && (
        <div className="invoice-pair">
          {payment.achCheck && <TextBlock title="ACH or check" text={payment.achCheck} />}
          {payment.cardGooglePay && <TextBlock title="Card or Google Pay" text={payment.cardGooglePay} />}
        </div>
      )}
      {(left || right) && (
        <div className="invoice-pair invoice-notes" data-right-only={!left || undefined}>
          <TextBlock title={office.leftNoteTitle} text={office.leftNoteDescription} />
          <TextBlock title={office.rightNoteTitle} text={office.rightNoteDescription} />
        </div>
      )}
      {preview && invoiceText?.emailBody && (
        <aside className="invoice-email">
          <b>
            <Mail size={15} /> Email preview
          </b>
          <small>No email will be sent.</small>
          <p>{invoiceText.emailBody}</p>
        </aside>
      )}
    </>
  )
}

export function InvoicePreview({
  data,
  bond,
  expanded = false,
}: {
  data: Data
  bond: Bond
  expanded?: boolean
}) {
  const office = data.officePrint?.[bond.office]
  if (!office) return null
  return (
    <details className="invoice-preview fin-wide" open={expanded}>
      <summary>Invoice preview · {bond.category}</summary>
      <InvoiceHeading office={office} bond={bond} demo={data.demo} />
      <InvoiceInstructions office={office} bond={bond} preview />
    </details>
  )
}
