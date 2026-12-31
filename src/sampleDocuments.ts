import { findBondType, locationText, sameName } from './maintenanceData.ts'
import type { Bond, Data } from './types'

export function sampleDocumentCount(bond: Bond): number {
  return bond.legacy
    ? 0
    : 2 + Number(!!bond.issued) + Number(!!bond.closed || bond.flags.includes('Collateral'))
}

// The screen preview and the downloadable PDF use the same US Letter layout.
type Rect = { x: number; y: number; width: number; height: number; color: string }
type Text = { x: number; y: number; text: string; size: number; bold: boolean; color: string }
export type Sheet = (Rect | Text)[]
export type SampleDocument = {
  name: string
  title: string
  category: string
  date: string
  author: string
  pages: Sheet[]
}

const ascii = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/[^ -~]/g, ' ')
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const displayDate = (value: string) =>
  value
    ? new Date(value.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : 'Pending'

type FormPage = { heading: string; rows: [string, string][]; note: string }
// Filing details may span several cells in the two-column sample PDF.
function filingRows([label, value]: [string, string]): FormPage['rows'] {
  const rows: FormPage['rows'] = []
  let rest = ascii(value).trim()
  while (rest) {
    const end = rest.length <= 33 ? rest.length : Math.max(0, rest.lastIndexOf(' ', 33)) || 33
    rows.push([rows.length ? label + ' (cont.)' : label, rest.slice(0, end)])
    rest = rest.slice(end).trimStart()
  }
  return rows
}
const navy = '#142c48'
const blue = '#205fac'
const slate = '#50647b'
function sheet(b: Bond, form: FormPage, author: string, date: string, index: number, total: number) {
  const page: Sheet = []
  function rect(x: number, y: number, width: number, height: number, color: string) {
    page.push({ x, y, width, height, color })
  }
  function text(x: number, y: number, value: string, size = 12, bold = false, color = navy) {
    page.push({ x, y, text: ascii(value), size, bold, color })
  }
  function field(x: number, y: number, label: string, value: string) {
    text(x, y, label.toUpperCase(), 9, true, slate)
    const copy = value || 'Not recorded'
    text(x, y + 21, copy.length > 33 ? copy.slice(0, 30) + '...' : copy, copy.length > 26 ? 11 : 13, true)
  }
  rect(0, 0, 612, 792, '#ffffff')
  rect(42, 38, 40, 40, navy)
  rect(42, 74, 40, 4, '#38b0ac')
  text(50, 63, 'BS', 17, true, '#ffffff')
  text(93, 56, 'Bond Services', 18, true)
  text(93, 72, b.office + ' office', 10, false, slate)
  rect(440, 43, 130, 27, '#edf4fb')
  text(458, 60, 'SAMPLE COPY', 10, true, blue)
  rect(42, 99, 528, 1, '#d2ddea')
  text(42, 139, form.heading, 26, true)
  text(42, 162, [b.category, b.type, b.status].filter(Boolean).join('   /   '), 12, false, slate)
  rect(42, 188, 528, 74, '#edf4fb')
  rect(42, 188, 4, 74, blue)
  field(59, 218, 'Bond number', b.number || 'Unassigned')
  field(317, 218, 'Case number', b.caseNumber)
  form.rows.forEach(([label, value], i) => {
    const top = 288 + Math.floor(i / 2) * 72
    const x = i % 2 ? 317 : 42
    field(x, top + 12, label, value)
    rect(x, top + 51, 253, 1, '#dce5ef')
  })
  text(42, 596, 'FILE NOTE', 9, true, blue)
  text(42, 617, form.note, 11, false, slate)
  field(42, 672, 'Prepared by', author)
  field(317, 672, 'Record date', date)
  rect(42, 730, 528, 1, '#d2ddea')
  text(42, 752, 'Fictional record for demonstration only. No legal effect.', 10, false, slate)
  text(504, 752, 'Page ' + (index + 1) + ' of ' + total, 10, false, slate)
  return page
}

export function sampleDocuments(data: Data, b: Bond): SampleDocument[] {
  if (!data.demo || data.staging || b.legacy) return []
  const name = (id: string) => data.parties.find((p) => p.id === id)?.name || ''
  const type = findBondType(data.references, b)
  const surety = data.references.find((r) => r.kind === 'Surety' && sameName(r.name, b.surety))
  const court = data.references.find((r) => r.kind === 'Court' && sameName(r.name, b.court))
  const probate = b.category === 'Probate' ? type?.probate : undefined
  const filing: FormPage[] = []
  const lines: FormPage['rows'] = []
  if (probate) {
    const labels: FormPage['rows'] = [
      ['Principal type', probate.principalType],
      ['Obligee type', probate.obligeeType],
      ['Obligee portion', probate.obligeePortion],
      ['Estate', probate.estate],
      ['Will status', probate.testate],
      ['Conservator or guardian', probate.guardianship ? 'Yes' : ''],
      ['Trust bond', probate.trust ? 'Yes' : ''],
      ['Veterans Administration', probate.veterans ? 'Yes' : ''],
    ]
    lines.push(...labels.filter(([, v]) => v))
  }
  if (surety?.bondLine) lines.push(['Additional surety line', surety.bondLine])
  if (court) {
    const mail = locationText(court, true) || locationText(court)
    if (mail) lines.push(['Court mailing address', mail])
  }
  const rows = lines.flatMap(filingRows)
  for (let i = 0; i < rows.length; i += 8)
    filing.push({
      heading: 'Filing details',
      rows: rows.slice(i, i + 8),
      note: 'Current sample maintenance settings. Check full text in Maintenance before use.',
    })
  const staff = b.agent || 'Bond desk'
  const reviewer = b.underwriter || staff
  const opened = b.issued || b.effective || b.updatedAt
  const parties: FormPage['rows'] = [
    ['Principal', name(b.principal)],
    ['Obligee', name(b.obligee)],
  ]
  const terms: FormPage['rows'] = [
    ['Bond amount', money.format(b.amount)],
    ['Premium', money.format(b.premium)],
    ['Effective', displayDate(b.effective)],
    ['Anniversary', displayDate(b.anniversary)],
  ]
  function doc(category: string, title: string, author: string, at: string, ...forms: FormPage[]) {
    const key = (b.number || b.caseNumber || 'unassigned').replace(/[^a-z0-9_-]/gi, '-').slice(0, 42)
    const date = displayDate(at)
    return {
      title,
      category,
      author,
      date,
      name: key + '-' + title.toLowerCase().replace(/ /g, '-') + '.pdf',
      pages: forms.map((form, i) => sheet(b, form, author, date, i, forms.length)),
    }
  }
  const result: SampleDocument[] = []
  if (b.issued) {
    result.push(
      doc(
        'Bond',
        'Bond copy',
        staff,
        b.issued,
        {
          heading: 'Surety bond record',
          rows: [...parties, ['Surety', b.surety], ['Issue date', displayDate(b.issued)], ...terms],
          note: 'File copy of the recorded terms. Refer to the issued instrument for coverage.',
        },
        {
          heading: 'Filing instructions',
          rows: [
            ...parties,
            ['Court', b.court],
            ['Day file', b.dayFile],
            ['Attorney', name(b.attorney)],
            ['Paralegal', name(b.paralegal)],
            ['Mail to', b.mailTo],
            ['Office', b.office],
          ],
          note: 'Check the case number and recipient before releasing a copy for filing.',
        },
      ),
    )
  }
  result.push(
    doc(
      'Application',
      'Bond application',
      staff,
      opened,
      {
        heading: 'Bond application',
        rows: [
          ...parties,
          ['Requested bond', b.type],
          ['Class', b.category],
          ['Requested amount', money.format(b.amount)],
          ['Effective date', displayDate(b.effective)],
          ['Attorney', name(b.attorney)],
          ['Subagent', name(b.subagent)],
        ],
        note: 'Review the applicant, obligation and requested amount with the assigned underwriter.',
      },
      ...filing,
    ),
  )
  result.push(
    doc('Underwriting', 'Underwriting review', reviewer, opened, {
      heading: 'Underwriting review',
      rows: [...parties, ['Surety', b.surety], ['Surety share', b.suretyPercent + '%'], ...terms],
      note: b.flags.includes('Collateral')
        ? 'The file carries a collateral flag. Review the collateral worksheet with the underwriter.'
        : 'Confirm terms and premium before preparing the filing copy.',
    }),
  )
  if (b.closed) {
    result.push(
      doc('Bond', 'Closing memorandum', staff, b.closed, {
        heading: 'Closing memorandum',
        rows: [
          ...parties,
          ['Closed', displayDate(b.closed)],
          ['Exonerated', displayDate(b.exonerated)],
          ['Surety', b.surety],
          ['Day file', b.dayFile],
          ['Court', b.court],
          ['Agent', b.agent],
        ],
        note: 'Keep supporting release documents with the bond record.',
      }),
    )
  } else if (b.flags.includes('Collateral')) {
    result.push(
      doc('Underwriting', 'Collateral worksheet', reviewer, opened, {
        heading: 'Collateral worksheet',
        rows: [
          ...parties,
          ['Bond amount', money.format(b.amount)],
          ['Collateral flag', 'On file'],
          ['Surety', b.surety],
          ['Assigned agent', b.agent],
          ['Day file', b.dayFile],
          ['Office', b.office],
        ],
        note: 'The bond amount reflects the obligation. Confirm any collateral balance separately.',
      }),
    )
  }
  return result
}

// ASCII-only streams keep PDF byte offsets exact, including multi-page packages.
export function samplePdf(pages: Sheet[]) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' +
      pages.length +
      ' /Kids [' +
      pages.map((_, i) => 5 + 2 * i + ' 0 R').join(' ') +
      '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
  ]
  for (const page of pages) {
    const stream = page
      .map((run) => {
        const rgb =
          run.color
            .slice(1)
            .match(/../g)!
            .map((n) => (parseInt(n, 16) / 255).toFixed(3))
            .join(' ') + ' rg '
        if ('text' in run) {
          const safeText = ascii(run.text).replace(/[()\\]/g, '\\$&')
          return (
            rgb +
            'BT /F' +
            (run.bold ? 2 : 1) +
            ' ' +
            run.size +
            ' Tf ' +
            run.x +
            ' ' +
            (792 - run.y) +
            ' Td (' +
            safeText +
            ') Tj ET\n'
          )
        }
        return rgb + [run.x, 792 - run.y - run.height, run.width, run.height].join(' ') + ' re f\n'
      })
      .join('')
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' +
        (objects.length + 2) +
        ' 0 R >>',
    )
    objects.push('<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream')
  }
  let pdf = '%PDF-1.4\n'
  let table = '0000000000 65535 f \n'
  objects.forEach((obj, i) => {
    table += String(pdf.length).padStart(10, '0') + ' 00000 n \n'
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n'
  })
  const start = pdf.length
  const count = objects.length + 1
  pdf +=
    'xref\n0 ' +
    count +
    '\n' +
    table +
    'trailer\n<< /Size ' +
    count +
    ' /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF\n'
  return new Blob([pdf], { type: 'application/pdf' })
}
