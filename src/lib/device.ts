import { Capacitor } from '@capacitor/core'
import { tr } from './i18n'

/* ───────── phone-only touches: haptics, Face ID / fingerprint, the app lock setting ───────── */

const native = () => Capacitor.isNativePlatform()

/** a short vibration: tap (light), success (a bid went through) or warning (outbid) */
export async function haptic(kind: 'tap' | 'success' | 'warning' = 'tap') {
  if (!native()) return
  try {
    const { Haptics, ImpactStyle, NotificationType } = await import('@capacitor/haptics')
    if (kind === 'tap') await Haptics.impact({ style: ImpactStyle.Light })
    else await Haptics.notification({ type: kind === 'success' ? NotificationType.Success : NotificationType.Warning })
  } catch { /* no haptics */ }
}

export async function biometricAvailable() {
  if (!native()) return false
  try {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric')
    return (await NativeBiometric.isAvailable({ useFallback: true })).isAvailable
  } catch { return false }
}

/** Face ID / fingerprint, falling back to the phone passcode. Resolves true when the owner is verified. */
export async function verifyOwner(reason: string) {
  if (!native()) return true
  try {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric')
    await NativeBiometric.verifyIdentity({ reason, title: tr('سمّها', 'Sammha'), subtitle: reason, useFallback: true, negativeButtonText: tr('إلغاء', 'Cancel') })
    return true
  } catch { return false }
}

const KEY = 'sammha.applock.v1'
/** «قفل التطبيق»: ask for Face ID when the app opens and before large bids */
export function lockEnabled() { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export function setLockEnabled(on: boolean) { try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* private mode */ } }
/** bids at or above this amount ask for Face ID when the lock is on */
export const BIG_BID = 5000

/** the store rating prompt, once the owner has placed a few bids (Apple shows it at most a few times a year) */
export async function maybeAskReview() {
  if (!native()) return
  try {
    const n = Number(localStorage.getItem('sammha.bids.ok') || '0') + 1
    localStorage.setItem('sammha.bids.ok', String(n))
    if (n !== 2 && n !== 10) return
    const { InAppReview } = await import('@capacitor-community/in-app-review')
    setTimeout(() => { void InAppReview.requestReview().catch(() => {}) }, 2500)
  } catch { /* not available */ }
}

/* ───────── «الدخول بـ Face ID»: on sign-out the session is kept in the Keychain behind Face ID instead of being ended ───────── */
const FACE_KEY = 'sammha.facelogin.v1'
const FACE_SERVER = 'sa.org.ico.sammha.session'
export function faceLoginEnabled() { try { return localStorage.getItem(FACE_KEY) === '1' } catch { return false } }
export async function setFaceLoginEnabled(on: boolean) {
  try { localStorage.setItem(FACE_KEY, on ? '1' : '0') } catch { /* private mode */ }
  if (!on) await clearFaceToken()
}
/** the first name shown on the sign-in button («متابعة كسعد») */
export function faceLoginName() { try { return localStorage.getItem(`${FACE_KEY}.name`) ?? '' } catch { return '' } }

/** stores the session behind Face ID (a new Face ID enrolment wipes it) */
export async function keepFaceToken(token: string, name: string) {
  if (!native()) return false
  try {
    const { NativeBiometric, AccessControl } = await import('@capgo/capacitor-native-biometric')
    await NativeBiometric.setCredentials({ server: FACE_SERVER, username: name || 'sammha', password: token, accessControl: AccessControl.BIOMETRY_CURRENT_SET })
    try { localStorage.setItem(`${FACE_KEY}.name`, name) } catch { /* ignore */ }
    return true
  } catch { return false }
}
export async function hasFaceToken() {
  if (!native() || !faceLoginEnabled()) return false
  try {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric')
    return (await NativeBiometric.isCredentialsSaved({ server: FACE_SERVER })).isSaved
  } catch { return false }
}
/** shows Face ID and returns the kept session, or null if the owner cancelled or the entry is gone */
export async function readFaceToken(): Promise<string | null> {
  try {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric')
    const c = await NativeBiometric.getSecureCredentials({ server: FACE_SERVER, reason: tr('الدخول إلى سمّها', 'Sign in to Sammha'), title: tr('الدخول بـ Face ID', 'Sign in with Face ID') })
    return c.password || null
  } catch { return null }
}
export async function clearFaceToken() {
  if (!native()) return
  try {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric')
    await NativeBiometric.deleteCredentials({ server: FACE_SERVER })
  } catch { /* nothing kept */ }
  try { localStorage.removeItem(`${FACE_KEY}.name`) } catch { /* ignore */ }
}
