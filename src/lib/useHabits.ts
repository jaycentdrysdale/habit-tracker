import { useCallback, useEffect, useRef, useState } from 'react'
import type { Habit } from '../types'
import type { User } from './auth'
import { api, ApiError } from './api'
import { addDays, toKey, todayKey } from './dates'

const LOCAL_KEY = 'streakly:habits:v1'
const userKey = (id: string) => `streakly:habits:user:${id}`

export const PALETTE = ['#f26b35', '#eaa400', '#2fae73', '#2b9be0', '#8a63f0', '#ec5486']

function seed(): Habit[] {
  // Example habits with some history. Only used when opening the app with ?demo
  // (handy for previewing the full UI); real first runs start empty.
  const t = new Date()
  const days = (offsets: number[]) => offsets.map((o) => toKey(addDays(t, -o)))
  const created = toKey(addDays(t, -14))
  return [
    { id: crypto.randomUUID(), name: 'Drink water', emoji: 'droplet', color: PALETTE[3], createdAt: created, completions: days([1, 2, 3, 4, 5, 6, 8]) },
    { id: crypto.randomUUID(), name: 'Read 20 pages', emoji: 'book', color: PALETTE[4], createdAt: created, completions: days([0, 1, 2, 4, 5]) },
    { id: crypto.randomUUID(), name: 'Morning walk', emoji: 'person-walking', color: PALETTE[2], createdAt: created, completions: days([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) },
  ]
}

function read(key: string): Habit[] | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as Habit[]) : null
  } catch {
    return null
  }
}
function write(key: string, habits: Habit[]) {
  try {
    localStorage.setItem(key, JSON.stringify(habits))
  } catch {
    /* storage unavailable — app still works in memory */
  }
}

/** Habits kept on this device while signed out (offered for import on sign-up). */
export const readLocalHabits = () => read(LOCAL_KEY) ?? []
export const clearLocalHabits = () => write(LOCAL_KEY, [])

export interface ToggleOutcome {
  isDone: boolean
  allDone: boolean
  /** How many other people's devices were told you finished the day (null if no broadcast). */
  notified: number | null
}

const flip = (h: Habit, day: string, done?: boolean): Habit => {
  const has = h.completions.includes(day)
  const want = done ?? !has
  if (want === has) return h
  return { ...h, completions: want ? [...h.completions, day] : h.completions.filter((d) => d !== day) }
}

/**
 * Signed out: habits live in this browser (as before).
 * Signed in: habits live on the server. We show the cached copy instantly,
 * refresh from the server, and apply taps optimistically — rolling back if
 * the server says no.
 */
export function useHabits(user: User | null) {
  const key = user ? userKey(user.id) : LOCAL_KEY
  const [state, setState] = useState(() => ({ key, habits: read(key) ?? (user ? [] : new URLSearchParams(location.search).has('demo') ? seed() : []) }))
  const [synced, setSynced] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Switching account (sign in/out): load that account's habits.
  if (state.key !== key) {
    setState({ key, habits: read(key) ?? [] })
    setSynced(false)
  }
  const habits = state.habits
  const setHabits = useCallback(
    (fn: (hs: Habit[]) => Habit[]) => setState((s) => ({ ...s, habits: fn(s.habits) })),
    [],
  )

  useEffect(() => write(state.key, state.habits), [state])

  // In-flight saves. Requests for the same habit run one after another so rapid taps land in order.
  const pending = useRef(0)
  const chains = useRef(new Map<string, Promise<unknown>>())

  // Server sync when signed in: on load and whenever the app comes back to the foreground.
  const userId = user?.id
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const refresh = () =>
      api<{ habits: Habit[] }>('habits')
        .then((r) => {
          // Don't overwrite taps that are still being saved.
          if (!cancelled && pending.current === 0) setState({ key: userKey(userId), habits: r.habits })
        })
        .catch((e: ApiError) => {
          if (!cancelled && e.status !== 0) setError(e.message)
        })
        .finally(() => !cancelled && setSynced(true))
    refresh()
    const onVisible = () => document.visibilityState === 'visible' && refresh()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId])

  const queue = <T,>(habitId: string, fn: () => Promise<T>): Promise<T> => {
    pending.current++
    const prev = chains.current.get(habitId) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(fn)
    chains.current.set(habitId, next)
    return next.finally(() => {
      pending.current--
      if (chains.current.get(habitId) === next) chains.current.delete(habitId)
    })
  }

  const addHabit = (name: string, emoji: string, color?: string) => {
    const habit: Habit = {
      id: user ? `tmp-${crypto.randomUUID()}` : crypto.randomUUID(),
      name: name.trim(),
      emoji,
      color: color ?? PALETTE[habits.length % PALETTE.length],
      createdAt: todayKey(),
      completions: [],
    }
    setHabits((hs) => [...hs, habit])
    if (!user) return

    pending.current++
    api<{ habit: Habit }>('habits', { body: { name: habit.name, emoji, color: habit.color, today: todayKey() } })
      .then((r) => setHabits((hs) => hs.map((h) => (h.id === habit.id ? { ...r.habit, completions: h.completions } : h))))
      .catch((e: ApiError) => {
        setHabits((hs) => hs.filter((h) => h.id !== habit.id))
        setError(`Couldn’t add “${habit.name}”. ${e.message}`)
      })
      .finally(() => pending.current--)
  }

  const toggle = async (id: string, day: string = todayKey()): Promise<ToggleOutcome | null> => {
    const before = habits.find((h) => h.id === id)
    if (!before) return null
    if (id.startsWith('tmp-')) return null // still being created on the server
    setHabits((hs) => hs.map((h) => (h.id === id ? flip(h, day) : h)))
    if (!user) return null

    const wantDone = !before.completions.includes(day)
    try {
      const r = await queue(id, () =>
        api<ToggleOutcome>(`habits/${id}/toggle`, { body: { day, today: todayKey() } }),
      )
      if (chains.current.size === 0) setHabits((hs) => hs.map((h) => (h.id === id ? flip(h, day, r.isDone) : h)))
      return r
    } catch (e) {
      setHabits((hs) => hs.map((h) => (h.id === id ? flip(h, day, !wantDone) : h)))
      setError(`Couldn’t save that. ${(e as ApiError).message}`)
      return null
    }
  }

  const removeHabit = (id: string) => {
    const index = habits.findIndex((h) => h.id === id)
    const removed = habits[index]
    if (!removed) return
    setHabits((hs) => hs.filter((h) => h.id !== id))
    if (!user || id.startsWith('tmp-')) return

    queue(id, () => api(`habits/${id}`, { method: 'DELETE' })).catch((e: ApiError) => {
      setHabits((hs) => [...hs.slice(0, index), removed, ...hs.slice(index)])
      setError(`Couldn’t delete “${removed.name}”. ${e.message}`)
    })
  }

  return {
    habits,
    /** True while a signed-in user's habits are loading for the first time on this device. */
    loading: !!user && !synced && read(key) === null,
    error,
    clearError: () => setError(null),
    addHabit,
    toggle,
    removeHabit,
  }
}
