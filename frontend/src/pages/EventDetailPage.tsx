import { useEffect, useRef, useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { isUnauthorised } from '../api'
import { AddToCalendar } from '../components/AddToCalendar'
import { AttendeeList } from '../components/AttendeeList'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ShareButton } from '../components/ShareButton'
import { SignupPanel } from '../components/SignupPanel'
import { StatusPill } from '../components/StatusPill'
import { LoadError, Loading } from '../components/States'
import { longDate, parseLocal, postedDate, shortDate, time } from '../domain/dates'
import type { CleanUpEvent } from '../domain/event'
import { isOverdue, isUpcoming } from '../domain/listing'
import { mapsUrl } from '../domain/places'
import { useUser } from '../hooks/useAuth'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'
import { useLocalNow } from '../hooks/useNow'
import { signInPath } from '../hooks/useRequireSignIn'

/** Shown when the organiser's name has been removed (their account was deleted). */
const FORMER_ORGANISER = 'a former organiser'

function BackLink() {
  return (
    <a class="back-link" href="/events">
      ← All clean-ups
    </a>
  )
}

export function EventDetailPage({ id }: { id: string }) {
  const api = useEventsApi()
  const now = useLocalNow()
  const user = useUser()
  const { url } = useLocation()
  const [state, reload] = useLoad(() => api.get(id), `${id}:${user?.user_id ?? ''}`)
  // The event after the organiser cancels it here, laid over what was loaded.
  const [cancelled, setCancelled] = useState<CleanUpEvent | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (notice) noticeRef.current?.focus()
  }, [notice])

  const loaded = state.status === 'ready' ? state.data : null
  const event = cancelled && loaded && cancelled.event_id === loaded.event_id ? cancelled : loaded
  const when = event ? parseLocal(event.date_time) : null
  // "<title> · Sat 16 Jan": the date tells same-named monthly picks apart in tabs and history.
  useDocumentTitle(
    event ? (when ? `${event.title} · ${shortDate(when)}` : event.title) : state.status === 'ready' ? 'Clean-up not found' : null,
    Boolean(event),
  )

  if (state.status === 'loading') {
    return (
      <div class="container container--detail">
        <Loading label="Loading clean-up…" />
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
  if (!event) {
    return (
      <div class="container container--detail">
        <div class="card">
          <h1 class="page-title">Clean-up not found</h1>
          <p>It may have been removed, or the link might be missing a few characters.</p>
          <BackLink />
        </div>
      </div>
    )
  }

  const upcoming = isUpcoming(event, now)
  const encoded = encodeURIComponent(event.event_id)

  async function cancelEvent() {
    setCancelling(true)
    setCancelError(null)
    try {
      const updated = await api.updateStatus(event!.event_id, 'cancelled')
      setCancelled(updated)
      setConfirming(false)
      setNotice(`${updated.title} has been cancelled. Everyone who signed up has been emailed.`)
    } catch (error) {
      setCancelError(
        isUnauthorised(error)
          ? 'Your sign-in has run out. Sign in again to cancel it.'
          : error instanceof Error
            ? `Couldn't cancel: ${error.message}`
            : "Couldn't cancel. Try again.",
      )
    } finally {
      setCancelling(false)
    }
  }

  return (
    <div class="container container--detail">
      {notice && (
        <p class="notice notice--success" ref={noticeRef} tabIndex={-1}>
          {notice}
        </p>
      )}
      <article class="detail">
        <div class="detail__bar">
          <BackLink />
          {upcoming && <ShareButton title={event.title} url={`${window.location.origin}/events/${encoded}`} />}
        </div>

        <header class="detail__head">
          {(event.status !== 'upcoming' || isOverdue(event, now)) && (
            <StatusPill status={event.status} overdue={isOverdue(event, now)} />
          )}
          <h1 class="page-title">{event.title}</h1>
        </header>

        <dl class="facts">
          <div class="facts__row">
            <dt>When</dt>
            <dd>
              {when ? `${longDate(when)} at ${time(when)}` : event.date_time}
              {upcoming && <AddToCalendar event={event} url={`${window.location.origin}/events/${encoded}`} />}
            </dd>
          </div>
          <div class="facts__row">
            <dt>Where</dt>
            <dd>
              {event.location}
              <a class="facts__link" href={mapsUrl(event.location, event.place_id)} target="_blank" rel="noopener noreferrer">
                Open in Google Maps<span class="visually-hidden"> (opens in a new tab)</span>
              </a>
            </dd>
          </div>
        </dl>

        {event.description && (
          <section class="detail__section">
            <h2>Details &amp; what to bring</h2>
            <p class="pre-line">{event.description}</p>
          </section>
        )}

        {upcoming && <SignupPanel key={user?.user_id ?? 'guest'} event={event} />}

        {upcoming && event.whatsapp_url && (
          <a class="button button--secondary detail__whatsapp" href={event.whatsapp_url} target="_blank" rel="noopener noreferrer">
            Join the WhatsApp group<span class="visually-hidden"> (opens WhatsApp in a new tab)</span>
          </a>
        )}

        {event.can_view_attendees && <AttendeeList event={event} />}

        {event.can_edit && (
          <div class="detail__manage">
            <a class="button button--secondary" href={`/events/${encoded}/edit`}>
              Edit details
            </a>
            {event.status === 'upcoming' && (
              <button
                ref={cancelButton}
                type="button"
                class="button button--secondary"
                onClick={() => {
                  setCancelError(null)
                  setConfirming(true)
                }}
              >
                Cancel this clean-up
              </button>
            )}
          </div>
        )}

        <p class="muted detail__footer">
          Organised by {event.organiser_name ?? FORMER_ORGANISER} · Posted {postedDate(event.created_at)}
          {event.report_id && (
            <>
              {' · '}
              <a href={`/reports/${encodeURIComponent(event.report_id)}`}>Started from a litter report</a>
            </>
          )}
        </p>
      </article>

      {confirming && (
        <ConfirmDialog
          title="Cancel this clean-up?"
          confirmLabel="Yes, cancel it"
          cancelLabel="Keep it on"
          busyLabel="Cancelling…"
          busy={cancelling}
          error={cancelError}
          returnFocusTo={cancelButton.current}
          onConfirm={cancelEvent}
          onCancel={() => setConfirming(false)}
        >
          <p>
            <strong>{event.title}</strong> will be marked as cancelled, and everyone who has signed up will be emailed to
            let them know.
          </p>
          {cancelError && isSessionError(cancelError) && <a href={signInPath(url)}>Sign in again</a>}
        </ConfirmDialog>
      )}
    </div>
  )
}

const isSessionError = (message: string) => message.startsWith('Your sign-in has run out')
