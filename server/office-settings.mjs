import { isIP } from 'node:net'
import { crc32, inflateSync } from 'node:zlib'
import { check } from './store.mjs'

const classes = ['Probate', 'L&P', 'Lost Note', 'Contract', 'Commercial', 'Civil']
const textFields = {
  companyName: ['Company name', 150],
  fax: ['Fax', 30],
  mailTo: ['Mail to', 300, true],
  mailCity: ['Mailing city', 100],
  mailState: ['Mailing state', 2],
  mailZip: ['Mailing ZIP code', 10],
  packageMessage: ['Default package message', 2000, true],
  contactName: ['Contact name', 120],
  contactTitle: ['Contact title', 120],
  officeIp: ['Office IP', 45],
  hccCode: ['HCC accounting code', 50],
  suretecCode: ['SureTec agency code', 50],
  licenseNumber: ['Agency license number', 50],
  noticePreparer: ['Special notice preparer', 120],
  noticeSignatory: ['Special notice signatory', 120],
  leftNoteTitle: ['Left note title', 100],
  leftNoteDescription: ['Left note description', 1000, true],
  rightNoteTitle: ['Right note title', 100],
  rightNoteDescription: ['Right note description', 1000, true],
}

function record(value, label) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Invalid ' + label + '.')
}

function knownKeys(input, output) {
  check(
    Object.keys(input).every((key) => Object.hasOwn(output, key)),
    'Unexpected office settings field.',
  )
}

// Only retain one small, non-interlaced PNG frame. Browser color and resolution metadata
// may vary by platform and is unnecessary in the saved logo.
export function logoImage(value) {
  const prefix = 'data:image/png;base64,'
  const invalid = 'Choose a valid PNG logo up to 256 × 112 pixels.'
  check(typeof value === 'string' && value.startsWith(prefix) && value.length <= 65536, invalid)
  const png = Buffer.from(value.slice(prefix.length), 'base64')
  check(
    prefix + png.toString('base64') === value && png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    invalid,
  )
  const parts = [png.subarray(0, 8)]
  const compressed = []
  let stride, height
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = png.readUInt32BE(offset)
    const end = offset + 8 + length
    const type = png.toString('latin1', offset + 4, offset + 8)
    check(end + 4 <= png.length && crc32(png.subarray(offset + 4, end)) === png.readUInt32BE(end), invalid)
    const body = png.subarray(offset + 8, end)
    const chunk = png.subarray(offset, end + 4)
    if (offset === 8) {
      check(type === 'IHDR' && length === 13, invalid)
      const width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      check(width && width <= 256 && height && height <= 112, invalid)
      const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[body[9]]
      check(channels && body[8] === 8 && !body[10] && !body[11] && !body[12], invalid)
      stride = 1 + width * channels
      parts.push(chunk)
    } else if (type === 'IDAT') {
      compressed.push(body)
      parts.push(chunk)
    } else if (type === 'IEND') {
      check(!length && end + 4 === png.length && compressed.length, invalid)
      const data = Buffer.concat(compressed)
      const size = stride * height
      let decoded
      try {
        decoded = inflateSync(data, { maxOutputLength: size, info: true })
      } catch {
        check(false, invalid)
      }
      check(decoded.engine.bytesWritten === data.length && decoded.buffer.length === size, invalid)
      for (let i = 0; i < size; i += stride) check(decoded.buffer[i] <= 4, invalid)
      return prefix + Buffer.concat([...parts, chunk]).toString('base64')
    } else {
      check(['sRGB', 'gAMA', 'cHRM', 'pHYs', 'sBIT', 'cICP', 'iCCP'].includes(type), invalid)
    }
    offset = end + 4
  }
  check(false, invalid)
}

export function text(value = '', label, limit = 250, multiline = false) {
  const controls = multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/
  check(
    typeof value === 'string' &&
      value.length <= limit &&
      !controls.test(value) &&
      !/<[!/a-z][^>]*>/i.test(value),
    'Enter plain text for ' + label + ' (up to ' + limit + ' characters).',
  )
  return value.trim()
}

export function recipients(list = [], label) {
  check(Array.isArray(list) && list.length <= 50, 'Use up to 50 ' + label + ' recipients.')
  const emails = list.map((value) => {
    const email = text(value, label + ' email', 254).toLowerCase()
    const [name, domain] = email.split('@')
    check(
      /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+@[a-z0-9.-]+$/.test(email) &&
        name.length <= 64 &&
        !name.startsWith('.') &&
        !name.endsWith('.') &&
        !name.includes('..') &&
        domain.includes('.') &&
        domain.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)),
      'Enter a valid ' + label + ' email address.',
    )
    return email
  })
  check(new Set(emails).size === emails.length, 'Enter each ' + label + ' email only once.')
  return emails
}

function rules(list = [], payments, old, store) {
  const limit = payments ? 100 : classes.length + 1
  check(Array.isArray(list) && list.length <= limit, 'Invalid office message list.')
  const seen = new Set()
  return list.map((input) => {
    record(input, 'office message')
    const { category, active = true } = input
    check(classes.includes(category) || (!payments && category === 'ALL'), 'Choose a bond class.')
    check(typeof active === 'boolean', 'Choose a message status.')
    const row = { category, active }
    if (payments) {
      row.type = text(input.type, 'Bond type', 500)
      const existing = old?.paymentRecommendations?.some(
        (r) => r.category === category && r.type === row.type,
      )
      if (store && row.type && !existing) {
        const type = store.db
          .prepare(
            `SELECT 1 FROM active_records WHERE kind='reference' AND body->>'kind'='Bond type'
           AND body->>'category'=? AND body->>'name'=? AND body->>'archive' IS NULL AND COALESCE(body->>'inactive',0)=0`,
          )
          .get(category, row.type)
        check(type, 'Choose an active bond type in the selected class.')
      }
      row.achCheck = text(input.achCheck, 'ACH / check message', 1000, true)
      row.cardGooglePay = text(input.cardGooglePay, 'Card / Google Pay message', 1000, true)
      check(row.achCheck || row.cardGooglePay, 'Enter at least one payment message.')
    } else {
      row.invoiceText = text(input.invoiceText, 'Invoice text', 2000, true)
      row.address = text(input.address, 'Invoice address', 500, true)
      row.emailBody = text(input.emailBody, 'Invoice email body', 4000, true)
      check(
        row.invoiceText || row.address || row.emailBody,
        'Enter invoice text, an address or an email body.',
      )
    }
    knownKeys(input, row)
    const key = category + '/' + (row.type || '').toLowerCase()
    check(
      !seen.has(key),
      payments ? 'Use one recommendation per bond class and type.' : 'Use one invoice text per bond class.',
    )
    seen.add(key)
    return row
  })
}

// Older clients may omit settings or only send the fields they edit. An explicit empty list clears its rows.
export function officeSettings(input = {}, old, store) {
  record(input, 'office settings')
  const values = { ...old, ...input }
  const settings = {}
  for (const [key, spec] of Object.entries(textFields)) settings[key] = text(values[key], ...spec)
  settings.mailState = settings.mailState.toUpperCase()
  const { mailState, mailZip, fax, officeIp } = settings
  check(!mailState || /^[A-Z]{2}$/.test(mailState), 'Use a two-letter mailing state abbreviation.')
  check(!mailZip || /^\d{5}(?:-\d{4})?$/.test(mailZip), 'Enter a five-digit mailing ZIP code or ZIP+4.')
  check(
    !fax || (/^\+?[\d(). -]+$/.test(fax) && /^\d{7,15}$/.test(fax.replace(/\D/g, ''))),
    'Enter a valid fax number.',
  )
  check(!officeIp || (!officeIp.includes('%') && isIP(officeIp)), 'Enter an IPv4 or IPv6 address.')
  const { logo = 'text', monthlySubagentReport = false } = values
  check(['text', 'shield', 'building', 'custom'].includes(logo), 'Choose an office logo.')
  check(
    logo === 'custom' || input.logoImage === undefined || input.logoImage === '',
    'Choose a custom logo to save an image.',
  )
  check(typeof monthlySubagentReport === 'boolean', 'Choose a monthly subagent report preference.')
  settings.logo = logo
  settings.logoImage = logo === 'custom' ? logoImage(values.logoImage) : ''
  settings.monthlySubagentReport = monthlySubagentReport
  settings.monthlyRecipients = recipients(values.monthlyRecipients, 'monthly report')
  settings.noticeRecipients = recipients(values.noticeRecipients, 'NNP / NOS')
  settings.invoiceTexts = rules(values.invoiceTexts, false)
  settings.paymentRecommendations = rules(values.paymentRecommendations, true, old, store)
  knownKeys(input, settings)
  return settings
}
