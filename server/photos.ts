import { createHash } from 'node:crypto'
import { requireUser } from './auth.js'
import { chatCode } from './chat.js'
import { HttpError, readJson, sendImage, sendJson, type Req, type Res } from './http.js'
import { getStore } from './store/index.js'
import { toPublic, type Photo } from './store/types.js'

/**
 * Profile photos. The browser crops and shrinks the picture to a 256×256
 * square before uploading (usually 10–30 KB), so the server only has to check
 * what it receives and store it.
 */
export const MAX_PHOTO_BYTES = 100 * 1024

/** Works out the type from the file's first bytes; the browser's claim isn't trusted. */
function imageType(b: Buffer): Photo['contentType'] | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

function decodePhoto(value: unknown): Photo {
  if (typeof value !== 'string' || !value) throw new HttpError(400, 'Choose a photo to upload.')
  // Accept a bare base64 string or a data: URL.
  const base64 = value.replace(/^data:image\/[a-z]+;base64,/, '')
  if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) throw new HttpError(400, 'That photo couldn’t be read.')
  if (base64.length > Math.ceil((MAX_PHOTO_BYTES * 4) / 3) + 4) throw new HttpError(413, 'That photo is too large.')
  const data = Buffer.from(base64, 'base64')
  const contentType = imageType(data)
  if (!contentType) throw new HttpError(400, 'Photos must be JPEG or WebP images.')
  const version = createHash('sha256').update(data).digest('base64url').slice(0, 12)
  return { contentType, data, version }
}

/* ---------------- Handlers ---------------- */

/** POST /api/photos/me  { image: base64 } */
export async function upload(req: Req, res: Res) {
  const user = await requireUser(req)
  const body = await readJson(req, 200 * 1024)
  const photo = decodePhoto(body.image)
  await getStore().setUserPhoto(user.id, photo)
  sendJson(res, 200, { user: toPublic({ ...user, photoVersion: photo.version }) })
}

/** DELETE /api/photos/me */
export async function remove(req: Req, res: Res) {
  const user = await requireUser(req)
  await getStore().deleteUserPhoto(user.id)
  sendJson(res, 200, { user: toPublic({ ...user, photoVersion: null }) })
}

/**
 * GET /api/photos/me?v=…  or  /api/photos/ABC234?v=…
 * Signed-in people only, looked up by chat code: anyone who can message you
 * can see your photo, nobody else.
 */
export async function get(req: Req, res: Res, params: Record<string, string>) {
  const user = await requireUser(req)
  const store = getStore()
  let ownerId = user.id
  if (params.who !== 'me') {
    const partner = await store.getUserByChatCode(chatCode(params.who))
    if (!partner) throw new HttpError(404, 'No photo.')
    ownerId = partner.userId
  }
  const photo = await store.getUserPhoto(ownerId)
  if (!photo) throw new HttpError(404, 'No photo.')
  const v = new URL(req.url ?? '/', 'http://x').searchParams.get('v')
  sendImage(req, res, photo, v === photo.version)
}
