import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../server/store.mjs'
import { perform } from '../server/actions.mjs'
import { actingUser } from '../server/access.mjs'
for (const k of Object.keys(process.env)) if (k.startsWith('BOND_')) delete process.env[k]
const editor = { id: 'sample', name: 'Fictional operator', role: 'Administrator' }
const scan = {
  caption: 'Signed certificate',
  category: 'Court filing',
  documentDate: '2026-07-05',
  updatedAt: '',
  bondId: 'a',
}
async function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'scan-label-test-'))
  const initial = () => ({
    bonds: [
      { id: 'a', office: 'West' },
      { id: 'b', office: 'East' },
      { id: 'c', office: 'West', legacy: { legacyId: 'test' } },
    ],
  })
  const store = new Store(root, initial, randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(root, { force: true, recursive: true })
  })
  const content = Buffer.from('Synthetic scan contents')
  const upload = (bondId) =>
    perform(store, editor, 'document', { bondId, name: 'original.pdf', base64: content.toString('base64') })
  const id = await upload('a')
  const label = (fields = {}, user = editor) => perform(store, user, 'scanlabel', { id, ...scan, ...fields })
  const read = () => store.read('document', id)
  return { store, id, read, upload, label, content }
}
test('filing information is audited separately from the unchanged encrypted original', async (t) => {
  const { store, id, read, label, content } = await setup(t)
  const first = read()
  assert.equal(label(), id)
  const current = read()
  for (const [k, v] of Object.entries(first)) assert.deepEqual(current[k], v)
  assert.deepEqual(await store.vault.get(current), content)
  assert.equal(current.caption, scan.caption)
  assert.ok(current.updatedAt)
  assert.throws(() => label({ caption: 'Old browser tab' }), { status: 409 })
  assert.equal(store.history('a')[0].actorId, editor.id)
  assert.equal(store.history('a')[0].action, 'Updated scan details')
  assert.deepEqual(store.history('a')[0].changes.caption, [null, scan.caption])
  label({ caption: '', category: '', documentDate: '', updatedAt: current.updatedAt })
  assert.deepEqual(await store.vault.get(read()), content)
  assert.equal(read().documentDate, '')
})
test('scan changes reject relinking, altered bytes, invalid dates, unrelated scopes and non-demo access', async (t) => {
  const { store, read, upload, label } = await setup(t)
  const original = read()
  const profile = (offices, permissions) =>
    actingUser(editor, { name: 'Sample user', id: 'test', offices, permissions })
  for (const p of [
    profile(['West'], ['files.read']),
    profile(['West'], ['files.upload']),
    profile(['East'], ['files.read', 'files.upload']),
    { ...editor, role: 'Viewer' },
  ])
    assert.throws(() => label({}, p), { status: 403 })
  for (const bad of [
    { name: 'new.pdf' },
    { sha256: 'test' },
    { base64: 'data' },
    { caption: 'a\nb' },
    { caption: 'a'.repeat(181) },
    { category: 'Unknown' },
    { documentDate: '2026-02-29' },
  ])
    assert.throws(() => label(bad), { status: 400 })
  assert.throws(() => label({ bondId: 'b' }), { status: 409 })
  const imported = await upload('c')
  assert.throws(() => label({ id: imported, bondId: 'c' }), { status: 403 })
  store.staging = true
  assert.throws(() => label(), { status: 403 })
  store.staging = false
  const b = store.read('bond', 'a')
  store.save(editor, 'bond', b, { ...b, archive: {} }, 'Archived bond', 'Example', 'a')
  assert.throws(() => label(), { status: 409 })
  assert.deepEqual(read(), original)
})
