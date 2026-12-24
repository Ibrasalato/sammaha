import { useState } from 'react'
import { tr } from '../lib/i18n'
import { useServices } from './Services'

/**
 * The service's terms with an «I agree» box, for forms reached without the service card's terms sheet
 * (home tile, «أسمائي», «طلباتي»). Shows the same terms the card shows.
 */
export function TermsAgree({ service, checked, onChange }: { service: 'mark'; checked: boolean; onChange: (v: boolean) => void }) {
  const s = useServices().find((x) => x.key === service)
  const [open, setOpen] = useState(false)
  if (!s) return null
  return (
    <div className="rounded-2xl border border-line p-3.5 text-[14px]">
      <button type="button" className="flex min-h-[44px] w-full items-center justify-between gap-2 font-bold text-gold-deep" aria-expanded={open} onClick={() => setOpen(!open)}>
        {tr(`شروط وسياسة خدمة «${s.title}»`, `“${s.title}” terms and policy`)}
        <span aria-hidden>{open ? '−' : '+'}</span>
      </button>
      {open && (
        <ol className="mt-1 mb-2 list-decimal space-y-1.5 ps-5 text-[13.5px] leading-7">
          {s.terms.map((t, i) => <li key={i}>{t}</li>)}
        </ol>
      )}
      <label className="flex min-h-[44px] cursor-pointer items-start gap-3 pt-1">
        <input type="checkbox" className="mt-1.5 h-4 w-4 shrink-0" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>{tr('قرأت شروط الخدمة وسياستها وأوافق عليها.', 'I have read and accept the service terms and policy.')}</span>
      </label>
    </div>
  )
}
