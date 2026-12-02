import type { IncomingMessage, ServerResponse } from 'node:http'

/** On Vercel `req.body` is already parsed; in local dev we read the stream ourselves. */
export type Req = IncomingMessage & { body?: unknown; query?: Record<string, string | string[]> }
export type Res = ServerResponse

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export function sendJson(res: Res, status: number, data: unknown, headers: Record<string, string | string[]> = {}) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v)
  res.end(JSON.stringify(data))
}

const MAX_BODY = 64 * 1024

export async function readJson<T = Record<string, unknown>>(req: Req, maxBytes = MAX_BODY): Promise<T> {
  if (req.body !== undefined && req.body !== null && req.body !== '') {
    if (typeof req.body === 'string') return parse<T>(req.body)
    if (Buffer.isBuffer(req.body)) return parse<T>(req.body.toString('utf8'))
    return req.body as T
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > maxBytes) throw new HttpError(413, 'Request is too large.')
    chunks.push(chunk as Buffer)
  }
  return parse<T>(Buffer.concat(chunks).toString('utf8') || '{}')
}

function parse<T>(text: string): T {
  try {
    const value = JSON.parse(text)
    if (!value || typeof value !== 'object') throw new Error()
    return value as T
  } catch {
    throw new HttpError(400, 'Invalid JSON body.')
  }
}

export function getCookie(req: Req, name: string): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return undefined
}

export function isSecureRequest(req: Req) {
  const proto = req.headers['x-forwarded-proto']
  if (typeof proto === 'string') return proto.split(',')[0].trim() === 'https'
  return !!(req.socket as { encrypted?: boolean }).encrypted
}

export function requestOrigin(req: Req) {
  const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host ?? 'localhost'
  return `${isSecureRequest(req) ? 'https' : 'http'}://${host.split(',')[0].trim()}`
}

/**
 * Basic CSRF protection: state-changing requests must come from our own
 * origin (browsers always send Origin on cross-site POSTs). Combined with
 * SameSite=Lax cookies and JSON-only bodies.
 */
export function assertSameOrigin(req: Req) {
  if (req.method === 'GET' || req.method === 'HEAD') return
  const origin = req.headers.origin
  if (!origin) return // same-origin fetches from older browsers, curl, tests
  const host = ((req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host ?? '').split(',')[0].trim()
  let originHost = ''
  try {
    originHost = new URL(origin).host
  } catch {
    /* fall through */
  }
  if (!host || originHost !== host) throw new HttpError(403, 'Cross-site request blocked.')
}

/**
 * Sends an image the server has already checked. It can't run as a page
 * (sandboxed, no scripts) and browsers mustn't guess a different type.
 */
export function sendImage(req: Req, res: Res, image: { contentType: string; data: Buffer; version: string }, versioned: boolean) {
  const etag = `"${image.version}"`
  res.setHeader('ETag', etag)
  // The URL carries the version, so a versioned request never changes: keep it a year (private: it needs sign-in).
  res.setHeader('Cache-Control', versioned ? 'private, max-age=31536000, immutable' : 'private, no-cache')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304
    return res.end()
  }
  res.statusCode = 200
  res.setHeader('Content-Type', image.contentType)
  res.setHeader('Content-Length', String(image.data.length))
  res.end(image.data)
}

/** Strings ------------------------------------------------------------------ */

export function str(value: unknown, field: string, { min = 1, max = 200 } = {}): string {
  if (typeof value !== 'string') throw new HttpError(400, `${field} is required.`)
  const v = value.trim()
  if (v.length < min) throw new HttpError(400, min <= 1 ? `${field} is required.` : `${field} must be at least ${min} characters.`)
  if (v.length > max) throw new HttpError(400, `${field} must be at most ${max} characters.`)
  return v
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
export function dayKey(value: unknown, field = 'day'): string {
  if (typeof value !== 'string' || !DAY_RE.test(value) || Number.isNaN(Date.parse(value + 'T00:00:00Z')))
    throw new HttpError(400, `${field} must be a date like 2026-11-24.`)
  return value
}

/** Today's date in UTC, offset by `days`, as YYYY-MM-DD. */
export function utcDay(days = 0) {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
