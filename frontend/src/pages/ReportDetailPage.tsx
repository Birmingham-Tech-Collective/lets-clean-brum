import { useEffect, useRef, useState } from 'preact/hooks'
import { ApiError } from '../api'
import { failure } from '../api/failure'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { MarkCleaned } from '../components/MarkCleaned'
import { ReportEditForm } from '../components/ReportEditForm'
import { ReportStatusPill } from '../components/ReportStatusPill'
import { LoadError, Loading } from '../components/States'
import { parseLocal, postedDate, whenShort } from '../domain/dates'
import { mapsUrl } from '../domain/places'
import { FORMER_MEMBER, photoAlt, type Report } from '../domain/report'
import { safePhotos } from '../domain/safeUrl'
import { useUser } from '../hooks/useAuth'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'

function BackLink() {
  return (
    <a class="back-link" href="/reports">
      ← All reports
    </a>
  )
}

type Confirming = { kind: 'delete' } | { kind: 'unresolve' } | { kind: 'photo'; photoId: string; number: number; after: boolean }

/** /reports/:id: the photos, the details, and what the person looking is allowed to do about it. */
export function ReportDetailPage({ id }: { id: string }) {
  const api = useEventsApi()
  const user = useUser()
  const [state, reload] = useLoad(() => api.getReport(id), `${id}:${user?.user_id ?? ''}`)
  // The report after something is changed on this page, laid over what was loaded.
  const [changed, setChanged] = useState<Report | null>(null)
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  // `focus`: move focus to the message (when the thing that was clicked has gone); otherwise it
  // is only announced, because focus is going back to a button.
  const [notice, setNotice] = useState<{ text: string; focus: boolean } | null>(null)
  const [deleted, setDeleted] = useState<string | null>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const deletedRef = useRef<HTMLParagraphElement>(null)
  const [returnToEdit, setReturnToEdit] = useState(false)
  const opener = useRef<HTMLElement | null>(null)
  const editButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (notice?.focus) noticeRef.current?.focus()
  }, [notice])
  useEffect(() => {
    if (deleted) deletedRef.current?.focus()
  }, [deleted])
  // Leaving the edit form: the Edit button is back, so focus goes there.
  useEffect(() => {
    if (returnToEdit && !editing) {
      editButton.current?.focus()
      setReturnToEdit(false)
    }
  }, [returnToEdit, editing])

  const loaded = state.status === 'ready' ? state.data : null
  const report = changed && loaded && changed.report_id === loaded.report_id ? changed : loaded
  useDocumentTitle(
    report ? report.title : state.status === 'ready' ? 'Report not found' : null,
    Boolean(report),
  )

  if (deleted) {
    return (
      <div class="container container--detail">
        <div class="card">
          <p class="notice notice--success" role="status" ref={deletedRef} tabIndex={-1}>
            {deleted}
          </p>
          <BackLink />
        </div>
      </div>
    )
  }
  if (state.status === 'loading') {
    return (
      <div class="container container--detail">
        <Loading label="Loading report…" />
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div class="container container--detail">
        <BackLink />
        <LoadError error={state.error} onRetry={reload} />
      </div>
    )
  }
  if (!report) {
    return (
      <div class="container container--detail">
        <div class="card">
          <h1 class="page-title">Report not found</h1>
          <p>It may have been removed, or the link might be missing a few characters.</p>
          <BackLink />
        </div>
      </div>
    )
  }

  const current = report
  const encoded = encodeURIComponent(current.report_id)
  const photos = safePhotos(current.photos)
  const afterPhotos = safePhotos(current.after_photos)
  const linked = current.event
  const linkedWhen = linked ? parseLocal(linked.date_time) : null

  async function setHidden(hidden: boolean) {
    setBusy(true)
    setActionError(null)
    try {
      setChanged(await api.updateReport(current.report_id, { hidden }))
      setNotice({
        text: hidden ? 'This report is now hidden. Only moderators and the reporter can see it.' : 'This report is visible to everyone again.',
        focus: true,
      })
    } catch (error) {
      setActionError(failure(hidden ? 'hide it' : 'unhide it', error))
    } finally {
      setBusy(false)
    }
  }

  async function confirm() {
    if (!confirming) return
    setBusy(true)
    setDialogError(null)
    try {
      if (confirming.kind === 'delete') {
        await api.deleteReport(current.report_id).catch(ignoreGone)
        setConfirming(null)
        setDeleted(`Deleted: ${current.title}. Its photos have been removed too.`)
      } else if (confirming.kind === 'unresolve') {
        setChanged(await api.unresolveReport(current.report_id))
        setConfirming(null)
        setNotice({ text: 'This report is back to needing a clean-up, and the new photos have been removed.', focus: true })
      } else {
        await api.deleteReportPhoto(current.report_id, confirming.photoId).catch(ignoreGone)
        setChanged(
          confirming.after
            ? { ...current, after_photos: current.after_photos.filter((p) => p.photo_id !== confirming.photoId) }
            : { ...current, photos: current.photos.filter((p) => p.photo_id !== confirming.photoId) },
        )
        setConfirming(null)
        setNotice({ text: `Photo ${confirming.number} has been deleted.`, focus: true })
      }
    } catch (error) {
      setDialogError(
        failure(confirming.kind === 'delete' ? 'delete it' : confirming.kind === 'unresolve' ? 'undo it' : 'delete the photo', error),
      )
    } finally {
      setBusy(false)
    }
  }

  const openDialog = (what: Confirming) => (e: Event) => {
    opener.current = e.currentTarget as HTMLElement
    setDialogError(null)
    setConfirming(what)
  }

  return (
    <div class="container container--detail">
      {notice && (
        <p class="notice notice--success" ref={noticeRef} tabIndex={-1} role={notice.focus ? undefined : 'status'}>
          {notice.text}
        </p>
      )}
      <article class="card detail">
        <BackLink />
        {current.hidden && (
          <p class="notice" role="note">
            <strong>Hidden.</strong> Only moderators and the person who posted this can see it.
          </p>
        )}
        <div class="detail__head">
          <ReportStatusPill status={current.status} />
          <h1 class="page-title">{current.title}</h1>
          <p class="muted">
            Reported by {current.reporter_name ?? FORMER_MEMBER} · {postedDate(current.created_at)}
          </p>
        </div>

        {photos.length > 0 && (
          <PhotoGallery
            id="photos-heading"
            heading={afterPhotos.length > 0 ? 'Before' : 'Photos'}
            visibleHeading={afterPhotos.length > 0}
            photos={photos}
            title={current.title}
            deletable={current.can_delete}
            onDelete={(photo, index) => openDialog({ kind: 'photo', photoId: photo.photo_id, number: index + 1, after: false })}
          />
        )}
        {afterPhotos.length > 0 && (
          <PhotoGallery
            id="after-photos-heading"
            heading="After"
            visibleHeading
            photos={afterPhotos}
            title={`${current.title}, after it was cleaned`}
            deletable={current.can_delete}
            onDelete={(photo, index) => openDialog({ kind: 'photo', photoId: photo.photo_id, number: index + 1, after: true })}
          />
        )}
        {current.status === 'cleaned' && (current.resolved_at || current.resolution_note) && (
          <section class="detail__section">
            {current.resolved_at && <p class="muted">Cleaned on {postedDate(current.resolved_at)}</p>}
            {current.resolution_note && <blockquote class="detail__quote pre-line">{current.resolution_note}</blockquote>}
          </section>
        )}

        {editing ? (
          <ReportEditForm
            report={current}
            onCancel={() => {
              setEditing(false)
              setReturnToEdit(true)
            }}
            onSaved={(saved) => {
              setChanged(saved)
              setEditing(false)
              setReturnToEdit(true)
              setNotice({ text: 'Your changes have been saved.', focus: false })
            }}
          />
        ) : (
          <>
            <div class="tiles">
              <div class="tile">
                <h2 class="tile__label">Where</h2>
                <p class="tile__value">{current.location}</p>
                <p>
                  <a href={mapsUrl(current.location, current.place_id)} target="_blank" rel="noopener noreferrer">
                    Open in Google Maps<span class="visually-hidden"> (opens in a new tab)</span>
                  </a>
                </p>
              </div>
            </div>
            <section class="detail__section">
              <h2>What's there</h2>
              <p class="pre-line">{current.description}</p>
            </section>
          </>
        )}

        {linked && (
          <section class="detail__section" aria-labelledby="linked-heading">
            <h2 id="linked-heading">Clean-up</h2>
            <p>
              <a href={`/events/${encodeURIComponent(linked.event_id)}`}>{linked.title}</a>
              {linkedWhen && <> · {whenShort(linkedWhen)}</>}
            </p>
          </section>
        )}

        <div class="detail__manage">
          {current.status === 'open' && !current.hidden && (
            <a class="button button--primary" href={`/organise?report=${encoded}`}>
              Organise a clean-up here
            </a>
          )}
          {current.can_resolve && !editing && (
            <MarkCleaned
              report={current}
              onResolved={(done) => {
                setChanged(done)
                setNotice({ text: 'Marked as cleaned. Thank you! It is now on the Our work page.', focus: true })
              }}
            />
          )}
          {current.can_unresolve && (
            <button type="button" class="button button--secondary" onClick={openDialog({ kind: 'unresolve' })}>
              Mark as not cleaned
            </button>
          )}
          {current.can_edit && !editing && (
            <button ref={editButton} type="button" class="button button--secondary" onClick={() => setEditing(true)}>
              Edit details
            </button>
          )}
          {current.can_moderate && (
            <button
              type="button"
              class="button button--secondary"
              aria-disabled={busy}
              onClick={() => !busy && setHidden(!current.hidden)}
            >
              {current.hidden ? 'Unhide report' : 'Hide report'}
            </button>
          )}
          {current.can_delete && (
            <button type="button" class="button button--secondary" onClick={openDialog({ kind: 'delete' })}>
              Delete report
            </button>
          )}
        </div>
        {current.status === 'cleaned' && (
          <p>
            <a href="/our-work">See more of our work →</a>
          </p>
        )}
        {actionError && (
          <p class="field__error" role="alert">
            {actionError}
          </p>
        )}
        <BackLink />
      </article>

      {confirming && (
        <ConfirmDialog
          title={
            confirming.kind === 'delete'
              ? 'Delete this report?'
              : confirming.kind === 'unresolve'
                ? 'Mark as not cleaned?'
                : `Delete photo ${confirming.number}?`
          }
          confirmLabel={
            confirming.kind === 'delete'
              ? 'Yes, delete the report'
              : confirming.kind === 'unresolve'
                ? 'Yes, mark as not cleaned'
                : 'Yes, delete the photo'
          }
          cancelLabel="Keep it"
          busyLabel={confirming.kind === 'unresolve' ? 'Saving…' : 'Deleting…'}
          busy={busy}
          error={dialogError}
          returnFocusTo={opener.current}
          onConfirm={confirm}
          onCancel={() => setConfirming(null)}
        >
          {confirming.kind === 'delete' ? (
            <p>
              <strong>{current.title}</strong> and all of its photos will be removed. This can't be undone.
            </p>
          ) : confirming.kind === 'unresolve' ? (
            <p>
              <strong>{current.title}</strong> goes back to needing a clean-up, and the photos you added of it cleaned will be
              removed. It leaves the Our work page.
            </p>
          ) : (
            <p>
              Photo {confirming.number} of <strong>{current.title}</strong> will be removed. This can't be undone.
            </p>
          )}
        </ConfirmDialog>
      )}
    </div>
  )
}

/** Already gone (deleted by someone else, say): the outcome is the one that was wanted. */
function ignoreGone(error: unknown): void {
  if (error instanceof ApiError && error.status === 404) return
  throw error
}

/** One row of photos (the report's own, or the after ones), each opening full size. */
function PhotoGallery({
  id,
  heading,
  visibleHeading,
  photos,
  title,
  deletable,
  onDelete,
}: {
  id: string
  heading: string
  visibleHeading: boolean
  photos: { photo_id: string; url: string }[]
  title: string
  deletable: boolean
  onDelete: (photo: { photo_id: string; url: string }, index: number) => (e: Event) => void
}) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} class={visibleHeading ? undefined : 'visually-hidden'}>
        {heading}
      </h2>
      <ul class="gallery">
        {photos.map((photo, index) => (
          <li key={photo.photo_id} class="gallery__item">
            <a href={photo.url} target="_blank" rel="noopener">
              <img class="gallery__image" src={photo.url} alt={photoAlt(index, title)} />
              <span class="visually-hidden"> (opens the full photo in a new tab)</span>
            </a>
            {deletable && (
              <button
                type="button"
                class="button button--secondary button--small"
                aria-label={`Delete photo ${index + 1} of ${title}`}
                onClick={onDelete(photo, index)}
              >
                Delete photo
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
