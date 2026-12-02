/** Shapes shared by every store implementation. Dates are 'YYYY-MM-DD' strings. */

export interface User {
  id: string
  email: string
  displayName: string
  passwordHash: string | null
  failedLoginCount: number
  lockedUntil: Date | null
  /** Changes whenever the profile photo does (null: no photo). Used in the photo's URL so browsers can cache it. */
  photoVersion: string | null
}

export interface PublicUser {
  id: string
  email: string
  displayName: string
  photoVersion: string | null
}

export interface Photo {
  contentType: 'image/jpeg' | 'image/webp'
  data: Buffer
  version: string
}

export interface HabitDto {
  id: string
  name: string
  emoji: string
  color: string
  createdAt: string
  completions: string[]
}

export interface NewHabit {
  name: string
  emoji: string
  color: string
  createdOn: string
  completions?: string[] // only used when importing
}

export interface PushSub {
  id: number | string
  userId: string
  endpoint: string
  p256dh: string
  auth: string
}

/** Another user as seen in chat: only their name and public chat code, never id or email. */
export interface ChatPartner {
  userId: string // internal; stripped before sending to the browser
  code: string
  displayName: string
  photoVersion: string | null
}

export interface MessageRow {
  id: number
  senderId: string
  recipientId: string
  body: string
  createdAt: Date
  readAt: Date | null
}

export interface ConversationRow {
  partner: ChatPartner
  lastBody: string
  lastAt: Date
  lastFromMe: boolean
  unread: number
}

export interface ToggleResult {
  isDone: boolean
  /** Every active habit is done for that day (and there is at least one). */
  allDone: boolean
}

export interface Store {
  // Users
  createUser(u: { email: string; displayName: string; passwordHash: string }): Promise<User | 'email-taken'>
  getUserByEmail(email: string): Promise<User | null>
  getUserById(id: string): Promise<User | null>
  recordLoginFailure(userId: string, lockUntil: Date | null): Promise<void>
  clearLoginFailures(userId: string): Promise<void>
  setPassword(userId: string, passwordHash: string): Promise<void>
  /** Deletes the user and everything they own: habits, completions, sessions, resets, push subscriptions, notices and messages. */
  deleteUser(userId: string): Promise<void>

  // Profile photos
  setUserPhoto(userId: string, photo: Photo): Promise<void>
  deleteUserPhoto(userId: string): Promise<void>
  getUserPhoto(userId: string): Promise<Photo | null>

  // Sessions (token hashes only)
  createSession(tokenHash: Buffer, userId: string, expiresAt: Date, userAgent: string | null): Promise<void>
  /** Returns the user for a valid, unexpired session; extends it when `extendTo` is given and it expires sooner. */
  getSessionUser(tokenHash: Buffer, extendTo: Date): Promise<User | null>
  deleteSession(tokenHash: Buffer): Promise<void>
  deleteUserSessions(userId: string): Promise<void>

  // Password resets
  createPasswordReset(tokenHash: Buffer, userId: string, expiresAt: Date): Promise<void>
  /** Marks the reset used and returns its user, or null if unknown/expired/used. Atomic. */
  consumePasswordReset(tokenHash: Buffer): Promise<string | null>

  // Habits
  listHabits(userId: string, sinceDay: string): Promise<HabitDto[]>
  addHabit(userId: string, h: NewHabit): Promise<HabitDto>
  archiveHabit(userId: string, habitId: string): Promise<boolean>
  /** Ticks or unticks a day. Null when the habit isn't the user's. */
  toggleCompletion(userId: string, habitId: string, day: string): Promise<ToggleResult | null>
  importHabits(userId: string, habits: NewHabit[]): Promise<number>

  // Daily "finished" broadcast — true only the first time per user per day
  claimDailyNotice(userId: string, day: string): Promise<boolean>
  setDailyNoticeRecipients(userId: string, day: string, recipients: number): Promise<void>
  /** Forget today's claim (when nobody received it), so a later finish can try again. */
  releaseDailyNotice(userId: string, day: string): Promise<void>

  // Chat
  /** Sets a code if the user has none (null if `code` is already taken — try another). Returns the user's code. */
  assignChatCode(userId: string, code: string): Promise<string | null>
  getChatCode(userId: string): Promise<string | null>
  getUserByChatCode(code: string): Promise<ChatPartner | null>
  addMessage(senderId: string, recipientId: string, body: string): Promise<MessageRow>
  /** Messages between two users, oldest first: the newest `limit`, or only those after `afterId`. */
  listMessages(userId: string, partnerId: string, afterId: number, limit: number): Promise<MessageRow[]>
  markConversationRead(userId: string, partnerId: string): Promise<void>
  listConversations(userId: string, limit: number): Promise<ConversationRow[]>
  unreadSummary(userId: string): Promise<{ count: number; latest: { partner: ChatPartner; body: string; id: number } | null }>
  countMessagesSentSince(userId: string, since: Date): Promise<number>

  // Push subscriptions
  listPushSubscriptionsForUser(userId: string): Promise<PushSub[]>
  savePushSubscription(userId: string, s: { endpoint: string; p256dh: string; auth: string; userAgent: string | null }): Promise<void>
  deletePushSubscription(userId: string, endpoint: string): Promise<void>
  hasPushSubscription(userId: string, endpoint: string): Promise<boolean>
  listPushSubscriptionsExcept(userId: string): Promise<PushSub[]>
  recordPushResult(id: PushSub['id'], ok: boolean, gone: boolean): Promise<void>
}

export const toPublic = (u: User): PublicUser => ({ id: u.id, email: u.email, displayName: u.displayName, photoVersion: u.photoVersion })
