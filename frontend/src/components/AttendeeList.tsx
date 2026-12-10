import type { CleanUpEvent } from '../domain/event'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'
import { LoadError, Loading } from './States'

/** "Who's coming": names only, for the organiser and moderators. Guests are marked. */
export function AttendeeList({ event }: { event: CleanUpEvent }) {
  const api = useEventsApi()
  const [state, reload] = useLoad(() => api.attendees(event.event_id), event.event_id)
  const heading = state.status === 'ready' ? `Who's coming (${state.data.length})` : "Who's coming"
  return (
    <section class="detail__section attendees" aria-labelledby="attendees-title">
      <h2 id="attendees-title">{heading}</h2>
      {state.status === 'loading' && <Loading label="Loading who's coming…" />}
      {state.status === 'error' && <LoadError error={state.error} onRetry={reload} />}
      {state.status === 'ready' &&
        (state.data.length === 0 ? (
          <p class="muted">No one has signed up yet</p>
        ) : (
          <ul class="attendees__list">
            {state.data.map((person) => (
              <li key={`${person.signed_up_at}|${person.name}`}>
                {person.name}
                {person.guest && <span class="muted"> (guest)</span>}
              </li>
            ))}
          </ul>
        ))}
    </section>
  )
}
