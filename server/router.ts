import * as auth from './auth.js'
import * as chat from './chat.js'
import * as habits from './habits.js'
import { HttpError, assertSameOrigin, sendJson, type Req, type Res } from './http.js'
import * as photos from './photos.js'
import * as push from './push.js'

type Handler = (req: Req, res: Res, params: Record<string, string>) => Promise<void>

// "METHOD path" — `:name` segments become params.
const routes: [string, string, Handler][] = [
  ['GET', 'auth/me', auth.me],
  ['POST', 'auth/signup', auth.signup],
  ['POST', 'auth/login', auth.login],
  ['POST', 'auth/logout', auth.logout],
  ['POST', 'auth/forgot', auth.forgotPassword],
  ['POST', 'auth/reset', auth.resetPassword],
  ['POST', 'auth/delete', auth.deleteAccount],

  ['POST', 'photos/me', photos.upload],
  ['DELETE', 'photos/me', photos.remove],
  ['GET', 'photos/:who', photos.get],

  ['GET', 'habits', habits.list],
  ['POST', 'habits', habits.create],
  ['DELETE', 'habits/:id', habits.remove],
  ['POST', 'habits/:id/toggle', habits.toggle],

  ['GET', 'chat/me', chat.me],
  ['GET', 'chat/conversations', chat.conversations],
  ['GET', 'chat/messages', chat.thread],
  ['POST', 'chat/messages', chat.send],
  ['GET', 'chat/unread', chat.unread],

  ['GET', 'push/key', push.publicKey],
  ['POST', 'push/subscribe', push.subscribe],
  ['POST', 'push/unsubscribe', push.unsubscribe],
  ['POST', 'push/status', push.status],
]

function match(pattern: string, path: string) {
  const a = pattern.split('/')
  const b = path.split('/')
  if (a.length !== b.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i])
    else if (a[i] !== b[i]) return null
  }
  return params
}

/** Path after /api/ — from the rewrite's ?path= on Vercel, or the URL locally. */
function apiPath(req: Req) {
  const url = new URL(req.url ?? '/', 'http://x')
  const fromQuery = url.searchParams.get('path')
  const raw = fromQuery ?? url.pathname.replace(/^\/api\/?/, '')
  return raw.replace(/^\/+|\/+$/g, '')
}

export async function handle(req: Req, res: Res) {
  try {
    assertSameOrigin(req)
    const path = apiPath(req)
    let pathMatched = false
    for (const [method, pattern, handler] of routes) {
      const params = match(pattern, path)
      if (!params) continue
      pathMatched = true
      if (method === req.method) return await handler(req, res, params)
    }
    throw new HttpError(pathMatched ? 405 : 404, pathMatched ? 'Method not allowed.' : 'Not found.')
  } catch (err) {
    if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message })
    const code = (err as { code?: string })?.code
    if (code && ['ESOCKET', 'ETIMEOUT', 'ELOGIN', 'ECONNCLOSED', 'EINSTLOOKUP'].includes(code)) {
      console.error('[streakly] Database unavailable:', (err as Error).message)
      return sendJson(res, 503, { error: 'Can’t reach the database right now. Please try again.' })
    }
    console.error('[streakly] Unexpected error:', err)
    sendJson(res, 500, { error: 'Something went wrong. Please try again.' })
  }
}
