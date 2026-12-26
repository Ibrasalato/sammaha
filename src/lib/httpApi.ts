import { ApiError } from './api'
import { IS_NATIVE, listenPaymentReturn, nativeReturnUrl, openInApp } from './native'
import type { OtpChallenge, PayMethod, SammhaApi } from './api'
import type { AppNotification, Auction, AuctionView, BankAccount, Invoice, LogoRequest, NameListing, User, Wallet, NameTransfer, Violation, Exemption } from './types'

/**
 * The production backend: Sammha API (ASP.NET Core + SQL Server, repo Ibrasalato/sammaha-api).
 * Set VITE_API_URL to its address (e.g. https://api.sammha.ico.org.sa).
 */
const BASE = (import.meta.env.VITE_API_URL as string | undefined ?? '').replace(/\/$/, '')
const SESSION_KEY = 'sammha-session'

/** JWT session: a 15-minute access token plus a rotating refresh token. */
interface Session { token: string; expiresAt: number; refreshToken: string }
interface AuthResult { user: User; token: string; expiresAt: string; refreshToken: string; refreshExpiresAt: string }

let session: Session | null = (() => {
  try {
    localStorage.removeItem('sammha-token') // the old single-token format
    const raw = localStorage.getItem(SESSION_KEY)
    return raw ? (JSON.parse(raw) as Session) : null
  } catch { return null }
})()

function saveSession(r: AuthResult | null) {
  session = r ? { token: r.token, expiresAt: Date.parse(r.expiresAt), refreshToken: r.refreshToken } : null
  try { if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session)); else localStorage.removeItem(SESSION_KEY) } catch { /* ignore */ }
}

// another tab rotated or ended the session
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => {
  if (e.key !== SESSION_KEY) return
  try { session = e.newValue ? (JSON.parse(e.newValue) as Session) : null } catch { session = null }
})

/** One refresh at a time; concurrent callers share it. A rejected refresh ends the session. */
let refreshing: Promise<boolean> | null = null
function refresh(): Promise<boolean> {
  if (!session) return Promise.resolve(false)
  const used = session.refreshToken
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${BASE}/api/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ refreshToken: used }) })
      if (res.ok) { saveSession(await res.json() as AuthResult); return true }
      // another tab may have rotated it already
      if (session && session.refreshToken !== used) return true
      if (res.status === 401) saveSession(null)
      return false
    } catch { return false } finally { refreshing = null }
  })()
  return refreshing
}

/** A valid access token, renewed shortly before it expires. */
async function accessToken(): Promise<string | null> {
  if (!session) return null
  if (session.expiresAt - Date.now() < 60_000) await refresh()
  return session?.token ?? null
}

async function call<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = await accessToken()
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new ApiError('تعذّر الاتصال بالخادم، تحقق من الإنترنت وحاول مرة أخرى')
  }
  // the access token was rejected early (clock skew, password changed elsewhere): renew once and retry
  if (res.status === 401 && token && !retried && await refresh()) return call<T>(method, path, body, true)
  if (res.status === 204) return null as T
  const text = await res.text()
  const data = text ? JSON.parse(text) : null
  if (!res.ok) throw new ApiError(data?.message || 'حدث خطأ، حاول مرة أخرى')
  return data as T
}
const get = <T,>(p: string) => call<T>('GET', p)
const post = <T,>(p: string, b: unknown = {}) => call<T>('POST', p, b)
const put = <T,>(p: string, b: unknown) => call<T>('PUT', p, b)
const del = <T,>(p: string) => call<T>('DELETE', p)
/** an authorised image as an object URL (null when there is none) */
async function image(path: string): Promise<string | null> {
  const token = await accessToken()
  const res = await fetch(`${BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }).catch(() => null)
  if (!res || !res.ok) return null
  return URL.createObjectURL(await res.blob())
}
const qs = (o: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== 'all') as [string, string][]).toString()
  return s ? `?${s}` : ''
}

// ───── realtime: one SignalR connection per tab, shared by every subscriber ─────
type HubConnection = import('@microsoft/signalr').HubConnection
const LOBBY = '__lobby'
const live = { auction: new Set<(a: Auction) => void>(), notification: new Set<(n: AppNotification) => void>() }
const rooms = new Map<string, number>()
let current: Promise<HubConnection> | null = null

const joinRoom = (c: HubConnection, room: string) => (room === LOBBY ? c.invoke('JoinLobby') : c.invoke('Join', room)).catch(() => {})
const leaveRoom = (c: HubConnection, room: string) => (room === LOBBY ? c.invoke('LeaveLobby') : c.invoke('Leave', room)).catch(() => {})
const wanted = () => rooms.size > 0 || live.notification.size > 0

function hub(): Promise<HubConnection> {
  if (current) return current
  const p: Promise<HubConnection> = import('@microsoft/signalr').then(async ({ HubConnectionBuilder, LogLevel }) => {
    const conn = new HubConnectionBuilder()
      .withUrl(`${BASE}/hubs/auctions`, { accessTokenFactory: async () => (await accessToken()) ?? '' })
      .withAutomaticReconnect()
      .configureLogging(LogLevel.Warning)
      .build()
    conn.on('auction', (a: Auction) => live.auction.forEach((f) => f(a)))
    conn.on('notification', (n: AppNotification) => live.notification.forEach((f) => f(n)))
    conn.onreconnected(() => { rooms.forEach((_, r) => { void joinRoom(conn, r) }) })
    conn.onclose(() => {
      if (current !== p) return // replaced on purpose (sign-in / sign-out)
      current = null
      if (wanted()) setTimeout(() => { if (wanted()) hub().catch(() => {}) }, 5000)
    })
    await conn.start()
    rooms.forEach((_, r) => { void joinRoom(conn, r) })
    return conn
  })
  current = p
  p.catch(() => { if (current === p) current = null }) // pages also poll, so a failed connection only costs freshness
  return p
}

function enter(room: string) {
  const n = rooms.get(room) ?? 0
  rooms.set(room, n + 1)
  if (n === 0) current?.then((c) => joinRoom(c, room)).catch(() => {})
  if (!current) hub().catch(() => {})
}
function exit(room: string) {
  const n = (rooms.get(room) ?? 1) - 1
  if (n > 0) { rooms.set(room, n); return }
  rooms.delete(room)
  current?.then((c) => (wanted() ? leaveRoom(c, room) : c.stop())).catch(() => {})
}

/** the signed-in user changed: reconnect so the hub knows who this tab belongs to */
function resetHub() {
  const old = current
  current = null
  old?.then((c) => c.stop()).catch(() => {})
  if (wanted()) hub().catch(() => {})
}

/** Card: Moyasar's hosted page (the webhook completes the action), or an immediate simulated charge in development. */
async function card(purpose: 'topup' | 'deposit' | 'invoice' | 'bid_deposit' | 'listing' | 'transfer' | 'violation' | 'exemption', ref: string | null, amount = 0, method?: PayMethod) {
  // in the app the payment page returns through the public site's bridge, which opens the app again
  const callback = IS_NATIVE ? nativeReturnUrl() : location.href.replace(/[?&]payment=[a-z]+/, '')
  const r = await post<{ url?: string; simulated: boolean }>('/api/payments/card', { purpose, ref, amount, callback, method: method && method !== 'wallet' ? method : null })
  if (r.url && IS_NATIVE) {
    // wait for the owner to come back, then reload so balances and statuses are current
    const back = new Promise<string>((res) => listenPaymentReturn(res))
    await openInApp(r.url)
    const state = await back
    sessionStorage.setItem('sammha-payment', state)
    location.reload()
    await new Promise(() => {})
  }
  if (r.url) { location.href = r.url; await new Promise(() => {}) }
}

export const httpApi: SammhaApi = {
  // ───── auth ─────
  currentUser: async () => (session ? get<User | null>('/api/auth/me').catch(() => null) : null),
  startSignUp: (input) => post<OtpChallenge>('/api/auth/signup/start', input),
  async signUp(input) {
    const r = await post<AuthResult>('/api/auth/signup', input)
    saveSession(r)
    resetHub()
    return r.user
  },
  startSignIn: (login, password, portal) => post<OtpChallenge>('/api/auth/signin', { login, password, portal }),
  async completeSignIn(challenge, code) {
    const r = await post<AuthResult>('/api/auth/signin/complete', { challenge, code })
    saveSession(r)
    resetHub()
    return r.user
  },
  resendOtp: (challenge) => post('/api/auth/otp/resend', { challenge }),
  forgotPassword: (login) => post<OtpChallenge>('/api/auth/password/forgot', { login }),
  async resetPassword(challenge, code, password) {
    const r = await post<AuthResult>('/api/auth/password/reset', { challenge, code, password })
    saveSession(r)
    resetHub()
    return r.user
  },
  // other devices are signed out; this one gets a fresh session
  changePassword: async (cur, next) => { saveSession(await post<AuthResult>('/api/auth/password', { current: cur, next })); resetHub() },
  async signOut() {
    const s = session
    saveSession(null)
    resetHub()
    if (s) await fetch(`${BASE}/api/auth/signout`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.token}` }, body: JSON.stringify({ refreshToken: s.refreshToken }) }).catch(() => {})
  },
  async signOutKeeping(keep) {
    const s = session
    const kept = s ? await keep(s.refreshToken).catch(() => false) : false
    saveSession(null)
    resetHub()
    if (s && !kept) await fetch(`${BASE}/api/auth/signout`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.token}` }, body: JSON.stringify({ refreshToken: s.refreshToken }) }).catch(() => {})
  },
  async resumeSession(token) {
    const res = await fetch(`${BASE}/api/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ refreshToken: token }) })
    if (!res.ok) throw new ApiError('انتهت صلاحية الدخول بـ Face ID، سجّل الدخول بكلمة المرور')
    const r = await res.json() as AuthResult
    saveSession(r)
    resetHub()
    return r.user
  },
  async deleteMyAccount() {
    await post('/api/auth/delete-account')
    saveSession(null)
    resetHub()
  },
  async signOutEverywhere() {
    const s = session
    if (s) await post('/api/auth/signout', { refreshToken: s.refreshToken, everywhere: true }).catch(() => {})
    saveSession(null)
    resetHub()
  },

  // ───── public ─────
  stats: () => get('/api/stats'),
  listAuctions: (f = {}) => get(`/api/auctions${qs({ phase: f.phase, type: f.type, q: f.q })}`),
  getAuction: (id) => get(`/api/auctions/${id}`),
  subscribeAuction(id, onChange) {
    const on = (a: Auction) => { if (a.id === id) onChange() }
    live.auction.add(on)
    enter(id)
    return () => { live.auction.delete(on); exit(id) }
  },
  subscribeLive({ onAuction, onNotification }) {
    if (onAuction) { live.auction.add(onAuction); enter(LOBBY) }
    if (onNotification) { live.notification.add(onNotification); void hub().catch(() => {}) }
    return () => {
      if (onAuction) { live.auction.delete(onAuction); exit(LOBBY) }
      if (onNotification) live.notification.delete(onNotification)
    }
  },
  listReservedNames: (q, type) => get(`/api/names${qs({ q, type })}`),
  checkNames: (names, type) => post('/api/names/check', { names, type }),
  listEvents: () => get('/api/events'),
  verifyCertificate: (code) => get(`/api/certificates/${encodeURIComponent(code.trim())}`),
  verifyIssuedCertificate: (number, sig) => get(`/api/certificates/issued/${encodeURIComponent(number.trim())}${sig ? `?s=${encodeURIComponent(sig)}` : ''}`),
  myCertificates: () => get('/api/me/certificates'),
  issueCertificate: (input) => post('/api/me/certificates', input),
  myCertificate: (number) => get(`/api/me/certificates/${encodeURIComponent(number)}`),
  staffCertificates: (f = {}) => get(`/api/admin/certificates${qs({ q: f.q, status: f.status, page: f.page ? String(f.page) : undefined })}`),
  staffCertificate: (number) => get(`/api/admin/certificates/${encodeURIComponent(number)}`),
  revokeCertificate: (id, reason) => post(`/api/admin/certificates/${id}/revoke`, { reason }),
  setLatinName: (id, latin) => put(`/api/admin/names/${id}/latin`, { latin }),
  icoNames: () => get('/api/admin/ico-names'),
  auctionIcoName: (id, startsAt, endsAt, openingPrice) => post(`/api/admin/ico-names/${id}/auction`, { startsAt, endsAt, openingPrice }),
  submitTicket: (input) => post('/api/tickets', input),
  trackTicket: (number, phone) => post('/api/tickets/track', { number, phone }),
  followUpTicket: (number, phone, body) => post('/api/tickets/follow-up', { number, phone, body }),

  // ───── owner ─────
  myRequests: () => get('/api/me/requests'),
  createRequest: (type, names, acceptTerms) => post('/api/me/requests', { type, names, acceptTerms: !!acceptTerms }),
  createCompoundRequest: (reservedId, fullName) => post('/api/me/requests/compound', { reservedId, fullName }),
  createInvestmentRequest: (type, names) => post('/api/me/requests/investment', { type, names }),
  myInvestments: () => get('/api/me/investments'),
  async payDeposit(requestId, method: PayMethod) {
    if (method !== 'wallet') await card('deposit', requestId, 0, method)
    return post<LogoRequest>(`/api/me/requests/${requestId}/pay`)
  },
  cancelMyRequest: (requestId, reason) => post(`/api/me/requests/${requestId}/cancel`, { reason: reason ?? null }),
  withdrawName: (requestId, candidateId) => post(`/api/me/requests/${requestId}/withdraw`, { candidateId }),
  myWallet: () => get('/api/me/wallet'),
  async topUp(amount) {
    await card('topup', null, amount)
    return get<Wallet>('/api/me/wallet')
  },
  myInvoices: () => get('/api/me/invoices'),
  // invoices, purchases and fees: payment channels only (the wallet is for guarantees)
  async payInvoice(id, method) {
    await card('invoice', id, 0, method)
    return post<Invoice>(`/api/me/invoices/${id}/pay`)
  },
  myBids: () => get('/api/me/bids'),
  myNames: () => get('/api/me/names'),
  myCamels: () => get('/api/me/camels'),
  linkCamel: (camelId, reservedId) => post(`/api/me/camels/${camelId}/link`, { reservedId }),
  unlinkCamel: (camelId) => del(`/api/me/camels/${camelId}/link`),
  myTransfers: () => get('/api/me/transfers'),
  findRecipient: (phone) => post('/api/me/transfers/recipient', { phone }),
  createTransfer: (input) => post('/api/me/transfers', { ...input, note: input.note ?? null }),
  async payTransferFee(id) {
    await card('transfer', id)
    return post<NameTransfer>(`/api/me/transfers/${id}/pay`)
  },
  cancelTransfer: (id) => post(`/api/me/transfers/${id}/cancel`),
  respondTransfer: (id, accept) => post(`/api/me/transfers/${id}/respond`, { accept }),
  adminTransfers: (status) => get(`/api/admin/transfers${qs({ status })}`),
  reviewTransfer: (id, approve, note) => post(`/api/admin/transfers/${id}/review`, { approve, note: note ?? null }),
  uploadLogo: (reservedId, fileName, base64) => put(`/api/me/names/${reservedId}/logo`, { fileName, base64 }),
  deleteLogo: (reservedId) => del(`/api/me/names/${reservedId}/logo`),
  logoSrc: (r) => (r.logo ? `${BASE}${r.logo}` : undefined),
  myLogo: (reservedId) => image(`/api/me/names/${reservedId}/logo`),
  adminLogos: (status) => get(`/api/admin/logos${qs({ status })}`),
  adminLogoImage: (id) => image(`/api/admin/logos/${id}/image`),
  reviewLogo: (id, approve, reason) => post(`/api/admin/logos/${id}/review`, { approve, reason: reason ?? null }),
  violationTypes: (activeOnly) => get(`/api/admin/violation-types${activeOnly ? '?active=true' : ''}`),
  saveViolationType: (id, input) => (id ? put(`/api/admin/violation-types/${id}`, { ...input, nameEn: input.nameEn || null }) : post('/api/admin/violation-types', { ...input, nameEn: input.nameEn || null })),
  deleteViolationType: async (id) => { await del(`/api/admin/violation-types/${id}`) },
  festivals: (activeOnly) => get(`/api/admin/festivals${activeOnly ? '?active=true' : ''}`),
  saveFestival: (id, input) => {
    const body = { ...input, nameEn: input.nameEn || null, year: input.year ?? null, startsOn: input.startsOn || null, endsOn: input.endsOn || null }
    return id ? put(`/api/admin/festivals/${id}`, body) : post('/api/admin/festivals', body)
  },
  deleteFestival: async (id) => { await del(`/api/admin/festivals/${id}`) },
  adminViolations: (f = {}) => get(`/api/admin/violations${qs({ q: f.q, status: f.status, festivalId: f.festivalId, page: f.page ? String(f.page) : undefined, size: f.size ? String(f.size) : undefined })}`),
  findViolationOwner: (q) => post('/api/admin/violations/owner', { q }),
  issueViolation: (input) => post('/api/admin/violations', { ...input, ownerId: input.ownerId ?? null, owner: input.owner ?? null, festivalId: input.festivalId ?? null, camelChip: input.camelChip ?? null, attachment: input.attachment ?? null }),
  cancelViolation: (id, reason) => post(`/api/admin/violations/${id}/cancel`, { reason }),
  resolveViolationByName: (id, note) => post(`/api/admin/violations/${id}/resolve-name`, { note: note ?? null }),
  banViolation: (id, reason) => post(`/api/admin/violations/${id}/ban`, { reason }),
  violationAttachment: (id) => get(`/api/admin/violations/${id}/attachment`),
  myViolations: () => get('/api/me/violations'),
  myViolationAttachment: (id) => get(`/api/me/violations/${id}/attachment`),
  // fines: payment channels only (the wallet is for guarantees)
  linkNameToViolation: (id, reservedId) => post(`/api/me/violations/${id}/link-name`, { reservedId }),
  async payViolation(id) {
    await card('violation', id)
    return post<Violation>(`/api/me/violations/${id}/pay`)
  },
  exemptionFestivals: () => get('/api/me/exemptions/festivals'),
  myExemptions: () => get('/api/me/exemptions'),
  exemption: (number) => get(`/api/me/exemptions/${encodeURIComponent(number.trim())}`),
  requestExemption: (input) => post('/api/me/exemptions', { ...input, race: input.race || null, note: input.note || null }),
  cancelMyExemption: (id) => post(`/api/me/exemptions/${id}/cancel`),
  async payExemption(id) {
    await card('exemption', id)
    return post<Exemption>(`/api/me/exemptions/${id}/pay`)
  },
  adminExemptions: (f = {}) => get(`/api/admin/exemptions${qs({ q: f.q, status: f.status, festivalId: f.festivalId, page: f.page ? String(f.page) : undefined, size: f.size ? String(f.size) : undefined })}`),
  priceExemption: (id, amount, note) => post(`/api/admin/exemptions/${id}/price`, { amount, note: note || null }),
  rejectExemption: (id, reason) => post(`/api/admin/exemptions/${id}/reject`, { reason }),
  revokeExemption: (id, reason) => post(`/api/admin/exemptions/${id}/revoke`, { reason }),
  verifyExemption: (number, sig) => get(`/api/exemptions/issued/${encodeURIComponent(number.trim())}${sig ? `?s=${encodeURIComponent(sig)}` : ''}`),
  adminBans: (f = {}) => get(`/api/admin/bans${qs({ q: f.q, status: f.status, page: f.page ? String(f.page) : undefined })}`),
  createBan: (i) => post('/api/admin/bans', { owner: i.owner || null, nationalId: i.nationalId || null, name: i.name || null, reason: i.reason, startsOn: i.startsOn, endsOn: i.endsOn || null }),
  updateBan: (id, i) => put(`/api/admin/bans/${id}`, { reason: i.reason, startsOn: i.startsOn, endsOn: i.endsOn || null }),
  liftBan: (id, reason) => post(`/api/admin/bans/${id}/lift`, { reason }),
  myBan: () => get('/api/me/ban'),
  payoutStatus: () => get('/api/admin/payouts'),
  payoutWithdrawal: (id) => post(`/api/admin/withdrawals/${id}/payout`),
  createListing: (reservedId, mode, price) => post('/api/me/listings', { reservedId, mode, price }),
  cancelListing: (id) => post(`/api/me/listings/${id}/cancel`),
  myListings: () => get('/api/me/listings'),
  marketListings: () => get('/api/market'),
  async buyListing(id, method) {
    await card('listing', id, 0, method)
    return post<NameListing>(`/api/market/${id}/buy`)
  },
  async payBidDeposit(auctionId, method) {
    if (method !== 'wallet') await card('bid_deposit', auctionId, 0, method)
    return post<AuctionView>(`/api/auctions/${auctionId}/deposit`)
  },
  updateMyProfile: ({ avatarUrl, showAvatar }) => put('/api/me/profile', { avatarUrl: avatarUrl ?? null, avatarSet: avatarUrl !== undefined, showAvatar }),
  updateMyAccount: ({ fullName, nationalId }) => put('/api/me/account', { fullName, nationalId: nationalId ?? null }),
  requestEmailChange: (email) => post('/api/me/email', { email }),
  confirmEmailChange: (challenge, code) => post('/api/me/email/confirm', { challenge, code }),
  requestPhoneChange: (phone) => post('/api/me/phone', { phone }),
  confirmPhoneChange: (challenge, code) => post('/api/me/phone/confirm', { challenge, code }),
  myNotifications: () => get('/api/me/notifications'),
  markNotificationsRead: async () => { await post('/api/me/notifications/read') },
  myTickets: () => get('/api/me/tickets'),
  placeBid: (auctionId, amount) => post(`/api/auctions/${auctionId}/bids`, { amount }),
  setAutoBid: (auctionId, max) => put(`/api/auctions/${auctionId}/autobid`, { max }),
  cancelAutoBid: (auctionId) => call('DELETE', `/api/auctions/${auctionId}/autobid`),
  toggleWatch: async (auctionId) => (await post<{ watching: boolean }>(`/api/auctions/${auctionId}/watch`)).watching,
  myWatchlist: () => get<Auction[]>('/api/me/watchlist'),

  // ───── committee ─────
  overview: () => get('/api/admin/overview'),
  listRequests: (status = 'all') => get(`/api/admin/requests${qs({ status })}`),
  getRequest: (id) => get(`/api/requests/${id}`),
  reviewRequest: (id, decisions, note) => post(`/api/admin/requests/${id}/review`, { decisions, note: note ?? null }),
  rejectRequest: (id, reason) => post(`/api/admin/requests/${id}/reject`, { reason }),
  cancelRequest: (id, reason) => post(`/api/admin/requests/${id}/cancel`, { reason }),
  awaitingSchedule: () => get('/api/admin/schedule'),
  scheduleAuctions: (candidateIds, startsAt, endsAt, staggerMinutes = 0) => post('/api/admin/schedule', { candidateIds, startsAt, endsAt, staggerMinutes }),
  allInvoices: () => get('/api/admin/invoices'),
  markInvoicePaid: (id) => post(`/api/admin/invoices/${id}/paid`),
  listUsers: () => get('/api/admin/users'),
  createStaff: (input) => post<User>('/api/admin/users', input),
  setUserRole: (id, role) => put(`/api/admin/users/${id}/role`, { role }),
  setUserActive: (id, active) => put(`/api/admin/users/${id}/active`, { active }),
  saveEvent: (e) => put('/api/admin/events', e),
  deleteEvent: async (id) => { await call('DELETE', `/api/admin/events/${encodeURIComponent(id)}`) },
  listTickets: () => get('/api/admin/tickets'),
  getTicket: (id) => get(`/api/admin/tickets/${id}`),
  updateTicket: (id, patch) => call('PATCH', `/api/admin/tickets/${id}`, patch),
  replyTicket: (id, body, internal) => post(`/api/admin/tickets/${id}/reply`, { body, internal }),

  // ───── settings ─────
  publicSettings: () => get('/api/settings'),
  adminSettings: () => get('/api/admin/settings'),
  updateSettings: (patch) => call('PATCH', '/api/admin/settings', patch),
  settingsHistory: () => get('/api/admin/settings/history'),
  signOutEveryone: async () => (await post<{ users: number }>('/api/admin/settings/sign-out-everyone')).users,
  myPreferences: () => get('/api/me/preferences'),
  saveMyPreferences: (p) => put('/api/me/preferences', p),
  mySessions: () => get('/api/me/sessions'),
  revokeMySession: (id) => call('DELETE', `/api/me/sessions/${encodeURIComponent(id)}`),
  mySecurity: () => get('/api/me/security'),

  updateMyAddress: (input) => put('/api/me/address', input),
  updateMyPersonal: (input) => put('/api/me/personal', input),
  requestEmailVerification: () => post('/api/me/email/verify'),
  confirmEmailVerification: (challenge, code) => post('/api/me/email/verify/confirm', { challenge, code }),

  listRoles: () => get('/api/admin/roles'),
  saveRole: (id, input) => (id ? put(`/api/admin/roles/${id}`, input) : post('/api/admin/roles', input)),
  deleteRole: async (id) => { await call('DELETE', `/api/admin/roles/${id}`) },
  setUserStaffRole: (userId, roleId) => put(`/api/admin/users/${userId}/staff-role`, { staffRoleId: roleId }),
  ticketRouting: () => get('/api/admin/ticket-routing'),
  saveTicketRouting: (input) => put('/api/admin/ticket-routing', input),

  adminAuctions: (state, type) => get(`/api/admin/auctions${qs({ state, type })}`),
  pauseAuctions: (scope, reason) => post('/api/admin/auctions/pause', { scope, reason }),
  resumeAuctions: (scope) => post('/api/admin/auctions/resume', { scope }),
  extendAuctions: (scope, minutes) => post('/api/admin/auctions/extend', { scope, minutes }),
  cancelAuctions: (scope, reason) => post('/api/admin/auctions/cancel', { scope, reason }),

  requestsAudit: (status, type) => get(`/api/admin/requests/audit${qs({ status, type: type === 'all' ? undefined : type })}`),
  listOwners: () => get('/api/admin/owners'),
  logOwnersReport: (kind, count, filter) => post('/api/admin/owners/report', { kind, count, filter }),
  marksReport: (f = {}) => get(`/api/admin/reports/marks${qs({ type: f.type === 'all' ? undefined : f.type, state: f.state, from: f.from, to: f.to })}`),
  checkIban: (iban) => get(`/api/banks/check-iban${qs({ iban })}`),
  myBankAccount: async () => (await get<BankAccount | undefined>('/api/me/bank-account')) ?? null,
  saveMyBankAccount: (input) => put('/api/me/bank-account', input),
  myBankDocument: () => get('/api/me/bank-account/document'),
  myWithdrawals: () => get('/api/me/withdrawals'),
  requestWithdrawal: (amount) => post('/api/me/withdrawals', { amount }),
  bankAccounts: (status) => get(`/api/admin/bank-accounts${qs({ status })}`),
  bankDocument: (userId) => get(`/api/admin/bank-accounts/${userId}/document`),
  verifyBankAccount: (userId) => post(`/api/admin/bank-accounts/${userId}/verify`),
  rejectBankAccount: (userId, reason) => post(`/api/admin/bank-accounts/${userId}/reject`, { reason }),
  wallets: () => get('/api/admin/wallets'),
  walletDetail: (userId) => get(`/api/admin/wallets/${userId}`),
  directRefund: (userId, amount, transferRef, note) => post(`/api/admin/wallets/${userId}/refund`, { amount, transferRef, note }),
  adjustWallet: (userId, amount, reason) => post(`/api/admin/wallets/${userId}/adjust`, { amount, reason }),
  withdrawals: (status) => get(`/api/admin/withdrawals${qs({ status })}`),
  completeWithdrawal: (id, transferRef) => post(`/api/admin/withdrawals/${id}/complete`, { transferRef }),
  rejectWithdrawal: (id, reason) => post(`/api/admin/withdrawals/${id}/reject`, { reason }),
  deposits: (state) => get(`/api/admin/deposits${qs({ state })}`),
  refundDeposit: (input) => post('/api/admin/deposits/refund', input),

  myActivity: (f = {}) => get(`/api/me/activity${qs({ from: f.from, to: f.to, category: f.category, who: f.who, q: f.q, failed: f.failed ? 'true' : undefined, page: f.page ? String(f.page) : undefined, size: f.size ? String(f.size) : undefined })}`),
  activity: (f = {}) => get(`/api/admin/activity${qs({ from: f.from, to: f.to, category: f.category, role: f.role, q: f.q, failed: f.failed ? 'true' : undefined, page: f.page ? String(f.page) : undefined, size: f.size ? String(f.size) : undefined })}`),
  myDelegations: () => get('/api/me/delegations'),
  saveDelegation: (id, input) => (id ? put(`/api/me/delegations/${id}`, input) : post('/api/me/delegations', input)),
  revokeDelegation: (id) => post(`/api/me/delegations/${id}/revoke`),
  delegatedToMe: () => get('/api/me/delegated'),
  async actAs(delegationId) { const r = await post<AuthResult>('/api/auth/act-as', { delegationId }); saveSession(r); resetHub(); return r.user },
  async stopActing() { const r = await post<AuthResult>('/api/auth/act-as/stop'); saveSession(r); resetHub(); return r.user },
}
