import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import type { User } from './auth'

export const MAX_MESSAGE = 250
const ALPHABET = 'ABCDEFGHJKLMNOPQRSTUVWXYZ23456789'

/** Keeps only valid chat-code characters, upper-cased, max 6. */
export const cleanCode = (s: string) =>
  [...s.toUpperCase()].filter((c) => ALPHABET.includes(c)).join('').slice(0, 6)
/** "ABC234" → "ABC 234" for reading aloud / at a glance. */
export const prettyCode = (c: string) => (c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c)

export interface ChatMessage {
  id: number
  fromMe: boolean
  body: string
  at: string
  read: boolean
  /** Local only: still sending */
  pending?: boolean
}
export interface Partner {
  code: string
  displayName: string
  photoVersion: string | null
}
export interface Conversation extends Partner {
  lastBody: string
  lastAt: string
  lastFromMe: boolean
  unread: number
}
export interface Unread {
  count: number
  latest: (Partner & { body: string; id: number }) | null
}

export const chatApi = {
  myCode: () => api<{ code: string }>('chat/me'),
  conversations: () => api<{ conversations: Conversation[] }>('chat/conversations'),
  thread: (code: string, after = 0) =>
    api<{ partner: Partner; messages: ChatMessage[] }>(`chat/messages?with=${encodeURIComponent(code)}&after=${after}`),
  send: (to: string, body: string) => api<{ message: ChatMessage }>('chat/messages', { body: { to, body } }),
  unread: () => api<Unread>('chat/unread'),
}

/** Polls while the app is visible. `fn` runs immediately, then every `ms`, and on returning to the app. */
export function usePolling(fn: () => void, ms: number, enabled = true) {
  const saved = useRef(fn)
  saved.current = fn
  useEffect(() => {
    if (!enabled) return
    const tick = () => document.visibilityState === 'visible' && saved.current()
    tick()
    const t = window.setInterval(tick, ms)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [ms, enabled])
}

/** Unread count for the Chat tab badge, plus the newest unread message (for a toast). */
export function useUnread(user: User | null) {
  const [unread, setUnread] = useState<Unread & { loaded: boolean }>({ count: 0, latest: null, loaded: false })
  const refresh = useCallback(() => {
    if (!user) return
    chatApi.unread().then((u) => setUnread({ ...u, loaded: true })).catch(() => undefined)
  }, [user])
  useEffect(() => {
    setUnread({ count: 0, latest: null, loaded: false })
  }, [user?.id])
  usePolling(refresh, 20_000, !!user)
  return { ...unread, refresh }
}

export function timeLabel(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  const yesterday = new Date(now.getTime() - 86_400_000).toDateString() === d.toDateString()
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (sameDay) return time
  if (yesterday) return `Yesterday ${time}`
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ` ${time}`
}
