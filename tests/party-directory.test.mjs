import assert from 'node:assert/strict'
import test from 'node:test'
import { delivery, invoiceEmails, matchesContact, matchesParty, partyIndex } from '../src/partyDirectory.ts'

const contact = (id, role, name, extra) => ({
  id,
  role,
  name,
  email: id + '@example.com',
  phone: '',
  company: '',
  address: '',
  ...extra,
})
const firm = contact('firm', 'Law firm', 'Example Law', { branch: 'Main' })
const lawyer = contact('lawyer', 'Attorney', 'Jordan Quinn', {
  firmId: firm.id,
  company: 'Previously Used Name',
  barNumber: 'BAR-819',
})
const assistant = contact('assistant', 'Paralegal', 'Harper Finch', { company: ' EXAMPLE law ' })
const remote = contact('remote', 'Attorney', 'Robin Dune', { company: firm.name, barNumber: 'BAR-242' })
const applicant = contact('applicant', 'Principal', 'Example Trust', { company: firm.name })
const idle = contact('idle', 'Subagent', 'Unaffiliated Agent')
const people = [firm, lawyer, assistant, remote, applicant, idle]
const localBond = {
  id: 'local',
  number: 'SAMPLE-061',
  caseNumber: 'CASE-WEST',
  office: 'San Diego',
  principal: applicant.id,
  attorney: lawyer.id,
  paralegal: assistant.id,
}
const remoteBond = {
  id: 'elsewhere',
  number: 'SAMPLE-402',
  caseNumber: 'CASE-EAST',
  office: 'Arizona',
  principal: applicant.id,
  attorney: remote.id,
}
const bonds = [localBond, remoteBond]
const all = partyIndex(people, bonds, '')
const local = partyIndex(people, bonds, localBond.office)

test('a firm ID wins over company text and only legal contacts inherit a unique firm name', () => {
  const previous = contact('previous', 'Law firm', lawyer.company)
  const missing = contact('missing', 'Attorney', 'Unknown Branch', { firmId: 'absent', company: firm.name })
  const index = partyIndex([...people, previous, missing], [], '')
  assert.equal(index.parent.get(lawyer.id), firm)
  assert.equal(index.parent.get(assistant.id), firm)
  assert.equal(index.parent.has(applicant.id), false)
  assert.equal(index.parent.has(missing.id), false)
  assert.deepEqual(index.members.get(firm.id), [lawyer, assistant, remote])
  assert.equal(index.locked(firm), true)
  assert.equal(index.locked(previous), false)
  assert.equal(index.assigned.size, 0)
})

test('ambiguous names lock both branches and never assign an inferred contact or count its bond', () => {
  const branch = contact('branch', 'Law firm', 'example LAW', { branch: 'Second' })
  const index = partyIndex([...people, branch], bonds, '')
  for (const p of [firm, branch]) {
    assert.ok(index.hasAmbiguous(p))
    assert.ok(index.locked(p))
  }
  assert.equal(index.parent.has(assistant.id), false)
  assert.equal(index.parent.has(remote.id), false)
  assert.deepEqual(index.contacts.get(firm.id), [lawyer])
  assert.deepEqual(index.related.get(firm.id), [localBond])
  assert.equal(index.related.has(branch.id), false)
  assert.equal(matchesParty(firm, index, '', '', remote.name), false)
})

test('firm totals count a shared bond once and office selection narrows contacts without lifting edit locks', () => {
  assert.deepEqual(all.related.get(firm.id), bonds)
  assert.deepEqual(all.related.get(applicant.id), bonds)
  assert.deepEqual(local.related.get(applicant.id), [localBond])
  assert.deepEqual(local.related.get(firm.id), [localBond])
  assert.deepEqual(local.contacts.get(firm.id), [lawyer, assistant])
  assert.equal(local.visible(remote), false)
  assert.equal(local.related.has(remote.id), false)
  assert.ok(local.locked(remote))
  assert.ok(local.assigned.has(remote.id))
  assert.ok(all.visible(idle))
  assert.equal(local.visible(idle), false)
  assert.equal(local.locked(idle), false)
})

test('attorney, bar and assignment searches respect the office and distinguish attorneys from paralegals', () => {
  assert.ok(matchesParty(firm, local, 'example', ' sample-06 ', 'Quinn, JORDAN'))
  assert.ok(matchesParty(firm, local, 'bar-819', 'case-west', ''))
  assert.ok(matchesParty(lawyer, local, '', '', 'BAR-819'))
  assert.ok(matchesParty(applicant, all, 'case-east', '', ''))
  assert.ok(matchesParty(firm, all, '', remoteBond.number, remote.name))
  assert.equal(matchesParty(firm, local, '', '', assistant.name), false)
  assert.equal(matchesParty(firm, local, '', '', remote.barNumber), false)
  assert.equal(matchesParty(firm, local, remote.name, '', ''), false)
  assert.equal(matchesParty(firm, local, 'Example', remoteBond.caseNumber, ''), false)
  assert.equal(matchesParty(applicant, local, remoteBond.number, '', ''), false)
  assert.equal(matchesParty(idle, all, '', localBond.number, ''), false)
  assert.ok(matchesParty(idle, all, '', '  ', '  '))
})

test('contact search normalizes phone punctuation and searches structured names and alternate addresses', () => {
  const sample = {
    ...applicant,
    firstName: 'Reese',
    middleName: 'Terry',
    lastName: 'Ellis',
    phone: '(619) 555-0100',
    mobile: '213.555.0101',
    fax: '602 555 0102',
  }
  for (const query of ['6195550100', '(213) 555-0101', '602-555-0102', 'Ellis, terry reese'])
    assert.ok(matchesContact(sample, query))
  assert.equal(matchesContact(sample, 'XYZ-6195550100'), false)
  assert.ok(matchesContact({ ...firm, alternateAddresses: ['210 Fictional Plaza\nSuite 4'] }, 'fictional 4'))
})

test('invoice delivery respects designated recipients, mail-only preferences, inactive contacts and legacy fallback', () => {
  const billing = {
    ...lawyer,
    invoiceFrequency: 'Bi-Monthly',
    invoiceEmail: true,
    invoiceMail: true,
    invoiceRecipients: ['  Accounts@Example.org ', 'accounts@example.org', 'second@example.net'],
  }
  assert.deepEqual(invoiceEmails(billing), ['accounts@example.org', 'second@example.net'])
  assert.match(delivery(billing), /1st.*15th.*Email.*Mail/)
  assert.deepEqual(invoiceEmails({ ...billing, invoiceRecipients: [] }), [lawyer.email])
  assert.deepEqual(invoiceEmails(lawyer), [lawyer.email])
  for (const p of [
    undefined,
    { ...billing, invoiceEmail: false },
    { ...billing, inactive: true },
    { ...billing, archive: { reason: 'Retired' } },
    { ...lawyer, email: undefined },
    { ...lawyer, email: '  ' },
  ])
    assert.deepEqual(invoiceEmails(p), [])
})
