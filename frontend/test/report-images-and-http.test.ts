import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, ValidationError } from '../src/api/EventsApi'
import { HttpEventsApi } from '../src/api/HttpEventsApi'
import { needsAccount } from '../src/auth/AuthClient'
import { fitWithin, ImageError, MAX_SIDE, resizeImage } from '../src/images/resizeImage'
import { MAX_PHOTO_BYTES } from '../src/domain/report'

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('fitWithin', () => {
  it('keeps small pictures as they are and shrinks big ones to 1600 on the longest side', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitWithin(4000, 3000)).toEqual({ width: MAX_SIDE, height: 1200 })
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: MAX_SIDE })
    expect(fitWithin(10000, 1)).toEqual({ width: MAX_SIDE, height: 1 })
  })
})

describe('resizeImage in a browser', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const stubCanvas = (blobSize = 1000) => {
    const draws: number[][] = []
    const context = { fillRect: vi.fn(), drawImage: vi.fn((...a: number[]) => draws.push(a.slice(1))), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((callback, type) => callback(new Blob([new Uint8Array(blobSize)], { type: type ?? '' })) as never)
    return { draws, toBlob, context }
  }

  it('refuses things that are not pictures, without trying to decode them', async () => {
    const bitmap = vi.fn()
    vi.stubGlobal('createImageBitmap', bitmap)
    await expect(resizeImage(new File(['hi'], 'notes.txt', { type: 'text/plain' }))).rejects.toThrow(/not a picture/)
    expect(bitmap).not.toHaveBeenCalled()
  })

  it('refuses a picture that will not decode, with a clear message', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('bad')))
    // jsdom's <img> never loads, so the fallback reports failure too.
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(globalThis, 'Image').mockImplementation(function (this: HTMLImageElement) {
      const img = document.createElement('img')
      setTimeout(() => img.onerror?.(new Event('error')))
      return img
    } as never)
    await expect(resizeImage(new File(['x'], 'broken.jpg', { type: 'image/jpeg' }))).rejects.toThrow(ImageError)
    await expect(resizeImage(new File(['x'], 'broken.jpg', { type: 'image/jpeg' }))).rejects.toThrow(/couldn't read that file as a picture/)
  })

  it('draws at no more than 1600 pixels and exports a JPEG at about 0.85', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 4000, height: 3000, close }))
    const { draws, toBlob } = stubCanvas()
    const blob = await resizeImage(new File(['x'], 'big.heic', { type: '' }))
    expect(blob.type).toBe('image/jpeg')
    expect(draws[0]).toEqual([0, 0, 1600, 1200])
    expect(toBlob.mock.calls[0]![1]).toBe('image/jpeg')
    expect(toBlob.mock.calls[0]![2]).toBe(0.85)
    expect(close).toHaveBeenCalled()
  })

  it('asks for the picture to be turned upright by its EXIF rotation', async () => {
    const bitmap = vi.fn().mockResolvedValue({ width: 100, height: 100, close: vi.fn() })
    vi.stubGlobal('createImageBitmap', bitmap)
    stubCanvas()
    const file = new File(['x'], 'p.jpg', { type: 'image/jpeg' })
    await resizeImage(file)
    expect(bitmap).toHaveBeenCalledWith(file, { imageOrientation: 'from-image' })
  })

  it('accepts a 48 megapixel phone photo and draws it at 1600 pixels', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 8000, height: 6000, close }))
    const { draws } = stubCanvas()
    const blob = await resizeImage(new File(['x'], 'phone.jpg', { type: 'image/jpeg' }))
    expect(blob.type).toBe('image/jpeg')
    expect(draws[0]).toEqual([0, 0, 1600, 1200])
    expect(close).toHaveBeenCalled()
  })

  it('refuses an absurd picture (over 200 megapixels) before drawing it, and still closes it', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 20000, height: 12000, close }))
    const { draws } = stubCanvas()
    await expect(resizeImage(new File(['x'], 'huge.jpg', { type: 'image/jpeg' }))).rejects.toThrow(/over 200 megapixels/)
    expect(draws).toHaveLength(0)
    expect(close).toHaveBeenCalled()
  })

  it('lets go of the canvas memory after exporting', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 800, height: 600, close: vi.fn() }))
    const canvases: HTMLCanvasElement[] = []
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: vi.fn(), drawImage: vi.fn() } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback) {
      canvases.push(this)
      callback(new Blob(['x'], { type: 'image/jpeg' }))
    })
    await resizeImage(new File(['x'], 'p.jpg', { type: 'image/jpeg' }))
    expect(canvases[0]).toMatchObject({ width: 0, height: 0 })
  })

  it('keeps trying smaller until it fits in 4 MB, then gives up with a message', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 2000, height: 2000, close: vi.fn() }))
    const { toBlob } = stubCanvas(MAX_PHOTO_BYTES + 1)
    await expect(resizeImage(new File(['x'], 'huge.jpg', { type: 'image/jpeg' }))).rejects.toThrow(/too large/)
    expect(toBlob.mock.calls.length).toBeGreaterThan(1)
  })
})

describe('the report endpoints over HTTP', () => {
  it('lists reports, with include_hidden for moderators', async () => {
    const fetchFn = vi.fn().mockImplementation(async () => json(200, []))
    const api = new HttpEventsApi('/api', fetchFn)
    await api.listReports()
    await api.listReports({ includeHidden: true })
    await api.myReports()
    expect(fetchFn.mock.calls.map((c) => c[0])).toEqual(['/api/reports', '/api/reports?include_hidden=true', '/api/me/reports'])
  })

  it('treats 404 and 422 on one report as "not found"', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json(404, { detail: 'Report not found' })).mockResolvedValueOnce(json(422, { detail: [] }))
    const api = new HttpEventsApi('/api', fetchFn)
    expect(await api.getReport('x')).toBeNull()
    expect(await api.getReport('y')).toBeNull()
  })

  it('uploads a photo as multipart form data, without forcing a JSON content type', async () => {
    const fetchFn = vi.fn().mockResolvedValue(json(200, { photo_id: 'p1' }))
    const api = new HttpEventsApi('/api', fetchFn, { getIdToken: async () => 'tok', refreshIdToken: async () => null })
    expect(await api.uploadPhoto(new Blob(['x'], { type: 'image/jpeg' }))).toEqual({ photo_id: 'p1' })
    const [url, init] = fetchFn.mock.calls[0]!
    expect(url).toBe('/api/photos')
    expect(init.method).toBe('POST')
    expect(init.body).toBeInstanceOf(FormData)
    expect((init.body as FormData).get('file')).toBeInstanceOf(Blob)
    expect(init.headers).toEqual({ Accept: 'application/json', Authorization: 'Bearer tok' })
  })

  it('maps upload failures: 422 to field errors, 413 and 429 to ApiError with their status', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json(422, { detail: [{ loc: ['body', 'file'], msg: 'Not a picture' }] }))
      .mockResolvedValueOnce(json(413, { detail: 'Pictures can be at most 4 MB' }))
      .mockResolvedValueOnce(json(429, { detail: 'You can upload 20 pictures a day. Try again tomorrow.' }))
    const api = new HttpEventsApi('/api', fetchFn)
    const blob = new Blob(['x'])
    await expect(api.uploadPhoto(blob)).rejects.toBeInstanceOf(ValidationError)
    await expect(api.uploadPhoto(blob)).rejects.toMatchObject({ status: 413 })
    const last = api.uploadPhoto(blob)
    await expect(last).rejects.toBeInstanceOf(ApiError)
    await expect(last).rejects.toMatchObject({ status: 429 })
  })

  it('sends JSON for creating, editing and moderating reports, and the right paths for deleting', async () => {
    const fetchFn = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => (init.method === 'DELETE' ? json(204) : json(200, {})))
    const api = new HttpEventsApi('/api', fetchFn)
    await api.createReport({ title: 't', description: 'd', location: 'l', photo_ids: ['a'] })
    await api.updateReport('r 1', { hidden: true, status: 'cleaned' })
    await api.deleteReport('r1')
    await api.deleteReportPhoto('r1', 'p1')
    const calls = fetchFn.mock.calls.map(([url, init]) => [init.method, url, init.body])
    expect(calls).toEqual([
      ['POST', '/api/reports', JSON.stringify({ title: 't', description: 'd', location: 'l', photo_ids: ['a'] })],
      ['PATCH', '/api/reports/r%201', JSON.stringify({ hidden: true, status: 'cleaned' })],
      ['DELETE', '/api/reports/r1', undefined],
      ['DELETE', '/api/reports/r1/photos/p1', undefined],
    ])
  })
})

describe('needsAccount', () => {
  it('includes the new-report page', () => {
    expect(needsAccount('/reports/new')).toBe(true)
    expect(needsAccount('/reports')).toBe(false)
    expect(needsAccount('/reports/abc')).toBe(false)
  })
})
