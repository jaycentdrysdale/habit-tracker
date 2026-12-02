import { randomInt } from 'node:crypto'
import { requireUser } from './auth.js'
import { HttpError, readJson, sendJson, type Req, type Res } from './http.js'
import { notifyUser } from './push.js'
import { getStore } from './store/index.js'
import type { ChatPartner, MessageRow } from './store/types.js'

/** Upper-case letters except I, and digits 2–9: 33 characters, 6 long ≈ 1.3 billion codes. */
export const CHAT_ALPHABET = 'ABCDEFGHJKLMNOPQRSTUVWXYZ23456789'
const CODE_RE = /^[ABCDEFGHJKLMNOPQRSTUVWXYZ23456789]{6}$/
export const MAX_MESSAGE = 250
const MAX_PER_MINUTE = 20
const PAGE = 100

export function newChatCode() {
  let code = ''
  for (let i = 0; i < 6; i++) code += CHAT_ALPHABET[randomInt(CHAT_ALPHABET.length)] // crypto-strength randomness
  return code
}

/** Returns the user's chat code, creating one the first time. */
export async function ensureChatCode(userId: string): Promise<string> {
  const store = getStore()
  const existing = await store.getChatCode(userId)
  if (existing) return existing
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = await store.assignChatCode(userId, newChatCode())
    if (code) return code // null means that code was taken by someone else — try again
  }
  throw new Error('Could not assign a unique chat code.')
}

/** Accepts "abc 234", "ABC-234"… and returns "ABC234", or throws. */
export function chatCode(value: unknown): string {
  const code = typeof value === 'string' ? value.toUpperCase().replace(/[\s-]/g, '') : ''
  if (!CODE_RE.test(code)) throw new HttpError(400, 'Chat codes are 6 characters: letters (no I) and numbers 2–9.')
  return code
}

function messageBody(value: unknown): string {
  if (typeof value !== 'string') throw new HttpError(400, 'Type a message.')
  // Drop invisible control characters (keep line breaks), trim the ends.
  const body = value.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim()
  if (!body) throw new HttpError(400, 'Type a message.')
  if (body.length > MAX_MESSAGE) throw new HttpError(400, `Messages can be at most ${MAX_MESSAGE} characters.`)
  return body
}

async function partnerByCode(meId: string, value: unknown): Promise<ChatPartner> {
  const code = chatCode(value)
  const partner = await getStore().getUserByChatCode(code)
  if (!partner) throw new HttpError(404, `No one has the code ${code}. Check it and try again.`)
  if (partner.userId === meId) throw new HttpError(400, 'That’s your own code. Enter someone else’s.')
  return partner
}

// What the browser sees: never internal ids or emails, only name + public code.
const publicPartner = (p: ChatPartner) => ({ code: p.code, displayName: p.displayName, photoVersion: p.photoVersion })
const publicMessage = (m: MessageRow, meId: string) => ({
  id: m.id,
  fromMe: m.senderId === meId,
  body: m.body,
  at: m.createdAt.toISOString(),
  read: !!m.readAt,
})
const preview = (s: string, n = 120) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

/* ---------------- Handlers ---------------- */

export async function me(req: Req, res: Res) {
  const user = await requireUser(req)
  sendJson(res, 200, { code: await ensureChatCode(user.id) })
}

export async function conversations(req: Req, res: Res) {
  const user = await requireUser(req)
  const rows = await getStore().listConversations(user.id, 50)
  sendJson(res, 200, {
    conversations: rows.map((c) => ({
      ...publicPartner(c.partner),
      lastBody: c.lastBody,
      lastAt: c.lastAt.toISOString(),
      lastFromMe: c.lastFromMe,
      unread: c.unread,
    })),
  })
}

export async function thread(req: Req, res: Res) {
  const user = await requireUser(req)
  const url = new URL(req.url ?? '/', 'http://x')
  const partner = await partnerByCode(user.id, url.searchParams.get('with'))
  const after = Math.max(0, Number.parseInt(url.searchParams.get('after') ?? '0', 10) || 0)
  const store = getStore()
  const messages = await store.listMessages(user.id, partner.userId, after, PAGE)
  // Opening the conversation reads it.
  if (messages.some((m) => m.recipientId === user.id && !m.readAt)) await store.markConversationRead(user.id, partner.userId)
  sendJson(res, 200, { partner: publicPartner(partner), messages: messages.map((m) => publicMessage(m, user.id)) })
}

export async function send(req: Req, res: Res) {
  const user = await requireUser(req)
  const body = await readJson(req)
  const partner = await partnerByCode(user.id, body.to)
  const text = messageBody(body.body)
  const store = getStore()

  if ((await store.countMessagesSentSince(user.id, new Date(Date.now() - 60_000))) >= MAX_PER_MINUTE)
    throw new HttpError(429, 'You’re sending messages very fast. Wait a minute and try again.')

  const message = await store.addMessage(user.id, partner.userId, text)

  // Tell the recipient on every device they turned notifications on for.
  const senderCode = await ensureChatCode(user.id)
  await notifyUser(partner.userId, {
    title: `💬 ${user.displayName}`,
    body: preview(text),
    tag: `chat-${senderCode}`,
    renotify: true,
    url: `/?chat=${senderCode}`,
  }).catch((e) => console.warn('[streakly] Message notification failed:', e))

  sendJson(res, 201, { message: publicMessage(message, user.id) })
}

export async function unread(req: Req, res: Res) {
  const user = await requireUser(req)
  const s = await getStore().unreadSummary(user.id)
  sendJson(res, 200, {
    count: s.count,
    latest: s.latest ? { ...publicPartner(s.latest.partner), body: preview(s.latest.body, 80), id: s.latest.id } : null,
  })
}
