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
  /** Trying again could work (the network or the server had a problem), as opposed to a refusal. */
  retryable: boolean
  /** The failure was the sign-in running out: offer a link to sign in again. */
  signIn: boolean
}

export interface PhotoProblem {
  message: string
  retryable: boolean
  signIn: boolean
}

/**
 * Turns whatever went wrong with a photo into a sentence for the person, and says whether trying
 * again could help. A refusal (not a picture, too big, over the daily limit) can't be fixed by
 * retrying, and retrying a 429 would only use up more of the day's allowance.
 */
export function photoProblem(error: unknown): PhotoProblem {
  const refused = (message: string): PhotoProblem => ({ message, retryable: false, signIn: false })
  if (error instanceof ImageError) return refused(error.message)
  if (error instanceof ValidationError) {
    return refused(error.fields.file ?? Object.values(error.fields)[0] ?? "The server didn't accept that photo.")
  }
  if (error instanceof ApiError) {
    if (error.status === 429) return refused("You've reached today's limit for photos. Try again tomorrow.")
    if (error.status === 413) return refused('That photo is too big to upload. Remove it and try a smaller one.')
    if (error.status === 401) {
      return { message: 'Your sign-in has run out.', retryable: false, signIn: true }
    }
    if (error.status === 409) return refused('That photo was already used. Remove it and add it again.')
    // No status is a network failure; 5xx is the server's trouble. Both may pass.
    if (error.status === undefined || error.status >= 500) {
      return { message: error.message, retryable: true, signIn: false }
    }
    return refused(error.message)
  }
  return { message: error instanceof Error && error.message ? error.message : "That photo couldn't be uploaded.", retryable: true, signIn: false }
}

/**
 * The photos being added to a new report. Each is resized in the browser and uploaded as soon as
 * it's picked, so by the time the form is submitted they are usually all `ready`. Object URLs
 * made for previews are revoked when a photo is removed and when the form goes away, and
 * uploads still in flight are cancelled then too.
 */
export function usePhotoUploads(api: EventsApi, resize: ImageResizer) {
  const [items, setItems] = useState<PickedPhoto[]>([])
  const [notice, setNotice] = useState('')
  /** What to say in the form's live region about the latest change. */
  const [announcement, setAnnouncement] = useState('')
  const latest = useRef(items)
  latest.current = items
  const nextKey = useRef(1)
  const gone = useRef(new Set<number>())
  const controllers = useRef(new Map<number, AbortController>())
  const unmounted = useRef(false)

  useEffect(() => {
    unmounted.current = false
    const inFlight = controllers.current
    return () => {
      unmounted.current = true
      for (const controller of inFlight.values()) controller.abort()
      for (const item of latest.current) if (item.previewUrl) URL.revokeObjectURL?.(item.previewUrl)
    }
  }, [])

  const patch = useCallback((key: number, changes: Partial<PickedPhoto>) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...changes } : item)))
  }, [])

  const number = (key: number) => latest.current.findIndex((i) => i.key === key) + 1
  const live = (key: number) => !gone.current.has(key) && !unmounted.current

  const fail = useCallback(
    (key: number, error: unknown) => {
      if (!live(key)) return
      const problem = photoProblem(error)
      patch(key, { status: 'failed', error: problem.message, retryable: problem.retryable, signIn: problem.signIn })
      setAnnouncement(`Photo ${number(key)} failed: ${problem.message}`)
    },
    [patch],
  )

  const upload = useCallback(
    async (key: number, blob: Blob) => {
      patch(key, { status: 'uploading', error: null, photoId: null, retryable: false, signIn: false })
      const controller = new AbortController()
      controllers.current.set(key, controller)
      try {
        const { photo_id } = await api.uploadPhoto(blob, controller.signal)
        if (!live(key)) return
        patch(key, { status: 'ready', photoId: photo_id })
        setAnnouncement(`Photo ${number(key)} uploaded`)
      } catch (error) {
        fail(key, error)
      } finally {
        controllers.current.delete(key)
      }
    },
    [api, patch, fail],
  )

  const prepare = useCallback(
    async (key: number, file: File) => {
      try {
        const blob = await resize(file)
        if (!live(key)) return
        const previewUrl = URL.createObjectURL?.(blob) ?? null
        patch(key, { blob, previewUrl })
        await upload(key, blob)
      } catch (error) {
        fail(key, error)
      }
    },
    [resize, patch, upload, fail],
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
      const added = chosen.map((file) => ({
        file,
        item: {
          key: nextKey.current++,
          name: file.name,
          status: 'preparing',
          previewUrl: null,
          blob: null,
          photoId: null,
          error: null,
          retryable: false,
          signIn: false,
        } as PickedPhoto,
      }))
      setItems((current) => [...current, ...added.map((a) => a.item)])
      for (const { item, file } of added) void prepare(item.key, file)
    },
    [prepare],
  )

  const remove = useCallback((key: number) => {
    gone.current.add(key)
    controllers.current.get(key)?.abort()
    const item = latest.current.find((i) => i.key === key)
    if (item?.previewUrl) URL.revokeObjectURL?.(item.previewUrl)
    setItems((current) => current.filter((i) => i.key !== key))
    setNotice('')
    setAnnouncement(`Photo ${number(key)} removed`)
  }, [])

  const retry = useCallback(
    (key: number) => {
      const item = latest.current.find((i) => i.key === key)
      if (item?.blob) void upload(key, item.blob)
    },
    [upload],
  )

  /** Uploads every photo again (their earlier uploads were used up or are gone). */
  const reuploadAll = useCallback(() => {
    for (const item of latest.current) if (item.blob) void upload(item.key, item.blob)
  }, [upload])

  return {
    items,
    notice,
    announcement,
    add,
    remove,
    retry,
    reuploadAll,
    /** Still being resized or uploaded: the form should wait. */
    busy: items.some((i) => i.status === 'preparing' || i.status === 'uploading'),
    failed: items.some((i) => i.status === 'failed'),
    /** The ids to send with the report, in the order they were picked. */
    photoIds: items.flatMap((i) => (i.status === 'ready' && i.photoId ? [i.photoId] : [])),
    full: items.length >= MAX_REPORT_PHOTOS,
  }
}

export type PhotoUploads = ReturnType<typeof usePhotoUploads>
