import webpush from 'web-push'
import { requireUser } from './auth.js'
import { config } from './config.js'
import { HttpError, readJson, sendJson, type Req, type Res } from './http.js'
import { getStore } from './store/index.js'
import type { PushSub, User } from './store/types.js'

let vapidReady = false
function pushConfigured() {
  if (!config.vapidPublicKey || !config.vapidPrivateKey) return false
  if (!vapidReady) {
    webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey)
    vapidReady = true
  }
  return true
}

/**
 * Only deliver to the real browser push services. Without this, anyone could
 * register an internal URL as their "endpoint" and make our server send
 * requests to it (server-side request forgery).
 */
const PUSH_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge (Android), Samsung, Opera
  'android.googleapis.com',
  'updates.push.services.mozilla.com', // Firefox
  'web.push.apple.com', // Safari / iOS home-screen apps
  'notify.windows.com', // Edge on Windows (*.notify.windows.com)
]
function allowedEndpoint(endpoint: string) {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  // Local testing only: allow a push service running on this machine.
  if (!config.isProduction && ['localhost', '127.0.0.1'].includes(url.hostname)) return true
  if (url.protocol !== 'https:' || url.port) return false
  return PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h))
}

const B64URL = /^[A-Za-z0-9_-]+$/
function subscriptionFrom(value: unknown) {
  const s = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  const endpoint = typeof s?.endpoint === 'string' ? s.endpoint : ''
  const p256dh = typeof s?.keys?.p256dh === 'string' ? s.keys.p256dh : ''
  const auth = typeof s?.keys?.auth === 'string' ? s.keys.auth : ''
  if (!endpoint || endpoint.length > 2048 || !allowedEndpoint(endpoint))
    throw new HttpError(400, 'This browser’s push service isn’t supported.')
  if (!B64URL.test(p256dh) || p256dh.length > 200 || !B64URL.test(auth) || auth.length > 100)
    throw new HttpError(400, 'Invalid push subscription keys.')
  return { endpoint, p256dh, auth }
}

/* ---------------- Sending ---------------- */

/**
 * Tells every other user (on every device they turned notifications on)
 * that `user` finished all their habits today. Returns how many devices
 * accepted the message, or null when push isn't configured.
 */
export async function broadcastDayComplete(user: User, day: string): Promise<number | null> {
  if (!pushConfigured()) {
    console.warn('[streakly] Push notifications are not configured (VAPID keys missing); skipping broadcast.')
    return null
  }
  const store = getStore()
  const subs = await store.listPushSubscriptionsExcept(user.id)
  const delivered = await deliver(subs, {
    title: 'Streakly',
    body: `🎉 ${user.displayName} finished all their habits today!`,
    tag: `day-done-${user.id}-${day}`,
    url: '/',
  })
  await store.setDailyNoticeRecipients(user.id, day, delivered)
  return delivered
}

/** Sends one notification to every device a user turned notifications on for. */
export async function notifyUser(userId: string, message: PushMessage): Promise<number | null> {
  if (!pushConfigured()) return null
  return deliver(await getStore().listPushSubscriptionsForUser(userId), message)
}

export interface PushMessage {
  title: string
  body: string
  tag?: string
  /** Alert again even when replacing a notification with the same tag (new chat messages). */
  renotify?: boolean
  url?: string
}

/** Encrypts and sends to each subscription; cleans up dead ones. Returns how many were accepted. */
async function deliver(subs: PushSub[], message: PushMessage): Promise<number> {
  const store = getStore()
  const payload = JSON.stringify(message)
  let delivered = 0
  // Send in small batches so a large list doesn't open hundreds of connections at once.
  for (let i = 0; i < subs.length; i += 25) {
    const batch = subs.slice(i, i + 25)
    const results = await Promise.allSettled(batch.map((s) => send(s, payload)))
    await Promise.all(
      results.map((r, j) => {
        const ok = r.status === 'fulfilled'
        const status = ok ? 0 : ((r.reason as { statusCode?: number })?.statusCode ?? 0)
        if (ok) delivered++
        else console.warn(`[streakly] Push to subscription ${batch[j].id} failed (${status || (r.reason as Error)?.message})`)
        // 404/410: the browser unsubscribed or the subscription expired — forget it.
        return store.recordPushResult(batch[j].id, ok, status === 404 || status === 410)
      }),
    )
  }
  return delivered
}

function send(s: PushSub, payload: string) {
  return webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
    TTL: 6 * 60 * 60, // drop it if the phone stays offline for 6 hours — it's "today" news
    urgency: 'normal',
    timeout: 10_000,
  })
}

/* ---------------- Handlers ---------------- */

export async function publicKey(_req: Req, res: Res) {
  sendJson(res, 200, { publicKey: pushConfigured() ? config.vapidPublicKey : null })
}

export async function subscribe(req: Req, res: Res) {
  const user = await requireUser(req)
  if (!pushConfigured()) throw new HttpError(503, 'Notifications aren’t set up on the server yet.')
  const body = await readJson(req)
  const sub = subscriptionFrom(body.subscription)
  await getStore().savePushSubscription(user.id, { ...sub, userAgent: (req.headers['user-agent'] as string) ?? null })
  sendJson(res, 201, { ok: true })
}

export async function unsubscribe(req: Req, res: Res) {
  const user = await requireUser(req)
  const body = await readJson(req)
  if (typeof body.endpoint === 'string' && body.endpoint.length <= 2048) await getStore().deletePushSubscription(user.id, body.endpoint)
  sendJson(res, 200, { ok: true })
}

export async function status(req: Req, res: Res) {
  const user = await requireUser(req)
  const body = await readJson(req)
  const subscribed = typeof body.endpoint === 'string' && body.endpoint.length <= 2048 && (await getStore().hasPushSubscription(user.id, body.endpoint))
  sendJson(res, 200, { subscribed })
}
