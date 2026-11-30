import { requireUser } from './auth.js'
import { HttpError, dayKey, readJson, sendJson, str, utcDay, type Req, type Res } from './http.js'
import { broadcastDayComplete } from './push.js'
import { getStore } from './store/index.js'
import type { NewHabit } from './store/types.js'

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COLOR_RE = /^#[0-9a-f]{6}$/i
const MAX_HABITS_IMPORT = 100
const MAX_DAYS_PER_HABIT = 2000

export const habitId = (v: string | undefined) => {
  if (!v || !GUID_RE.test(v)) throw new HttpError(404, 'Habit not found.')
  return v
}
const emoji = (v: unknown) => str(v, 'Emoji', { max: 16 })
const color = (v: unknown) => {
  if (typeof v !== 'string' || !COLOR_RE.test(v)) throw new HttpError(400, 'Color must look like #f26b35.')
  return v.toLowerCase()
}

/**
 * The phone decides what "today" is (it knows its own time zone). We accept
 * it only within a day of UTC, which covers every time zone on Earth.
 */
const clientToday = (v: unknown) => {
  const d = dayKey(v, 'today')
  if (d < utcDay(-1) || d > utcDay(1)) throw new HttpError(400, 'Your device’s date looks wrong.')
  return d
}

/** Validates habits sent from a device's local storage when creating an account. */
export function importableHabits(value: unknown): NewHabit[] {
  if (!Array.isArray(value)) throw new HttpError(400, 'habits must be a list.')
  if (value.length > MAX_HABITS_IMPORT) throw new HttpError(400, `You can bring at most ${MAX_HABITS_IMPORT} habits.`)
  return value.map((h: Record<string, unknown>) => {
    const completions = Array.isArray(h?.completions) ? h.completions.slice(-MAX_DAYS_PER_HABIT).map((d) => dayKey(d, 'completion')) : []
    return {
      name: str(h?.name, 'Habit name', { max: 40 }),
      emoji: emoji(h?.emoji),
      color: color(h?.color),
      createdOn: h?.createdAt ? dayKey(h.createdAt, 'createdAt') : utcDay(),
      completions: completions.filter((d) => d <= utcDay(1)),
    }
  })
}

/* ---------------- Handlers ---------------- */

export async function list(req: Req, res: Res) {
  const user = await requireUser(req)
  sendJson(res, 200, { habits: await getStore().listHabits(user.id, utcDay(-400)) })
}

export async function create(req: Req, res: Res) {
  const user = await requireUser(req)
  const body = await readJson(req)
  const habit = await getStore().addHabit(user.id, {
    name: str(body.name, 'Habit name', { max: 40 }),
    emoji: emoji(body.emoji),
    color: color(body.color),
    createdOn: clientToday(body.today),
  })
  sendJson(res, 201, { habit })
}

export async function remove(req: Req, res: Res, params: Record<string, string>) {
  const user = await requireUser(req)
  const ok = await getStore().archiveHabit(user.id, habitId(params.id))
  if (!ok) throw new HttpError(404, 'Habit not found.')
  sendJson(res, 200, { ok: true })
}

export async function toggle(req: Req, res: Res, params: Record<string, string>) {
  const user = await requireUser(req)
  const body = await readJson(req)
  const today = clientToday(body.today)
  const day = dayKey(body.day)
  if (day > today) throw new HttpError(400, 'You can’t complete a habit on a future day.')
  if (day < utcDay(-8)) throw new HttpError(400, 'You can only change the last week.')

  const result = await getStore().toggleCompletion(user.id, habitId(params.id), day)
  if (!result) throw new HttpError(404, 'Habit not found.')

  // Finishing today's list tells everyone else — once per user per day, counting
  // only a day someone actually heard about. If nobody received it (no one had
  // notifications on yet), the claim is released so a later finish tries again.
  let notified: number | null = null
  if (result.isDone && result.allDone && day === today && (await getStore().claimDailyNotice(user.id, today))) {
    try {
      notified = await broadcastDayComplete(user, today)
    } finally {
      if (!notified) await getStore().releaseDailyNotice(user.id, today)
    }
  }
  sendJson(res, 200, { ...result, notified })
}
