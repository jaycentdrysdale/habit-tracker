import { cleanCode } from './chat'

/* ---------------- Links ---------------- */

/**
 * The public address that share links and QR codes point to — always the live
 * Vercel site, even when the app is running on your computer. To change it, set
 * VITE_PUBLIC_URL (in .env.local, or in Vercel's environment variables) and rebuild.
 */
export const PUBLIC_URL = ((import.meta.env.VITE_PUBLIC_URL as string | undefined)?.trim() || 'https://habit-tracker-drab-six-27.vercel.app').replace(/\/+$/, '')

/** The address people should open. */
export const appUrl = () => `${PUBLIC_URL}/`

/** A personal invite: opens a chat with `code` once the friend is signed in. */
export const inviteUrl = (code: string) => `${PUBLIC_URL}/?chat=${encodeURIComponent(code)}`

/* ---------------- An invite waiting for sign-up ---------------- */

const KEY = 'streakly:invite'
const KEEP_DAYS = 7

/**
 * Someone opened an invite link before having an account. Remember it (for a
 * week) so it survives signing up, a reload or closing the tab, and the chat
 * opens once they're signed in.
 */
export function rememberInvite(code: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ code: cleanCode(code), until: Date.now() + KEEP_DAYS * 864e5 }))
  } catch {
    /* storage unavailable: it still works for this visit */
  }
}

export function pendingInvite(): string | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const { code, until } = JSON.parse(raw) as { code?: string; until?: number }
    if (!code || code.length !== 6 || !until || until < Date.now()) {
      localStorage.removeItem(KEY)
      return null
    }
    return code
  } catch {
    return null
  }
}

export function clearInvite() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}
