import { randomUUID } from 'node:crypto'
import { check } from './store.mjs'
import { preview, apply } from './imports.mjs'
import { stagingStore } from './staging.mjs'
import { pathToFileURL } from 'node:url'

const system = { id: 'system:pilot', name: 'Local pilot import', role: 'Administrator' }
const local = 'http://bond-staging.localhost:4291'
const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Local intake · Bond Services</title>
<style>body{max-width:44rem;margin:10vh auto;padding:2em;background:#0e1827;color:#e9f1ff;font:16px/1.6 system-ui}b{color:#75dbca}
button{background:#75dbca;border:0;border-radius:7px;color:#0e1827;font-weight:600;padding:1em}
textarea{display:block;box-sizing:border-box;background:#17293f;color:#dce7f5;width:100%;height:12em;border:1px solid #354866;border-radius:8px;padding:.8em;margin:.8em 0 1.5em}</style>
<b>BOND SERVICES &nbsp; / &nbsp; LOCAL STAGING</b>`

function init(store) {
  check(store.staging && !store.demo, 'Staging only.', 403)
  store.db.exec(
    `CREATE TABLE IF NOT EXISTS intake(id TEXT PRIMARY KEY, expires INTEGER NOT NULL, payload TEXT)`,
  )
}

export function expireIntake(store) {
  init(store)
  store.transaction(() => {
    const removed = store.db.prepare('DELETE FROM intake WHERE expires<=?').run(Date.now()).changes
    if (removed) store.audit(system, 'Expired local intake items', String(removed))
  })
}

export async function deposit(store, req, res) {
  init(store)
  const enabled = () => store.db.prepare("SELECT 1 FROM intake WHERE id='open' AND expires>?").get(Date.now())
  check(req.headers.host === local.slice(7) && enabled(), 'Intake is closed.', 403)
  const html = (markup) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(page + markup + '</html>')
  }
  if (req.method === 'GET')
    return html(`<h1>Deposit a QA sample</h1><p>This one-way form queues up to 85 records for local review. It cannot read or change existing bonds.</p>
  <form method="post" action="/intake" autocomplete="off"><label>Import data<textarea name="rows" spellcheck="false" autocorrect="off" autocapitalize="off" required></textarea></label><button>Queue for local review</button></form>`)
  check(
    req.method === 'POST' &&
      req.headers.origin === local &&
      req.headers['sec-fetch-site'] === 'same-origin' &&
      req.headers['content-type'] === 'application/x-www-form-urlencoded',
    'Use the local form.',
    403,
  )
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    check(size < 16000000, 'Intake too large.', 413)
    chunks.push(chunk)
  }
  let rows
  try {
    rows = JSON.parse(new URLSearchParams(Buffer.concat(chunks).toString()).get('rows'))
  } catch {}
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= 85, 'Provide 1 to 85 rows.')
  const id = randomUUID()
  store.transaction(() => {
    check(enabled(), 'Intake is closed.', 403)
    check(store.db.prepare('SELECT count(*) AS n FROM intake').get().n <= 16, 'Inbox is full.')
    store.db.prepare('INSERT INTO intake VALUES(?,?,?)').run(id, Date.now() + 3600000, JSON.stringify(rows))
    store.audit({ id: 'local:unpaired', name: 'Unpaired local browser' }, 'Queued QA sample', id, {
      changes: { count: [null, rows.length] },
    })
  })
  return html(
    '<h1>Queued for local review</h1><p>' +
      rows.length +
      ' records · Receipt ' +
      id +
      '</p><a style="color:#75dbca" href="/intake">Queue another sample</a>',
  )
}

export function review(store, action, ids) {
  expireIntake(store)
  if (action === 'open') {
    store.db.prepare("INSERT OR REPLACE INTO intake VALUES('open',?,NULL)").run(Date.now() + 1800000)
    store.audit(system, 'Opened local intake', '30 minutes')
    return { intake: local + '/intake', minutes: 30 }
  }
  if (action === 'close') {
    store.db.prepare("DELETE FROM intake WHERE id='open'").run()
    store.audit(system, 'Closed local intake', 'QA pilot')
    return { closed: true }
  }
  check(['apply', 'preview'].includes(action) && ids.length > 0, 'Specify a review action and receipts.')
  const rows = ids.flatMap((id) => {
    const queued = store.db.prepare('SELECT payload FROM intake WHERE id=? AND expires>?').get(id, Date.now())
    check(queued?.payload, 'Missing or expired receipt.')
    return JSON.parse(queued.payload)
  })
  check(rows.length <= 85, 'Pilot limit exceeded.')
  const payload = { source: 'qa', label: 'QA pilot · Read-only Chrome sample', rows }
  const report = preview(store, system, payload)
  const { ready, skipped, errors, warnings } = report
  const count = (field, header = 0) =>
    rows.reduce((sum, r) => sum + (Array.isArray(r?.[field]) ? Math.max(0, r[field].length - header) : 0), 0)
  const summary = {
    ready,
    skipped,
    errors,
    warnings,
    notes: count('notes'),
    files: count('files'),
    invoices: count('invoices', 1),
    ledger: count('ledger', 1),
  }
  if (action === 'preview' || errors.length || skipped) return summary
  const { batchId } = apply(store, system, { ...payload, token: report.token })
  store.transaction(() => {
    for (const id of ids) {
      store.db.prepare('DELETE FROM intake WHERE id=?').run(id)
      store.audit(system, 'Accepted QA receipt', id, { entity: 'import', entityId: batchId })
    }
    store.db.prepare("DELETE FROM intake WHERE id='open'").run()
  })
  return { ...summary, batchId }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  if (process.env.BOND_STAGING !== '1') throw new Error('Staging only.')
  const store = stagingStore(process.env.DATA_DIR)
  try {
    console.log(JSON.stringify(review(store, process.argv[2], process.argv.slice(3))))
  } finally {
    store.db.close()
  }
}
