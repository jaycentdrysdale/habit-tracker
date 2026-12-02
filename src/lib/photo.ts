/** Profile photos: preparing an upload in the browser, and where to load one from. */

export const PHOTO_SIZE = 256 // px, square — sharp on 3× screens at the largest size we show (80px)
const MAX_UPLOAD = 100 * 1024 // matches the server (server/photos.ts)
const MAX_SOURCE = 30 * 1024 * 1024 // refuse giant files before decoding them

/** URL of someone's photo; `who` is 'me' or their chat code. Null when they have none. */
export const photoUrl = (who: string, version: string | null | undefined) =>
  version ? `/api/photos/${encodeURIComponent(who)}?v=${encodeURIComponent(version)}` : null

export class PhotoError extends Error {}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close(): void }> {
  // createImageBitmap honours the photo's rotation (EXIF) and decodes off the main thread.
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() }
  } catch {
    // Older Safari: fall back to an <img>, which also applies the rotation.
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.decoding = 'async'
      img.src = url
      await img.decode()
      return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined }
    } catch {
      throw new PhotoError('That file isn’t a photo this browser can open. Try a JPEG or PNG.')
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))

/**
 * Crops the middle square out of a photo, shrinks it to 256×256 and encodes it
 * as WebP (or JPEG where the browser can't make WebP). Strips location and
 * camera details, because only the pixels are kept.
 */
export async function preparePhoto(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') && file.type !== '') throw new PhotoError('Choose a photo (JPEG, PNG, HEIC or WebP).')
  if (file.size > MAX_SOURCE) throw new PhotoError('That photo is too large. Choose one under 30 MB.')

  const img = await decode(file)
  try {
    if (!img.width || !img.height) throw new PhotoError('That photo looks empty.')
    const side = Math.min(img.width, img.height)
    const sx = (img.width - side) / 2
    const sy = (img.height - side) / 2

    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = PHOTO_SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new PhotoError('This browser can’t resize photos.')
    ctx.fillStyle = '#fff' // transparent PNGs get a white background instead of black
    ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img.source, sx, sy, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE)

    for (const quality of [0.86, 0.72, 0.55]) {
      let blob = await toBlob(canvas, 'image/webp', quality)
      if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg', quality) // Safari can't make WebP
      if (blob && blob.size <= MAX_UPLOAD) return blob
    }
    throw new PhotoError('That photo couldn’t be made small enough. Try another one.')
  } finally {
    img.close()
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => reject(new PhotoError('That photo couldn’t be read.'))
    r.readAsDataURL(blob)
  })
}
