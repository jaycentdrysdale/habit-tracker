/**
 * Development-only store: keeps everything in a JSON file (.data/dev-db.json)
 * so the whole app — sign-in, sync and push — runs locally without SQL Server.
 * Never used on Vercel (see store/index.ts).
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { ChatPartner, ConversationRow, HabitDto, MessageRow, Photo, PushSub, Store, User } from './types.js'

interface Db {
  users: (Omit<User, 'lockedUntil' | 'photoVersion'> & { lockedUntil: string | null; chatCode?: string | null; photoVersion?: string | null })[]
  sessions: { tokenHash: string; userId: string; expiresAt: string }[]
  resets: { tokenHash: string; userId: string; expiresAt: string; usedAt: string | null }[]
  habits: { id: string; userId: string; name: string; emoji: string; color: string; createdOn: string; sortOrder: number; archivedAt: string | null }[]
  completions: { habitId: string; day: string }[]
  notices: { userId: string; day: string; recipients: number }[]
  push: { id: number; userId: string; endpoint: string; p256dh: string; auth: string; failureCount: number }[]
  nextPushId: number
  messages: { id: number; senderId: string; recipientId: string; body: string; createdAt: string; readAt: string | null }[]
  nextMessageId: number
  photos: { userId: string; contentType: Photo['contentType']; data: string; version: string }[]
}

const empty = (): Db => ({ users: [], sessions: [], resets: [], habits: [], completions: [], notices: [], push: [], nextPushId: 1, messages: [], nextMessageId: 1, photos: [] })

export function createFileStore(path = process.env.DEV_DB_PATH ?? resolve(process.cwd(), '.data/dev-db.json')): Store {
  const load = (): Db => (existsSync(path) ? { ...empty(), ...JSON.parse(readFileSync(path, 'utf8')) } : empty())
  const save = (db: Db) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path + '.tmp', JSON.stringify(db, null, 1))
    renameSync(path + '.tmp', path)
  }
  // Serialize every operation so concurrent requests can't interleave writes.
  let queue: Promise<unknown> = Promise.resolve()
  const tx = <T>(fn: (db: Db) => T): Promise<T> => {
    const run = queue.then(() => {
      const db = load()
      const result = fn(db)
      save(db)
      return result
    })
    queue = run.catch(() => undefined)
    return run
  }
  const hex = (b: Buffer) => b.toString('hex')
  const toUser = ({ chatCode: _code, ...u }: Db['users'][number]): User => ({
    ...u,
    lockedUntil: u.lockedUntil ? new Date(u.lockedUntil) : null,
    photoVersion: u.photoVersion ?? null,
  })
  const partner = (u: Db['users'][number]): ChatPartner => ({ userId: u.id, code: u.chatCode ?? '', displayName: u.displayName, photoVersion: u.photoVersion ?? null })
  const msg = (m: Db['messages'][number]): MessageRow => ({ ...m, createdAt: new Date(m.createdAt), readAt: m.readAt ? new Date(m.readAt) : null })
  const between = (a: string, b: string) => (m: Db['messages'][number]) =>
    (m.senderId === a && m.recipientId === b) || (m.senderId === b && m.recipientId === a)
  const habitDto = (db: Db, h: Db['habits'][number], since = '0000-00-00'): HabitDto => ({
    id: h.id,
    name: h.name,
    emoji: h.emoji,
    color: h.color,
    createdAt: h.createdOn,
    completions: db.completions.filter((c) => c.habitId === h.id && c.day >= since).map((c) => c.day).sort(),
  })

  return {
    createUser: (u) =>
      tx((db) => {
        if (db.users.some((x) => x.email === u.email)) return 'email-taken' as const
        const user = { id: randomUUID(), ...u, failedLoginCount: 0, lockedUntil: null }
        db.users.push(user)
        return toUser(user)
      }),
    getUserByEmail: (email) => tx((db) => { const u = db.users.find((x) => x.email === email); return u ? toUser(u) : null }),
    getUserById: (id) => tx((db) => { const u = db.users.find((x) => x.id === id); return u ? toUser(u) : null }),
    recordLoginFailure: (userId, lockUntil) =>
      tx((db) => {
        const u = db.users.find((x) => x.id === userId)
        if (!u) return
        u.failedLoginCount = lockUntil ? 0 : u.failedLoginCount + 1
        if (lockUntil) u.lockedUntil = lockUntil.toISOString()
      }),
    clearLoginFailures: (userId) =>
      tx((db) => { const u = db.users.find((x) => x.id === userId); if (u) { u.failedLoginCount = 0; u.lockedUntil = null } }),
    setPassword: (userId, passwordHash) =>
      tx((db) => { const u = db.users.find((x) => x.id === userId); if (u) { u.passwordHash = passwordHash; u.failedLoginCount = 0; u.lockedUntil = null } }),

    deleteUser: (userId) =>
      tx((db) => {
        const habitIds = new Set(db.habits.filter((h) => h.userId === userId).map((h) => h.id))
        db.users = db.users.filter((u) => u.id !== userId)
        db.habits = db.habits.filter((h) => h.userId !== userId)
        db.completions = db.completions.filter((c) => !habitIds.has(c.habitId))
        db.sessions = db.sessions.filter((s) => s.userId !== userId)
        db.resets = db.resets.filter((r) => r.userId !== userId)
        db.push = db.push.filter((p) => p.userId !== userId)
        db.notices = db.notices.filter((n) => n.userId !== userId)
        db.messages = db.messages.filter((m) => m.senderId !== userId && m.recipientId !== userId)
        db.photos = db.photos.filter((p) => p.userId !== userId)
      }),

    setUserPhoto: (userId, photo) =>
      tx((db) => {
        const u = db.users.find((x) => x.id === userId)
        if (!u) return
        db.photos = db.photos.filter((p) => p.userId !== userId)
        db.photos.push({ userId, contentType: photo.contentType, data: photo.data.toString('base64'), version: photo.version })
        u.photoVersion = photo.version
      }),
    deleteUserPhoto: (userId) =>
      tx((db) => {
        db.photos = db.photos.filter((p) => p.userId !== userId)
        const u = db.users.find((x) => x.id === userId)
        if (u) u.photoVersion = null
      }),
    getUserPhoto: (userId) =>
      tx((db) => {
        const p = db.photos.find((x) => x.userId === userId)
        return p ? { contentType: p.contentType, data: Buffer.from(p.data, 'base64'), version: p.version } : null
      }),

    createSession: (tokenHash, userId, expiresAt) =>
      tx((db) => { db.sessions.push({ tokenHash: hex(tokenHash), userId, expiresAt: expiresAt.toISOString() }) }),
    getSessionUser: (tokenHash, extendTo) =>
      tx((db) => {
        const s = db.sessions.find((x) => x.tokenHash === hex(tokenHash))
        if (!s || new Date(s.expiresAt) <= new Date()) return null
        if (new Date(s.expiresAt) < extendTo) s.expiresAt = extendTo.toISOString()
        const u = db.users.find((x) => x.id === s.userId)
        return u ? toUser(u) : null
      }),
    deleteSession: (tokenHash) => tx((db) => { db.sessions = db.sessions.filter((x) => x.tokenHash !== hex(tokenHash)) }),
    deleteUserSessions: (userId) => tx((db) => { db.sessions = db.sessions.filter((x) => x.userId !== userId) }),

    createPasswordReset: (tokenHash, userId, expiresAt) =>
      tx((db) => { db.resets.push({ tokenHash: hex(tokenHash), userId, expiresAt: expiresAt.toISOString(), usedAt: null }) }),
    consumePasswordReset: (tokenHash) =>
      tx((db) => {
        const r = db.resets.find((x) => x.tokenHash === hex(tokenHash))
        if (!r || r.usedAt || new Date(r.expiresAt) <= new Date()) return null
        r.usedAt = new Date().toISOString()
        return r.userId
      }),

    listHabits: (userId, since) =>
      tx((db) =>
        db.habits
          .filter((h) => h.userId === userId && !h.archivedAt)
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((h) => habitDto(db, h, since)),
      ),
    addHabit: (userId, h) =>
      tx((db) => {
        const mine = db.habits.filter((x) => x.userId === userId)
        const row = { id: randomUUID(), userId, name: h.name, emoji: h.emoji, color: h.color, createdOn: h.createdOn,
          sortOrder: mine.length ? Math.max(...mine.map((x) => x.sortOrder)) + 1 : 0, archivedAt: null }
        db.habits.push(row)
        for (const day of new Set(h.completions ?? [])) db.completions.push({ habitId: row.id, day })
        return habitDto(db, row)
      }),
    archiveHabit: (userId, habitId) =>
      tx((db) => {
        const h = db.habits.find((x) => x.id === habitId && x.userId === userId && !x.archivedAt)
        if (!h) return false
        h.archivedAt = new Date().toISOString()
        return true
      }),
    toggleCompletion: (userId, habitId, day) =>
      tx((db) => {
        const h = db.habits.find((x) => x.id === habitId && x.userId === userId && !x.archivedAt)
        if (!h) return null
        const i = db.completions.findIndex((c) => c.habitId === habitId && c.day === day)
        if (i > -1) db.completions.splice(i, 1)
        else db.completions.push({ habitId, day })
        const active = db.habits.filter((x) => x.userId === userId && !x.archivedAt)
        const allDone = active.length > 0 && active.every((a) => db.completions.some((c) => c.habitId === a.id && c.day === day))
        return { isDone: i === -1, allDone }
      }),
    importHabits: (userId, habits) =>
      tx((db) => {
        const mine = db.habits.filter((x) => x.userId === userId)
        let order = mine.length ? Math.max(...mine.map((x) => x.sortOrder)) + 1 : 0
        for (const h of habits) {
          const id = randomUUID()
          db.habits.push({ id, userId, name: h.name, emoji: h.emoji, color: h.color, createdOn: h.createdOn, sortOrder: order++, archivedAt: null })
          for (const day of new Set(h.completions ?? [])) db.completions.push({ habitId: id, day })
        }
        return habits.length
      }),

    claimDailyNotice: (userId, day) =>
      tx((db) => {
        if (db.notices.some((n) => n.userId === userId && n.day === day)) return false
        db.notices.push({ userId, day, recipients: 0 })
        return true
      }),
    releaseDailyNotice: (userId, day) =>
      tx((db) => { db.notices = db.notices.filter((n) => !(n.userId === userId && n.day === day)) }),
    setDailyNoticeRecipients: (userId, day, recipients) =>
      tx((db) => { const n = db.notices.find((x) => x.userId === userId && x.day === day); if (n) n.recipients = recipients }),

    assignChatCode: (userId, code) =>
      tx((db) => {
        const u = db.users.find((x) => x.id === userId)
        if (!u) return null
        if (u.chatCode) return u.chatCode
        if (db.users.some((x) => x.chatCode === code)) return null
        u.chatCode = code
        return code
      }),
    getChatCode: (userId) => tx((db) => db.users.find((x) => x.id === userId)?.chatCode ?? null),
    getUserByChatCode: (code) =>
      tx((db) => { const u = db.users.find((x) => x.chatCode === code); return u ? partner(u) : null }),
    addMessage: (senderId, recipientId, body) =>
      tx((db) => {
        const m = { id: db.nextMessageId++, senderId, recipientId, body, createdAt: new Date().toISOString(), readAt: null }
        db.messages.push(m)
        return msg(m)
      }),
    listMessages: (userId, partnerId, afterId, limit) =>
      tx((db) => db.messages.filter(between(userId, partnerId)).filter((m) => m.id > afterId).slice(-limit).map(msg)),
    markConversationRead: (userId, partnerId) =>
      tx((db) => {
        const now = new Date().toISOString()
        for (const m of db.messages) if (m.recipientId === userId && m.senderId === partnerId && !m.readAt) m.readAt = now
      }),
    listConversations: (userId, limit) =>
      tx((db) => {
        const latest = new Map<string, Db['messages'][number]>()
        for (const m of db.messages) {
          if (m.senderId !== userId && m.recipientId !== userId) continue
          latest.set(m.senderId === userId ? m.recipientId : m.senderId, m) // messages are stored in id order
        }
        return [...latest.entries()]
          .sort((a, b) => b[1].id - a[1].id)
          .slice(0, limit)
          .flatMap(([pid, m]): ConversationRow[] => {
            const u = db.users.find((x) => x.id === pid)
            if (!u) return []
            return [{
              partner: partner(u),
              lastBody: m.body,
              lastAt: new Date(m.createdAt),
              lastFromMe: m.senderId === userId,
              unread: db.messages.filter((x) => x.recipientId === userId && x.senderId === pid && !x.readAt).length,
            }]
          })
      }),
    unreadSummary: (userId) =>
      tx((db) => {
        const unread = db.messages.filter((m) => m.recipientId === userId && !m.readAt)
        const last = unread[unread.length - 1]
        const u = last && db.users.find((x) => x.id === last.senderId)
        return { count: unread.length, latest: last && u ? { partner: partner(u), body: last.body, id: last.id } : null }
      }),
    countMessagesSentSince: (userId, since) =>
      tx((db) => db.messages.filter((m) => m.senderId === userId && new Date(m.createdAt) > since).length),
    listPushSubscriptionsForUser: (userId) =>
      tx((db) => db.push.filter((p) => p.userId === userId).map(({ id, userId, endpoint, p256dh, auth }): PushSub => ({ id, userId, endpoint, p256dh, auth }))),

    savePushSubscription: (userId, s) =>
      tx((db) => {
        const existing = db.push.find((p) => p.endpoint === s.endpoint)
        if (existing) Object.assign(existing, { userId, p256dh: s.p256dh, auth: s.auth, failureCount: 0 })
        else db.push.push({ id: db.nextPushId++, userId, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, failureCount: 0 })
      }),
    deletePushSubscription: (userId, endpoint) =>
      tx((db) => { db.push = db.push.filter((p) => !(p.endpoint === endpoint && p.userId === userId)) }),
    hasPushSubscription: (userId, endpoint) => tx((db) => db.push.some((p) => p.endpoint === endpoint && p.userId === userId)),
    listPushSubscriptionsExcept: (userId) =>
      tx((db) => db.push.filter((p) => p.userId !== userId).map(({ id, userId, endpoint, p256dh, auth }): PushSub => ({ id, userId, endpoint, p256dh, auth }))),
    recordPushResult: (id, ok, gone) =>
      tx((db) => {
        if (gone) { db.push = db.push.filter((p) => p.id !== id); return }
        const p = db.push.find((x) => x.id === id)
        if (p) p.failureCount = ok ? 0 : p.failureCount + 1
      }),
  }
}
