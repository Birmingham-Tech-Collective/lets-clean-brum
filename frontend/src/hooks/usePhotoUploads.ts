import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { ApiError, ValidationError } from '../api/EventsApi'
import type { EventsApi } from '../api/EventsApi'
import { MAX_REPORT_PHOTOS } from '../domain/report'
import { ImageError, type ImageResizer } from '../images/resizeImage'

export type PhotoStatus = 'preparing' | 'uploading' | 'ready' | 'failed'

export interface PickedPhoto {
  key: number
  name: string
  status: PhotoStatus
  /** An object URL for the resized picture, to show while the report is being written. */
  previewUrl: string | null
  /** The resized picture, kept so a failed upload can be retried without picking it again. */
  blob: Blob | null
  /** The server's id for it, once uploaded. */
  photoId: string | null
  error: string | null
}

/** Turns whatever went wrong with a photo into a sentence for the person. */
export function photoErrorMessage(error: unknown): string {
  if (error instanceof ImageError) return error.message
  if (error instanceof ValidationError) {
    return error.fields.file ?? Object.values(error.fields)[0] ?? "The server didn't accept that photo."
  }
  if (error instanceof ApiError) {
    if (error.status === 429) return "You've reached today's limit for photos. Try again tomorrow."
    if (error.status === 413) return 'That photo is too big to upload. Try a smaller one.'
    if (error.status === 401) return 'Your sign-in has run out. Sign in again, then add the photo again.'
  }
  return error instanceof Error && error.message ? error.message : "That photo couldn't be uploaded."
}

/**
 * The photos being added to a new report. Each is resized in the browser and uploaded as soon as
 * it's picked, so by the time the form is submitted they are usually all `ready`. Object URLs
 * made for previews are revoked when a photo is removed and when the form goes away.
 */
export function usePhotoUploads(api: EventsApi, resize: ImageResizer) {
  const [items, setItems] = useState<PickedPhoto[]>([])
  const [notice, setNotice] = useState('')
  const latest = useRef(items)
  latest.current = items
  const nextKey = useRef(1)
  const gone = useRef(new Set<number>())
  const unmounted = useRef(false)

  useEffect(() => {
    unmounted.current = false
    return () => {
      unmounted.current = true
      for (const item of latest.current) if (item.previewUrl) URL.revokeObjectURL?.(item.previewUrl)
    }
  }, [])

  const patch = useCallback((key: number, changes: Partial<PickedPhoto>) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...changes } : item)))
  }, [])

  const upload = useCallback(
    async (key: number, blob: Blob) => {
      patch(key, { status: 'uploading', error: null })
      try {
        const { photo_id } = await api.uploadPhoto(blob)
        if (!gone.current.has(key) && !unmounted.current) patch(key, { status: 'ready', photoId: photo_id })
      } catch (error) {
        if (!gone.current.has(key) && !unmounted.current) patch(key, { status: 'failed', error: photoErrorMessage(error) })
      }
    },
    [api, patch],
  )

  const prepare = useCallback(
    async (key: number, file: File) => {
      try {
        const blob = await resize(file)
        if (gone.current.has(key) || unmounted.current) return
        const previewUrl = URL.createObjectURL?.(blob) ?? null
        patch(key, { blob, previewUrl })
        await upload(key, blob)
      } catch (error) {
        if (!gone.current.has(key) && !unmounted.current) patch(key, { status: 'failed', error: photoErrorMessage(error) })
      }
    },
    [resize, patch, upload],
  )

  const add = useCallback(
    (files: File[]) => {
      const room = MAX_REPORT_PHOTOS - latest.current.length
      const chosen = files.slice(0, Math.max(0, room))
      setNotice(
        files.length > chosen.length
          ? `You can add up to ${MAX_REPORT_PHOTOS} photos, so ${files.length - chosen.length === 1 ? 'one was' : `${files.length - chosen.length} were`} left out.`
          : '',
      )
      const added = chosen.map<PickedPhoto & { file: File }>((file) => ({
        key: nextKey.current++,
        name: file.name,
        status: 'preparing',
        previewUrl: null,
        blob: null,
        photoId: null,
        error: null,
        file,
      }))
      setItems((current) => [...current, ...added.map(({ file: _file, ...item }) => (void _file, item))])
      for (const { key, file } of added) void prepare(key, file)
    },
    [prepare],
  )

  const remove = useCallback((key: number) => {
    gone.current.add(key)
    const item = latest.current.find((i) => i.key === key)
    if (item?.previewUrl) URL.revokeObjectURL?.(item.previewUrl)
    setItems((current) => current.filter((i) => i.key !== key))
    setNotice('')
  }, [])

  const retry = useCallback(
    (key: number) => {
      const item = latest.current.find((i) => i.key === key)
      if (item?.blob) void upload(key, item.blob)
    },
    [upload],
  )

  return {
    items,
    notice,
    add,
    remove,
    retry,
    /** Still being resized or uploaded: the form should wait. */
    busy: items.some((i) => i.status === 'preparing' || i.status === 'uploading'),
    failed: items.some((i) => i.status === 'failed'),
    /** The ids to send with the report, in the order they were picked. */
    photoIds: items.flatMap((i) => (i.status === 'ready' && i.photoId ? [i.photoId] : [])),
    full: items.length >= MAX_REPORT_PHOTOS,
  }
}

export type PhotoUploads = ReturnType<typeof usePhotoUploads>
