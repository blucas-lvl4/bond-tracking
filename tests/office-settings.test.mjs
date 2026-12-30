import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateSync } from 'node:zlib'
import Database from 'better-sqlite3-multiple-ciphers'
import { readAdmin, saveAdmin } from '../server/admin.mjs'
import { officeSettings } from '../server/office-settings.mjs'
import { blankOfficeSettings, invoiceSettings } from '../src/officeTypes.ts'
import { classes } from '../src/types.ts'

const text = {
  category: 'Civil',
  invoiceText: 'Civil invoice',
  address: '100 Example Ave',
  emailBody: 'Attached.',
}
const pay = {
  category: 'Civil',
  type: 'Appeal',
  achCheck: 'Reference the invoice number.',
  cardGooglePay: 'Cards accepted.',
}

test('older offices have matching defaults and partial edits preserve or explicitly clear settings', () => {
  assert.deepEqual(officeSettings(), blankOfficeSettings)
  const initial = officeSettings({
    companyName: ' Sample Co. ',
    fax: '(213) 555-0101',
    mailTo: 'Accounting\nPO Box 100',
    mailCity: 'Los Angeles',
    mailState: 'ca',
    mailZip: '90001-1234',
    officeIp: '2001:db8::1',
    logo: 'building',
    noticeRecipients: [' Notice+1@Example.com '],
    monthlyRecipients: ['Agent@example.org'],
    monthlySubagentReport: true,
    invoiceTexts: [text],
    paymentRecommendations: [pay],
  })
  assert.equal(initial.companyName, 'Sample Co.')
  assert.equal(initial.mailState, 'CA')
  assert.equal(initial.mailTo, 'Accounting\nPO Box 100')
  assert.deepEqual(initial.noticeRecipients, ['notice+1@example.com'])
  assert.deepEqual(initial.monthlyRecipients, ['agent@example.org'])
  assert.deepEqual(officeSettings(undefined, initial), initial)
  const patch = {
    monthlySubagentReport: false,
    officeIp: '192.0.2.42',
    invoiceTexts: [],
    noticeRecipients: [],
  }
  const changed = officeSettings(patch, initial)
  assert.deepEqual(changed, { ...initial, ...patch })
  assert.notEqual(changed.paymentRecommendations[0], initial.paymentRecommendations[0])
  assert.equal(initial.invoiceTexts.length, 1)
})

test('contact details, IP references, report options and recipient lists reject malformed input', () => {
  for (const input of [
    null,
    [],
    'text',
    { constructor: {} },
    { contactName: null },
    { mailCity: 'Bad\nCity' },
    { mailState: 'C9' },
    { mailZip: '1234' },
    { fax: 'abc' },
    { officeIp: '192.0.2.999' },
    { officeIp: 'https://example.com' },
    { officeIp: '2001:db8::1%eth0' },
    { logo: 'data:image/svg+xml,' },
    { monthlySubagentReport: 1 },
    { packageMessage: 'bad\0text' },
    { leftNoteDescription: 'a'.repeat(1001) },
    { rightNoteTitle: '<img src=x>' },
    { monthlyRecipients: 'test@example.org' },
    { noticeRecipients: ['first@example.org', 'FIRST@example.org'] },
    { noticeRecipients: ['a..b@example.com'] },
    { monthlyRecipients: ['user@-example.org'] },
    { noticeRecipients: ['x@example.org\r\nBcc: y@example.org'] },
    { monthlyRecipients: Array.from({ length: 51 }, (_, i) => i + '@example.org') },
  ]) {
    assert.throws(() => officeSettings(input), { status: 400 })
  }
})

test('invoice texts and payment recommendations require distinct keys, known classes and plain text', () => {
  const invoiceTexts = ['ALL', ...classes].map((category) => ({ category, invoiceText: category }))
  assert.equal(officeSettings({ invoiceTexts }).invoiceTexts.length, classes.length + 1)
  for (const input of [
    { invoiceTexts: {} },
    { invoiceTexts: [null] },
    { invoiceTexts: [text, text] },
    { invoiceTexts: [{ category: 'Civil', invoiceText: ' ' }] },
    { invoiceTexts: [{ ...text, category: 'Unknown' }] },
    { invoiceTexts: [{ ...text, active: 'true' }] },
    { invoiceTexts: [{ ...text, emailBody: '<script>alert(1)</script>' }] },
    { paymentRecommendations: [{ ...pay, category: 'ALL' }] },
    { paymentRecommendations: [{ ...pay, unchecked: 'yes' }] },
    { paymentRecommendations: [{ ...pay, type: 1 }] },
    { paymentRecommendations: [pay, { ...pay, type: ' appeal ' }] },
    { paymentRecommendations: [{ category: 'Civil' }] },
    { paymentRecommendations: [{ ...pay, achCheck: 'x'.repeat(1001) }] },
  ]) {
    assert.throws(() => officeSettings(input), { status: 400 })
  }
})

test('new recommendations require an active type in their class and old choices survive retirement', (t) => {
  const db = new Database(':memory:')
  t.after(() => db.close())
  db.exec('CREATE TABLE active_records(kind TEXT,body TEXT)')
  db.prepare("INSERT INTO active_records VALUES('reference',?)").run(
    JSON.stringify({ kind: 'Bond type', category: 'Civil', name: 'Appeal' }),
  )
  const save = (row, old) => officeSettings({ paymentRecommendations: [row] }, old, { db })
  const old = save(pay)
  assert.throws(() => save({ ...pay, category: 'Probate' }), /active bond type/)
  assert.throws(() => save({ ...pay, type: 'Missing' }), /active bond type/)
  db.exec("UPDATE active_records SET body=json_set(body,'$.inactive',1)")
  assert.throws(() => save(pay), /active bond type/)
  assert.deepEqual(save(pay, old), old)
  assert.equal(save({ ...pay, type: '' }).paymentRecommendations[0].type, '')
})

function chunk(type, data = Buffer.alloc(0)) {
  const payload = Buffer.alloc(data.length + 12)
  payload.writeUInt32BE(data.length)
  payload.write(type, 4)
  data.copy(payload, 8)
  payload.writeUInt32BE(crc32(payload.subarray(4, -4)), payload.length - 4)
  return payload
}

function png({ width = 1, height = 1, pixels, metadata = [], trailing = Buffer.alloc(0) } = {}) {
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0])
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  return (
    'data:image/png;base64,' +
    Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', header),
      ...metadata,
      chunk('IDAT', deflateSync(pixels || Buffer.alloc((width * 4 + 1) * height))),
      chunk('IEND'),
      trailing,
    ]).toString('base64')
  )
}

test('custom logos accept bounded PNGs, strip metadata and clear image data on removal', () => {
  const logoImage = png({ width: 256, height: 112, metadata: [chunk('sRGB', Buffer.from([0]))] })
  const saved = officeSettings({ logo: 'custom', logoImage })
  assert.equal(saved.logoImage, png({ width: 256, height: 112 }))
  assert.deepEqual(officeSettings({}, saved), saved)
  assert.equal(officeSettings({ logoImage: png() }, saved).logoImage, png())
  assert.equal(officeSettings({ logo: 'shield' }, saved).logoImage, '')
  assert.throws(() => officeSettings({ logo: 'text', logoImage }), { status: 400 })
})

test('logos reject external sources, active content, malformed chunks and oversized or inconsistent pixels', () => {
  const badCRC = Buffer.from(png().split(',')[1], 'base64')
  badCRC[30] ^= 1
  for (const logoImage of [
    undefined,
    null,
    '',
    'https://example.org/logo.png',
    'data:image/svg+xml,<svg/>',
    'data:image/png;base64,' + Buffer.from('<svg/>').toString('base64'),
    'data:image/png;base64,' + badCRC.toString('base64'),
    png() + '\n',
    png().slice(0, -8),
    png({ width: 0 }),
    png({ width: 257 }),
    png({ height: 113 }),
    png({ pixels: Buffer.alloc(500000) }),
    png({ pixels: Buffer.alloc(4) }),
    png({ pixels: Buffer.from([6, 0, 0, 0, 0]) }),
    png({ trailing: Buffer.from('tail') }),
    png({ metadata: [chunk('iCCP', Buffer.alloc(50000))] }),
    png({ metadata: [chunk('tEXt', Buffer.from('https://example.org'))] }),
  ])
    assert.throws(() => officeSettings({ logo: 'custom', logoImage }), { status: 400 })
})

test('office saves audit individual settings and keep them on subsequent contact-only edits', (t) => {
  const db = new Database(':memory:')
  t.after(() => db.close())
  const events = []
  const store = {
    demo: true,
    db,
    transaction: (fn) => db.transaction(fn)(),
    audit: (_actor, _action, _target, event) => events.push(event),
  }
  const save = (record) =>
    saveAdmin(store, { role: 'Staff' }, 'adminoffice', { version: readAdmin(store).version, record })
  const { settings, ...contact } = readAdmin(store).offices[0]
  save({ ...contact, settings: { invoiceTexts: [text], monthlyRecipients: ['Demo@example.org'] } })
  const updated = readAdmin(store)
  assert.equal(updated.offices[0].settings.mailTo, settings.mailTo)
  assert.deepEqual(updated.offices[0].settings.monthlyRecipients, ['demo@example.org'])
  assert.deepEqual(Object.keys(events[0].changes).sort(), [
    'settings.invoiceTexts',
    'settings.monthlyRecipients',
  ])
  assert.throws(() => save({ ...contact, settings: { invoiceTexts: [text, text] } }), { status: 400 })
  assert.deepEqual(readAdmin(store), updated)
  save({ ...contact, phone: '(213) 555-0199' })
  assert.deepEqual(readAdmin(store).offices[0].settings, updated.offices[0].settings)
  assert.deepEqual(Object.keys(events[1].changes), ['phone'])
  save({ ...contact, settings: { logo: 'custom', logoImage: png() } })
  assert.equal(readAdmin(store).offices[0].settings.logoImage, png())
  const digest = events[2].changes['settings.logoImage'][1]
  assert.equal(digest.bytes, Buffer.byteLength(png().split(',')[1], 'base64'))
  assert.match(digest.sha256, /^[0-9a-f]{64}$/)
  save({ ...contact, settings: { logo: 'text' } })
  assert.deepEqual(events[3].changes['settings.logoImage'], [digest, ''])
  assert(!JSON.stringify(events).includes('data:image'))
})

test('active class and type messages take precedence over invoice and payment defaults', () => {
  const settings = officeSettings({
    invoiceTexts: [{ category: 'ALL', invoiceText: 'General' }, text],
    paymentRecommendations: [{ category: 'Civil', achCheck: 'Class default' }, pay],
  })
  const bond = { category: 'Civil', type: 'Appeal' }
  const [general, civil] = settings.invoiceTexts
  const [fallback, specific] = settings.paymentRecommendations
  assert.deepEqual(invoiceSettings(undefined, bond), { invoiceText: undefined, payment: undefined })
  assert.deepEqual(invoiceSettings(settings, bond), { invoiceText: civil, payment: specific })
  assert.deepEqual(invoiceSettings(settings, { ...bond, type: 'Attachment' }), {
    invoiceText: civil,
    payment: fallback,
  })
  assert.deepEqual(invoiceSettings(settings, { ...bond, category: 'Contract' }), {
    invoiceText: general,
    payment: undefined,
  })
  civil.active = specific.active = false
  assert.deepEqual(invoiceSettings(settings, bond), { invoiceText: general, payment: fallback })
  general.active = fallback.active = false
  assert.deepEqual(invoiceSettings(settings, bond), { invoiceText: undefined, payment: undefined })
})
