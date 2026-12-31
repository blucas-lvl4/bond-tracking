import { useEffect, useId, useState, type ReactNode } from 'react'
import { History, Search } from 'lucide-react'
import { accessHeaders } from './common'
import type { Context, Note } from './types'
import { clearNoteFilters, filterNotes, noteAuthor, noteTag, noteRevisions } from './noteHistory'
import './bond-notes.css'

type BrowserProps = {
  ctx: Context
  notes: Note[]
  enabled: boolean
  children: (note: Note) => ReactNode
}

export function NoteBrowser({ ctx, notes, enabled, children }: BrowserProps) {
  const [filters, setFilters] = useState(clearNoteFilters)
  if (!enabled || !notes.length) return <>{notes.map(children)}</>
  const authors = [...new Set(notes.map(noteAuthor))].sort()
  const tags = [...new Set(notes.map((n) => noteTag(n.tag)))].sort()
  // Retain a selected filter even if the last matching note changed while editing.
  if (filters.tag && !tags.includes(filters.tag)) tags.push(filters.tag)
  if (filters.author && !authors.includes(filters.author)) authors.push(filters.author)
  const matches = filterNotes(notes, filters)
  const active = !!(filters.text || filters.tag || filters.author)
  function log(action: string) {
    // The search text can contain note contents. Record the interaction only.
    void ctx.log(action, 'Notes · ' + notes.length + ' on bond', notes[0].bondId)
  }
  return (
    <>
      <div className="bn-filters" role="group" aria-label="Filter bond notes">
        <label className="field">
          Search notes
          <span>
            <Search size={15} />
            <input
              type="search"
              value={filters.text}
              placeholder="Words in a note"
              maxLength={250}
              onChange={(e) => setFilters({ ...filters, text: e.target.value })}
              onBlur={() => {
                if (filters.text.trim()) log('Searched bond notes')
              }}
            />
          </span>
        </label>
        <label className="field">
          Tag
          <select
            value={filters.tag}
            onChange={(e) => {
              setFilters({ ...filters, tag: e.target.value })
              log('Filtered notes by tag')
            }}
          >
            <option value="">All tags</option>
            {tags.map((tag) => (
              <option key={tag}>{tag}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Author
          <select
            value={filters.author}
            onChange={(e) => {
              setFilters({ ...filters, author: e.target.value })
              log('Filtered notes by author')
            }}
          >
            <option value="">All authors</option>
            {authors.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      </div>
      {active && (
        <div className="bn-match">
          <small role="status">
            {matches.length ? matches.length + ' of ' + notes.length + ' notes' : 'No matching notes'}
          </small>
          <button
            type="button"
            className="bs-link"
            onClick={() => {
              setFilters(clearNoteFilters)
              log('Cleared note filters')
            }}
          >
            Clear filters
          </button>
        </div>
      )}
      {matches.map(children)}
    </>
  )
}

function RevisionList({ note }: { note: Note }) {
  const [events, setEvents] = useState<ReturnType<typeof noteRevisions>>()
  const [error, setError] = useState(false)
  const [refresh, retry] = useState(0)
  const { id, bondId, tag, text, pinned } = note
  useEffect(() => {
    const controller = new AbortController()
    setError(false)
    setEvents(undefined)
    fetch('/api/audit?bondId=' + encodeURIComponent(bondId), {
      headers: accessHeaders(),
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((rows) => {
        if (!controller.signal.aborted) setEvents(noteRevisions(note, rows))
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true)
      })
    return () => controller.abort()
  }, [id, bondId, tag, text, pinned, refresh])
  if (error)
    return (
      <div role="alert" className="bs-error">
        Could not load note history.{' '}
        <button className="bs-link" onClick={() => retry((n) => n + 1)}>
          Try again
        </button>
      </div>
    )
  if (!events) return <small role="status">Loading note history…</small>
  if (!events.length) return <small>No server changes recorded for this note.</small>
  return (
    <ol>
      {events.map((e) => (
        <li key={e.id}>
          <strong>{e.action}</strong>
          <small>
            {e.actor} · {new Date(e.at).toLocaleString()}
          </small>
          {e.text && (
            <>
              {e.text[0] !== null && (
                <>
                  <small>Previous text</small>
                  <p>{e.text[0]}</p>
                </>
              )}
              <small>{e.text[0] !== null ? 'Updated text' : 'Original text'}</small>
              <p>{e.text[1]}</p>
            </>
          )}
          {e.tag && (e.tag[0] !== null || e.tag[1]) && (
            <div>
              Tag · {e.tag[0] !== null && noteTag(e.tag[0]) + ' → '}
              {noteTag(e.tag[1])}
            </div>
          )}
          {e.pinned && (e.pinned[0] !== null || e.pinned[1]) && (
            <div>{e.pinned[1] ? 'Pinned to top' : 'Unpinned'}</div>
          )}
        </li>
      ))}
    </ol>
  )
}

export function NoteRevisions({ ctx, note }: { ctx: Context; note: Note }) {
  const [expanded, toggle] = useState(false)
  const panel = useId()
  return (
    <div className="bn-revisions">
      <button
        className="bs-link"
        type="button"
        aria-expanded={expanded}
        aria-controls={panel}
        onClick={() => {
          toggle(!expanded)
          void ctx.log(expanded ? 'Closed note history' : 'Opened note history', note.id, note.bondId)
        }}
      >
        <History size={14} />
        {expanded ? 'Hide history' : 'Note history'}
      </button>
      <div id={panel} hidden={!expanded}>
        {expanded && <RevisionList note={note} />}
      </div>
    </div>
  )
}
