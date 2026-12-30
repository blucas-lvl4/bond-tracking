import { app } from './app.mjs'
import { authenticator } from './auth.mjs'
import { seed } from './seed.mjs'
import { storageKey } from './keys.mjs'
import { Store } from './store.mjs'

process.umask(0o077)
const { PORT = '3000', HOST = '127.0.0.1', DATA_DIR = './data', BOND_USERS_FILE } = process.env
const authenticate = authenticator(BOND_USERS_FILE)
const store = new Store(
  DATA_DIR,
  BOND_USERS_FILE === undefined ? seed : null,
  storageKey(DATA_DIR, BOND_USERS_FILE === undefined),
)
const server = app(store, authenticate)
server.listen(Number(PORT), HOST, () => {
  const mode = store.demo ? 'local demo, no authentication' : 'authenticated'
  console.log('Bond Services (' + mode + ') listening on ' + HOST + ':' + server.address().port)
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => store.db.close()))
}
