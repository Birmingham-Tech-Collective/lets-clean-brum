import { useEffect, useRef, useState } from 'preact/hooks'
import { MAX_REPORT_PHOTOS, photoAlt } from '../domain/report'
import type { PhotoUploads, PickedPhoto } from '../hooks/usePhotoUploads'
import { signInPath } from '../hooks/useRequireSignIn'
import { ErrorIcon } from './ErrorSummary'

const STATUS_TEXT: Record<PickedPhoto['status'], string> = {
  preparing: 'Preparing…',
  uploading: 'Uploading…',
  ready: 'Ready',
  failed: 'Upload failed',
}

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
      {uploads.items.length > 0 && (
        <ul class="photo-picker__list">
          {uploads.items.map((item, index) => (
            <li key={item.key} class={`photo-picker__item${item.status === 'failed' ? ' photo-picker__item--failed' : ''}`}>
              {item.previewUrl ? (
                <img class="photo-picker__preview" src={item.previewUrl} alt={alt(index)} />
              ) : (
                <span class="photo-picker__preview photo-picker__preview--empty" role="img" aria-label={alt(index)} />
              )}
              <div class="photo-picker__body">
                <p class="photo-picker__name">
                  <span class="visually-hidden">Photo {index + 1}: </span>
                  {item.name}
                </p>
                <p class="photo-picker__status">
                  {STATUS_TEXT[item.status]}
                  {item.error && <>: {item.error}</>}
                  {item.signIn && (
                    <>
                      {' '}
                      <a href={signInPath('/reports/new')}>Sign in</a> (what you've typed is kept)
                    </>
                  )}
                </p>
                <div class="photo-picker__actions">
                  {item.status === 'failed' && item.blob && item.retryable && (
                    <button
                      type="button"
                      class="button button--secondary button--small"
                      aria-label={`Retry uploading photo ${index + 1}`}
                      onClick={() => uploads.retry(item.key)}
                    >
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    class="button button--secondary button--small"
                    aria-label={`Remove photo ${index + 1} (${item.name})`}
                    onClick={() => {
                      uploads.remove(item.key)
                      setRefocus((n) => n + 1)
                    }}
                  >
                    Remove
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
