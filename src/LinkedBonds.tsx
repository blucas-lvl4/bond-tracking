import './parties.css'
import { useMemo, useState } from 'react'
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react'
import { can, indexData } from './common'
import { Choices, Empty } from './RecordUi'
import type { Bond, Context, Party, Reference } from './types'

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const blank = { number: '', caseNumber: '', office: '', status: '', obligee: '' }
export function LinkedBonds({
  record,
  ctx,
  bonds,
  close,
}: {
  record: Party | Reference
  ctx: Context
  bonds: Bond[]
  close: () => void
}) {
  const { data, office, log } = ctx
  const kind = 'role' in record ? 'party' : record.kind.toLowerCase()
  const [f, set] = useState(blank)
  const [page, go] = useState(0)
  const { parties, balance } = useMemo(() => indexData(data), [data])
  const billing = can(data, 'billing.read')
  const choices = (k: 'office' | 'status' | 'obligee') =>
    [...new Set(bonds.map((b) => b[k]).filter(Boolean))].sort((a, b) =>
      k === 'obligee'
        ? (parties.get(a)?.name || '').localeCompare(parties.get(b)?.name || '')
        : a.localeCompare(b),
    )
  const results = bonds.filter(
    (b) =>
      b.number.toLowerCase().includes(f.number.trim().toLowerCase()) &&
      b.caseNumber.toLowerCase().includes(f.caseNumber.trim().toLowerCase()) &&
      (!f.office || f.office === b.office) &&
      (!f.status || f.status === b.status) &&
      (!f.obligee || f.obligee === b.obligee),
  )
  function change(key: keyof typeof blank, value: string) {
    set({ ...f, [key]: value })
    go(0)
    if (key !== 'number' && key !== 'caseNumber')
      void log('Filtered ' + kind + ' bonds', record.id + ' · ' + key + ' · ' + (value || 'All'))
  }
  function report() {
    void log('Searched ' + kind + ' bonds', record.id + ' · ' + results.length + ' results')
  }
  const size = 10
  const start = page * size
  const pages = Math.ceil(results.length / size)
  function next(n: number) {
    go(n)
    void log('Viewed ' + kind + ' bonds', record.id + ' · Page ' + (n + 1))
  }
  if (!bonds.length) return <Empty>No bonds assigned {office ? 'in ' + office : 'in this workspace'}.</Empty>
  return (
    <>
      <div className="pt-find">
        {(['number', 'caseNumber'] as const).map((key) => (
          <label key={key} className="field">
            {key === 'number' ? 'Bond #' : 'Case #'}
            <input
              type="search"
              value={f[key]}
              placeholder="Any"
              onChange={(e) => change(key, e.target.value)}
              onBlur={() => {
                if (f[key]) report()
              }}
            />
          </label>
        ))}
        {!office && (
          <label className="field">
            Office
            <select value={f.office} onChange={(e) => change('office', e.target.value)}>
              <option value="">All offices</option>
              <Choices values={choices('office')} />
            </select>
          </label>
        )}
        <label className="field">
          Status
          <select value={f.status} onChange={(e) => change('status', e.target.value)}>
            <option value="">All statuses</option>
            <Choices values={choices('status')} />
          </select>
        </label>
        <label className="field">
          Obligee
          <select value={f.obligee} onChange={(e) => change('obligee', e.target.value)}>
            <option value="">All obligees</option>
            {choices('obligee').map((id) => (
              <option key={id} value={id}>
                {parties.get(id)?.name || id}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn small"
          disabled={!Object.values(f).some(Boolean)}
          onClick={() => {
            set(blank)
            go(0)
            void log('Cleared ' + kind + ' bond filters', record.id)
          }}
        >
          Reset filters
        </button>
      </div>
      <div className="pt-summary" aria-live="polite">
        <strong>
          {results.length} {results.length === 1 ? 'bond' : 'bonds'} · {f.office || office || 'All offices'}
        </strong>
        {billing && (
          <span>
            Open amount ·{' '}
            {dollars.format(
              results.reduce((n, b) => n + Math.round((balance.get(b.id) || 0) * 100), 0) / 100,
            )}
          </span>
        )}
      </div>
      <div className="pt-assignments">
        {!results.length && <Empty>No bonds match these filters.</Empty>}
        {results.slice(start, start + size).map((b) => (
          <button
            key={b.id}
            className="pt-bond"
            onClick={() => {
              void log('Opened assigned bond', record.id, b.id)
              close()
              ctx.openBond(b.id)
            }}
          >
            <span className="pt-summary">
              <strong>
                {b.number || 'Unnumbered'} {b.caseNumber && <small>· Case {b.caseNumber}</small>}
              </strong>
              <span className="badge">{b.status}</span>
            </span>
            <span>{[b.office, b.category, b.type, b.surety].filter(Boolean).join(' · ')}</span>
            <span>Principal · {parties.get(b.principal)?.name || '—'}</span>
            <span>Obligee · {parties.get(b.obligee)?.name || '—'}</span>
            {b.description && <span>{b.description}</span>}
            <span className="pt-summary">
              <span>
                {billing ? 'Open amount · ' + dollars.format(balance.get(b.id) || 0) : ''}
                {'role' in record &&
                  record.role === 'Subagent' &&
                  '   Commission · ' + (b.subagentCommission == null ? '—' : b.subagentCommission + '%')}
              </span>
              <ArrowUpRight size={16} />
            </span>
          </button>
        ))}
      </div>
      {pages > 1 && (
        <div className="bs-pager">
          Page {page + 1} of {pages}
          <button
            className="icon-btn"
            disabled={!page}
            aria-label="Previous assignments"
            onClick={() => next(page - 1)}
          >
            <ChevronLeft />
          </button>
          <button
            className="icon-btn"
            disabled={page + 1 >= pages}
            aria-label="Next assignments"
            onClick={() => next(page + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </>
  )
}
