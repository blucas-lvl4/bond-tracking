import { useState, useEffect } from 'react'
import { History } from 'lucide-react'
import type { Audit, Party, Reference } from './types'
import { Empty, Section } from './RecordUi'
import { request } from './common'
import './parties.css'
const time = (iso: string) => new Date(iso).toLocaleString()
const label = (k: string) => k.replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase())
function format(value: unknown): string {
  if (value == null || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (Array.isArray(value)) return value.map(format).join('  /  ') || '—'
  if (typeof value === 'object')
    return Object.entries(value)
      .map(([key, v]) => label(key) + ' ' + format(v))
      .join(' · ')
  return String(value)
}

function AuditValue({ value }: { value: unknown }) {
  if (!Array.isArray(value) || !value.length) return <span>{format(value)}</span>
  return (
    <ol>
      {value.map((item, i) => (
        <li key={i}>{format(item)}</li>
      ))}
    </ol>
  )
}
export function RecordActivity({
  entity,
  record,
}: {
  entity: 'party' | 'reference'
  record: Party | Reference
}) {
  const [events, load] = useState<Audit[]>()
  const [error, fail] = useState('')
  useEffect(() => {
    let current = true
    request<Audit[]>('audit?' + entity + 'Id=' + encodeURIComponent(record.id))
      .then((rows) => {
        if (current) load(rows.filter((e) => e.entity === entity && e.entityId === record.id))
      })
      .catch((e) => {
        if (current) fail(e.message)
      })
    return () => {
      current = false
    }
  }, [record.id, record.updatedAt, entity])
  if (error) return <p className="bs-error">{error}</p>
  if (!events) return <p>Loading changes…</p>
  if (!events.length) return <Empty>No changes recorded for this record.</Empty>
  return (
    <Section title={entity === 'party' ? 'Party history' : 'Maintenance history'} icon={<History />}>
      {events.map((e) => (
        <details className="pt-event" key={e.id}>
          <summary>
            {e.action} · {e.actor}
            <small>{time(e.at)}</small>
          </summary>
          <p>{e.target}</p>
          {Object.entries(e.changes)
            .filter(([k]) => !['id', 'updatedAt', 'createdByProfile'].includes(k))
            .map(([k, [before, after]]) =>
              [before, after].some((v) => v && typeof v === 'object') ? (
                <div className="pt-change" key={k}>
                  <b>{label(k)}</b>
                  <small>Before</small>
                  <AuditValue value={before} />
                  <small>After</small>
                  <AuditValue value={after} />
                </div>
              ) : (
                <p key={k}>
                  <b>{label(k)}</b> · {format(before)} → {format(after)}
                </p>
              ),
            )}
        </details>
      ))}
    </Section>
  )
}
