/**
 * SQL Server store (db/schema.sql + db/002-accounts-and-push.sql).
 * Every query is parameterised — no user input is ever concatenated into SQL.
 */
import sql from 'mssql'
import type { ChatPartner, ConversationRow, HabitDto, MessageRow, Photo, PushSub, Store, User } from './types.js'

const UNIQUE_VIOLATION = new Set([2627, 2601])
const isUniqueViolation = (e: unknown) => UNIQUE_VIOLATION.has((e as { number?: number })?.number ?? -1)

// One pool per warm serverless instance.
let poolPromise: Promise<sql.ConnectionPool> | null = null
function pool(connectionString: string) {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(connectionString).connect().catch((err) => {
      poolPromise = null // retry on the next request
      throw err
    })
  }
  return poolPromise
}

const day = (d: Date) => d.toISOString().slice(0, 10) // DATE columns come back as UTC midnight
const asDate = (key: string) => new Date(key + 'T00:00:00Z')
const id = (v: string) => v.toLowerCase()

type UserRow = {
  UserId: string; Email: string; DisplayName: string; PasswordHash: string | null
  FailedLoginCount: number; LockedUntil: Date | null; PhotoVersion: string | null
}
const toUser = (r: UserRow): User => ({
  id: id(r.UserId),
  email: r.Email,
  displayName: r.DisplayName,
  passwordHash: r.PasswordHash,
  failedLoginCount: r.FailedLoginCount,
  lockedUntil: r.LockedUntil,
  photoVersion: r.PhotoVersion?.trim() || null,
})
type MsgDb = { MessageId: string | number; SenderId: string; RecipientId: string; Body: string; CreatedAt: Date; ReadAt: Date | null }
const toMsg = (m: MsgDb): MessageRow => ({
  id: Number(m.MessageId), // BIGINT arrives as a string
  senderId: id(m.SenderId),
  recipientId: id(m.RecipientId),
  body: m.Body,
  createdAt: m.CreatedAt,
  readAt: m.ReadAt,
})
const MSG_COLS = 'm.MessageId, m.SenderId, m.RecipientId, m.Body, m.CreatedAt, m.ReadAt'

const USER_COLS = 'u.UserId, u.Email, u.DisplayName, u.PasswordHash, u.FailedLoginCount, u.LockedUntil, u.PhotoVersion'

export function createSqlServerStore(connectionString: string): Store {
  const req = async () => (await pool(connectionString)).request()

  return {
    async createUser({ email, displayName, passwordHash }) {
      try {
        const r = await (await req())
          .input('email', sql.NVarChar(256), email)
          .input('name', sql.NVarChar(100), displayName)
          .input('hash', sql.NVarChar(500), passwordHash)
          .query<UserRow>(`
            INSERT dbo.Users (Email, DisplayName, PasswordHash)
            OUTPUT inserted.UserId, inserted.Email, inserted.DisplayName, inserted.PasswordHash,
                   inserted.FailedLoginCount, inserted.LockedUntil, inserted.PhotoVersion
            VALUES (@email, @name, @hash);`)
        return toUser(r.recordset[0])
      } catch (e) {
        if (isUniqueViolation(e)) return 'email-taken'
        throw e
      }
    },

    async getUserByEmail(email) {
      const r = await (await req())
        .input('email', sql.NVarChar(256), email)
        .query<UserRow>(`SELECT ${USER_COLS} FROM dbo.Users AS u WHERE u.Email = @email AND u.IsActive = 1;`)
      return r.recordset[0] ? toUser(r.recordset[0]) : null
    },

    async getUserById(userId) {
      const r = await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .query<UserRow>(`SELECT ${USER_COLS} FROM dbo.Users AS u WHERE u.UserId = @id AND u.IsActive = 1;`)
      return r.recordset[0] ? toUser(r.recordset[0]) : null
    },

    async recordLoginFailure(userId, lockUntil) {
      await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('lock', sql.DateTime2(0), lockUntil)
        .query(`
          UPDATE dbo.Users
          SET FailedLoginCount = CASE WHEN @lock IS NULL THEN FailedLoginCount + 1 ELSE 0 END,
              LockedUntil      = COALESCE(@lock, LockedUntil)
          WHERE UserId = @id;`)
    },

    async clearLoginFailures(userId) {
      await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .query(`UPDATE dbo.Users SET FailedLoginCount = 0, LockedUntil = NULL, LastLoginAt = SYSUTCDATETIME() WHERE UserId = @id;`)
    },

    async setPassword(userId, passwordHash) {
      await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('hash', sql.NVarChar(500), passwordHash)
        .query(`
          UPDATE dbo.Users
          SET PasswordHash = @hash, FailedLoginCount = 0, LockedUntil = NULL, UpdatedAt = SYSUTCDATETIME()
          WHERE UserId = @id;`)
    },

    async deleteUser(userId) {
      await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .query(`
          SET XACT_ABORT ON;
          BEGIN TRANSACTION;
              -- Messages first: they point at two users, so they can't cascade (see db/003-chat.sql).
              DELETE FROM dbo.Messages WHERE SenderId = @id OR RecipientId = @id;
              -- Cascades to habits, completions, sessions, password resets,
              -- push subscriptions, daily notices and the profile photo.
              DELETE FROM dbo.Users WHERE UserId = @id;
          COMMIT;`)
    },

    async setUserPhoto(userId, photo) {
      await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('type', sql.VarChar(20), photo.contentType)
        .input('data', sql.VarBinary(sql.MAX), photo.data)
        .input('v', sql.VarChar(16), photo.version)
        .query(`
          SET XACT_ABORT ON;
          BEGIN TRANSACTION;
              UPDATE dbo.UserPhotos WITH (UPDLOCK, SERIALIZABLE)
              SET ContentType = @type, ImageData = @data, Version = @v, UpdatedAt = SYSUTCDATETIME()
              WHERE UserId = @id;
              IF @@ROWCOUNT = 0
                  INSERT dbo.UserPhotos (UserId, ContentType, ImageData, Version) VALUES (@id, @type, @data, @v);
              UPDATE dbo.Users SET PhotoVersion = @v, UpdatedAt = SYSUTCDATETIME() WHERE UserId = @id;
          COMMIT;`)
    },

    async deleteUserPhoto(userId) {
      await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .query(`
          SET XACT_ABORT ON;
          BEGIN TRANSACTION;
              DELETE FROM dbo.UserPhotos WHERE UserId = @id;
              UPDATE dbo.Users SET PhotoVersion = NULL, UpdatedAt = SYSUTCDATETIME() WHERE UserId = @id;
          COMMIT;`)
    },

    async getUserPhoto(userId) {
      const r = await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .query<{ ContentType: string; ImageData: Buffer; Version: string }>(
          `SELECT ContentType, ImageData, Version FROM dbo.UserPhotos WHERE UserId = @id;`,
        )
      const p = r.recordset[0]
      return p ? { contentType: p.ContentType as Photo['contentType'], data: p.ImageData, version: p.Version.trim() } : null
    },

    async createSession(tokenHash, userId, expiresAt, userAgent) {
      await (await req())
        .input('t', sql.VarBinary(32), tokenHash)
        .input('id', sql.UniqueIdentifier, userId)
        .input('exp', sql.DateTime2(0), expiresAt)
        .input('ua', sql.NVarChar(300), userAgent?.slice(0, 300) ?? null)
        .query(`
          INSERT dbo.Sessions (TokenHash, UserId, ExpiresAt, UserAgent) VALUES (@t, @id, @exp, @ua);
          DELETE TOP (100) FROM dbo.Sessions WHERE ExpiresAt < SYSUTCDATETIME();   -- tidy up old sessions`)
    },

    async getSessionUser(tokenHash, extendTo) {
      const r = await (await req())
        .input('t', sql.VarBinary(32), tokenHash)
        .input('ext', sql.DateTime2(0), extendTo)
        .query<UserRow>(`
          -- Sliding expiry, written at most once a day per session
          UPDATE dbo.Sessions SET ExpiresAt = @ext
          WHERE TokenHash = @t AND ExpiresAt > SYSUTCDATETIME() AND ExpiresAt < DATEADD(DAY, -1, @ext);

          SELECT ${USER_COLS}
          FROM dbo.Sessions AS s
          JOIN dbo.Users AS u ON u.UserId = s.UserId
          WHERE s.TokenHash = @t AND s.ExpiresAt > SYSUTCDATETIME() AND u.IsActive = 1;`)
      return r.recordset[0] ? toUser(r.recordset[0]) : null
    },

    async deleteSession(tokenHash) {
      await (await req()).input('t', sql.VarBinary(32), tokenHash).query(`DELETE FROM dbo.Sessions WHERE TokenHash = @t;`)
    },

    async deleteUserSessions(userId) {
      await (await req()).input('id', sql.UniqueIdentifier, userId).query(`DELETE FROM dbo.Sessions WHERE UserId = @id;`)
    },

    async createPasswordReset(tokenHash, userId, expiresAt) {
      await (await req())
        .input('t', sql.VarBinary(32), tokenHash)
        .input('id', sql.UniqueIdentifier, userId)
        .input('exp', sql.DateTime2(0), expiresAt)
        .query(`
          -- Only the newest link works
          UPDATE dbo.PasswordResets SET UsedAt = SYSUTCDATETIME() WHERE UserId = @id AND UsedAt IS NULL;
          INSERT dbo.PasswordResets (TokenHash, UserId, ExpiresAt) VALUES (@t, @id, @exp);`)
    },

    async consumePasswordReset(tokenHash) {
      const r = await (await req())
        .input('t', sql.VarBinary(32), tokenHash)
        .query<{ UserId: string }>(`
          UPDATE dbo.PasswordResets
          SET UsedAt = SYSUTCDATETIME()
          OUTPUT inserted.UserId
          WHERE TokenHash = @t AND UsedAt IS NULL AND ExpiresAt > SYSUTCDATETIME();`)
      return r.recordset[0] ? id(r.recordset[0].UserId) : null
    },

    async listHabits(userId, since) {
      const r = await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('since', sql.Date, asDate(since))
        .query(`
          SELECT HabitId, Name, Emoji, Color, CreatedOn
          FROM dbo.Habits
          WHERE UserId = @id AND ArchivedAt IS NULL
          ORDER BY SortOrder, CreatedAt;

          SELECT c.HabitId, c.CompletedOn
          FROM dbo.HabitCompletions AS c
          JOIN dbo.Habits AS h ON h.HabitId = c.HabitId
          WHERE h.UserId = @id AND h.ArchivedAt IS NULL AND c.CompletedOn >= @since
          ORDER BY c.CompletedOn;`)
      const sets = r.recordsets as unknown as [
        { HabitId: string; Name: string; Emoji: string; Color: string; CreatedOn: Date }[],
        { HabitId: string; CompletedOn: Date }[],
      ]
      const byHabit = new Map<string, string[]>()
      for (const c of sets[1]) {
        const k = id(c.HabitId)
        byHabit.set(k, [...(byHabit.get(k) ?? []), day(c.CompletedOn)])
      }
      return sets[0].map(
        (h): HabitDto => ({
          id: id(h.HabitId),
          name: h.Name,
          emoji: h.Emoji,
          color: h.Color.toLowerCase(),
          createdAt: day(h.CreatedOn),
          completions: byHabit.get(id(h.HabitId)) ?? [],
        }),
      )
    },

    async addHabit(userId, h) {
      const r = await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('name', sql.NVarChar(40), h.name)
        .input('emoji', sql.NVarChar(16), h.emoji)
        .input('color', sql.Char(7), h.color)
        .input('created', sql.Date, asDate(h.createdOn))
        .query<{ HabitId: string; Name: string; Emoji: string; Color: string; CreatedOn: Date }>(`
          INSERT dbo.Habits (UserId, Name, Emoji, Color, SortOrder, CreatedOn)
          OUTPUT inserted.HabitId, inserted.Name, inserted.Emoji, inserted.Color, inserted.CreatedOn
          SELECT @id, @name, @emoji, @color, COALESCE(MAX(SortOrder) + 1, 0), @created
          FROM dbo.Habits WITH (UPDLOCK, HOLDLOCK)
          WHERE UserId = @id;`)
      const row = r.recordset[0]
      return { id: id(row.HabitId), name: row.Name, emoji: row.Emoji, color: row.Color.toLowerCase(), createdAt: day(row.CreatedOn), completions: [] }
    },

    async archiveHabit(userId, habitId) {
      const r = await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('h', sql.UniqueIdentifier, habitId)
        .query(`
          UPDATE dbo.Habits SET ArchivedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
          WHERE HabitId = @h AND UserId = @id AND ArchivedAt IS NULL;`)
      return (r.rowsAffected[0] ?? 0) > 0
    },

    async toggleCompletion(userId, habitId, dayKey) {
      const r = await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('h', sql.UniqueIdentifier, habitId)
        .input('d', sql.Date, asDate(dayKey))
        .query<{ Found: boolean; IsDone: boolean; AllDone: boolean }>(`
          SET XACT_ABORT ON;
          DECLARE @found BIT = 0, @isDone BIT = 1, @total INT = 0, @done INT = 0;

          BEGIN TRANSACTION;

          -- Lock the habit row so two taps on the same habit can't race
          IF EXISTS (SELECT 1 FROM dbo.Habits WITH (UPDLOCK, HOLDLOCK)
                     WHERE HabitId = @h AND UserId = @id AND ArchivedAt IS NULL)
          BEGIN
              SET @found = 1;

              DELETE FROM dbo.HabitCompletions WHERE HabitId = @h AND CompletedOn = @d;
              IF @@ROWCOUNT > 0
                  SET @isDone = 0;
              ELSE
                  INSERT dbo.HabitCompletions (HabitId, CompletedOn) VALUES (@h, @d);

              SELECT @total = COUNT(*), @done = COUNT(c.HabitId)
              FROM dbo.Habits AS hb
              LEFT JOIN dbo.HabitCompletions AS c ON c.HabitId = hb.HabitId AND c.CompletedOn = @d
              WHERE hb.UserId = @id AND hb.ArchivedAt IS NULL;
          END

          COMMIT;

          SELECT @found AS Found, @isDone AS IsDone,
                 CAST(CASE WHEN @total > 0 AND @done = @total THEN 1 ELSE 0 END AS BIT) AS AllDone;`)
      const row = r.recordset[0]
      return row?.Found ? { isDone: row.IsDone, allDone: row.AllDone } : null
    },

    async importHabits(userId, habits) {
      const p = await pool(connectionString)
      const tx = new sql.Transaction(p)
      await tx.begin()
      try {
        for (const h of habits) {
          await new sql.Request(tx)
            .input('id', sql.UniqueIdentifier, userId)
            .input('name', sql.NVarChar(40), h.name)
            .input('emoji', sql.NVarChar(16), h.emoji)
            .input('color', sql.Char(7), h.color)
            .input('created', sql.Date, asDate(h.createdOn))
            .input('days', sql.NVarChar(sql.MAX), JSON.stringify([...new Set(h.completions ?? [])]))
            .query(`
              DECLARE @new TABLE (HabitId UNIQUEIDENTIFIER);

              INSERT dbo.Habits (UserId, Name, Emoji, Color, SortOrder, CreatedOn)
              OUTPUT inserted.HabitId INTO @new
              SELECT @id, @name, @emoji, @color, COALESCE(MAX(SortOrder) + 1, 0), @created
              FROM dbo.Habits WITH (UPDLOCK, HOLDLOCK)
              WHERE UserId = @id;

              INSERT dbo.HabitCompletions (HabitId, CompletedOn)
              SELECT n.HabitId, j.d
              FROM @new AS n
              CROSS JOIN OPENJSON(@days) WITH (d DATE '$') AS j;`)
        }
        await tx.commit()
        return habits.length
      } catch (e) {
        await tx.rollback().catch(() => undefined)
        throw e
      }
    },

    async claimDailyNotice(userId, dayKey) {
      try {
        await (await req())
          .input('id', sql.UniqueIdentifier, userId)
          .input('d', sql.Date, asDate(dayKey))
          .query(`INSERT dbo.DailyCompletionNotices (UserId, Day) VALUES (@id, @d);`)
        return true
      } catch (e) {
        if (isUniqueViolation(e)) return false // already sent today
        throw e
      }
    },

    async releaseDailyNotice(userId, dayKey) {
      await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('d', sql.Date, asDate(dayKey))
        .query(`DELETE FROM dbo.DailyCompletionNotices WHERE UserId = @id AND Day = @d;`)
    },

    async setDailyNoticeRecipients(userId, dayKey, recipients) {
      await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('d', sql.Date, asDate(dayKey))
        .input('n', sql.Int, recipients)
        .query(`UPDATE dbo.DailyCompletionNotices SET Recipients = @n WHERE UserId = @id AND Day = @d;`)
    },

    async assignChatCode(userId, code) {
      try {
        const r = await (await req())
          .input('id', sql.UniqueIdentifier, userId)
          .input('code', sql.Char(6), code)
          .query<{ ChatCode: string | null }>(`
            UPDATE dbo.Users SET ChatCode = @code WHERE UserId = @id AND ChatCode IS NULL;
            SELECT ChatCode FROM dbo.Users WHERE UserId = @id;`)
        return r.recordset[0]?.ChatCode ?? null
      } catch (e) {
        if (isUniqueViolation(e)) return null // someone else has this code; caller tries another
        throw e
      }
    },

    async getChatCode(userId) {
      const r = await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .query<{ ChatCode: string | null }>(`SELECT ChatCode FROM dbo.Users WHERE UserId = @id;`)
      return r.recordset[0]?.ChatCode ?? null
    },

    async getUserByChatCode(code) {
      const r = await (await req())
        .input('code', sql.Char(6), code)
        .query<{ UserId: string; ChatCode: string; DisplayName: string; PhotoVersion: string | null }>(
          `SELECT UserId, ChatCode, DisplayName, PhotoVersion FROM dbo.Users WHERE ChatCode = @code AND IsActive = 1;`,
        )
      const u = r.recordset[0]
      return u ? { userId: id(u.UserId), code: u.ChatCode, displayName: u.DisplayName, photoVersion: u.PhotoVersion?.trim() || null } : null
    },

    async addMessage(senderId, recipientId, body) {
      const r = await (await req())
        .input('s', sql.UniqueIdentifier, senderId)
        .input('r', sql.UniqueIdentifier, recipientId)
        .input('body', sql.NVarChar(250), body)
        .query<MsgDb>(`
          INSERT dbo.Messages (SenderId, RecipientId, Body)
          OUTPUT inserted.MessageId, inserted.SenderId, inserted.RecipientId, inserted.Body, inserted.CreatedAt, inserted.ReadAt
          VALUES (@s, @r, @body);`)
      return toMsg(r.recordset[0])
    },

    async listMessages(userId, partnerId, afterId, limit) {
      const r = await (await req())
        .input('me', sql.UniqueIdentifier, userId)
        .input('p', sql.UniqueIdentifier, partnerId)
        .input('after', sql.BigInt, afterId)
        .input('limit', sql.Int, limit)
        .query<MsgDb>(`
          SELECT ${MSG_COLS}
          FROM (
              SELECT TOP (@limit) *
              FROM dbo.Messages
              WHERE ((SenderId = @me AND RecipientId = @p) OR (SenderId = @p AND RecipientId = @me))
                AND MessageId > @after
              ORDER BY MessageId DESC
          ) AS m
          ORDER BY m.MessageId;`)
      return r.recordset.map(toMsg)
    },

    async markConversationRead(userId, partnerId) {
      await (await req())
        .input('me', sql.UniqueIdentifier, userId)
        .input('p', sql.UniqueIdentifier, partnerId)
        .query(`UPDATE dbo.Messages SET ReadAt = SYSUTCDATETIME() WHERE RecipientId = @me AND SenderId = @p AND ReadAt IS NULL;`)
    },

    async listConversations(userId, limit) {
      const r = await (await req())
        .input('me', sql.UniqueIdentifier, userId)
        .input('limit', sql.Int, limit)
        .query<{ PartnerId: string; ChatCode: string; DisplayName: string; PhotoVersion: string | null; Body: string; CreatedAt: Date; FromMe: boolean; Unread: number }>(`
          WITH Mine AS (
              SELECT MessageId, SenderId, Body, CreatedAt,
                     CASE WHEN SenderId = @me THEN RecipientId ELSE SenderId END AS PartnerId
              FROM dbo.Messages
              WHERE SenderId = @me OR RecipientId = @me
          ),
          Latest AS (
              SELECT *, ROW_NUMBER() OVER (PARTITION BY PartnerId ORDER BY MessageId DESC) AS rn
              FROM Mine
          )
          SELECT TOP (@limit)
                 l.PartnerId, u.ChatCode, u.DisplayName, u.PhotoVersion, l.Body, l.CreatedAt,
                 CAST(CASE WHEN l.SenderId = @me THEN 1 ELSE 0 END AS BIT) AS FromMe,
                 (SELECT COUNT(*) FROM dbo.Messages AS x
                  WHERE x.RecipientId = @me AND x.SenderId = l.PartnerId AND x.ReadAt IS NULL) AS Unread
          FROM Latest AS l
          JOIN dbo.Users AS u ON u.UserId = l.PartnerId
          WHERE l.rn = 1
          ORDER BY l.MessageId DESC;`)
      return r.recordset.map(
        (c): ConversationRow => ({
          partner: { userId: id(c.PartnerId), code: c.ChatCode, displayName: c.DisplayName, photoVersion: c.PhotoVersion?.trim() || null },
          lastBody: c.Body,
          lastAt: c.CreatedAt,
          lastFromMe: c.FromMe,
          unread: c.Unread,
        }),
      )
    },

    async unreadSummary(userId) {
      const r = await (await req())
        .input('me', sql.UniqueIdentifier, userId)
        .query(`
          SELECT COUNT(*) AS Unread FROM dbo.Messages WHERE RecipientId = @me AND ReadAt IS NULL;

          SELECT TOP (1) m.MessageId, m.Body, u.UserId, u.ChatCode, u.DisplayName, u.PhotoVersion
          FROM dbo.Messages AS m
          JOIN dbo.Users AS u ON u.UserId = m.SenderId
          WHERE m.RecipientId = @me AND m.ReadAt IS NULL
          ORDER BY m.MessageId DESC;`)
      const sets = r.recordsets as unknown as [
        { Unread: number }[],
        { MessageId: string | number; Body: string; UserId: string; ChatCode: string; DisplayName: string; PhotoVersion: string | null }[],
      ]
      const l = sets[1][0]
      const partner: ChatPartner | null = l
        ? { userId: id(l.UserId), code: l.ChatCode, displayName: l.DisplayName, photoVersion: l.PhotoVersion?.trim() || null }
        : null
      return { count: sets[0][0]?.Unread ?? 0, latest: l && partner ? { partner, body: l.Body, id: Number(l.MessageId) } : null }
    },

    async countMessagesSentSince(userId, since) {
      const r = await (await req())
        .input('me', sql.UniqueIdentifier, userId)
        .input('since', sql.DateTime2(3), since)
        .query<{ N: number }>(`SELECT COUNT(*) AS N FROM dbo.Messages WHERE SenderId = @me AND CreatedAt > @since;`)
      return r.recordset[0]?.N ?? 0
    },

    async listPushSubscriptionsForUser(userId) {
      const r = await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .query<{ SubscriptionId: number; UserId: string; Endpoint: string; P256dh: string; Auth: string }>(`
          SELECT SubscriptionId, UserId, Endpoint, P256dh, Auth FROM dbo.PushSubscriptions WHERE UserId = @id;`)
      return r.recordset.map((s): PushSub => ({ id: s.SubscriptionId, userId: id(s.UserId), endpoint: s.Endpoint, p256dh: s.P256dh, auth: s.Auth }))
    },

    async savePushSubscription(userId, s) {
      const run = async () =>
        (await req())
          .input('id', sql.UniqueIdentifier, userId)
          .input('e', sql.NVarChar(2048), s.endpoint)
          .input('p', sql.VarChar(200), s.p256dh)
          .input('a', sql.VarChar(100), s.auth)
          .input('ua', sql.NVarChar(300), s.userAgent?.slice(0, 300) ?? null)
          .query(`
            UPDATE dbo.PushSubscriptions
            SET UserId = @id, P256dh = @p, Auth = @a, UserAgent = @ua, FailureCount = 0
            WHERE EndpointHash = CAST(HASHBYTES('SHA2_256', @e) AS BINARY(32));

            IF @@ROWCOUNT = 0
                INSERT dbo.PushSubscriptions (UserId, Endpoint, P256dh, Auth, UserAgent)
                VALUES (@id, @e, @p, @a, @ua);`)
      try {
        await run()
      } catch (e) {
        if (!isUniqueViolation(e)) throw e
        await run() // lost a race with a parallel insert; the row exists now, so this updates it
      }
    },

    async deletePushSubscription(userId, endpoint) {
      await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('e', sql.NVarChar(2048), endpoint)
        .query(`DELETE FROM dbo.PushSubscriptions WHERE EndpointHash = CAST(HASHBYTES('SHA2_256', @e) AS BINARY(32)) AND UserId = @id;`)
    },

    async hasPushSubscription(userId, endpoint) {
      const r = await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .input('e', sql.NVarChar(2048), endpoint)
        .query(`SELECT 1 AS X FROM dbo.PushSubscriptions WHERE EndpointHash = CAST(HASHBYTES('SHA2_256', @e) AS BINARY(32)) AND UserId = @id;`)
      return r.recordset.length > 0
    },

    async listPushSubscriptionsExcept(userId) {
      const r = await (await req())
        .input('id', sql.UniqueIdentifier, userId)
        .query<{ SubscriptionId: number; UserId: string; Endpoint: string; P256dh: string; Auth: string }>(`
          SELECT s.SubscriptionId, s.UserId, s.Endpoint, s.P256dh, s.Auth
          FROM dbo.PushSubscriptions AS s
          JOIN dbo.Users AS u ON u.UserId = s.UserId AND u.IsActive = 1
          WHERE s.UserId <> @id;`)
      return r.recordset.map((s): PushSub => ({ id: s.SubscriptionId, userId: id(s.UserId), endpoint: s.Endpoint, p256dh: s.P256dh, auth: s.Auth }))
    },

    async recordPushResult(subId, ok, gone) {
      await (await req())
        .input('sid', sql.Int, subId)
        .input('ok', sql.Bit, ok)
        .input('gone', sql.Bit, gone)
        .query(`
          IF @gone = 1
              DELETE FROM dbo.PushSubscriptions WHERE SubscriptionId = @sid;
          ELSE
          BEGIN
              UPDATE dbo.PushSubscriptions
              SET FailureCount  = CASE WHEN @ok = 1 THEN 0 ELSE FailureCount + 1 END,
                  LastSuccessAt = CASE WHEN @ok = 1 THEN SYSUTCDATETIME() ELSE LastSuccessAt END
              WHERE SubscriptionId = @sid;
              -- Give up on a browser after 10 failures in a row
              DELETE FROM dbo.PushSubscriptions WHERE SubscriptionId = @sid AND FailureCount >= 10;
          END`)
    },
  }
}
