/**
 * Shrinks a picked photo in the browser before it's uploaded: decoded, drawn onto a canvas at no
 * more than 1600 pixels on its longest side, and exported as a JPEG. Phone photos are several MB;
 * this makes them a few hundred KB, keeps them under the server's 4 MB limit (and Lambda's
 * request limit), and turns formats the server doesn't take (such as HEIC) into JPEG wherever the
 * browser can read them. Drawing to a canvas also drops the metadata, including the location.
 *
 * The implementation is injectable (see ImageResizer and the ResizerContext) because jsdom, which
 * the tests run in, can't decode images or draw canvases.
 */
import { MAX_PHOTO_BYTES } from '../domain/report'

export const MAX_SIDE = 1600
export const JPEG_QUALITY = 0.85
/**
 * A sanity cap on the original, not a real limit: phones take 48 to 50 megapixel photos, and
 * what is uploaded is at most 1600 pixels across (the server's 16 megapixel cap applies to that).
 */
export const MAX_SOURCE_PIXELS = 200_000_000

/** The photo can't be used: not a picture, or one this browser can't read. The message is for people. */
export class ImageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImageError'
  }
}

/** Turns a picked file into a JPEG blob that is ready to upload. Rejects with ImageError. */
export type ImageResizer = (file: File) => Promise<Blob>

/** The size to draw at: the same shape, with the longest side at most `max`. Never scales up. */
export function fitWithin(width: number, height: number, max = MAX_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= max) return { width, height }
  const scale = max / longest
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

interface Decoded {
  source: CanvasImageSource
  width: number
  height: number
  close: () => void
}

const UNREADABLE = "We couldn't read that file as a picture. Try a JPEG, PNG or WebP photo."

async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      // Asks for the EXIF rotation to be applied. (The <img> fallback below needs no option:
      // browsers draw an <img> upright by default, `image-orientation: from-image`.)
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() }
    } catch {
      // Fall through to an <img>, which can read a few things createImageBitmap can't.
    }
  }
  return new Promise<Decoded>((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new ImageError(UNREADABLE))
    }
    img.src = url
  })
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
}

/** The real thing: runs in a browser. */
export const resizeImage: ImageResizer = async (file) => {
  // Some browsers leave the type empty for formats they don't know (HEIC): try to decode those.
  if (file.type && !file.type.startsWith('image/')) {
    throw new ImageError('That file is not a picture. Choose a photo (JPEG, PNG or WebP).')
  }
  let decoded: Decoded
  try {
    decoded = await decode(file)
  } catch {
    throw new ImageError(UNREADABLE)
  }
  try {
    if (!decoded.width || !decoded.height) throw new ImageError(UNREADABLE)
    if (decoded.width * decoded.height > MAX_SOURCE_PIXELS) {
      throw new ImageError("That photo is far too large to prepare here (over 200 megapixels). Try a different one.")
    }
    let { width, height } = fitWithin(decoded.width, decoded.height)
    // Still too big (a very detailed picture)? Lower the quality, then the size, a few times.
    for (const quality of [JPEG_QUALITY, 0.7, 0.5, 0.5]) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new ImageError("Your browser can't prepare photos. Try another browser.")
      // JPEG has no transparency: without this a transparent PNG would turn black.
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, width, height)
      context.drawImage(decoded.source, 0, 0, width, height)
      const blob = await toJpeg(canvas, quality)
      // Let go of the canvas memory now (Safari holds on to it otherwise).
      canvas.width = 0
      canvas.height = 0
      if (!blob) throw new ImageError(UNREADABLE)
      if (blob.size <= MAX_PHOTO_BYTES) return blob
      width = Math.max(1, Math.round(width * 0.75))
      height = Math.max(1, Math.round(height * 0.75))
    }
    throw new ImageError('That photo is too large to upload even after shrinking it. Try a different one.')
  } finally {
    decoded.close()
  }
}
