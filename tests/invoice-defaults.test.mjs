import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { perform } from '../server/actions.mjs'
import { Store } from '../server/store.mjs'
import { invoicePartyId, preferredBatch } from '../src/invoiceDefaults.mjs'

const user = { id: 'editor', name: 'Sample editor', role: 'Administrator' }
const bond = {
  id: 'b1',
  number: 'B-101',
  status: 'Unissued',
  office: 'Los Angeles',
  premium: 75,
  flags: [],
  principal: 'p',
  attorney: 'a',
  mailTo: 'Attorney',
  anniversary: '2027-01-01',
  updatedAt: '2025-12-01T01:00:00.000Z',
}
const draft = { bondId: bond.id, status: 'Draft', issued: '2026-01-01', due: '2026-02-01', amount: 40 }
const parties = [
  { id: 'a', role: 'Attorney', name: 'Sample attorney', invoiceFrequency: 'Bi-Monthly' },
  { id: 'p', role: 'Principal', name: 'Sample principal', invoiceFrequency: 'Monthly' },
]

function fixture(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'invoice-defaults-'))
  const store = new Store(dir, () => ({ bonds: [bond], parties, ...overrides }), randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const write = (invoice, actor = user) => perform(store, actor, 'invoice', invoice)
  const read = (id) => store.read('invoice', id)
  return { store, write, read }
}

test('invoice batch preferences use only the selected, active directory recipient', () => {
  const links = { ...bond, paralegal: 'para', obligee: 'o', subagent: 's' }
  for (const [mailTo, id] of Object.entries({
    '': 'p',
    Default: 'p',
    Principal: 'p',
    Attorney: 'a',
    Paralegal: 'para',
    Obligee: 'o',
    Subagent: 's',
    Other: '',
    Unknown: '',
  }))
    assert.equal(invoicePartyId({ ...links, mailTo }), id)
  assert.equal(invoicePartyId({ ...bond, attorney: '' }), '')
  assert.equal(preferredBatch(parties[0]), 'Bi-monthly')
  assert.equal(preferredBatch(parties[1]), 'Monthly')
  assert.equal(preferredBatch({ invoiceFrequency: 'Daily' }), 'Daily')
  for (const p of [undefined, {}, { ...parties[1], inactive: true }, { ...parties[1], archive: {} }])
    assert.equal(preferredBatch(p), '')
})

test('manual, issue and renewal defaults honor billing frequency and keep explicit batch choices', (t) => {
  const { store, write, read } = fixture(t)
  const id = write(draft)
  assert.equal(read(id).batch, 'Bi-monthly')
  const explicit = write({ ...draft, batch: 'Email' })
  const { batch, ...edit } = read(explicit)
  assert.equal(batch, 'Email')
  write({ ...edit, amount: 60 })
  assert.equal(read(explicit).batch, 'Email')
  assert.throws(() => write({ ...draft, batch: 'unknown' }), /Invalid invoice batch/)

  perform(store, user, 'issue', { ...bond, issued: draft.issued })
  perform(store, user, 'renew', { ...store.read('bond', bond.id), anniversary: '2028-01-01' })
  const generated = store.data(user).invoices.filter((i) => i.amount === bond.premium)
  assert.equal(generated.length, 2)
  for (const invoice of generated) {
    assert.equal(invoice.batch, 'Bi-monthly')
    assert.ok(invoice.updatedAt)
    assert.ok(invoice.termSnapshot)
    write({ ...invoice, termSnapshot: { kind: 'Forged' }, batch: 'Daily', status: 'Posted' })
    assert.deepEqual(read(invoice.id).termSnapshot, invoice.termSnapshot)
    assert.equal(read(invoice.id).batch, 'Daily')
  }
})

test('free-form recipients retain manual, issue and renewal fallback batches', (t) => {
  const other = { ...bond, mailTo: 'Other', otherRecipient: 'other@example.com' }
  const { store, write, read } = fixture(t, { bonds: [other] })
  assert.equal(read(write(draft)).batch, 'Daily')
  perform(store, user, 'issue', { ...other, issued: draft.issued })
  perform(store, user, 'renew', { ...store.read('bond', bond.id), anniversary: '2028-01-01' })
  assert.deepEqual(
    store
      .data(user)
      .invoices.map((i) => i.batch)
      .sort(),
    ['Daily', 'Daily', 'Monthly'],
  )
})

test('stale draft edits and posts cannot overwrite a reviewed amount or generate audit entries', (t) => {
  const { store, read, write } = fixture(t)
  const id = write({ ...draft, updatedAt: 'client value', termSnapshot: { kind: 'Forged' } })
  const first = read(id)
  assert.ok(Number.isFinite(Date.parse(first.updatedAt)))
  assert.equal(first.termSnapshot, undefined)
  write({ ...first, amount: 50 })
  const current = read(id)
  assert.ok(current.updatedAt > first.updatedAt)
  const before = store.history()
  for (const updatedAt of [first.updatedAt, undefined, null]) {
    for (const status of ['Draft', 'Posted']) {
      assert.throws(() => write({ ...first, status, updatedAt }), {
        status: 409,
        message: /invoice changed/i,
      })
    }
  }
  assert.deepEqual(store.history(), before)
  assert.deepEqual(read(id), current)
  write({ ...current, status: 'Posted' })
  assert.equal(read(id).amount, 50)
  assert.ok(read(id).updatedAt > current.updatedAt)
  assert.equal(store.history()[0].action, 'Posted invoice')
  assert.deepEqual(store.history()[0].changes.status, ['Draft', 'Posted'])
  assert.throws(() => write({ ...read(id), amount: 60 }), /locked/)
})

test('pre-version drafts keep working once, with office, role and invoice-date checks still enforced', (t) => {
  const original = { ...draft, batch: 'Monthly', id: 'd1', number: 'INV-1' }
  const { read, write } = fixture(t, { invoices: [original] })
  const profile = {
    ...user,
    access: { id: 'billing', offices: [bond.office], permissions: ['billing.invoice'] },
  }
  const post = { ...original, status: 'Posted' }
  assert.throws(() => write(post, { ...user, role: 'Viewer' }), { status: 403 })
  assert.throws(() => write(post, { ...profile, access: { ...profile.access, permissions: [] } }), {
    status: 403,
  })
  assert.throws(() => write(post, { ...profile, access: { ...profile.access, offices: ['San Diego'] } }), {
    status: 403,
  })
  assert.throws(() => write({ ...post, issued: '2026-01-02' }, profile), { status: 403 })
  write({ ...original, amount: 20 }, profile)
  assert.ok(read(original.id).updatedAt)
  assert.throws(() => write(post, profile), { status: 409 })
  write({ ...read(original.id), status: 'Posted' }, profile)
  assert.equal(read(original.id).amount, 20)
})
