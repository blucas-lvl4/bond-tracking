import { useState, type FormEvent } from 'react'
import { CalendarDays, Search } from 'lucide-react'
import { Layer, Close, discard, useUnsaved } from './RecordUi'
import options from './demo-options.json'
import type { Context, DocumentMeta } from './types'
import { defaultScanFilters, scanLabel, uncategorized, type ScanFilters } from './scanFilters'
import './scan-details.css'

function Categories() {
  return (
    <>
      {options.scanCategories.map((c) => (
        <option key={c}>{c}</option>
      ))}
    </>
  )
}

export function ScanDetails({ ctx, file, close }: { ctx: Context; file: DocumentMeta; close: () => void }) {
  const [caption, setCaption] = useState(file.caption || '')
  const [category, setCategory] = useState(file.category || '')
  const [documentDate, setDate] = useState(file.documentDate || '')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const payload = scanLabel(file, { caption, category, documentDate })
  const dirty =
    payload.caption !== (file.caption || '') ||
    category !== (file.category || '') ||
    documentDate !== (file.documentDate || '')
  useUnsaved(dirty)
  function cancel() {
    if (!busy && (!dirty || discard())) {
      void ctx.log('Canceled scan details', file.id, file.bondId)
      close()
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !dirty) return
    if (/[\x00-\x1f\x7f]/.test(payload.caption)) {
      fail('Enter a single-line caption.')
      return
    }
    fail('')
    setBusy(true)
    try {
      const id = await ctx.save('scanlabel', payload, 'Saved scan details')
      if (id) close()
      else fail('Unable to confirm the update. Check the latest scan details before trying again.')
    } catch {
      fail('Unable to save scan details. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Layer label="Edit scan details" close={cancel}>
      <div className="bs-top">
        <div>
          <h2>Edit scan details</h2>
          <small className="sd-file">{file.name}</small>
        </div>
        <Close onClick={cancel} />
      </div>
      <form className="bs-form" onSubmit={submit}>
        <div className="bs-pad">
          <label className="field">
            Caption
            <input
              type="text"
              maxLength={180}
              value={caption}
              disabled={busy}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Brief description of this scan"
            />
          </label>
          <div className="bs-grid">
            <label className="field">
              Category
              <select value={category} disabled={busy} onChange={(e) => setCategory(e.target.value)}>
                <option value="">{uncategorized}</option>
                <Categories />
              </select>
            </label>
            <label className="field">
              Document date
              <input
                type="date"
                value={documentDate}
                min="0001-01-01"
                max="9999-12-31"
                disabled={busy}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
          </div>
          <p className="muted">
            These details help you find the scan. The original filename, encrypted file and upload date stay
            the same.
          </p>
          {error && (
            <p className="bs-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="bs-foot">
          <button type="button" className="btn" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !dirty}>
            {busy ? 'Saving…' : 'Save scan details'}
          </button>
        </div>
      </form>
    </Layer>
  )
}

type FilterProps = {
  filters: ScanFilters
  setFilters: (filters: ScanFilters) => void
  count: number
  total: number
  log: (action: string) => void
}

export function SavedScanFilters({ filters, setFilters, count, total, log }: FilterProps) {
  const [dates, toggleDates] = useState(false)
  const { query, category, from, through } = filters
  const active = query || category || from || through
  const invalid = !!(from && through && from > through)
  function change(key: keyof ScanFilters, value: string) {
    setFilters({ ...filters, [key]: value })
    if (key !== 'query')
      log(key === 'category' ? 'Filtered scans by category' : 'Filtered scans by document date')
  }
  return (
    <div className="sd-search" role="group" aria-label="Filter saved scans">
      <div className="sd-tools">
        <label className="bs-search">
          <Search size={15} />
          <input
            type="search"
            aria-label="Search saved scans"
            placeholder="Name, caption, author or date"
            value={query}
            maxLength={250}
            onChange={(e) => change('query', e.target.value)}
            onBlur={() => {
              if (query.trim()) log('Searched saved scans')
            }}
          />
        </label>
        <select
          aria-label="Saved scan category"
          value={category}
          onChange={(e) => change('category', e.target.value)}
        >
          <option value="">All categories</option>
          <option>{uncategorized}</option>
          <Categories />
        </select>
        <button
          className="btn small"
          type="button"
          aria-expanded={dates}
          onClick={() => {
            toggleDates(!dates)
            log(dates ? 'Closed scan date filter' : 'Opened scan date filter')
          }}
        >
          <CalendarDays size={15} />
          Document dates{from || through ? ' •' : ''}
        </button>
      </div>
      {dates && (
        <div className="bs-grid">
          <label className="field">
            Document date from
            <input
              type="date"
              value={from}
              min="0001-01-01"
              max={through || '9999-12-31'}
              onChange={(e) => change('from', e.target.value)}
            />
          </label>
          <label className="field">
            Through
            <input
              type="date"
              value={through}
              min={from || '0001-01-01'}
              max="9999-12-31"
              onChange={(e) => change('through', e.target.value)}
            />
          </label>
        </div>
      )}
      {active && (
        <div className="sd-status">
          <small role="status">
            {invalid
              ? 'Choose a start date on or before the end date.'
              : count + ' of ' + total + ' saved scans'}
            {!dates && (from || through) && ' · ' + (from || 'Any date') + ' – ' + (through || 'Any date')}
          </small>
          <button
            className="bs-link"
            type="button"
            onClick={() => {
              setFilters(defaultScanFilters)
              log('Cleared saved scan filters')
            }}
          >
            Clear filters
          </button>
        </div>
      )}
    </div>
  )
}
