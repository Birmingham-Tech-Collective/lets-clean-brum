import type { PhotoUploads, PickedPhoto } from '../hooks/usePhotoUploads'
import { signInPath } from '../hooks/useRequireSignIn'

const STATUS_TEXT: Record<PickedPhoto['status'], string> = {
  preparing: 'Preparing…',
  uploading: 'Uploading…',
  ready: 'Ready',
  failed: 'Upload failed',
}

/**
 * The photos picked so far, each with a preview, its status and Remove (and Retry, if the upload
 * failed) buttons. Shared by the report form and the "mark as cleaned" dialog.
 */
export function PhotoList({
  uploads,
  altFor,
  signInTo,
  onRemoved,
}: {
  uploads: PhotoUploads
  /** The text description of photo number `index` (from 0). */
  altFor: (index: number) => string
  /** Where "Sign in" goes if the sign-in ran out while uploading. */
  signInTo: string
  /** Called after Remove, e.g. to put focus back somewhere, as the button has gone. */
  onRemoved?: () => void
}) {
  if (uploads.items.length === 0) return null
  const alt = altFor
  return (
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
                  <a href={signInPath(signInTo)}>Sign in</a> (what you've typed is kept)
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
                  onRemoved?.()
                }}
              >
                Remove
              </button>
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}
