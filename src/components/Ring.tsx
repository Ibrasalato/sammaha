import { useEffect, useState } from 'react'
import { tr } from '../lib/i18n'
import { humanLeft } from '../lib/format'
import { Countdown } from './ui'

/** the time left as a ring that empties: the last minutes count against the extension window, otherwise the whole auction */
export function Ring({ to, from, soon, window: win }: { to: string; from?: string; soon: boolean; window: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const left = Math.max(0, Date.parse(to) - now)
  const total = soon ? win : from ? Math.max(1, Date.parse(to) - Date.parse(from)) : Math.max(left, 86_400_000)
  const f = Math.max(0, Math.min(1, left / total))
  const r = 43, c = 2 * Math.PI * r
  const col = soon ? '#FF8A7A' : left < 3600_000 ? '#FF8A7A' : '#F3D38B'
  return (
    <span role="timer" aria-label={tr('الوقت المتبقي', 'Time left')} className="relative grid h-[96px] w-[96px] shrink-0 place-items-center">
      <svg viewBox="0 0 96 96" className="absolute inset-0 -rotate-90" aria-hidden><circle cx="48" cy="48" r={r} fill="none" stroke="rgba(255,255,255,.14)" strokeWidth="5" /><circle cx="48" cy="48" r={r} fill="none" stroke={col} strokeWidth="5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - f)} style={{ transition: 'stroke-dashoffset 1s linear' }} /></svg>
      <b className={`num text-center text-[19px] font-extrabold leading-tight ${soon ? 'app-pulse' : ''}`} style={{ color: col }}>{left < 86_400_000 ? <Countdown to={to} /> : humanLeft(left)}</b>
    </span>
  )
}
