import { approve, stagingStore } from './staging.mjs'
process.umask(0o077)
if (process.env.BOND_STAGING !== '1') throw new Error('Staging only.')
const store = stagingStore(process.env.DATA_DIR)
try {
  const [, , id, actor] = process.argv
  if (actor === 'YOUR_NAME') throw new Error('Use your own operator name.')
  approve(store, id, actor)
  console.log('Browser approved for up to 12 hours.')
} finally {
  store.db.close()
}
