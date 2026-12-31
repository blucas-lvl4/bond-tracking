import { check } from './store.mjs'
import { logoImage, recipients, text as plain } from './office-settings.mjs'

const prices = ['commissions', 'rateCards', 'discounts']
const maximum = 9_999_999_999
const states = new Set(
  'AK AL AR AZ CA CO CT DC DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VA VT WA WI WV WY'.split(
    ' ',
  ),
)

function flag(value) {
  check(typeof value === 'boolean', 'Choose a valid maintenance option.')
  return value
}

function object(row, keys) {
  check(
    row && typeof row === 'object' && !Array.isArray(row) && Object.keys(row).every((k) => keys.includes(k)),
    'Invalid maintenance detail.',
  )
}

function amount(value, limit = maximum, precision = 100) {
  check(
    Number.isFinite(value) &&
      value >= 0 &&
      value <= limit &&
      Math.round(value * precision) / precision === value,
    'Enter a value from 0 to ' + limit + ' with up to ' + Math.log10(precision) + ' decimal places.',
  )
  return value
}

function probate(input) {
  const fields = ['principalType', 'obligeeType', 'obligeePortion', 'estate']
  const flags = ['guardianship', 'trust', 'veterans']
  object(input, [...fields, ...flags, 'testate'])
  const row = { testate: input.testate ?? '' }
  check(['', 'Testate', 'Intestate'].includes(row.testate), 'Choose a testate status.')
  for (const field of fields) row[field] = plain(input[field], field)
  for (const key of flags) row[key] = flag(input[key] === undefined ? false : input[key])
  return row
}

function tiers(items, discount) {
  check(Array.isArray(items) && items.length > 0 && items.length <= 50, 'Include 1 to 50 tiers per schedule.')
  const result = []
  for (const tier of items) {
    if (discount) {
      object(tier, ['years', 'percent'])
      const { years, percent } = tier
      check(
        Number.isInteger(years) && years >= 2 && years <= 100 && !result.some((t) => t.years === years),
        'Enter distinct whole years from 2 to 100.',
      )
      result.push({ years, percent: amount(percent, 100) })
    } else {
      object(tier, ['min', 'max', 'scoreMin', 'scoreMax', 'rate'])
      const { min, max, scoreMin, scoreMax, rate } = tier
      check(
        [min, max, scoreMin, scoreMax].every(Number.isInteger) &&
          min >= 0 &&
          min <= max &&
          max <= maximum &&
          scoreMin >= 0 &&
          scoreMin <= scoreMax &&
          scoreMax <= 850,
        'Enter ordered whole-dollar limits and credit scores from 0 to 850.',
      )
      check(
        !result.some((t) => min <= t.max && max >= t.min && scoreMin <= t.scoreMax && scoreMax >= t.scoreMin),
        'Amount and credit-score ranges cannot both overlap.',
      )
      result.push({ min, max, scoreMin, scoreMax, rate: amount(rate, 100, 10000) })
    }
  }
  return result
}

function agencyCodes(rows, old, config) {
  const seen = new Set()
  return rows.map((item) => {
    object(item, ['office', 'code'])
    const office = plain(item.office, 'office')
    const code = plain(item.code, 'agency code', 80)
    const active = config.offices.some((o) => o.name === office && o.active)
    check(office && (active || old.some((o) => o.office === office)), 'Choose an active office.')
    check(!seen.has(office) && code, 'Enter one agency code per office.')
    seen.add(office)
    return { office, code }
  })
}

function rules(store, rows, kind, old, classes) {
  const seen = new Set()
  const types = store.db.prepare(
    "SELECT 1 FROM active_records WHERE kind='reference' AND body->>'kind'='Bond type' AND body->>'category'=? AND body->>'name'=? AND body->>'archive' IS NULL AND coalesce(body->>'inactive',0)=0",
  )
  return rows.map((item) => {
    const rates = kind === 'rateCards'
    const discounts = kind === 'discounts'
    object(item, [
      'category',
      'type',
      ...(rates ? ['state', 'minimumPremium', 'tiers'] : discounts ? ['tiers'] : ['percent']),
    ])
    const category = item.category
    const type = plain(item.type, 'bond type')
    check(classes.includes(category), 'Choose a bond class.')
    const state = rates ? plain(item.state, 'state', 2).toUpperCase() : ''
    check(!state || states.has(state), 'Use a two-letter US state abbreviation.')
    const key = JSON.stringify([category, type, state])
    check(!seen.has(key), 'Use one rule for each class, type and applicable state.')
    seen.add(key)
    if (
      type &&
      !old.some((row) => row.category === category && row.type === type && (!rates || row.state === state))
    )
      check(types.get(category, type), 'Choose an active bond type in the selected class.')
    if (rates)
      return {
        category,
        type,
        state,
        minimumPremium: amount(item.minimumPremium),
        tiers: tiers(item.tiers, false),
      }
    if (discounts) return { category, type, tiers: tiers(item.tiers, true) }
    return { category, type, percent: amount(item.percent, 100) }
  })
}

function current(old, version) {
  check((old.updatedAt || '') === version, 'This maintenance record changed. Refresh before continuing.', 409)
}

// Historical bonds keep names, employees link by ID, and pricing and payment
// templates reference a class and type. Include archived records as they can return.
function checkUnused(store, record, config) {
  const key = { 'Bond type': 'type', Court: 'court', Surety: 'surety' }[record.kind]
  const bond = store.db
    .prepare("SELECT 1 FROM active_records WHERE kind='bond' AND upper(body->>?)=upper(?)")
    .get(key, record.name)
  check(!bond, 'This record is in use by a bond.', 409)
  if (record.kind === 'Bond type') {
    const linked = (r) => r.category === record.category && r.type === record.name
    check(
      !config.offices.some((o) => o.settings?.paymentRecommendations?.some(linked)),
      'Remove the office payment recommendation first.',
      409,
    )
    for (const { body } of store.db
      .prepare("SELECT body FROM active_records WHERE kind='reference' AND body->>'kind'='Surety'")
      .iterate()) {
      const surety = JSON.parse(body)
      check(
        !prices.some((k) => surety[k]?.some(linked)),
        'Remove the surety rules for this bond type first.',
        409,
      )
    }
  } else {
    check(
      !config.users.some((u) =>
        record.kind === 'Court'
          ? u.profile?.courts?.some((c) => c.courtId === record.id)
          : u.profile?.nonBSSuretyId === record.id,
      ),
      'Remove the employee assignment first.',
      409,
    )
  }
}

export function referenceDetails(store, row, input, old, config, classes, nextVersion) {
  if (old) {
    check(!old.archive, 'Restore this record before editing.', 409)
    current(old, input.updatedAt ?? '')
    check(old.kind === row.kind, 'The maintenance record kind cannot change.', 409)
    if (old.kind === 'Bond type' && old.code)
      check(old.code === row.code, 'The assigned bond type code cannot change.', 409)
    if (old.name !== row.name || old.category !== row.category) checkUnused(store, old, config)
    row.updatedAt = nextVersion(old)
  }
  const values = { ...old, ...input }
  // Keep older records editable even when an unchanged field predates these limits.
  for (const field of ['name', 'code', 'category']) {
    if (row[field] !== old?.[field]) plain(row[field], field, field === 'code' ? 80 : 250)
  }
  function text(fields, limit = 250, multiline = false) {
    for (const key of fields.split(' ')) {
      if (values[key] === undefined) continue
      const value = values[key] === old?.[key] ? old[key] : plain(values[key], key, limit, multiline)
      if (value) row[key] = value
    }
  }
  function flags(keys) {
    for (const key of keys.split(' ')) if (values[key] !== undefined) row[key] = flag(values[key])
  }
  function number(key, limit) {
    if (values[key] !== undefined && values[key] !== null) row[key] = amount(values[key], limit)
  }
  flags('inactive')
  if (row.kind === 'Bond type') {
    text('principalLabel')
    flags('autoRenew')
    number('minEarnedPremium')
    if (row.category === 'Probate' && values.probate !== undefined) row.probate = probate(values.probate)
    return
  }
  text('address', 250, true)
  text('city state phone fax email')
  text('zip', 20)
  if (row.email && row.email !== old?.email) row.email = recipients([row.email], 'contact')[0]
  if (row.kind === 'Court') {
    text('county courtType underwriter branch mailCity mailState')
    text('mailAddress', 250, true)
    text('mailZip', 20)
    flags('commission')
    return
  }
  text('address2 bondLine')
  text('notes', 2000, true)
  flags('hccAccess')
  number('defaultCommission', 100)
  number('minimumPremium')
  if (values.logoImage !== undefined && values.logoImage !== '') row.logoImage = logoImage(values.logoImage)
  for (const field of ['agencyCodes', ...prices]) {
    const list = values[field]
    if (list === undefined) continue
    check(Array.isArray(list) && list.length <= 100, 'Use up to 100 rows per surety list.')
    const previous = old?.[field] || []
    row[field] =
      field === 'agencyCodes'
        ? agencyCodes(list, previous, config)
        : rules(store, list, field, previous, classes)
  }
}

export function archiveReference(store, user, input, config, nextVersion) {
  const old = store.read('reference', input.id)
  current(old, input.updatedAt)
  check(input.restore === !!old.archive, 'The archive status has changed.', 409)
  const reason = plain(input.reason, 'reason', 240)
  check(reason, 'Enter an archive or restore reason.')
  const next = { ...old, updatedAt: nextVersion(old) }
  if (input.restore) delete next.archive
  else {
    checkUnused(store, old, config)
    next.archive = { at: next.updatedAt, by: user.name, reason }
  }
  return store.save(
    user,
    'reference',
    old,
    next,
    (input.restore ? 'Restored ' : 'Archived ') + old.kind.toLowerCase(),
    old.name + ' · ' + reason,
  )
}

export function visibleReferences(data, manages, share) {
  const archived = data.references.filter((r) => r.archive && manages(r))
  if (archived.length) data.archivedReferences = archived
  data.references = data.references.filter((r) => !r.archive)
  for (const r of data.references) {
    if (manages(r)) continue
    if (r.kind === 'Surety') {
      for (const field of ['notes', 'logoImage', 'agencyCodes', 'hccAccess']) delete r[field]
      if (!share) for (const field of ['defaultCommission', 'minimumPremium', ...prices]) delete r[field]
    }
    if (!share && r.kind === 'Bond type') delete r.minEarnedPremium
  }
}
