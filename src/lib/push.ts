import { api } from './api'

export type PushSupport =
  | 'supported'
  | 'ios-needs-install' // iPhone/iPad: only apps added to the Home Screen can get notifications
  | 'unsupported'

const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

export function pushSupport(): PushSupport {
  const capable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  if (isIOS() && !isStandalone()) return 'ios-needs-install'
  return capable ? 'supported' : 'unsupported'
}

async function registration() {
  if (!('serviceWorker' in navigator)) return null
  // The service worker is only registered in production builds (npm run build).
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((r) => setTimeout(() => r(null), 3000)),
  ])
  return reg
}

function keyToBytes(base64url: string) {
  const padded = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
}

/** Is this device currently subscribed for the signed-in user? */
export async function isPushEnabled(): Promise<boolean> {
  if (pushSupport() !== 'supported' || Notification.permission !== 'granted') return false
  const sub = await (await registration())?.pushManager.getSubscription()
  if (!sub) return false
  const r = await api<{ subscribed: boolean }>('push/status', { body: { endpoint: sub.endpoint } }).catch(() => ({ subscribed: true }))
  return r.subscribed
}

/** Must be called from a tap/click — browsers only show the permission prompt then. */
export async function enablePush(): Promise<void> {
  if (pushSupport() !== 'supported') throw new Error('This browser can’t receive notifications.')
  const permission = await Notification.requestPermission()
  if (permission === 'denied')
    throw new Error(
      'Notifications are blocked for Streakly. Click the icon at the left of the address bar, set Notifications to Allow, ' +
        'then reload and try again. (Private or incognito windows can’t get notifications.)',
    )
  if (permission !== 'granted')
    // The prompt was closed, or the browser showed only a small bell icon in the address bar.
    throw new Error(
      'Notifications weren’t allowed. If no prompt appeared, look for a bell icon in the address bar and choose Allow, ' +
        'then try again. Private or incognito windows can’t get notifications.',
    )
  await subscribeDevice()
}

/** Subscribes this device (permission already granted) and tells the server who it belongs to. */
async function subscribeDevice(): Promise<void> {
  const reg = await registration()
  if (!reg) throw new Error('Notifications need the installed app. Open Streakly from your home screen (or the production build).')

  const { publicKey } = await api<{ publicKey: string | null }>('push/key')
  if (!publicKey) throw new Error('Notifications aren’t set up on the server yet.')

  let sub = await reg.pushManager.getSubscription()
  // A subscription made with a different server key can't be reused.
  const current = sub?.options.applicationServerKey
  if (sub && current && btoa(String.fromCharCode(...new Uint8Array(current))) !== btoa(String.fromCharCode(...keyToBytes(publicKey)))) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) })
  await api('push/subscribe', { body: { subscription: sub.toJSON() } })
}

/* ---------------- Remembering the choice ----------------
 * Signing out unsubscribes this device, so it stops getting the account's
 * notifications. The choice itself is remembered here, per account, so signing
 * back in turns them on again without asking.
 */
const prefKey = (userId: string) => `streakly:push:${userId}`

export function rememberPush(userId: string, on: boolean) {
  try {
    if (on) localStorage.setItem(prefKey(userId), '1')
    else localStorage.removeItem(prefKey(userId))
  } catch {
    /* storage unavailable */
  }
}

const wantsPush = (userId: string) => {
  try {
    return localStorage.getItem(prefKey(userId)) === '1'
  } catch {
    return false
  }
}

/**
 * Called when someone is signed in (after signing in, and each time the app opens).
 * If they had notifications on for this device, subscribe it again. Silent: the
 * browser already allowed notifications, so there's no prompt. Returns true when on.
 */
export async function resumePush(userId: string): Promise<boolean> {
  if (pushSupport() !== 'supported' || Notification.permission !== 'granted') return false
  try {
    if (!wantsPush(userId)) {
      // Turned on before this was remembered: adopt what the device is already doing.
      if (!(await isPushEnabled())) return false
      rememberPush(userId, true)
    }
    await subscribeDevice()
    return true
  } catch {
    return false // e.g. offline; tried again next time the app opens
  }
}

export async function disablePush(): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription()
  if (!sub) return
  await api('push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => undefined)
  await sub.unsubscribe()
}
