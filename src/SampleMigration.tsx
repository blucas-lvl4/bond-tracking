import { useMemo, useState } from 'react'
import { ArrowRight, ChevronRight, FileText, Search, ShieldCheck } from 'lucide-react'
import type { Index } from './common'
import type { Context, Data } from './types'
import { Pager, useLogFilter } from './Directory'
import { sampleDocumentCount } from './sampleDocuments'
import './sample-migration.css'

const count = (n: number) => n.toLocaleString('en-US')
const filters = ['All records', 'With history', 'No history', 'Check IDs']

// The demo sees only the synthetic workspace that was already loaded. This
// describes its internal links, without contacting import or staging endpoints.
function sampleRows(data: Data, index: Index, office: string) {
  const totals = (keys: string[]) => {
    const map = new Map<string, number>()
    for (const k of keys) map.set(k, (map.get(k) ?? 0) + 1)
    return map
  }
  const numbers = totals(data.bonds.map((b) => b.number.trim().toUpperCase()))
  const notes = totals(data.notes.map((n) => n.bondId))
  const invoices = totals(data.invoices.map((i) => i.bondId))
  const invoiceBonds = new Map(data.invoices.map((i) => [i.id, i.bondId]))
  const entries = totals(data.entries.map((e) => invoiceBonds.get(e.invoiceId) ?? ''))
  const renewals = totals(data.renewals.map((r) => r.bondId))
  const uploaded = totals(data.documents.map((d) => d.bondId))
  return data.bonds
    .filter((b) => !office || office === b.office)
    .map((b) => {
      const principal = index.parties.get(b.principal)?.name
      const valid =
        b.number.trim() &&
        numbers.get(b.number.trim().toUpperCase()) === 1 &&
        b.caseNumber.trim() &&
        principal
      const values = [notes, invoices, entries, renewals].map((m) => m.get(b.id) ?? 0)
      const status = !valid ? 3 : values.some(Boolean) ? 1 : 2
      return {
        b,
        principal,
        values,
        status,
        files: sampleDocumentCount(b),
        uploaded: uploaded.get(b.id) ?? 0,
      }
    })
}

export function SampleMigration({ data, office, index, openBond, log }: Context & { index: Index }) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState(0)
  const [page, setPage] = useState(0)
  const rows = useMemo(() => sampleRows(data, index, office), [data, office, index])
  const editing = data.user.role === 'Staff'
  useLogFilter(log, 'Searched sample mapping', search ? 'Search active' : '')
  const amounts = filters.map((_, i) => (i ? rows.filter((r) => r.status === i).length : rows.length))
  const terms = search.toLowerCase().trim().split(/\s+/)
  const results = rows.filter(
    ({ b, status }) =>
      (!filter || filter === status) && terms.every((t) => index.keywords.get(b.id)?.includes(t)),
  )
  const history = ['Notes', 'Invoices', 'Ledger entries', 'Renewals']
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Migration progress</h1>
          <p className="muted">
            Illustrative sample migration · Fictional records only · {office || 'All offices'}
          </p>
        </div>
        <span className="badge sample-viewer">
          <ShieldCheck size={15} />
          {editing ? 'Editable demo' : 'Read-only preview'}
        </span>
      </header>
      <div className="sample-migration">
        <section className="panel sample-summary">
          <div>
            <h2>Bond reconciliation</h2>
            <p>
              <strong>{count(amounts[1])}</strong> of {count(rows.length)} sample bonds have linked history
            </p>
            <div className="sample-track" aria-hidden="true">
              {amounts
                .slice(1)
                .map(
                  (v, i) =>
                    v > 0 && <span key={i} className={'sample-status-' + (i + 1)} style={{ flex: v }} />,
                )}
            </div>
            <div className="sample-legend">
              {filters.slice(1).map((label, i) => (
                <span key={label} className={'sample-status-' + (i + 1)}>
                  {label} <b>{count(amounts[i + 1])}</b>
                </span>
              ))}
            </div>
          </div>
          <div>
            <h2>Related records</h2>
            <dl>
              {history.map((name, i) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{count(rows.reduce((n, r) => n + r.values[i], 0))}</dd>
                </div>
              ))}
            </dl>
            <p className="muted">
              <FileText size={15} />
              <span>
                {count(rows.reduce((n, r) => n + r.files, 0))} sample PDFs
                {editing && ' · ' + count(rows.reduce((n, r) => n + r.uploaded, 0)) + ' uploads'}
                {' · '}Open a bond and select Files to inspect them.
              </span>
            </p>
          </div>
        </section>
        <section className="panel sample-mapping">
          <div className="sample-toolbar">
            <h2>Record mapping</h2>
            <label className="search-box">
              <Search />
              <input
                type="search"
                aria-label="Search sample records"
                placeholder="Bond, case, day file or principal"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(0)
                }}
              />
            </label>
            <select
              aria-label="Filter by reconciliation result"
              value={filter}
              onChange={(e) => {
                const value = Number(e.target.value)
                setFilter(value)
                setPage(0)
                void log('Filtered sample mapping', filters[value])
              }}
            >
              {filters.map((label, i) => (
                <option key={label} value={i}>
                  {label} ({count(amounts[i])})
                </option>
              ))}
            </select>
          </div>
          <p className="muted">
            Each sample bond needs a unique bond number, a case number and a linked principal. Related records
            use the bond ID, with ledger entries linked through invoices. Select a bond to inspect it.
          </p>
          <div className="table-scroll">
            <table aria-label="Illustrative sample bond mappings">
              <thead>
                <tr>
                  <th>Day file</th>
                  <th>Bond / case</th>
                  <th>Principal / office</th>
                  {history.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                  <th>{editing ? 'Files' : 'PDFs'}</th>
                  <th>Result</th>
                  <th aria-label="Open bond" />
                </tr>
              </thead>
              <tbody>
                {results
                  .slice(page * 20, page * 20 + 20)
                  .map(({ b, principal, values, status, files, uploaded }) => (
                    <tr key={b.id} onClick={() => openBond(b.id)}>
                      <td>
                        {b.dayFile || '—'} <ArrowRight size={14} />
                      </td>
                      <td>
                        <button className="id-text" aria-label={'Open bond ' + (b.number || b.caseNumber)}>
                          {b.number || 'View bond'}
                        </button>
                        <small>{b.caseNumber || 'No case number'}</small>
                      </td>
                      <td>
                        {principal || 'Unassigned'}
                        <small>{b.office}</small>
                      </td>
                      {values.map((v, i) => (
                        <td className={v ? '' : 'muted'} data-field={history[i]} key={history[i]}>
                          {count(v)}
                        </td>
                      ))}
                      <td
                        data-field={editing ? 'Files' : 'PDFs'}
                        title={files + ' sample PDFs · ' + uploaded + ' uploads'}
                      >
                        {count(files + uploaded)}
                      </td>
                      <td>
                        <span className={'sample-status-' + status}>{filters[status]}</span>
                      </td>
                      <td>
                        <ChevronRight size={16} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {!results.length && <p className="empty">No sample bonds match these filters.</p>}
          <Pager count={results.length} page={page} move={setPage} />
        </section>
      </div>
    </>
  )
}
