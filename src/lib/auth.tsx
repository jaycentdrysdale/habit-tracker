import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from './api'
import type { Habit } from '../types'
import { blobToBase64 } from './photo'
import { rememberPush } from './push'

export interface User {
  id: string
  email: string
  displayName: string
  /** Changes whenever the profile photo does; null when there's no photo. */
  photoVersion: string | null
}

interface AuthValue {
  user: User | null
  /** 'loading' only until we know whether there's a session. */
  status: 'loading' | 'ready'
  signUp(input: { email: string; password: string; displayName: string; habits?: Habit[] }): Promise<{ imported: number }>
  signIn(email: string, password: string): Promise<void>
  signOut(): Promise<void>
  forgotPassword(email: string): Promise<{ devResetLink?: string }>
  resetPassword(token: string, password: string): Promise<void>
  /** Permanently deletes the account (needs the password again). */
  deleteAccount(password: string): Promise<void>
  /** Uploads an already cropped/resized photo (see lib/photo.ts). */
  setPhoto(photo: Blob): Promise<void>
  removePhoto(): Promise<void>
}

const CACHE_KEY = 'streakly:user'
const AuthContext = createContext<AuthValue | null>(null)

function readCachedUser(): User | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? (JSON.parse(raw) as User) : null
  } catch {
    return null
  }
}
function cacheUser(user: User | null) {
  try {
    if (user) localStorage.setItem(CACHE_KEY, JSON.stringify(user))
    else localStorage.removeItem(CACHE_KEY)
  } catch {
    /* storage unavailable */
  }
}

/** Runs before sign-out so this device stops getting other people's notifications. */
let beforeSignOut: (() => Promise<void>) | null = null
export const onBeforeSignOut = (fn: () => Promise<void>) => (beforeSignOut = fn)

export function AuthProvider({ children }: { children: ReactNode }) {
  // Start from the cached user so the app opens instantly (and offline).
  const [user, setUserState] = useState<User | null>(readCachedUser)
  const [status, setStatus] = useState<'loading' | 'ready'>(readCachedUser() ? 'ready' : 'loading')

  const setUser = useCallback((u: User | null) => {
    cacheUser(u)
    setUserState(u)
  }, [])

  useEffect(() => {
    api<{ user: User | null }>('auth/me')
      .then(({ user }) => setUser(user))
      .catch(() => {
        /* offline: keep the cached user */
      })
      .finally(() => setStatus('ready'))
  }, [setUser])

  const value = useMemo<AuthValue>(
    () => ({
      user,
      status,
      async signUp({ email, password, displayName, habits }) {
        const r = await api<{ user: User; imported: number }>('auth/signup', {
          body: { email, password, displayName, habits },
        })
        setUser(r.user)
        return { imported: r.imported }
      },
      async signIn(email, password) {
        const r = await api<{ user: User }>('auth/login', { body: { email, password } })
        setUser(r.user)
      },
      async signOut() {
        await beforeSignOut?.().catch(() => undefined)
        await api('auth/logout', { body: {} }).catch(() => undefined)
        try {
          if (user) localStorage.removeItem(`streakly:habits:user:${user.id}`)
        } catch {
          /* ignore */
        }
        setUser(null)
      },
      async deleteAccount(password) {
        // Check the password first so a typo doesn't switch notifications off.
        await api('auth/delete', { body: { password } })
        await beforeSignOut?.().catch(() => undefined) // the server already removed the subscription; this tidies the browser
        if (user) rememberPush(user.id, false)
        try {
          if (user) localStorage.removeItem(`streakly:habits:user:${user.id}`)
        } catch {
          /* ignore */
        }
        setUser(null)
      },
      async setPhoto(photo) {
        const r = await api<{ user: User }>('photos/me', { body: { image: await blobToBase64(photo) } })
        setUser(r.user)
      },
      async removePhoto() {
        const r = await api<{ user: User }>('photos/me', { method: 'DELETE' })
        setUser(r.user)
      },
      forgotPassword: (email) => api<{ devResetLink?: string }>('auth/forgot', { body: { email } }),
      async resetPassword(token, password) {
        const r = await api<{ user: User }>('auth/reset', { body: { token, password } })
        setUser(r.user)
      },
    }),
    [user, status, setUser],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
