import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

export const discard = () => window.confirm('Discard your unsaved changes?')
export function useUnsaved(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
}

export function Layer({
  label,
  children,
  close,
  drawer = false,
}: {
  label: string
  children: ReactNode
  close: () => void
  drawer?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const focus = document.activeElement
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ref.current?.focus()
    return () => {
      document.body.style.overflow = old
      if (focus instanceof HTMLElement) focus.focus({ preventScroll: true })
    }
  }, [])
  return createPortal(
    <div
      className={'bs-cover ' + (drawer ? 'bs-rail' : '')}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
        if (e.key !== 'Tab') return
        const elements = [
          ...(ref.current?.querySelectorAll<HTMLElement>(
            'button:enabled,input:enabled,textarea:enabled,select:enabled,summary,a[href]',
          ) || []),
        ].filter((el) => el.getClientRects().length)
        const first = elements[0],
          last = elements[elements.length - 1]
        if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) {
          e.preventDefault()
          last?.focus()
        }
        if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first?.focus()
        }
      }}
    >
      <div
        ref={ref}
        className={'bs-window ' + (drawer ? 'bs-drawer' : 'bs-popup')}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
      >
        {children}
      </div>
    </div>,
    document.body,
  )
}
export function Close({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="icon-btn" title="Close" aria-label="Close" onClick={onClick}>
      <X size={19} />
    </button>
  )
}
export function Section({
  title,
  icon,
  children,
  action,
}: {
  title: string
  icon?: ReactNode
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <section className="bs-section">
      <div className="bs-strip">
        <h3>
          {icon}
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  )
}
export function Details({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="bs-defs">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || '—'}</dd>
        </div>
      ))}
    </dl>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="bs-empty">{children}</div>
}
export function Choices({ values, current }: { values: string[]; current?: string }) {
  const list = current && !values.includes(current) ? [current, ...values] : values
  return (
    <>
      {list.map((v) => (
        <option key={v} value={v}>
          {v}
        </option>
      ))}
    </>
  )
}
