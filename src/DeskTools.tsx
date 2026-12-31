import { lazy, Suspense, useState } from 'react'
import { Calculator, ChevronRight, Clock3, Search, CalendarRange } from 'lucide-react'
import { can, type Index } from './common'
import type { Bond, Context } from './types'
import './desk.css'

export const deskNames = {
  viewed: 'Recently viewed bonds',
  premium: 'Premium calculator',
  proration: 'Proration calculator',
}
export type DeskMode = keyof typeof deskNames
export type DeskProps = { ctx: Context; mode: DeskMode; bond?: Bond; close: () => void; index?: Index }
const DeskWindow = lazy(() => import('./DeskWindow'))

export function DeskDialog(props: DeskProps) {
  const { data } = props.ctx
  if (
    !data.demo ||
    data.staging ||
    props.bond?.legacy ||
    (props.mode !== 'viewed' && !can(data, 'billing.read'))
  )
    return null
  return (
    <Suspense fallback={<p role="status">Opening {deskNames[props.mode]}…</p>}>
      <DeskWindow {...props} />
    </Suspense>
  )
}

export function DeskTools({ ctx, index, search }: { ctx: Context; index: Index; search: () => void }) {
  const [mode, show] = useState<DeskMode>()
  const tools = [
    { key: 'search', label: 'Bond search', icon: Search },
    { key: 'viewed', label: 'Recently viewed', icon: Clock3 },
    { key: 'premium', label: deskNames.premium, icon: Calculator },
    { key: 'proration', label: deskNames.proration, icon: CalendarRange },
  ] as const
  return (
    <>
      <nav aria-label="Bond tools" className="panel desk-tools">
        {tools.map(({ key, label, icon: Icon }) => {
          if (key !== 'search' && key !== 'viewed' && !can(ctx.data, 'billing.read')) return null
          return (
            <button
              key={key}
              onClick={() => {
                if (key === 'search') {
                  void ctx.log('Opened bond search', 'Overview')
                  search()
                } else {
                  void ctx.log('Opened ' + deskNames[key].toLowerCase(), 'Overview')
                  show(key)
                }
              }}
            >
              <Icon size={17} />
              {label}
              <ChevronRight size={14} />
            </button>
          )
        })}
      </nav>
      {mode && <DeskDialog mode={mode} ctx={ctx} index={index} close={() => show(undefined)} />}
    </>
  )
}
