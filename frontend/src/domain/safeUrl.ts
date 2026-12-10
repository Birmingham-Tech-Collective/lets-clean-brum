import type { ReportPhoto } from './report'

/**
 * Photo addresses come from the API, so only ones that can't run script are used in `src` and
 * `href`: http(s), or a path on this site. The mock stores pictures as data: addresses, which
 * are allowed in mock mode only (and only for images).
 */
export function isSafePhotoUrl(url: string): boolean {
  if (/^\/(?![/\\])/.test(url)) return !/[\u0000-\u001f]/.test(url) // eslint-disable-line no-control-regex
  if (/^data:image\/[a-z0-9.+-]+[;,]/i.test(url)) return import.meta.env.VITE_API_MODE === 'mock'
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

export const safePhotos = (photos: ReportPhoto[]): ReportPhoto[] => photos.filter((p) => isSafePhotoUrl(p.url))
