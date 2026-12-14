import { useEffect, useRef, useState } from 'preact/hooks'
import { MAX_REPORT_PHOTOS, photoAlt } from '../domain/report'
import type { PhotoUploads } from '../hooks/usePhotoUploads'
import { ErrorIcon } from './ErrorSummary'
import { PhotoList } from './PhotoList'

/**
 * Up to four photos: chosen with a file input, shrunk and uploaded straight away, each with its
 * own status and Remove (and Retry, if the upload failed) buttons. The id of the file input is
 * `photos`, for the form's error summary to link to.
 */
export function PhotoPicker({ uploads, title, error }: { uploads: PhotoUploads; title: string; error?: string }) {
  const input = useRef<HTMLInputElement>(null)
  // After removing a photo the Remove button is gone: put focus on the file input, once it has
  // been re-enabled (it's disabled while the list is full).
  const [refocus, setRefocus] = useState(0)
  useEffect(() => {
    if (refocus > 0) input.current?.focus()
  }, [refocus])
  const alt = (index: number) => photoAlt(index, title.trim() || 'your report')
  const describedBy = ['photos-hint', error && 'photos-error'].filter(Boolean).join(' ')

  return (
    <div class={`field photo-picker${error ? ' field--error' : ''}`}>
      <label class="field__label" for="photos">
        Photos (optional)
      </label>
      <p id="photos-hint" class="field__hint">
        Up to {MAX_REPORT_PHOTOS}. They are shrunk on your device before they're uploaded, and they're public once you post
        the report, so please keep people and number plates out of them.
      </p>
      {error && (
        <p id="photos-error" class="field__error">
          <ErrorIcon />
          <span>
            <span class="visually-hidden">Error: </span>
            {error}
          </span>
        </p>
      )}
      <input
        ref={input}
        id="photos"
        class="input"
        type="file"
        accept="image/*"
        multiple
        disabled={uploads.full}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          // Cleared so choosing the same file again (after removing it) still counts as a change.
          e.currentTarget.value = ''
          if (files.length > 0) uploads.add(files)
        }}
      />
      {uploads.full && <p class="muted">That's {MAX_REPORT_PHOTOS} photos, the most a report can have. Remove one to add another.</p>}
      {/* One live region for the whole picker, always on the page, so changes are announced. */}
      <p class="visually-hidden" role="status">
        {uploads.announcement}
      </p>
      {uploads.notice && <p class="muted">{uploads.notice}</p>}
      <PhotoList
        uploads={uploads}
        altFor={alt}
        signInTo="/reports/new"
        onRemoved={() => setRefocus((n) => n + 1)}
      />
    </div>
  )
}
