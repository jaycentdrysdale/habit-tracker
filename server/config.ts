/**
 * Server configuration, read from environment variables.
 *
 * Locally these come from `.env.local` (see `.env.example`); on Vercel from
 * Project → Settings → Environment Variables.
 */
const env = (name: string) => process.env[name]?.trim() || undefined

export const config = {
  /** SQL Server connection string. When missing in local development, a JSON file store is used instead. */
  sqlConnectionString: env('SQL_CONNECTION_STRING'),

  /** Web Push (VAPID) keys — generate with `npm run vapid`. */
  vapidPublicKey: env('VAPID_PUBLIC_KEY'),
  vapidPrivateKey: env('VAPID_PRIVATE_KEY'),
  /** Contact for push services, e.g. "mailto:you@example.com". */
  vapidSubject: env('VAPID_SUBJECT') ?? 'mailto:admin@example.com',

  /** Optional: send password-reset emails through Resend (resend.com). */
  resendApiKey: env('RESEND_API_KEY'),
  emailFrom: env('EMAIL_FROM') ?? 'Streakly <onboarding@resend.dev>',

  /** Public URL of the app, used in password-reset links. Falls back to the request's own origin. */
  appUrl: env('APP_URL'),

  /**
   * True when deployed. `npm run dev` / `npm run preview` set STREAKLY_LOCAL so
   * they can use the local file database and a local test push service.
   */
  isProduction: !!process.env.VERCEL || (process.env.NODE_ENV === 'production' && !process.env.STREAKLY_LOCAL),
}

export const SESSION_DAYS = 60
export const RESET_MINUTES = 60
export const MAX_FAILED_LOGINS = 10
export const LOCK_MINUTES = 15
