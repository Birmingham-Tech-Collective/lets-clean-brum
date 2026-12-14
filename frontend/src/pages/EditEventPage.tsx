import { useEffect, useRef, useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { isUnauthorised } from '../api'
import { EventForm } from '../components/EventForm'
import { LoadError, Loading } from '../components/States'
import { longDateTime, parseLocal } from '../domain/dates'
import type { EventChanges } from '../domain/account'
import type { CleanUpEvent } from '../domain/event'
import { combineDateTime, type OrganiseValues } from '../domain/validation'
import { cleanWhatsAppUrl } from '../domain/whatsapp'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'
import { signInPath, useRequireSignIn } from '../hooks/useRequireSignIn'

const valuesFor = (event: CleanUpEvent): OrganiseValues => ({
  title: event.title,
  description: event.description,
  location: event.location,
  date: event.date_time.slice(0, 10),
  time: event.date_time.slice(11, 16),
  whatsapp: event.whatsapp_url ?? '',
  place_id: event.place_id ?? '',
})

function Saved({ event }: { event: CleanUpEvent }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const when = parseLocal(event.date_time)
  return (
    <div class="container container--form">
      <div class="card confirmation">
        <h1 class="page-title" ref={heading} tabIndex={-1}>
          Changes saved
        </h1>
        <p>
          <strong>{event.title}</strong>
          <br />
          {when ? longDateTime(when) : event.date_time}, {event.location}
        </p>
        <p>Anyone who has signed up will get an email telling them what changed.</p>
        <div class="confirmation__actions">
          <a class="button button--primary" href={`/events/${encodeURIComponent(event.event_id)}`}>
            View your clean-up
          </a>
        </div>
      </div>
    </div>
  )
}

/** /events/:id/edit: the organise form, filled in. Only for the organiser or a moderator. */
export function EditEventPage({ id }: { id: string }) {
  const api = useEventsApi()
  const user = useRequireSignIn()
  const { route } = useLocation()
  const [state, reload] = useLoad(() => api.get(id), id)
  const [values, setValues] = useState<OrganiseValues | null>(null)
  const [saved, setSaved] = useState<CleanUpEvent | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const event = state.status === 'ready' ? state.data : null
  useDocumentTitle(saved ? 'Changes saved' : event ? `Edit ${event.title}` : 'Edit clean-up')

  if (!user) return <Loading label="Taking you to sign in…" />
  if (state.status === 'loading') {
    return (
      <div class="container container--form">
        <Loading label="Loading clean-up…" />
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div class="container container--form">
        <LoadError error={state.error} onRetry={reload} />
      </div>
    )
  }
  if (!event) {
    return (
      <div class="container container--form">
        <div class="card">
          <h1 class="page-title">Clean-up not found</h1>
          <p>It may have been removed, or the link might be missing a few characters.</p>
          <a class="back-link" href="/events">← All clean-ups</a>
        </div>
      </div>
    )
  }
  if (!event.can_edit) {
    return (
      <div class="container container--form">
        <div class="card">
          <h1 class="page-title">You can't edit this clean-up</h1>
          <p>
            Only the person who posted it, or a moderator, can change its details, and only while it's still coming up.
          </p>
          <a class="back-link" href={`/events/${encodeURIComponent(event.event_id)}`}>← Back to the clean-up</a>
        </div>
      </div>
    )
  }
  if (saved) return <Saved event={saved} />

  const current = values ?? valuesFor(event)

  async function save(v: OrganiseValues) {
    const next = { title: v.title.trim(), description: v.description.trim(), location: v.location.trim(), date_time: combineDateTime(v) }
    const changes: EventChanges = {}
    if (next.title !== event!.title) changes.title = next.title
    if (next.description !== event!.description) changes.description = next.description
    if (next.location !== event!.location) changes.location = next.location
    // The place goes with the location: a new one if picked, '' if the text was typed over it.
    if (v.place_id !== (event!.place_id ?? '')) changes.place_id = v.place_id
    if (next.date_time !== event!.date_time) changes.date_time = next.date_time
    const whatsapp = cleanWhatsAppUrl(v.whatsapp) ?? ''
    if (whatsapp !== (event!.whatsapp_url ?? '')) changes.whatsapp_url = whatsapp
    if (Object.keys(changes).length === 0) {
      setNotice("You haven't changed anything yet.")
      return
    }
    setNotice(null)
    try {
      setSaved(await api.update(event!.event_id, changes))
      window.scrollTo?.(0, 0)
    } catch (error) {
      if (isUnauthorised(error)) route(signInPath(`/events/${encodeURIComponent(event!.event_id)}/edit`), true)
      else throw error
    }
  }

  return (
    <div class="container container--form">
      <h1 class="page-title">Edit your clean-up</h1>
      <p class="lead">Fix a detail or move the date. Anyone who has signed up is emailed about what changed.</p>
      <EventForm
        values={current}
        onValues={setValues}
        submitLabel="Save changes"
        busyLabel="Saving…"
        onSubmit={save}
        currentDateTime={event.date_time}
        intro={
          notice ? (
            <p class="notice" role="status">
              {notice}
            </p>
          ) : null
        }
        secondary={
          <a class="button button--secondary" href={`/events/${encodeURIComponent(event.event_id)}`}>
            Discard changes
          </a>
        }
      />
    </div>
  )
}
