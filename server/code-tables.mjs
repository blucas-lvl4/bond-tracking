import { check } from './store.mjs'

const status = {
  A: 'Collection',
  B: 'Bond Services',
  C: 'Closed',
  D: 'Direct Collection (Surety)',
  E: 'Earned',
  F: 'Favor',
  I: 'In Claim',
  N: 'No Bill',
  O: 'Open',
  Q: 'Informally Closed',
  S: 'Suspense Acct',
  U: 'Unissued',
}
const court = {
  B: 'Bankruptcy Court',
  M: 'Municipal Court',
  O: 'Other',
  P: 'Supreme Court',
  S: 'Superior Court',
  U: 'U.S. District Court',
}
const title = {
  1: 'Attorney at Law',
  2: 'Attorneys at Law',
  3: 'A Professional Corp.',
  4: 'Paralegal',
  5: 'Certified Public Accountants',
  6: 'Legal Document Assistant',
  7: 'Other',
  9: 'Attorney at Law, APC',
}
const ledger = {
  Invoice: {
    0: 'Bal fwd-outstanding bal',
    1: 'New bond',
    2: 'Renewal',
    3: 'Miscellaneous bond charges',
    15: 'TRW fee',
    16: 'Certs fee',
    17: 'Courier chg',
    19: 'Broker fee',
    20: 'Federal Express fee',
    22: 'Additional premium due',
    23: 'Filing fee',
    24: 'Efiling',
    25: 'Notary supplies',
    26: 'Notary stamp',
    62: 'Lis pendens fee',
    63: 'Lodging fee',
    64: 'Exemplified copy',
  },
  Adjustments: {
    6: 'Miscellaneous adjustment (inc. voids)',
    35: 'Special to general',
    36: 'Temporary to permanent bond',
    61: 'Premium transfer',
  },
  'Cash Receipt': { 5: 'Pymt received' },
  'E-Wheel': {
    4: 'Premium adjustment',
    30: 'Bond reduction',
    31: 'Bond increase',
    32: 'Bond cancellation',
    33: 'Additional bond',
  },
  'Sub-Agent Commission': { 18: 'Commission to subagent' },
  Refund: { 34: 'Premium refund' },
}
function list(kind, rows, category = '') {
  return Object.entries(rows).map(([code, name]) => ({
    id: kind + '-' + code,
    kind,
    code,
    name,
    category,
    active: !(kind === 'ledger' && code === '15'),
  }))
}
export const defaultCodes = () => [
  ...list('status', status),
  ...list('court', court),
  ...list('title', title),
  ...Object.entries(ledger).flatMap(([category, rows]) => list('ledger', rows, category)),
]
function linked(store, old) {
  const [k, field, match] =
    old.kind === 'ledger'
      ? ['entry', 'ledgerCode', old.code]
      : old.kind === 'court'
        ? ['reference', 'courtType', old.name]
        : old.kind === 'title'
          ? ['party', 'title', old.name]
          : ['bond', 'status', old.name]
  return store.db
    .prepare('SELECT 1 FROM records WHERE kind IN (?,?) AND lower(trim(body->>?))=lower(?) LIMIT 1')
    .get(k, k === 'entry' ? 'invoice' : k, field, match)
}
export function validateCode(store, data, old, row, input, text) {
  row.kind = input.kind
  check(
    ['status', 'court', 'title', 'ledger'].includes(row.kind) && (!old || row.kind === old.kind),
    'Choose a valid code table.',
  )
  row.code = text(input.code, 'Code', 12, { required: true }).toUpperCase()
  check(/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(row.code), 'Use letters, numbers or internal hyphens for the code.')
  row.category = text(input.category ?? '', 'Category', 32)
  check(
    row.kind === 'ledger' ? Object.hasOwn(ledger, row.category) : !row.category,
    'Choose a valid ledger category.',
  )
  check(
    !data.codes.some(
      (c) =>
        c.kind === row.kind &&
        c.id !== row.id &&
        (c.code === row.code || c.name.toLowerCase() === row.name.toLowerCase()),
    ),
    'That code or name already exists in this table.',
    409,
  )
  if (!old) return
  if (row.kind === 'status' && Object.values(status).includes(old.name))
    check(
      row.name === old.name && row.active,
      'Built-in workflow statuses must stay active and keep their name.',
      409,
    )
  if (
    row.name !== old.name ||
    row.category !== old.category ||
    (row.kind !== 'status' && row.code !== old.code)
  )
    check(!linked(store, old), 'A linked code cannot be changed. Deactivate it and add a replacement.', 409)
}
export function validateChoice(codes, kind, value, previous) {
  if ((!value && kind !== 'status') || value === previous) return
  const row = codes.find((c) => c.kind === kind && c.name.toLowerCase() === value.toLowerCase())
  check(
    (row?.active && (kind !== 'status' || row.name === value)) || (!row && kind !== 'status'),
    'Choose an active ' +
      (kind === 'status' ? 'bond status' : kind === 'title' ? 'title' : 'court type') +
      '.',
  )
}
export function attachLedger(codes, kind, row, input, old) {
  const code = input.ledgerCode ?? old?.ledgerCode
  if (code === undefined || code === '') return
  check(typeof code === 'string' && code.length <= 12, 'Choose a ledger code.')
  const item = codes.find((c) => c.kind === 'ledger' && c.code === code)
  const allowed =
    kind === 'invoice'
      ? ['Invoice', 'Sub-Agent Commission']
      : row.kind === 'Receipt'
        ? ['Cash Receipt']
        : row.kind === 'Adjustment'
          ? ['Adjustments', 'E-Wheel']
          : ['Refund']
  check(
    item && (item.active || old?.ledgerCode === code) && allowed.includes(item.category),
    'Choose an active ledger code for this transaction.',
  )
  row.ledgerCode = code
}
