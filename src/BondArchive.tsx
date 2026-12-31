import { useState } from 'react'
import { Archive, ArchiveRestore } from 'lucide-react'
import { can } from './common'
import { Modal } from './Finance'
import type { ArchivedBond, Bond, Context } from './types'

type Candidate = Pick<Bond, 'id' | 'office' | 'number' | 'caseNumber' | 'type' | 'updatedAt'>
const label = (b: Candidate) => [b.number || 'Unnumbered', b.caseNumber, b.office].join(' · ')

export function ArchiveReview({
  ctx,
  bond,
  restore = false,
  close,
  done,
}: {
  ctx: Context
  bond: Candidate
  restore?: boolean
  close: () => void
  done: () => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const action = restore ? 'Restore bond' : 'Archive unissued bond'
  async function save() {
    if (!reason.trim() || busy) return
    setBusy(true)
    try {
      const id = await ctx.save(
        'bondarchive',
        { bondId: bond.id, updatedAt: bond.updatedAt, archived: !restore, reason: reason.trim() },
        restore ? 'Bond restored' : 'Unissued bond archived',
      )
      if (id) done()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={action} subtitle={label(bond)} close={() => !busy && close()}>
      <div className="dialog-body bp-confirm">
        <p>
          {restore
            ? 'This sample application will return to the active list as Unissued. Its notes, files and history will be available again.'
            : 'This removes the sample application from active lists. Its number stays reserved. Restore it from Archived bonds to see its notes, files and history again.'}
        </p>
        <label className="field">
          Reason
          <input
            placeholder="Required for the audit log"
            maxLength={240}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      </div>
      <footer className="dialog-foot">
        <button className="btn" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className="btn primary" disabled={busy || !reason.trim()} onClick={save}>
          {restore ? <ArchiveRestore /> : <Archive />}
          {action}
        </button>
      </footer>
    </Modal>
  )
}

export function ArchivedBonds(ctx: Context) {
  const [open, expand] = useState(false)
  const [selected, select] = useState<ArchivedBond>()
  const bonds = (ctx.data.archivedBonds || [])
    .filter((b) => !ctx.office || b.office === ctx.office)
    .sort((a, b) => b.archive.at.localeCompare(a.archive.at))
  if (!ctx.data.demo || ctx.data.staging || !can(ctx.data, 'bonds.edit') || !bonds.length) return null
  return (
    <div className="bp-archive panel">
      <button
        className="fin-link"
        aria-expanded={open}
        onClick={() => {
          expand(!open)
          void ctx.log(open ? 'Closed archived bonds' : 'Viewed archived bonds', ctx.office || 'All offices')
        }}
      >
        <Archive size={15} />
        Archived bonds ({bonds.length})
      </button>
      {open &&
        bonds.map((b) => (
          <article key={b.id}>
            <div>
              <strong>{label(b)}</strong>
              <small>
                {b.type} · Archived by {b.archive.by} · {new Date(b.archive.at).toLocaleString()}
              </small>
              <p>{b.archive.reason}</p>
            </div>
            <button
              className="btn small"
              onClick={() => {
                select(b)
                void ctx.log('Reviewed archived bond', label(b), b.id)
              }}
            >
              <ArchiveRestore />
              Restore
            </button>
          </article>
        ))}
      {selected && open && bonds.some((b) => b.id === selected.id) && (
        <ArchiveReview
          ctx={ctx}
          bond={selected}
          restore
          close={() => select(undefined)}
          done={() => {
            select(undefined)
            ctx.openBond(selected.id)
          }}
        />
      )}
    </div>
  )
}
