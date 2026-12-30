import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Printer } from 'lucide-react'
import type { Bond, Context } from './types'
import { sampleDocuments } from './sampleDocuments'
import { Paper, savePdf } from './SampleFiles'

export function PrintPackage({ ctx, b }: { ctx: Context; b: Bond }) {
  const files = sampleDocuments(ctx.data, b)
  const [chosen, choose] = useState(() => files.map((f) => f.name))
  const selected = files.filter((f) => chosen.includes(f.name))
  const sheets = selected.flatMap((f) => f.pages)
  const target = selected.map((f) => f.title).join(', ')
  return (
    <>
      <div className="bs-pad">
        <p className="muted">
          Choose sample forms generated from this bond. Saved uploads stay in Scanned Files.
        </p>
        {files.map((file) => (
          <label className="bt-package-row" key={file.name}>
            <input
              type="checkbox"
              checked={chosen.includes(file.name)}
              onChange={(e) =>
                choose(e.target.checked ? [...chosen, file.name] : chosen.filter((n) => n !== file.name))
              }
            />
            <strong>{file.title}</strong>
            <small>
              {file.pages.length} {file.pages.length === 1 ? 'page' : 'pages'}
            </small>
          </label>
        ))}
        {!!sheets.length && (
          <div className="bt-package-preview">
            {sheets.map((page, i) => (
              <Paper page={page} key={i} />
            ))}
          </div>
        )}
      </div>
      <div className="bs-foot">
        <small>
          {sheets.length} {sheets.length === 1 ? 'page' : 'pages'}
        </small>
        <button
          className="btn"
          disabled={!sheets.length}
          onClick={() => {
            void ctx.log('Downloaded sample package', target, b.id)
            savePdf(
              (b.number || b.caseNumber).replace(/[^a-z0-9_-]/gi, '-').slice(0, 40) + '-package.pdf',
              sheets,
            )
          }}
        >
          <Download size={16} /> PDF
        </button>
        <button
          className="btn primary"
          disabled={!sheets.length}
          onClick={() => {
            void ctx.log('Requested sample package print', target, b.id)
            window.print()
          }}
        >
          <Printer size={16} /> Print package
        </button>
      </div>
      {createPortal(
        <div className="fin-print bt-package-print">
          {sheets.map((page, i) => (
            <section key={i}>
              <Paper page={page} />
            </section>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}
