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
import type { CleanUpEvent, EventStatus } from '../domain/event'
import { hasStarted, isOverdue, isUpcoming } from '../domain/listing'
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
  // The event after the organiser cancels it or marks it done here, laid over what was loaded.
  const [changed, setChanged] = useState<CleanUpEvent | null>(null)
  const [confirming, setConfirming] = useState<Change | null>(null)
  const [saving, setSaving] = useState(false)
  const [changeError, setChangeError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const doneButton = useRef<HTMLButtonElement>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (notice) noticeRef.current?.focus()
  }, [notice])

  const loaded = state.status === 'ready' ? state.data : null
  const event = changed && loaded && changed.event_id === loaded.event_id ? changed : loaded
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

  // Marking it done is for once it has started (the server checks this too).
  const canMarkDone = event.can_edit && event.status === 'upcoming' && hasStarted(event, now)
  const change = confirming ? CHANGES[confirming] : null

  async function changeStatus(which: Change) {
    const { status, verb, failed, done } = CHANGES[which]
    setSaving(true)
    setChangeError(null)
    try {
      const updated = await api.updateStatus(event!.event_id, status)
      setChanged(updated)
      setConfirming(null)
      setNotice(done(updated.title))
    } catch (error) {
      setChangeError(
        isUnauthorised(error)
          ? `Your sign-in has run out. Sign in again to ${verb}.`
          : error instanceof Error
            ? `${failed}: ${error.message}`
            : `${failed}. Try again.`,
      )
    } finally {
      setSaving(false)
    }
  }

  function ask(which: Change) {
    setChangeError(null)
    setConfirming(which)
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
            {canMarkDone && (
              <button ref={doneButton} type="button" class="button button--primary" onClick={() => ask('complete')}>
                Mark as done
              </button>
            )}
            <a class="button button--secondary" href={`/events/${encoded}/edit`}>
              Edit details
            </a>
            {event.status === 'upcoming' && (
              <button ref={cancelButton} type="button" class="button button--secondary" onClick={() => ask('cancel')}>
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

      {confirming && change && (
        <ConfirmDialog
          title={change.title}
          confirmLabel={change.confirmLabel}
          cancelLabel={change.cancelLabel}
          busyLabel={change.busyLabel}
          tone={confirming === 'complete' ? 'primary' : 'danger'}
          busy={saving}
          error={changeError}
          returnFocusTo={confirming === 'complete' ? doneButton.current : cancelButton.current}
          onConfirm={() => changeStatus(confirming)}
          onCancel={() => setConfirming(null)}
        >
          {confirming === 'complete' ? (
            <p>
              <strong>{event.title}</strong> will show as done and sign-ups will close.
              {event.report_id ? ' The litter report it was organised for will show as cleaned.' : ''}
              {user?.is_moderator ? '' : ' Only a moderator can undo this.'}
            </p>
          ) : (
            <p>
              <strong>{event.title}</strong> will be marked as cancelled, and everyone who has signed up will be emailed
              to let them know.
            </p>
          )}
          {changeError && isSessionError(changeError) && <a href={signInPath(url)}>Sign in again</a>}
        </ConfirmDialog>
      )}
    </div>
  )
}

const isSessionError = (message: string) => message.startsWith('Your sign-in has run out')

type Change = 'cancel' | 'complete'

/** What the organiser can do to their clean-up's status from its page, and the words for it. */
const CHANGES: Record<
  Change,
  {
    status: EventStatus
    verb: string
    failed: string
    title: string
    confirmLabel: string
    cancelLabel: string
    busyLabel: string
    done: (title: string) => string
  }
> = {
  cancel: {
    status: 'cancelled',
    verb: 'cancel it',
    failed: "Couldn't cancel",
    title: 'Cancel this clean-up?',
    confirmLabel: 'Yes, cancel it',
    cancelLabel: 'Keep it on',
    busyLabel: 'Cancelling…',
    done: (title) => `${title} has been cancelled. Everyone who signed up has been emailed.`,
  },
  complete: {
    status: 'completed',
    verb: 'mark it as done',
    failed: "Couldn't mark it as done",
    title: 'Mark this clean-up as done?',
    confirmLabel: "Yes, it's done",
    cancelLabel: 'Not yet',
    busyLabel: 'Saving…',
    done: (title) => `${title} is marked as done. Thank you for organising it!`,
  },
}
