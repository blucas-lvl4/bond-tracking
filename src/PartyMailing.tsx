import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Copy, Printer } from 'lucide-react'
import type { Context, Party } from './types'
import { Close, Empty, Layer } from './RecordUi'
import { partyLabel } from './PartyForm'
import './finance.css'
import './party-mailing.css'

const layouts = [
  { id: 'plain', name: 'Label', hint: 'Print on plain paper with the label at the top left.' },
  { id: 'number10', name: '#10', hint: '9½ × 4⅛ in' },
  { id: 'six', name: '6 × 9', hint: '9 × 6 in' },
  { id: 'nine', name: '9 × 12', hint: '12 × 9 in' },
]

function labelChoices(p: Party) {
  const options: { name: string; text: string }[] = []
  if (p.labelText?.trim()) options.push({ name: 'Saved label', text: p.labelText.trim() })
  if (p.address.trim() || p.address2?.trim()) options.push({ name: 'Primary address', text: partyLabel(p) })
  p.alternateAddresses?.forEach((address, index) => {
    if (address.trim())
      options.push({ name: 'Alternate address ' + (index + 1), text: partyLabel(p, address) })
  })
  return options
}

export function PartyMailing({ party, ctx, close }: { party: Party; ctx: Context; close: () => void }) {
  const choices = labelChoices(party)
  const [source, setSource] = useState(0)
  const [layout, setLayout] = useState(layouts[0])
  const [message, setMessage] = useState('')
  const [fits, setFits] = useState(false)
  const measure = useRef<HTMLDivElement>(null)
  const current = choices[source] ?? choices[0]
  const text = current?.text || ''
  const target = [party.id, current?.name, layout.name].filter(Boolean).join(' · ')
  const { log } = ctx

  // The readable screen preview scales to the dialog. Check the physical print
  // area separately so a long address cannot silently run off the envelope.
  useLayoutEffect(() => {
    const box = measure.current
    setFits(!!box && box.scrollHeight <= box.clientHeight && box.scrollWidth <= box.clientWidth)
  }, [layout, text])

  useEffect(() => {
    if (!fits || !text) return
    const audit = () => void log('Requested party label print', target)
    window.addEventListener('beforeprint', audit)
    return () => window.removeEventListener('beforeprint', audit)
  }, [fits, text, target, log])

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setMessage('Label copied')
      void log('Copied party label', target)
    } catch {
      setMessage('Select the address in the preview to copy it manually.')
      void log('Party label copy unavailable', target)
    }
  }

  return (
    <Layer label="Mailing preview" close={close}>
      <div className="bs-top">
        <div>
          <h2>Mailing preview</h2>
          <span className="muted">{party.name}</span>
        </div>
        <Close onClick={close} />
      </div>
      <div className="bs-pad">
        {!text ? (
          <Empty>Add a street address or save label text on this party to preview mail.</Empty>
        ) : (
          <>
            <label className="field">
              Address source
              <select
                value={source}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  setSource(next)
                  setMessage('')
                  void log('Selected mailing address', party.id + ' · ' + choices[next].name)
                }}
              >
                {choices.map((choice, i) => (
                  <option key={choice.name} value={i}>
                    {choice.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="pm-formats" role="group" aria-label="Paper or envelope size">
              {layouts.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  aria-pressed={item.id === layout.id}
                  className="btn"
                  onClick={() => {
                    setLayout(item)
                    setMessage('')
                    void log('Selected mailing format', party.id + ' · ' + item.name)
                  }}
                >
                  <span aria-hidden="true" data-format={item.id} />
                  {item.name}
                </button>
              ))}
            </div>
            <div className="pm-stage">
              <div className="pm-preview" data-format={layout.id}>
                {text}
              </div>
            </div>
            <p className="muted">
              {layout.id === 'plain'
                ? layout.hint
                : 'Choose a ' + layout.hint + ' envelope in landscape at 100% scale.'}
            </p>
            {!fits && (
              <p role="alert" className="bs-error">
                This text exceeds the print area. Choose a larger format or shorten the saved label.
              </p>
            )}
            <div className="pm-measure" aria-hidden="true">
              <div ref={measure} className="pm-address" data-format={layout.id}>
                {text}
              </div>
            </div>
          </>
        )}
      </div>
      <div className="bs-foot">
        {message && <small role="status">{message}</small>}
        {text ? (
          <>
            <button type="button" className="btn" onClick={copy}>
              <Copy /> Copy label
            </button>
            <button type="button" className="btn primary" disabled={!fits} onClick={() => window.print()}>
              <Printer />
              Print {layout.id === 'plain' ? 'label' : 'envelope'}
            </button>
          </>
        ) : (
          <button type="button" className="btn" onClick={close}>
            Close
          </button>
        )}
      </div>
      {createPortal(
        <div className="fin-print pm-sheet" data-format={layout.id}>
          {text && fits && (
            <div className="pm-address" data-format={layout.id}>
              {text}
            </div>
          )}
        </div>,
        document.body,
      )}
    </Layer>
  )
}
