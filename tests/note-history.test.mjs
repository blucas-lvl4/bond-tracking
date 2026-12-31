import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { actingUser, profileHistory } from '../server/access.mjs'
import { perform } from '../server/actions.mjs'
import { Store } from '../server/store.mjs'
import { clearNoteFilters, filterNotes, noteRevisions } from '../src/noteHistory.ts'

for (const key of Object.keys(process.env)) if (key.startsWith('BOND_')) delete process.env[key]
const operator = { id: 'sample', name: 'Demo Operator', role: 'Administrator' }
const access = {
  id: 'sample',
  name: 'Case review',
  permissions: ['audit.read', 'notes.edit'],
  offices: ['San Diego'],
}
const bond = { id: 'example', number: 'TEST', office: 'San Diego' }

function fixture(t, demo = true) {
  const dir = mkdtempSync(join(tmpdir(), 'sample-notes-'))
  const store = new Store(dir, demo ? () => ({}) : null, randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  store.save(operator, 'bond', null, bond, 'Created sample bond', bond.number, bond.id)
  function write(input, user = operator) {
    const id = perform(store, user, 'note', input)
    return store.read('note', id)
  }
  const original = write({ bondId: bond.id, text: 'Court order requested', pinned: false, tag: '' })
  return { store, write, original }
}

test('text, tag and author filters combine without changing pinned order or mutating notes', () => {
  const notes = [
    { author: 'Avery', text: 'Received the court order.', tag: 'eWheel', pinned: true },
    { author: 'Lee', text: 'Court notice received', tag: 'Cash receipt' },
    { author: 'Avery', text: 'Court notice received', tag: 'Cash receipt' },
    { author: '', text: 'Other message', tag: '' },
  ]
  const find = (patch) => filterNotes(notes, { ...clearNoteFilters, ...patch })
  assert.deepEqual(find({}), notes)
  assert.deepEqual(find({ text: '  RECEIVED  court  ', author: 'Avery' }), [notes[0], notes[2]])
  assert.deepEqual(find({ text: 'Court', author: 'Avery', tag: 'Cash receipt' }), [notes[2]])
  assert.deepEqual(find({ author: 'Unknown author', tag: 'Untagged' }), [notes[3]])
  assert.deepEqual(find({ tag: 'E-Wheel' }), [notes[0]])
  assert.deepEqual(find({ text: 'missing' }), [])
})

test('demo edits must compare text, tag and pin, while preserving attribution and rejecting stale writes', (t) => {
  const { store, write, original } = fixture(t)
  const edit = { ...original, text: 'Revised', author: 'Forged', pinned: true, tag: 'Cash receipt' }
  const history = store.history()
  for (const expected of [
    undefined,
    null,
    {},
    { ...original, text: 'Other' },
    { ...original, pinned: true },
    { ...original, tag: 'eWheel' },
  ]) {
    assert.throws(() => write({ ...edit, expected }), { status: 409 })
  }
  assert.deepEqual(store.history(), history)
  const revised = write({ ...edit, expected: original }, actingUser(operator, access))
  assert.equal(revised.author, original.author)
  assert.equal(revised.at, original.at)
  assert.throws(() => write({ ...revised, tag: 'eWheel', expected: original }), { status: 409 })
  assert.throws(
    () => write({ ...revised, expected: revised }, actingUser(operator, { ...access, offices: [] })),
    { status: 403 },
  )
  assert.deepEqual(store.read('note', original.id), revised)
})

test('revisions contain only the exact server note and bond, subject to audit and office access', (t) => {
  const { store, write, original } = fixture(t)
  const changed = write(
    { ...original, expected: original, text: 'Updated', tag: 'eWheel' },
    actingUser(operator, access),
  )
  const pinned = write({ ...changed, expected: changed, pinned: true })
  write({ bondId: bond.id, text: 'Different note', pinned: false })
  const metadata = {
    bondId: bond.id,
    entity: 'note',
    entityId: original.id,
    changes: { text: ['Sensitive', 'Other'] },
  }
  for (const patch of [
    { entity: 'entry' },
    { bondId: 'other' },
    { source: 'client' },
    { source: 'sample' },
  ]) {
    store.audit(operator, 'Unrelated', 'Example', { ...metadata, ...patch })
  }
  assert.throws(() => profileHistory(store, { ...access, permissions: ['notes.edit'] }, bond.id), {
    status: 403,
  })
  assert.throws(() => profileHistory(store, { ...access, offices: [] }, bond.id), { status: 403 })
  const revisions = noteRevisions(original, profileHistory(store, access, bond.id))
  assert.deepEqual(revisions, noteRevisions(original, store.history().reverse()))
  assert.equal(revisions.length, 3)
  assert.equal(revisions[0].action, 'Pinned note')
  assert.deepEqual(revisions[0].pinned, [changed.pinned, pinned.pinned])
  assert.equal(revisions[1].actor, actingUser(operator, access).name)
  assert.deepEqual(revisions[1].text, [original.text, changed.text])
  assert.deepEqual(revisions[1].tag, ['', 'eWheel'])
  assert.deepEqual(revisions[2].text, [null, original.text])
  assert.ok(!JSON.stringify(revisions).includes('Sensitive'))
})

test('private edits retain the previous optional stale check', (t) => {
  const { write, original } = fixture(t, false)
  const changed = write({ ...original, text: 'Saved without expected' })
  assert.equal(changed.text, 'Saved without expected')
  assert.throws(() => write({ ...changed, expected: original }), { status: 409 })
})
