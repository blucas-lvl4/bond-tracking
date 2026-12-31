import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import catalog from '../src/permissions.json' with { type: 'json' }
import { defaultCodes, validateCode } from './code-tables.mjs'
import { officeSettings } from './office-settings.mjs'
import { profileSettings } from './profile-fields.mjs'
import { auditValue, check } from './store.mjs'

const grants = catalog.map(({ id }) => id)
const actions = { adminuser: 'users', adminrole: 'roles', adminoffice: 'offices', admincode: 'codes' }

// Fictional access profiles are independent of the accounts that sign in to the demo.
function sampleAdmin() {
  const offices = [
    ['LA', 'Los Angeles', 'Los Angeles', 'CA', '90012', '213'],
    ['SD', 'San Diego', 'San Diego', 'CA', '92101', '619'],
    ['IE', 'Inland Empire', 'Riverside', 'CA', '92501', '951'],
    ['OC', 'Orange County', 'Santa Ana', 'CA', '92701', '714'],
    ['CO', 'Concord', 'Concord', 'CA', '94520', '925'],
    ['SAC', 'Sacramento', 'Sacramento', 'CA', '95814', '916'],
    ['SJ', 'San Jose', 'San Jose', 'CA', '95113', '408'],
    ['FW', 'Fort Worth', 'Fort Worth', 'TX', '76102', '817'],
    ['AZ', 'Arizona', 'Phoenix', 'AZ', '85004', '602'],
  ].map(([code, name, city, state, zip, area], i) => ({
    id: code,
    name,
    code,
    address: 100 + i + ' Example Ave',
    city,
    state,
    zip,
    phone: '(' + area + ') 555-010' + i,
    email: code.toLowerCase() + '@example.com',
    active: true,
  }))

  const roles = [
    ['admin', 'System administrator', 'Manage all offices, access and application settings.', [...grants]],
    [
      'agent',
      'Bond agent',
      'Maintain bond files, issue bonds and process renewals.',
      [
        'bonds.edit',
        'bonds.issue',
        'bonds.renew',
        'notes.edit',
        'parties.edit',
        'files.read',
        'files.upload',
      ],
    ],
    [
      'accounting',
      'Accounting',
      'Manage invoices, post payments and run reports.',
      ['billing.read', 'billing.invoice', 'billing.ledger', 'reports.read'],
    ],
    [
      'audit',
      'Auditor',
      'Review documents, financial reports and activity history.',
      ['files.read', 'billing.read', 'reports.read', 'audit.read'],
    ],
    ['viewer', 'Read only', 'View assigned bonds, contacts and notes.', []],
  ].map(([id, name, description, permissions]) => ({ id, name, description, active: true, permissions }))

  const users = [
    ['Alex Kim', ['admin'], 'LA', []],
    ['Sam Rivera', ['agent', 'accounting'], 'LA', ['LA', 'SD']],
    ['Nora Patel', ['accounting'], 'SAC', []],
    ['Leo Davis', ['agent'], 'SD', ['SD']],
    ['Zoe Brooks', ['viewer'], 'LA', ['LA']],
    ['Avery Ellis', ['audit'], 'FW', []],
    ['Robin Gray', ['viewer'], 'AZ', ['AZ'], false],
  ].map(([name, roleIds, homeOfficeId, officeIds, active = true]) => ({
    id: name.split(' ')[0].toLowerCase(),
    name,
    email: name.toLowerCase().replace(' ', '.') + '@example.com',
    active,
    roleIds,
    homeOfficeId,
    officeIds,
    allOffices: !officeIds.length,
    tenantId: '',
    objectId: '',
  }))
  users[0].tenantId = '11111111-1111-4111-8111-111111111111'
  users[0].objectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  return { version: 1, users, roles, offices }
}

export function readAdmin(store) {
  check(store.demo && !store.staging, 'Access settings are available only in the demo.', 403)
  store.db.exec(
    'CREATE TABLE IF NOT EXISTS demo_admin (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL CHECK(json_valid(body)))',
  )
  const row = store.db.prepare('SELECT body FROM demo_admin WHERE id=1').get()
  const config = row ? JSON.parse(row.body) : sampleAdmin()
  // Older demo databases used broad grants. Expand them once on load, without
  // replacing existing role assignments. New grants are then stored explicitly.
  if (!config.codes) {
    config.codes = defaultCodes()
    for (const role of config.roles) {
      if (role.permissions.includes('system.manage')) role.permissions = [...grants]
      else {
        const old = new Set(role.permissions)
        if (old.has('notes.edit')) old.add('notes.add')
        if (old.has('reports.read')) for (const id of grants) if (id.startsWith('reports.')) old.add(id)
        if (old.has('parties.edit')) for (const p of catalog) if (p.partyTypes) old.add(p.id)
        if (old.has('maintenance.edit')) for (const p of catalog) if (p.referenceKind) old.add(p.id)
        for (const p of catalog) {
          // Older posting grants never included reversal or bank-date authority.
          if (row && ['billing.reverse', 'billing.bankDates'].includes(p.id)) continue
          if (p.parent && old.has(p.parent)) old.add(p.id)
        }
        role.permissions = grants.filter((id) => old.has(id))
      }
    }
    for (const person of config.users) {
      person.employeeCode =
        person.id.length <= 12 ? person.id.toUpperCase() : person.id.slice(0, 12).toUpperCase()
      if (['leo', 'sam'].includes(person.id) && !/<[!/a-z][^>]*>/i.test(person.name))
        person.profile = profileSettings(
          {
            firstName: person.name.split(' ')[0],
            lastName: person.name.split(' ').slice(1).join(' '),
            isUnderwriter: true,
            newPercent: person.id === 'leo' ? 12 : 10,
            renewalPercent: 5,
            commissionType: person.id === 'leo' ? '% of Bond Premium' : '% of BS Commission',
          },
          undefined,
          store,
        )
    }
    for (const office of config.offices) {
      office.settings = officeSettings(
        {
          companyName: 'Bond Services',
          mailTo: /<[!/a-z][^>]*>/i.test(office.address) ? '' : office.address,
          mailCity: /<[!/a-z][^>]*>/i.test(office.city) ? '' : office.city,
          mailState: office.state,
          mailZip: office.zip,
        },
        undefined,
        store,
      )
    }
  }
  // Keep the administrator editor in sync when the permission catalog grows.
  for (const role of config.roles)
    if (role.permissions.includes('system.manage')) role.permissions = [...grants]
  return config
}

function text(value, label, limit, { required = false, multiline = false } = {}) {
  const controls = multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/
  check(
    typeof value === 'string' && value.length <= limit && !controls.test(value),
    'Enter plain text for ' + label + ' (up to ' + limit + ' characters).',
  )
  const trimmed = value.trim()
  check(!required || trimmed, label + ' is required.')
  return trimmed
}

function email(value, required) {
  const address = text(value, 'Email', 254, { required }).toLowerCase()
  if (!address) return ''
  const [local, domain] = address.split('@')
  check(
    /^[^\s@<>]+@[a-z0-9.-]+$/.test(address) &&
      !local.startsWith('.') &&
      !local.endsWith('.') &&
      !local.includes('..') &&
      domain.includes('.') &&
      domain.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)),
    'Enter a valid email address.',
  )
  return address
}

function selection(ids, options, label) {
  check(Array.isArray(ids) && ids.length <= options.length, 'Invalid ' + label + ' selection.')
  const unique = new Set(ids)
  check(ids.length === unique.size, 'Select each ' + label + ' only once.')
  const selected = options.filter((id) => unique.has(id))
  check(selected.length === ids.length, 'Choose an existing ' + label + '.')
  return selected
}

function profile({ users, roles, offices }, old, row, input) {
  row.email = email(input.email, true)
  check(!old || row.email === old.email, 'Existing work email addresses are locked.', 409)
  const others = users.filter((u) => u.id !== row.id)
  check(!others.some((u) => u.email === row.email), 'That email address is already in use.', 409)
  check(typeof input.allOffices === 'boolean', 'Choose an office scope.')
  row.allOffices = input.allOffices
  row.roleIds = selection(
    input.roleIds,
    roles.map((r) => r.id),
    'role',
  )
  row.officeIds = selection(
    input.officeIds,
    offices.map((o) => o.id),
    'office',
  )
  if (row.allOffices) row.officeIds = []
  row.homeOfficeId = text(input.homeOfficeId, 'Home office', 64, { required: row.active })

  check(!row.active || row.roleIds.length, 'Select at least one active role.')
  for (const role of roles) {
    if (!role.active && row.roleIds.includes(role.id))
      check(!row.active && old?.roleIds.includes(role.id), 'Choose active roles.')
  }
  for (const office of offices) {
    if (!office.active && row.officeIds.includes(office.id))
      check(old?.officeIds.includes(office.id), 'Choose active offices.')
  }
  if (row.homeOfficeId) {
    const home = offices.find((o) => o.id === row.homeOfficeId)
    check(
      home && (home.active || (!row.active && home.id === old?.homeOfficeId)),
      'Choose an active home office.',
    )
    check(row.allOffices || row.officeIds.includes(home.id), 'Include the home office in office access.')
  }

  const linked = Object.hasOwn(input, 'tenantId') || Object.hasOwn(input, 'objectId')
  const guid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
  for (const key of ['tenantId', 'objectId']) {
    row[key] = linked ? text(input[key], 'Directory ID', 36).toLowerCase() : (old?.[key] ?? '')
  }
  check(
    (!row.tenantId && !row.objectId) || (guid.test(row.tenantId) && guid.test(row.objectId)),
    'Provide both tenant and object IDs as GUIDs, or leave both blank.',
  )
  check(
    !row.tenantId || !others.some((u) => u.tenantId === row.tenantId && u.objectId === row.objectId),
    'That directory identity is already linked to another profile.',
    409,
  )
}

function role({ users }, row, input) {
  row.description = text(input.description, 'Description', 500, { multiline: true })
  const permissions = selection(input.permissions, grants, 'permission')
  check(
    !permissions.includes('files.upload') || permissions.includes('files.read'),
    'Uploading files requires View files.',
  )
  check(
    permissions.includes('billing.read') ||
      !permissions.some((p) => p.startsWith('billing.') || p.startsWith('reports.')),
    'Financial permissions require View billing.',
  )
  check(
    !permissions.includes('system.manage') || permissions.length === grants.length,
    'Manage system access requires all permissions.',
  )
  check(
    row.active || !users.some((u) => u.active && u.roleIds.includes(row.id)),
    'Reassign active users before deactivating their role.',
    409,
  )
  for (const p of catalog)
    if (p.parent && permissions.includes(p.id))
      check(permissions.includes(p.parent), 'Select the required permission for ' + p.label + '.')
  row.permissions = permissions
}

function office(store, { users, offices }, old, row, input) {
  row.code = text(input.code, 'Office code', 12, { required: true }).toUpperCase()
  check(
    /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(row.code),
    'Use letters, numbers or internal hyphens for the office code.',
  )
  check(!offices.some((o) => o.id !== row.id && o.code === row.code), 'That office code already exists.', 409)
  row.address = text(input.address, 'Address', 200)
  row.city = text(input.city, 'City', 100)
  row.state = text(input.state, 'State', 2).toUpperCase()
  row.zip = text(input.zip, 'ZIP code', 10)
  row.phone = text(input.phone, 'Phone', 30)
  row.email = email(input.email, false)
  check(!row.state || /^[A-Z]{2}$/.test(row.state), 'Use a two-letter state abbreviation.')
  check(!row.zip || /^\d{5}(?:-\d{4})?$/.test(row.zip), 'Enter a five-digit ZIP code or ZIP+4.')
  check(
    !row.phone || (/^\+?[\d(). -]+$/.test(row.phone) && /^\d{7,15}$/.test(row.phone.replace(/\D/g, ''))),
    'Enter a valid phone number.',
  )
  if (old && old.name !== row.name) {
    const linked = store.db
      .prepare("SELECT 1 FROM records WHERE kind='bond' AND body->>'office'=?")
      .get(old.name)
    check(!linked, 'An office with existing bonds cannot be renamed.', 409)
    const code = store.db
      .prepare(
        `SELECT 1 FROM records r,json_each(r.body,'$.agencyCodes') c
        WHERE r.kind='reference' AND r.body->>'kind'='Surety' AND c.value->>'office'=?`,
      )
      .get(old.name)
    check(!code, 'Remove the associated surety agency code before renaming the office.', 409)
  }
  if (!row.active) {
    check(
      offices.some((o) => o.id !== row.id && o.active),
      'Keep at least one active office.',
      409,
    )
    check(
      !users.some((u) => u.active && u.homeOfficeId === row.id),
      'Change active users’ home office before deactivating it.',
      409,
    )
  }
}

export function saveAdmin(store, user, action, input) {
  check(
    store.demo && !store.staging && ['Staff', 'Administrator'].includes(user?.role),
    'Demo editor required.',
    403,
  )
  check(typeof action === 'string' && Object.hasOwn(actions, action), 'Unknown administration action.')
  const record = input?.record
  check(record && typeof record === 'object' && !Array.isArray(record), 'Expected an administration record.')
  check(typeof record.id === 'string' && typeof record.active === 'boolean', 'Invalid record ID or status.')

  // Take the write lock before checking the version, including on the first edit of the fixtures.
  return store.transaction(() => {
    const data = readAdmin(store)
    check(input.version === data.version, 'Access settings changed. Refresh before saving.', 409)
    const list = data[actions[action]]
    const old = list.find((item) => item.id === record.id)
    check(!record.id || old, 'Could not find that record.', 404)
    const row = {
      id: old?.id ?? randomUUID(),
      name: text(record.name, 'Name', 120, { required: true }),
      active: record.active,
    }
    const type = action.slice(5)
    if (action === 'admincode') validateCode(store, data, old, row, record, text)
    else if (action === 'adminuser') {
      profile(data, old, row, record)
      row.employeeCode = text(
        record.employeeCode ?? old?.employeeCode ?? row.id.slice(0, 8),
        'User code',
        16,
        { required: true },
      ).toUpperCase()
      check(
        /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(row.employeeCode),
        'Use letters, numbers or internal hyphens for the user code.',
      )
      check(!old || row.employeeCode === old.employeeCode, 'Existing user codes are locked.', 409)
      check(
        !data.users.some((u) => u.id !== row.id && u.employeeCode === row.employeeCode),
        'That user code is in use.',
        409,
      )
      if (record.profile !== undefined || old?.profile)
        row.profile = profileSettings(record.profile, old?.profile, store)
    } else {
      check(
        !list.some((item) => item !== old && item.name.toLowerCase() === row.name.toLowerCase()),
        'That ' + type + ' name already exists.',
        409,
      )
      if (action === 'adminrole') role(data, row, record)
      else {
        office(store, data, old, row, record)
        row.settings = officeSettings(record.settings, old?.settings, store)
      }
    }
    check(
      Object.keys(record).every((key) => Object.hasOwn(row, key)),
      'Unexpected administration field.',
    )
    const changes = {}
    for (const [key, value] of Object.entries(row)) {
      if (key === 'profile' || key === 'settings') {
        for (const [field, item] of Object.entries(value)) {
          const before = old?.[key]?.[field]
          if (!isDeepStrictEqual(before, item))
            changes[key + '.' + field] = [auditValue(field, before), auditValue(field, item)]
        }
      } else if (!isDeepStrictEqual(old?.[key], value)) changes[key] = [old?.[key] ?? null, value]
    }
    if (!Object.keys(changes).length) return row.id
    if (old) list[list.indexOf(old)] = row
    else list.push(row)
    data.version++
    store.db
      .prepare('INSERT INTO demo_admin(id,body) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body')
      .run(JSON.stringify(data))
    const verb = !old
      ? 'Created'
      : old.active === row.active
        ? 'Updated'
        : row.active
          ? 'Reactivated'
          : 'Deactivated'
    store.audit(
      user,
      verb +
        ' ' +
        (action === 'admincode'
          ? { status: 'bond status', title: 'law firm title', court: 'court type', ledger: 'ledger code' }[
              row.kind
            ]
          : type),
      row.name,
      { entity: action, entityId: row.id, changes },
    )
    return row.id
  })
}
