import { check } from './store.mjs'

const fields = {
  firstName: ['First name', 120],
  middleName: ['Middle name', 120],
  lastName: ['Last name', 120],
  address: ['Address', 200],
  city: ['City', 100],
  state: ['State', 2],
  zip: ['ZIP code', 10],
  phone: ['Phone', 30],
  licenseNumber: ['License number', 50],
  messageBody: ['Default message body', 4000, true],
  nonBSSuretyId: ['Non-BS surety', 128],
}

function record(value) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Invalid user profile settings.')
}

function knownFields(input, result) {
  check(
    Object.keys(input).every((key) => Object.hasOwn(result, key)),
    'Unexpected user profile field.',
  )
}

function text(value = '', label, limit, multiline = false) {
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

function date(value, label) {
  const day = text(value, label, 10)
  if (!day) return ''
  const parsed = new Date(day)
  check(
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
      !day.startsWith('0000') &&
      Number.isFinite(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === day,
    'Enter a valid ' + label + '.',
  )
  return day
}

function percent(value = null) {
  check(
    value === null ||
      (Number.isFinite(value) && value >= 0 && value <= 100 && Math.round(value * 100) / 100 === value),
    'Enter a commission rate from 0 to 100 with up to two decimal places, or leave it blank.',
  )
  return value
}

function activeReference(store, id, kind) {
  const found = store?.db
    .prepare(
      "SELECT 1 FROM active_records WHERE kind='reference' AND id=? AND body->>'kind'=? AND body->>'archive' IS NULL AND COALESCE(body->>'inactive',0)=0",
    )
    .get(id, kind)
  check(found, 'Choose an active ' + kind.toLowerCase() + '.')
}

function courts(rows = [], old, store) {
  check(Array.isArray(rows), 'Invalid court assignments.')
  const existing = new Map(old?.courts?.map((r) => [r.courtId, r]))
  const seen = new Set()
  return rows.map((input) => {
    record(input)
    const courtId = text(input.courtId, 'Court', 128)
    check(courtId && !seen.has(courtId), 'Choose each court only once.')
    seen.add(courtId)
    const previous = existing.get(courtId)
    // Keep prior assignments available after a court is deactivated.
    if (!previous) activeReference(store, courtId, 'Court')
    const values = { ...previous, ...input }
    const row = {
      courtId,
      newPercent: percent(values.newPercent),
      renewalPercent: percent(values.renewalPercent),
    }
    knownFields(input, row)
    return row
  })
}

// Old clients can omit the profile or individual fields. An explicit [] clears court assignments.
export function profileSettings(input = {}, old, store) {
  record(input)
  const values = { ...old, ...input }
  const settings = {}
  for (const [key, spec] of Object.entries(fields)) settings[key] = text(values[key], ...spec)
  const { state, zip, phone, nonBSSuretyId } = settings
  check(!state || /^[A-Za-z]{2}$/.test(state), 'Use a two-letter state abbreviation.')
  settings.state = state.toUpperCase()
  check(!zip || /^\d{5}(?:-\d{4})?$/.test(zip), 'Enter a five-digit ZIP code or ZIP+4.')
  check(
    !phone || (/^\+?[\d(). -]+$/.test(phone) && /^\d{7,15}$/.test(phone.replace(/\D/g, ''))),
    'Enter a valid phone number.',
  )
  if (nonBSSuretyId && nonBSSuretyId !== old?.nonBSSuretyId) activeReference(store, nonBSSuretyId, 'Surety')

  const start = date(values.startDate, 'start date')
  const birth = date(values.birthDate, 'birth date')
  const end = date(values.terminationDate, 'termination date')
  check(!birth || ((!start || birth < start) && (!end || birth < end)), 'Birth date must precede employment.')
  check(!start || !end || end >= start, 'Termination date cannot precede start date.')
  settings.startDate = start
  settings.birthDate = birth
  settings.terminationDate = end

  const { isUnderwriter = false, commissionType = '% of Bond Premium' } = values
  check(typeof isUnderwriter === 'boolean', 'Choose an underwriter status.')
  check(['% of Bond Premium', '% of BS Commission'].includes(commissionType), 'Choose a commission type.')
  settings.isUnderwriter = isUnderwriter
  settings.commissionType = commissionType
  settings.newPercent = percent(values.newPercent)
  settings.renewalPercent = percent(values.renewalPercent)
  settings.courts = courts(values.courts, old, store)
  knownFields(input, settings)
  return settings
}
