import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../../components/dash'
import type { IconName } from '../../components/dash'
import { Sheet } from '../../components/AppChrome'
import { setThemePref, themePref } from '../../lib/native'
import type { ThemePref } from '../../lib/native'
import { BIG_BID, biometricAvailable, clearFaceToken, faceLoginEnabled, haptic, keepFaceToken, lockEnabled, setFaceLoginEnabled, setLockEnabled, verifyOwner } from '../../lib/device'
import { FollowBell } from '../../components/Follow'
import { useFines } from '../../components/Fines'
import { ProfileCompletion } from '../owner/Profile'
import { useClosed } from '../../components/SettingsUi'
import { Countdown, Empty, Loading } from '../../components/ui'
import { TYPE_CLS, TYPE_LABEL } from '../../lib/config'
import { phaseOf } from '../../lib/demoApi'
import { date, humanLeft, num, sar } from '../../lib/format'
import { tr } from '../../lib/i18n'
import { api, useApp, useLoad } from '../../lib/store'
import type { Auction, AuctionPhase, NameType } from '../../lib/types'

/* ───────── mobile-app screens (Capacitor only): same API and rules as the website pages ───────── */

type Mark = 'leading' | 'outbid' | 'won' | 'lost' | null

export function SoftPill({ type, big }: { type: NameType; big?: boolean }) {
  return <span className={`pill ${TYPE_CLS[type].pill} ${big ? '!px-3 !text-[13.5px]' : ''}`}>{TYPE_LABEL[type]}</span>
}
export function Crown({ className = 'h-4 w-4' }: { className?: string }) {
  return <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" /></svg>
}
function Bookmark({ on }: { on: boolean }) {
  return <svg viewBox="0 0 24 24" className="h-5 w-5" fill={on ? '#B98A2E' : 'none'} stroke={on ? '#B98A2E' : 'currentColor'} strokeWidth="1.9" strokeLinejoin="round"><path d="M6 3h12v18l-6-4-6 4z" /></svg>
}

/** time left: red under an hour, orange up to three hours, blue beyond */
export function TimerPill({ a, phase }: { a: Auction; phase: AuctionPhase }) {
  const left = Date.parse(phase === 'scheduled' ? a.startsAt : a.endsAt) - Date.now()
  const tone = phase === 'ended' ? 'bg-stone text-muted' : phase === 'scheduled' ? 'bg-[#E8F0FC] text-[#1D4E9E]' : left < 3600_000 ? 'bg-[#FDECEE] text-[#C62828]' : left < 3 * 3600_000 ? 'bg-[#FFF1DC] text-[#B86A00]' : 'bg-[#E8F0FC] text-[#1D4E9E]'
  return (
    <span className={`flex h-[34px] items-center justify-center gap-1.5 rounded-xl px-2 ${tone}`}>
      <Icon name="clock" className="h-[17px] w-[17px] shrink-0" />
      {a.paused ? <b className="text-[13px]">{tr('متوقف مؤقتًا', 'Paused')}</b>
        : phase === 'ended' ? <b className="text-[13px]">{tr('انتهى المزاد', 'Ended')}</b>
        : <><span className="text-[11.5px] font-bold">{phase === 'scheduled' ? tr('يبدأ خلال', 'Starts in') : tr('ينتهي خلال', 'Ends in')}</span><b className="num text-[15px] font-extrabold"><Countdown to={phase === 'scheduled' ? a.startsAt : a.endsAt} /></b></>}
    </span>
  )
}

function StatusPill({ a, m, phase }: { a: Auction; m: Mark; phase: AuctionPhase }) {
  if (m === 'leading') return <span className="app-tag ok">{tr('متصدر', 'Leading')}</span>
  if (m === 'outbid') return <span className="app-tag bad">{tr('تم تجاوزك', 'Outbid')}</span>
  if (m === 'won') return <span className="app-tag gold">{tr('فزت', 'Won')}</span>
  if (m === 'lost' || phase === 'ended') return <span className="app-tag muted">{tr('انتهى', 'Ended')}</span>
  if (!a.bidCount && phase === 'live') return <span className="app-tag ok">{tr('جديد', 'New')}</span>
  return null
}

/** One auction card (proposal A): the name with its category and my position, then price, time left and a green «زايد». */
export function AuctionTile({ a, mark, watching, onWatch }: { a: Auction; mark?: Mark; mine?: number; watching?: boolean; onWatch?: () => void }) {
  const phase: AuctionPhase = a.paused ? 'live' : phaseOf(a)
  const ended = phase === 'ended'
  const price = a.finalPrice ?? a.currentPrice
  const m = mark ?? (a.isLeader && !ended ? 'leading' : null)
  const to = Date.parse(phase === 'scheduled' ? a.startsAt : a.endsAt)
  const urgent = phase === 'live' && !a.paused && to - Date.now() < 3600_000
  return (
    <Link to={`/auctions/${a.id}`} className={`app-lot ${a.paused ? 'opacity-80' : ''}`}>
      <div className="app-lot-head flex items-start gap-2 px-4 pb-3 pt-3.5">
        <span className="min-w-0 flex-1 text-start">
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <b className="min-w-0 truncate text-[22px] font-extrabold leading-tight">{a.name}</b>
            <span className="app-tag">{TYPE_LABEL[a.type]}</span>
            <StatusPill a={a} m={m} phase={phase} />
          </span>
          <span className="num mt-0.5 block text-[12.5px] text-muted">{a.number ? `${a.number} · ` : ''}{tr(`${num(a.bidCount)} مزايدات`, `${num(a.bidCount)} bids`)}</span>
        </span>
        {onWatch && (
          <button type="button" className={`app-lot-icon ${watching ? 'on' : ''}`} aria-pressed={!!watching} aria-label={tr('احفظ في المتابعة', 'Save')} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onWatch() }}><Bookmark on={!!watching} /></button>
        )}
        <FollowBell a={a} />
      </div>
      <div className="mx-4 border-t border-dashed border-line" />
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1 text-start">
          <span className="block text-[12px] text-muted">{ended ? tr('سعر الترسية', 'Hammer price') : a.bidCount ? tr('أعلى مزايدة', 'Top bid') : tr('السعر الافتتاحي', 'Opening price')}</span>
          <b className="num block text-[20px] font-extrabold leading-tight">{sar(price)}</b>
        </span>
        <span className="min-w-0 flex-1 text-start">
          <span className="block text-[12px] text-muted">{a.paused ? tr('الحالة', 'Status') : ended ? tr('الحالة', 'Status') : phase === 'scheduled' ? tr('يبدأ خلال', 'Starts in') : tr('ينتهي خلال', 'Ends in')}</span>
          <b className={`num block text-[18px] font-extrabold leading-tight ${urgent ? 'text-bad' : ''}`}>{a.paused ? tr('متوقف مؤقتًا', 'Paused') : ended ? tr('انتهى', 'Ended') : to - Date.now() < 86_400_000 ? <Countdown to={phase === 'scheduled' ? a.startsAt : a.endsAt} /> : humanLeft(to - Date.now())}</b>
        </span>
        {phase === 'live' && !a.paused
          ? <span className={`app-lot-cta ${m === 'leading' ? 'lead' : ''}`}>{m === 'leading' ? tr('متصدر', 'Leading') : tr('زايد', 'Bid')}</span>
          : <span className="app-lot-cta off">{ended ? tr('النتيجة', 'Result') : tr('عرض', 'View')}</span>}
      </div>
    </Link>
  )
}

function Chips<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="app-chips" role="tablist">
      {options.map(([v, l]) => <button key={v} role="tab" aria-selected={v === value} className={`app-chip ${v === value ? 'on' : ''}`} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  )
}

type SortKey = 'ending' | 'price' | 'bids' | 'new'
const SORTS = (): [SortKey, string][] => [['ending', tr('ينتهي قريبًا', 'Ending soon')], ['price', tr('الأعلى سعرًا', 'Highest price')], ['bids', tr('الأكثر مزايدات', 'Most bids')], ['new', tr('الأحدث', 'Newest')]]
function sortAuctions(list: Auction[], k: SortKey) {
  const x = [...list]
  if (k === 'ending') x.sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt))
  if (k === 'price') x.sort((a, b) => b.currentPrice - a.currentPrice)
  if (k === 'bids') x.sort((a, b) => b.bidCount - a.bidCount)
  if (k === 'new') x.sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))
  return x
}

/** «المزادات»: all auctions / my bids / watchlist, in one screen. */
export function NativeAuctions() {
  const { user } = useApp()
  const nav = useNavigate()
  const [tab, setTab] = useState<'all' | 'mine' | 'watch'>('all')
  const [phase, setPhase] = useState<AuctionPhase | 'all'>('live')
  const [type, setType] = useState<NameType | 'all'>('all')
  const [q, setQ] = useState('')
  const [filt, setFilt] = useState(false)
  const [sort, setSort] = useState<SortKey>('ending')
  const all = useLoad(() => api.listAuctions({ phase, type, q }), [phase, type, q], 15000)
  const bids = useLoad(() => (user?.role === 'owner' ? api.myBids() : Promise.resolve([])), [user?.id], 15000)
  const watch = useLoad(() => (user?.role === 'owner' ? api.myWatchlist() : Promise.resolve([])), [user?.id], 15000)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const stop = api.subscribeLive?.({ onAuction: () => { t ??= setTimeout(() => { t = undefined; all.reload() }, 1000) } })
    return () => { clearTimeout(t); stop?.() }
  }, [all.reload]) // eslint-disable-line react-hooks/exhaustive-deps
  const owner = user?.role === 'owner'
  const myBid = useMemo(() => new Map((bids.data ?? []).map((b) => [b.auctionId, b])), [bids.data])
  const watched = useMemo(() => new Set((watch.data ?? []).map((a) => a.id)), [watch.data])
  const markOf = (a: Auction): Mark => {
    const b = myBid.get(a.id)
    if (!b) return null
    if (phaseOf(a) === 'ended') return a.isWinner ? 'won' : 'lost'
    return a.isLeader ? 'leading' : 'outbid'
  }
  async function toggle(id: string) { try { await api.toggleWatch(id); watch.reload() } catch { /* sign-in lost */ } }
  const needLogin = (tab !== 'all') && !owner

  return (
    <div>
      <div className="mb-3 flex items-end justify-between">
        <h1 className="!text-[28px] !font-extrabold">{tr('المزادات', 'Auctions')}</h1>
        {tab === 'all' && phase === 'live' && all.data && <span className="num mb-1.5 flex items-center gap-1.5 text-[13px] font-bold text-pine"><span className="h-2 w-2 rounded-full bg-[#22A55B]" />{tr(`${num(all.data.length)} مزادًا مباشرًا`, `${all.data.length} live`)}</span>}
      </div>
      {tab === 'all' && (
        <div className="mb-3 flex items-center gap-2">
          <div className="app-search !mb-0 flex-1"><svg viewBox="0 0 24 24" className="h-5 w-5 text-ink/70" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg><input type="search" placeholder={tr('ابحث باسم المزاد أو رقمه', 'Search a name or number')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr('البحث عن اسم', 'Search a name')} /></div>
          <button type="button" className="app-filterbtn dark" onClick={() => setFilt(true)} aria-label={tr('تصفية وترتيب', 'Filter and sort')}><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg></button>
        </div>
      )}
      <div className="app-chips" role="tablist">
        {([['all', tr('الكل', 'All'), all.data?.length], ['mine', tr('مزايداتي', 'My bids'), bids.data?.length], ['watch', tr('المحفوظة', 'Saved'), watch.data?.length]] as ['all' | 'mine' | 'watch', string, number | undefined][]).map(([v, l, n]) => (
          <button key={v} role="tab" aria-selected={tab === v} className={`app-chip ${tab === v ? 'on' : ''}`} onClick={() => { setTab(v); if (v !== 'all') setType('all') }}>{n ? <span className="num">{num(n)} </span> : null}{l}</button>
        ))}
        {tab === 'all' && (['bakkar', 'qaadan', 'manqiya'] as NameType[]).map((t) => <button key={t} type="button" aria-pressed={t === type} className={`app-chip ${t === type ? 'on' : ''}`} onClick={() => setType(t === type ? 'all' : t)}>{TYPE_LABEL[t]}</button>)}
      </div>

      {needLogin ? (
        <Empty title={tr('سجّل الدخول لمتابعة مزايداتك', 'Sign in to follow your bids')}><button className="btn-primary" onClick={() => nav('/login')}>{tr('تسجيل الدخول', 'Sign in')}</button></Empty>
      ) : tab === 'all' ? (
        <>
          <Sheet open={filt} onClose={() => setFilt(false)} title={tr('تصفية المزادات', 'Filter auctions')}>
            <p className="mb-2 text-[13px] font-bold text-muted">{tr('حالة المزاد', 'Auction status')}</p>
            <Chips value={phase} onChange={(v) => { setPhase(v); setFilt(false) }} options={[['live', tr('جارية', 'Live')], ['scheduled', tr('قادمة', 'Upcoming')], ['ended', tr('منتهية', 'Ended')], ['all', tr('الكل', 'All')]]} />
            <p className="mb-2 mt-3 text-[13px] font-bold text-muted">{tr('الترتيب', 'Sort')}</p>
            <Chips value={sort} onChange={(v) => { setSort(v); setFilt(false) }} options={SORTS()} />
          </Sheet>
          {all.loading && !all.data ? <Loading /> : all.data?.length
            ? <>{sort === 'ending' && phase === 'live' && <p className="mb-2 text-[13px] font-bold text-muted">{tr('ينتهي قريبًا', 'Ending soon')}</p>}<div className="space-y-3">{sortAuctions(all.data, sort).map((a) => <AuctionTile key={a.id} a={a} mark={markOf(a)} mine={myBid.get(a.id)?.amount} watching={watched.has(a.id)} onWatch={owner ? () => void toggle(a.id) : undefined} />)}</div></>
            : <Empty title={tr('لا توجد مزادات بهذه التصفية', 'No auctions match this filter')} />}
        </>
      ) : tab === 'mine' ? (
        bids.loading && !bids.data ? <Loading /> : bids.data?.length
          ? <div className="space-y-3">{bids.data.map((b) => <AuctionTile key={b.id} a={b.auction} mark={markOf(b.auction)} mine={b.amount} watching={watched.has(b.auctionId)} onWatch={() => void toggle(b.auctionId)} />)}</div>
          : <Empty title={tr('لم تزايد على أي اسم بعد', 'You have not bid on any name yet')}><button className="btn-primary" onClick={() => setTab('all')}>{tr('تصفّح المزادات', 'Browse auctions')}</button></Empty>
      ) : (
        watch.loading && !watch.data ? <Loading /> : watch.data?.length
          ? <div className="space-y-3">{watch.data.map((a) => <AuctionTile key={a.id} a={a} mark={markOf(a)} mine={myBid.get(a.id)?.amount} watching onWatch={() => void toggle(a.id)} />)}</div>
          : <Empty title={tr('لا تتابع أي مزاد بعد', 'You are not watching any auctions yet')}><p className="text-muted">{tr('اضغط على علامة الحفظ في بطاقة أي مزاد لمتابعته، وننبهك قبل بدايته وقبل نهايته.', 'Tap the bookmark on any auction to follow it; we notify you before it starts and ends.')}</p></Empty>
      )}
    </div>
  )
}

function Alert({ to, tone = 'red', icon, title, aside }: { to: string; tone?: 'red' | 'gold'; icon: 'alert' | 'gavel' | 'receipt' | 'file' | 'lock'; title: string; aside?: string }) {
  return (
    <Link to={to} className="app-card flex items-center gap-3 !p-3">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${tone === 'red' ? 'bg-[#FBEAE8] text-bad' : 'bg-gold-soft text-gold-deep'}`}><Icon name={icon} className="h-5 w-5" /></span>
      <span className="min-w-0 flex-1 text-start"><b className="block text-[15px] leading-6">{title}</b>{aside && <span className="num block text-[12.5px] text-muted">{aside}</span>}</span>
      <Chevron />
    </Link>
  )
}

const Chevron = () => <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-ink/60 rtl:rotate-180" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>

/** a live bid on the home screen (proposal A): position, name, price and time left in a compact tile */
function BidCard({ a, myBid }: { a: Auction; myBid?: number }) {
  const lead = !!a.isLeader
  const left = Date.parse(a.endsAt) - Date.now()
  return (
    <Link to={`/auctions/${a.id}`} className="app-card flex flex-col !rounded-[20px] !p-3.5">
      <span className="flex items-center justify-between gap-1">
        {myBid !== undefined ? (lead ? <span className="app-tag ok">{tr('متصدر', 'Leading')}</span> : <span className="app-tag bad">{tr('تم تجاوزك', 'Outbid')}</span>) : <span className="app-tag ok">{tr('مباشر', 'Live')}</span>}
        <span className="text-[11.5px] font-bold text-muted">{TYPE_LABEL[a.type]}</span>
      </span>
      <b className="mt-2 block truncate text-[22px] font-extrabold leading-tight">{a.name}</b>
      <span className="num mt-0.5 block text-[12.5px] text-muted">{myBid !== undefined && lead ? tr(`مزايدتك ${sar(myBid)}`, `Your bid ${sar(myBid)}`) : tr(`الأعلى ${sar(a.currentPrice)}`, `Top ${sar(a.currentPrice)}`)}</span>
      <span className={`num mt-2 flex items-center gap-1 text-[15px] font-extrabold ${left < 3600_000 ? 'text-bad' : ''}`}><Icon name="clock" className="h-4 w-4" />{left < 86_400_000 ? <Countdown to={a.endsAt} /> : humanLeft(left)}</span>
    </Link>
  )
}

const greeting = () => { const h = new Date().getHours(); return h < 12 ? tr('صباح الخير', 'Good morning') : tr('مساء الخير', 'Good evening') }

/** The owner's home (proposal A): the wallet first, what needs attention, my live bids, then the shortcuts. */
export function NativeDash() {
  const { user } = useApp()
  const requestsClosed = useClosed('requests')
  const [showAll, setShowAll] = useState(false)
  const wallet = useLoad(() => api.myWallet(), [])
  const reqs = useLoad(() => api.myRequests(), [])
  const bids = useLoad(() => api.myBids(), [], 15000)
  const invoices = useLoad(() => api.myInvoices(), [])
  const names = useLoad(() => api.myNames(), [])
  const ban = useLoad(() => api.myBan(), [])
  const fines = useFines()
  const live = useLoad(() => api.listAuctions({ phase: 'live' }), [], 15000)
  const finesDue = fines.list?.filter((f) => f.state === 'due') ?? []
  const unpaid = invoices.data?.filter((i) => i.status === 'unpaid') ?? []
  const liveBids = bids.data?.filter((b) => phaseOf(b.auction) === 'live') ?? []
  const outbid = liveBids.filter((b) => !b.auction.isLeader)
  const pendingPay = reqs.data?.filter((r) => r.status === 'pending_payment') ?? []
  const alerts: React.ReactNode[] = [
    ...(ban.data ? [<Alert key="ban" to="/dashboard/profile" icon="lock" title={ban.data.endsOn ? tr(`حسابك محظور من المشاركة حتى ${date(ban.data.endsOn)}`, `Your account is barred until ${date(ban.data.endsOn)}`) : tr('حسابك محظور من المشاركة حتى إشعار آخر', 'Your account is barred until further notice')} />] : []),
    ...outbid.map((b) => <OutbidRow key={b.id} a={b.auction} />),
    ...unpaid.map((i) => <Alert key={i.id} to={`/dashboard/invoices/${i.id}`} tone="gold" icon="receipt" title={tr(`سدّد فاتورة «${i.name}»`, `Pay the invoice for «${i.name}»`)} aside={sar(i.amountDue)} />),
    ...pendingPay.map((r) => <Alert key={r.id} to={`/dashboard/requests/${r.id}`} tone="gold" icon="file" title={tr(`الطلب ${r.number}: سدّد الضمان لإكماله`, `Request ${r.number}: pay the guarantee`)} />),
    ...(finesDue.length ? [<Alert key="fines" to="/dashboard/violations" icon="alert" title={tr(`مخالفات وغرامات مستحقة (${finesDue.length})`, `Violations and fines due (${finesDue.length})`)} aside={sar(finesDue.reduce((t, f) => t + f.amount, 0))} />] : []),
  ]
  const sortedBids = [...liveBids].sort((x, y) => Number(!!x.auction.isLeader) - Number(!!y.auction.isLeader) || Date.parse(x.auction.endsAt) - Date.parse(y.auction.endsAt))
  const soon = [...(live.data ?? [])].sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt)).slice(0, 4)

  return (
    <div className="space-y-3.5">
      <div>
        <span className="block text-[14px] font-bold text-muted">{greeting()}</span>
        <h1 className="!text-[26px] !font-extrabold !leading-tight">{user?.fullName.split(' ').filter((_, i, w) => i === 0 || i === w.length - 1).join(' ') ?? ''}</h1>
      </div>

      <section className="app-wallet2">
        <span className="block text-[13.5px] text-paper/75">{tr('رصيد المحفظة', 'Wallet balance')}</span>
        <span className="num block text-[34px] font-extrabold leading-tight">{wallet.data ? sar(wallet.data.balance) : '…'}</span>
        {!!wallet.data?.held && <span className="num mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-paper/10 px-3 py-1 text-[12.5px] font-bold text-gold-light"><Icon name="lock" className="h-3.5 w-3.5" />{tr(`ضمانات محجوزة ${sar(wallet.data.held)}`, `Guarantees held ${sar(wallet.data.held)}`)}</span>}
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Link to="/dashboard/wallet" state={{ topup: true }} className="app-wbtn gold">{tr('شحن', 'Top up')}</Link>
          <Link to="/dashboard/wallet" state={{ to: 'bank' }} className="app-wbtn">{tr('سحب', 'Withdraw')}</Link>
          <Link to="/dashboard/wallet" state={{ to: 'txs' }} className="app-wbtn">{tr('الحركات', 'Activity')}</Link>
        </div>
      </section>

      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.slice(0, showAll ? undefined : 2)}
          {alerts.length > 2 && <button type="button" className="w-full py-1 text-center text-[13.5px] font-bold text-pine" onClick={() => setShowAll(!showAll)}>{showAll ? tr('إخفاء', 'Hide') : tr(alerts.length === 3 ? 'تنبيه آخر' : `${num(alerts.length - 2)} تنبيهات أخرى`, `${alerts.length - 2} more alerts`)}</button>}
        </div>
      )}
      <ProfileCompletion />

      <div className="flex items-center justify-between pt-1">
        <h2 className="text-[19px] font-extrabold">{liveBids.length ? tr('مزايداتي الجارية', 'My live bids') : tr('مزادات قريبة من الانتهاء', 'Closing soon')}</h2>
        <Link to="/auctions" className="text-[14px] font-bold text-pine">{liveBids.length ? tr(`الكل (${num(liveBids.length)})`, `All (${liveBids.length})`) : tr('عرض الكل', 'View all')}</Link>
      </div>
      {liveBids.length ? (
        <ul className="grid grid-cols-2 gap-2.5">{sortedBids.slice(0, 4).map((b) => <li key={b.id} className="min-w-0"><BidCard a={b.auction} myBid={b.amount} /></li>)}</ul>
      ) : soon.length ? (
        <ul className="grid grid-cols-2 gap-2.5">{soon.map((a) => <li key={a.id} className="min-w-0"><BidCard a={a} /></li>)}</ul>
      ) : <p className="app-card text-center text-muted">{tr('لا توجد مزادات جارية الآن.', 'No live auctions right now.')}</p>}

      <Link to="/dashboard/requests/new" className="app-card flex items-center gap-3 !p-3.5">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-gold text-paper"><Icon name="plus" className="h-6 w-6" /></span>
        <span className="min-w-0 flex-1 text-start"><b className="block text-[16px] font-extrabold">{requestsClosed ? tr('الطلبات مغلقة حاليًا', 'Requests are closed') : tr('طلب شعار جديد', 'New name request')}</b><span className="text-[12.5px] text-muted">{tr('3 أسماء تراجعها اللجنة ثم تُطرح في مزاد', 'Three names, reviewed by the committee, then auctioned')}</span></span>
        <Chevron />
      </Link>

      <div className="grid grid-cols-3 gap-2">
        <Link to="/dashboard/names" className="app-stat"><b className="num text-[20px]">{num(names.data?.length ?? 0)}</b><span>{tr('أسمائي', 'My names')}</span></Link>
        <Link to="/dashboard/requests" className="app-stat"><b className="num text-[20px]">{num(reqs.data?.filter((r) => r.status === 'under_review').length ?? 0)}</b><span>{tr('قيد المراجعة', 'In review')}</span></Link>
        <Link to="/dashboard/invoices" className="app-stat"><b className="num text-[20px]">{num(unpaid.length)}</b><span>{tr('فواتير مستحقة', 'Invoices due')}</span></Link>
      </div>
    </div>
  )
}

/** «تم تجاوزك» on the home screen: a slim row with a «زايد» that opens the auction */
function OutbidRow({ a }: { a: Auction }) {
  return (
    <Link to={`/auctions/${a.id}`} className="app-card flex items-center gap-3 !p-3">
      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-bad" role="presentation" />
      <span className="min-w-0 flex-1 text-start"><b className="block truncate text-[15px]">{tr(`تم تجاوزك على «${a.name}»`, `Outbid on «${a.name}»`)}</b><span className="num block text-[12.5px] text-muted">{tr(`أعلى مزايدة ${sar(a.currentPrice)}`, `Top bid ${sar(a.currentPrice)}`)}</span></span>
      <span className="rounded-xl bg-pine-soft px-4 py-2 text-[14px] font-extrabold text-pine">{tr('زايد', 'Bid')}</span>
    </Link>
  )
}

/* ───────── services, wallet, account ───────── */

import { Link as L2 } from 'react-router-dom'
import { LangSwitch } from '../../lib/i18n'
import { Avatar } from '../../components/Avatar'
import { ServiceCard, useServices } from '../../components/Services'
import type { EService } from '../../components/Services'
import { BankAndRefunds } from '../owner/Bank'
import { localizeServerText as LT } from '../../lib/serverText'

export function NativeServices() {
  const { user } = useApp()
  const list = useServices()
  const [open, setOpen] = useState<EService | null>(null)
  const isOwner = user?.role === 'owner'
  const main = list
  const SHORT: Record<string, [string, string]> = {
    mark: ['إصدار شعار باسم الإبل', 'Issue a mark for a camel name'], invest: ['طلب شعار للاستثمار في اسم', 'Request a mark to invest in a name'],
    resale: ['عرض الاسم للبيع في المنصة', 'List a name for sale'], transfer: ['تحويل ملكية الاسم لمالك آخر', 'Transfer a name to another owner'],
    compound: ['تسجيل وطلب اسم مركب جديد', 'Register a new compound name'], exemption: ['طلب المشاركة في المزادات', 'Take part in auctions'],
  }
  const sub = (x: EService) => x.open ? tr(...(SHORT[x.key] ?? [x.desc, x.desc])) : x.soon ? tr('قريبًا', 'Soon') : tr('مغلقة حاليًا', 'Closed now')
  const [first, ...rest] = main
  return (
    <div className="space-y-3.5">
      <h1 className="!text-[28px] !font-extrabold">{tr('الخدمات', 'Services')}</h1>
      {first && (
        <button type="button" onClick={() => setOpen(first)} className={`app-svc-hero ${first.open ? '' : 'opacity-75'}`}>
          <span aria-hidden className="app-hero-art" />
          <span className="relative block text-start">
            <span className="block text-[12.5px] font-bold text-gold-light">{tr('الخدمة الأساسية', 'Main service')}</span>
            <b className="mt-0.5 block text-[22px] font-extrabold">{first.title}</b>
            <span className="mt-1 block text-[13px] leading-6 text-paper/75">{sub(first)}</span>
            <span className="mt-3 inline-flex h-11 items-center rounded-[14px] bg-gold px-5 text-[15px] font-extrabold text-ink">{first.open ? tr('ابدأ الطلب', 'Start') : tr('التفاصيل', 'Details')}</span>
          </span>
        </button>
      )}
      {rest.length > 0 && <h2 className="app-sec">{tr('خدمات أخرى', 'More services')}</h2>}
      <ul className="app-list">{rest.map((x) => (
        <li key={x.key}>
          <button type="button" onClick={() => setOpen(x)} className={`flex w-full items-center gap-3 px-4 py-3.5 text-start active:bg-pine-soft ${x.open ? '' : 'opacity-70'}`}>
            <span className="app-mi !h-11 !w-11 !rounded-[14px]"><Icon name={x.icon} className="h-6 w-6" /></span>
            <span className="min-w-0 flex-1"><b className="block text-[16px] font-extrabold">{x.title}</b><span className="block text-[12.5px] leading-5 text-muted">{sub(x)}</span></span>
            <Chevron />
          </button>
        </li>
      ))}</ul>
      {isOwner && (
        <L2 to="/dashboard/requests" className="app-card flex items-center gap-3 !p-3.5">
          <span className="app-mi !h-11 !w-11 !rounded-[14px]"><Icon name="file" className="h-6 w-6" /></span>
          <span className="min-w-0 flex-1 text-start"><b className="block text-[16px] font-extrabold">{tr('متابعة طلباتي', 'Track my requests')}</b><span className="text-[12.5px] text-muted">{tr('اطلع على حالة جميع طلباتك', 'See the status of all your requests')}</span></span>
          <Chevron />
        </L2>
      )}
      <Sheet open={!!open} onClose={() => setOpen(null)} title={open?.title ?? ''}>
        {open && <ul><ServiceCard s={open} isOwner={isOwner} signedIn={!!user} /></ul>}
      </Sheet>
    </div>
  )
}

const txKind = () => ({ topup: tr('شحن', 'Top up'), deposit: tr('ضمان مزاد', 'Auction guarantee'), refund: tr('استرداد', 'Refund'), invoice_payment: tr('سداد فاتورة', 'Invoice payment'), service_fee: tr('رسوم استثمار الاسم', 'Name investment fee'), investment_payout: tr('عائد استثمار الاسم', 'Name investment payout'), bid_deposit: tr('ضمان دخول مزاد', 'Participation guarantee'), sale_payout: tr('ثمن بيع اسم', 'Name sale proceeds'), purchase: tr('شراء اسم', 'Name purchase'), withdrawal: tr('استرداد إلى البنك', 'Refund to bank'), adjustment: tr('تسوية', 'Adjustment'), fine: tr('سداد مخالفة', 'Violation fine') })

export function NativeWallet() {
  const { toast, user } = useApp()
  const loc = useLocation()
  const { data, loading, reload } = useLoad(() => api.myWallet(), [])
  const ask = (loc.state ?? {}) as { topup?: boolean; to?: 'bank' | 'txs' }
  const [top, setTop] = useState(!!ask.topup)
  const [amount, setAmount] = useState('100')
  const [kind, setKind] = useState<'all' | 'in' | 'out'>('all')
  const K = txKind()
  useEffect(() => { if (ask.to) setTimeout(() => document.getElementById(ask.to === 'bank' ? 'wallet-bank' : 'wallet-txs')?.scrollIntoView({ behavior: 'smooth' }), 400) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const txs = (data?.txs ?? []).filter((t) => kind === 'all' || (kind === 'in' ? t.amount > 0 : t.amount < 0))
  const totalIn = (data?.txs ?? []).filter((t) => t.amount > 0).reduce((n, t) => n + t.amount, 0)
  const totalOut = (data?.txs ?? []).filter((t) => t.amount < 0).reduce((n, t) => n - t.amount, 0)
  return (
    <div className="space-y-4">
      <section className="app-wallet2">
        <span className="block text-[13.5px] text-paper/75">{tr('الرصيد المتاح', 'Available balance')}</span>
        <span className="num block text-[36px] font-extrabold leading-tight">{data ? sar(data.balance) : '…'}</span>
        {!!data?.held && <span className="mt-1 block text-[12.5px] text-paper/70">{tr(`إضافةً إلى ${sar(data.held)} ضمانات محجوزة تُعاد أو تُخصم عند انتهاء طلباتك ومزاداتك`, `Plus ${sar(data.held)} in guarantees, returned or applied when your requests and auctions finish`)}</span>}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <span className="rounded-2xl bg-paper/10 px-3 py-2.5"><span className="block text-[12px] text-paper/70">{tr('إجمالي ما دخل', 'Total in')}</span><b className="num text-[17px]">{sar(totalIn)}</b></span>
          <span className="rounded-2xl bg-paper/10 px-3 py-2.5"><span className="block text-[12px] text-paper/70">{tr('إجمالي ما خرج', 'Total out')}</span><b className="num text-[17px]">{sar(totalOut)}</b></span>
        </div>
      </section>
      <div className="grid grid-cols-3 gap-2">
        <button className="app-act gold" onClick={() => setTop(true)}>{tr('شحن', 'Top up')}</button>
        <button className="app-act" onClick={() => document.getElementById('wallet-bank')?.scrollIntoView({ behavior: 'smooth' })}>{tr('سحب', 'Withdraw')}</button>
        <button className="app-act" onClick={() => document.getElementById('wallet-txs')?.scrollIntoView({ behavior: 'smooth' })}>{tr('كشف الحركات', 'Statement')}</button>
      </div>
      <div id="wallet-txs" className="flex items-center justify-between gap-2 pt-1">
        <h2 className="text-[19px] font-extrabold">{tr('الحركات', 'Activity')}</h2>
        <div className="app-chips !m-0 !p-0">{([['all', tr('الكل', 'All')], ['in', tr('وارد', 'In')], ['out', tr('صادر', 'Out')]] as ['all' | 'in' | 'out', string][]).map(([v, l]) => <button key={v} type="button" className={`app-chip !py-1.5 ${kind === v ? 'on' : ''}`} onClick={() => setKind(v)}>{l}</button>)}</div>
      </div>
      {loading && !data ? <Loading /> : txs.length ? (
        <ul className="app-list">
          {txs.map((t) => (
            <li key={t.id} className="flex items-center gap-3 px-4 py-3">
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[20px] font-bold ${t.amount > 0 ? 'bg-pine-soft text-pine' : 'bg-[#FBEAE8] text-bad'}`} aria-hidden>{t.amount > 0 ? '+' : '−'}</span>
              <span className="min-w-0 flex-1 text-start"><b className="block truncate text-[15px]">{K[t.kind] ?? t.kind}</b><span className="block truncate text-[12.5px] text-muted">{date(t.createdAt)}{t.note ? ` · ${LT(t.note)}` : ''}</span></span>
              <span dir="ltr" className={`num shrink-0 text-[16px] font-extrabold ${t.amount > 0 ? 'text-pine' : 'text-bad'}`}>{t.amount > 0 ? '+' : '−'}{sar(Math.abs(t.amount))}</span>
            </li>
          ))}
        </ul>
      ) : <Empty title={tr('لا توجد عمليات بعد', 'No transactions yet')} />}
      <div id="wallet-bank" />
      {user?.acting ? null : <BankAndRefunds balance={data?.balance ?? 0} onChange={reload} />}
      <Sheet open={top} onClose={() => setTop(false)} title={tr('شحن المحفظة', 'Top up wallet')}>
        <label className="label" htmlFor="amt">{tr('المبلغ', 'Amount')}</label>
        <input id="amt" className="field num" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))} />
        <div className="mt-2 grid grid-cols-4 gap-2">{[50, 100, 500, 1000].map((v) => <button key={v} className="btn-ghost btn-sm num" onClick={() => setAmount(String(v))}>{v}</button>)}</div>
        <button className="btn-gold mt-4 w-full" disabled={!Number(amount)} onClick={async () => {
          try { await api.topUp(Number(amount)); toast(tr(`تم شحن ${sar(Number(amount))}`, `Topped up ${sar(Number(amount))}`)); setTop(false); reload() } catch (e) { toast((e as Error).message, 'bad') }
        }}>{tr(`ادفع ${sar(Number(amount) || 0)} بالبطاقة`, `Pay ${sar(Number(amount) || 0)} by card`)}</button>
      </Sheet>
    </div>
  )
}

function MenuRow({ to, icon, label, badge }: { to: string; icon: IconName; label: string; badge?: number }) {
  return (
    <L2 to={to} className="flex items-center gap-3 border-b border-line/70 px-4 py-3.5 last:border-b-0 active:bg-pine-soft">
      <span className="app-mi"><Icon name={icon} className="h-5 w-5" /></span>
      <span className="flex-1 text-[15px] font-bold">{label}</span>
      {!!badge && <span className="num grid h-6 min-w-6 place-items-center rounded-full bg-bad px-1.5 text-[12px] font-bold text-paper">{badge}</span>}
      <Chevron />
    </L2>
  )
}

/** «حسابي»: the owner's profile card and every other screen one tap away. */
export function NativeAccount() {
  const { user, setUser, toast } = useApp()
  const [del, setDel] = useState(false)
  const [delBusy, setDelBusy] = useState(false)
  const [bio, setBio] = useState(false)
  const [lock, setLock] = useState(lockEnabled())
  const [face, setFace] = useState(faceLoginEnabled())
  const [theme, setTheme] = useState<ThemePref>(themePref())
  useEffect(() => { void biometricAvailable().then(setBio) }, [])
  const nav = useNavigate()
  const invoices = useLoad(() => api.myInvoices(), [])
  const fines = useFines()
  const tickets = useLoad(() => api.myTickets(), [])
  const wallet = useLoad(() => api.myWallet(), [])
  const names = useLoad(() => api.myNames(), [])
  const certs = useLoad(() => api.myCertificates(), [])
  if (!user) return null
  const unpaid = invoices.data?.filter((i) => i.status === 'unpaid').length ?? 0
  const due = fines.list?.filter((f) => f.state === 'due').length ?? 0
  const openTickets = tickets.data?.filter((t) => t.status !== 'closed').length ?? 0
  return (
    <div className="space-y-3.5">
      <h1 className="!text-[28px] !font-extrabold">{tr('حسابي', 'My account')}</h1>
      <L2 to="/dashboard/profile" className="app-card flex items-center gap-3 !p-3.5">
        <span className="relative shrink-0"><Avatar name={user.fullName} src={user.avatarUrl} size={60} ring /><span className="absolute -bottom-0.5 -end-0.5 grid h-6 w-6 place-items-center rounded-full border-2 border-paper bg-ok text-paper"><Icon name="check" className="h-3.5 w-3.5" /></span></span>
        <span className="min-w-0 flex-1 text-start"><b className="block truncate text-[18px] font-extrabold">{user.fullName}</b><span className="text-[13px] text-muted">{tr('مالك إبل · الملف الشخصي', 'Camel owner · Profile')}</span></span>
        <Chevron />
      </L2>
      <div className="grid grid-cols-4 gap-2">
        <L2 to="/dashboard/wallet" className="app-stat"><Icon name="wallet" className="h-5 w-5 text-pine" /><span>{tr('المحفظة', 'Wallet')}</span><b className="num text-[13px]">{wallet.data ? sar(wallet.data.balance) : '…'}</b></L2>
        <L2 to="/dashboard/invoices" className="app-stat"><Icon name="receipt" className="h-5 w-5 text-pine" /><span>{tr('الفواتير', 'Invoices')}</span><b className="num text-[15px]">{num(unpaid)}</b></L2>
        <L2 to="/dashboard/names" className="app-stat"><Icon name="tag" className="h-5 w-5 text-pine" /><span>{tr('أسمائي', 'Names')}</span><b className="num text-[15px]">{num(names.data?.length ?? 0)}</b></L2>
        <L2 to="/dashboard/certificates" className="app-stat"><Icon name="file" className="h-5 w-5 text-pine" /><span>{tr('الشهادات', 'Certs')}</span><b className="num text-[15px]">{num(certs.data?.length ?? 0)}</b></L2>
      </div>
      <h2 className="app-sec">{tr('نشاطي', 'My activity')}</h2>
      <section className="app-card !p-0 overflow-hidden">
        <MenuRow to="/dashboard/requests" icon="list" label={tr('طلباتي', 'My requests')} />
        <MenuRow to="/dashboard/violations" icon="alert" label={tr('المخالفات', 'Violations')} badge={due} />
        <MenuRow to="/dashboard/camels" icon="shield" label={tr('إبلي', 'My camels')} />
        <MenuRow to="/dashboard/tickets" icon="users" label={tr('الشكاوى والاستفسارات', 'Complaints & enquiries')} badge={openTickets} />
      </section>
      <h2 className="app-sec">{tr('الحساب والأمان', 'Account & security')}</h2>
      <section className="app-card !p-0 overflow-hidden">
        <MenuRow to="/dashboard/settings" icon="shield" label={tr('الأمان وتغيير كلمة المرور', 'Security & password')} />
        {bio && (
          <button type="button" className="flex w-full items-center gap-3 border-b border-line/70 px-4 py-3.5 text-start" onClick={async () => { const on = !lock; if (on && !(await verifyOwner(tr('تفعيل قفل التطبيق', 'Turn on app lock')))) return; setLockEnabled(on); setLock(on); void haptic('success') }} aria-pressed={lock}>
            <span className="app-mi"><Icon name="lock" className="h-5 w-5" /></span>
            <span className="flex-1"><b className="block text-[15px]">{tr('قفل التطبيق بـ Face ID', 'Lock the app with Face ID')}</b><span className="text-[12.5px] text-muted">{tr(`عند فتح التطبيق وقبل المزايدات من ${num(BIG_BID)} ريال`, `On opening and before bids from ${num(BIG_BID)} SAR`)}</span></span>
            <span className={`relative inline-block h-7 w-12 shrink-0 rounded-full transition ${lock ? 'bg-pine' : 'bg-line'}`}><span className={`absolute top-0.5 h-6 w-6 rounded-full bg-paper shadow transition-all ${lock ? 'start-[22px]' : 'start-0.5'}`} /></span>
          </button>
        )}
        {bio && (
          <button type="button" className="flex w-full items-center gap-3 border-b border-line/70 px-4 py-3.5 text-start" onClick={async () => { const on = !face; if (on && !(await verifyOwner(tr('تفعيل الدخول بـ Face ID', 'Turn on Face ID sign-in')))) return; await setFaceLoginEnabled(on); setFace(on); void haptic('success') }} aria-pressed={face}>
            <span className="app-mi"><Icon name="user" className="h-5 w-5" /></span>
            <span className="flex-1"><b className="block text-[15px]">{tr('الدخول بـ Face ID', 'Sign in with Face ID')}</b><span className="text-[12.5px] text-muted">{tr('بعد تسجيل الخروج تدخل بوجهك بدل كلمة المرور ورمز التحقق', 'After signing out, sign back in with your face instead of a password and code')}</span></span>
            <span className={`relative inline-block h-7 w-12 shrink-0 rounded-full transition ${face ? 'bg-pine' : 'bg-line'}`}><span className={`absolute top-0.5 h-6 w-6 rounded-full bg-paper shadow transition-all ${face ? 'start-[22px]' : 'start-0.5'}`} /></span>
          </button>
        )}
      </section>
      <h2 className="app-sec">{tr('التطبيق والمساعدة', 'App & help')}</h2>
      <section className="app-card !p-0 overflow-hidden">
        <button type="button" className="flex w-full items-center gap-3 border-b border-line/70 px-4 py-3.5 text-start active:bg-pine-soft" onClick={() => window.dispatchEvent(new Event('sammha:chat'))}>
          <span className="app-mi"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z" /><path d="M8.5 11h.01M12 11h.01M15.5 11h.01" /></svg></span>
          <span className="flex-1 text-[15px] font-bold">{tr('مساعد سمّها', 'Sammha assistant')}</span><Chevron />
        </button>
        <MenuRow to="/contact" icon="users" label={tr('المساعدة والدعم', 'Help & support')} />
        <MenuRow to="/about" icon="list" label={tr('عن تطبيق سمّها', 'About Sammha')} />
      </section>
      <h2 className="app-sec">{tr('استكشف سمّها', 'Explore Sammha')}</h2>
      <section className="app-card !p-0 overflow-hidden">
        <MenuRow to="/market" icon="coins" label={tr('سوق الأسماء', 'Name market')} />
        <MenuRow to="/names" icon="tag" label={tr('سجل الأسماء المحجوزة', 'Reserved names registry')} />
        <MenuRow to="/events" icon="calendar" label={tr('مواعيد الإبل والمزادات', 'Camel calendar')} />
        <MenuRow to="/invest" icon="trophy" label={tr('استثمار الاسم', 'Name investment')} />
        <MenuRow to="/verify" icon="check" label={tr('التحقق من شهادة', 'Verify a certificate')} />
        <MenuRow to="/faq" icon="list" label={tr('الأسئلة الشائعة', 'FAQ')} />
      </section>
      <section className="app-card !p-3">
        <b className="mb-2 block px-1 text-[15px]">{tr('المظهر', 'Appearance')}</b>
        <div className="app-seg !mb-0" role="radiogroup" aria-label={tr('المظهر', 'Appearance')}>
          {([['auto', tr('تلقائي', 'Auto')], ['light', tr('فاتح', 'Light')], ['dark', tr('داكن', 'Dark')]] as [ThemePref, string][]).map(([v, l]) => (
            <button key={v} role="radio" aria-checked={theme === v} className={theme === v ? 'on' : ''} onClick={() => { setTheme(v); setThemePref(v); void haptic('tap') }}>{l}</button>
          ))}
        </div>
        <p className="mt-1.5 px-1 text-[12px] text-muted">{tr('«تلقائي» يتبع إعداد الجوال.', '“Auto” follows the phone setting.')}</p>
      </section>
      <LangSwitch className="btn-ghost w-full" />
      <button type="button" className="w-full py-1 text-center text-[13.5px] font-bold text-muted underline" onClick={() => setDel(true)}>{tr('حذف الحساب', 'Delete account')}</button>
      <Sheet open={del} onClose={() => setDel(false)} title={tr('حذف الحساب', 'Delete account')}>
        <p className="text-[14.5px] leading-7">{tr('سيُغلق حسابك ولن تتمكن من الدخول به. تبقى أسماؤك المسجلة وفواتيرك محفوظة في سجل المنظمة كما يقتضي النظام. اطلب استرداد رصيد المحفظة قبل الحذف.', 'Your account will be closed and you will not be able to sign in. Your registered names and invoices stay in the organization registry as required. Refund your wallet balance before deleting.')}</p>
        <button className="btn mt-4 w-full bg-bad font-bold text-paper" disabled={delBusy} onClick={async () => {
          if (!(await verifyOwner(tr('تأكيد حذف الحساب', 'Confirm account deletion')))) return
          setDelBusy(true)
          try { await api.deleteMyAccount(); await clearFaceToken(); setUser(null); nav('/') } catch (e) { toast((e as Error).message, 'bad') } finally { setDelBusy(false) }
        }}>{delBusy ? '…' : tr('احذف حسابي نهائيًا', 'Delete my account')}</button>
        <button className="btn-ghost mt-2 w-full" onClick={() => setDel(false)}>{tr('تراجع', 'Back')}</button>
      </Sheet>
      <button className="flex w-full items-center justify-center gap-2 rounded-2xl border border-bad/30 bg-[#FDECEE] py-3 font-bold text-bad" onClick={async () => { if (face && !user.acting) await api.signOutKeeping((t) => keepFaceToken(t, user.fullName.split(' ')[0])); else { await clearFaceToken(); await api.signOut() } setUser(null); nav('/login') }}>{tr('تسجيل الخروج', 'Sign out')}</button>
      <p className="num text-center text-[12px] text-muted">{tr('الإصدار', 'Version')} 1.0 ({import.meta.env.VITE_BUILD ?? 'dev'})</p>
      <nav className="flex flex-wrap justify-center gap-x-4 gap-y-1 pt-1 text-[12.5px] text-muted"><L2 to="/terms">{tr('الشروط', 'Terms')}</L2><L2 to="/privacy">{tr('الخصوصية', 'Privacy')}</L2><L2 to="/refund">{tr('الاسترداد', 'Refunds')}</L2></nav>
    </div>
  )
}
