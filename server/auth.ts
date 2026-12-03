import { config, LOCK_MINUTES, MAX_FAILED_LOGINS, RESET_MINUTES, SESSION_DAYS } from './config.js'
import { sendPasswordResetEmail } from './email.js'
import { HttpError, getCookie, isSecureRequest, readJson, requestOrigin, sendJson, str, type Req, type Res } from './http.js'
import { importableHabits } from './habits.js'
import { ensureChatCode } from './chat.js'
import { hashPassword, hashToken, newToken, verifyPassword } from './password.js'
import { getStore } from './store/index.js'
import { toPublic, type User } from './store/types.js'

const COOKIE = 'streakly_session'
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const days = (n: number) => new Date(Date.now() + n * 86_400_000)
const minutes = (n: number) => new Date(Date.now() + n * 60_000)

function sessionCookie(req: Req, token: string | null) {
  const parts = [
    `${COOKIE}=${token ?? ''}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${token ? SESSION_DAYS * 86_400 : 0}`,
  ]
  if (isSecureRequest(req)) parts.push('Secure')
  return parts.join('; ')
}

async function startSession(req: Req, res: Res, user: User, status = 200, extra: Record<string, unknown> = {}) {
  const token = newToken()
  await getStore().createSession(hashToken(token), user.id, days(SESSION_DAYS), (req.headers['user-agent'] as string) ?? null)
  sendJson(res, status, { user: toPublic(user), ...extra }, { 'Set-Cookie': sessionCookie(req, token) })
}

export async function currentUser(req: Req): Promise<User | null> {
  const token = getCookie(req, COOKIE)
  if (!token || token.length > 100) return null
  return getStore().getSessionUser(hashToken(token), days(SESSION_DAYS))
}

export async function requireUser(req: Req): Promise<User> {
  const user = await currentUser(req)
  if (!user) throw new HttpError(401, 'Please sign in.')
  return user
}

function email(value: unknown) {
  const e = str(value, 'Email', { max: 256 }).toLowerCase()
  if (!EMAIL_RE.test(e)) throw new HttpError(400, 'Enter a valid email address.')
  return e
}
const password = (value: unknown) => {
  if (typeof value !== 'string') throw new HttpError(400, 'Password is required.')
  if (value.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.')
  if (value.length > 200) throw new HttpError(400, 'Password must be at most 200 characters.')
  return value
}

/* ---------------- Handlers ---------------- */

export async function signup(req: Req, res: Res) {
  const body = await readJson(req)
  const e = email(body.email)
  const pw = password(body.password)
  const displayName = str(body.displayName, 'Name', { max: 40 })
  const habits = body.habits === undefined ? [] : importableHabits(body.habits)

  const user = await getStore().createUser({ email: e, displayName, passwordHash: await hashPassword(pw) })
  if (user === 'email-taken') throw new HttpError(409, 'An account with that email already exists. Try signing in.')
  await ensureChatCode(user.id) // every account gets a shareable chat code
  // Bring the habits this device was tracking before the account existed.
  const imported = habits.length ? await getStore().importHabits(user.id, habits) : 0
  await startSession(req, res, user, 201, { imported })
}

export async function login(req: Req, res: Res) {
  const body = await readJson(req)
  const e = email(body.email)
  const pw = typeof body.password === 'string' ? body.password : ''
  const store = getStore()
  const user = await store.getUserByEmail(e)

  if (user?.lockedUntil && user.lockedUntil > new Date()) {
    const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000)
    throw new HttpError(429, `Too many attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}, or reset your password.`)
  }
  const ok = await verifyPassword(pw, user?.passwordHash)
  if (!user || !ok) {
    if (user) {
      const lock = user.failedLoginCount + 1 >= MAX_FAILED_LOGINS ? minutes(LOCK_MINUTES) : null
      await store.recordLoginFailure(user.id, lock)
    }
    throw new HttpError(401, 'That email and password don’t match.')
  }
  await store.clearLoginFailures(user.id)
  await startSession(req, res, user)
}

export async function logout(req: Req, res: Res) {
  const token = getCookie(req, COOKIE)
  if (token) await getStore().deleteSession(hashToken(token))
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, null) })
}

export async function me(req: Req, res: Res) {
  const user = await currentUser(req)
  sendJson(res, 200, { user: user ? toPublic(user) : null })
}

/** Permanently deletes the signed-in account. Requires the password again. */
export async function deleteAccount(req: Req, res: Res) {
  const user = await requireUser(req)
  const body = await readJson(req)
  const store = getStore()
  if (user.lockedUntil && user.lockedUntil > new Date())
    throw new HttpError(429, 'Too many wrong passwords. Try again in a few minutes.')
  if (!(await verifyPassword(typeof body.password === 'string' ? body.password : '', user.passwordHash))) {
    const lock = user.failedLoginCount + 1 >= MAX_FAILED_LOGINS ? minutes(LOCK_MINUTES) : null
    await store.recordLoginFailure(user.id, lock)
    throw new HttpError(401, 'That password isn’t right.')
  }
  await store.deleteUser(user.id)
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, null) })
}

export async function forgotPassword(req: Req, res: Res) {
  const body = await readJson(req)
  const e = email(body.email)
  // Say so plainly when this site can't send email at all, instead of claiming a link is
  // on its way. Checked before looking up the account, so it reveals nothing about who has one.
  if (config.isProduction && !config.resendApiKey) {
    console.error('[streakly] Password reset requested but email is not configured (set RESEND_API_KEY in Vercel).')
    throw new HttpError(503, 'Password reset emails aren’t set up on this site yet, so no link can be sent. Please contact the app’s owner.')
  }
  const user = await getStore().getUserByEmail(e)
  let devResetLink: string | undefined

  if (user) {
    const token = newToken()
    await getStore().createPasswordReset(hashToken(token), user.id, minutes(RESET_MINUTES))
    const link = `${config.appUrl ?? requestOrigin(req)}/?reset=${token}`
    const sent = await sendPasswordResetEmail(user.email, user.displayName, link)
    if (!sent) {
      // Production: Resend refused or failed (its reason is logged in email.ts). The reply stays the
      // same as for an unknown address, so it can't be used to find out who has an account.
      if (config.isProduction) console.error(`[streakly] Password reset email to user ${user.id} was not sent; see the Resend error above.`)
      else {
        console.info(`[streakly] Password reset link for ${user.email}: ${link}`)
        devResetLink = link // development only, so you can test without an email service
      }
    }
  }
  // Same answer whether or not the account exists, so emails can't be probed.
  sendJson(res, 200, { ok: true, ...(devResetLink ? { devResetLink } : {}) })
}

export async function resetPassword(req: Req, res: Res) {
  const body = await readJson(req)
  const token = str(body.token, 'Reset link', { max: 100 })
  const pw = password(body.password)
  const store = getStore()
  const userId = await store.consumePasswordReset(hashToken(token))
  if (!userId) throw new HttpError(400, 'This reset link has expired or was already used. Request a new one.')
  await store.setPassword(userId, await hashPassword(pw))
  await store.deleteUserSessions(userId) // sign out everywhere else
  const user = await store.getUserById(userId)
  if (!user) throw new HttpError(400, 'Account not found.')
  await startSession(req, res, user)
}
