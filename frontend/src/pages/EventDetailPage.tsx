import { useEventsApi } from '../hooks/useEventsApi'
import { ShareLink } from '../components/ShareLink'
import { StatusPill } from '../components/StatusPill'
import { LoadError, Loading } from '../components/States'
import { longDate, parseLocal, postedDate, shortDate, time } from '../domain/dates'
import { isOverdue, isUpcoming } from '../domain/listing'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useLoad } from '../hooks/useLoad'
import { useLocalNow } from '../hooks/useNow'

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
  const [state, reload] = useLoad(() => api.get(id), id)

  const event = state.status === 'ready' ? state.data : null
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

  return (
    <div class="container container--detail">
      <article class="card detail">
        <BackLink />
        <div class="detail__head">
          <StatusPill status={event.status} overdue={isOverdue(event, now)} />
          <h1 class="page-title">{event.title}</h1>
        </div>
        <div class="tiles">
          <div class="tile">
            <h2 class="tile__label">When</h2>
            <p class="tile__value">{when ? longDate(when) : event.date_time}</p>
            {when && <p>Starts {time(when)}</p>}
            {isUpcoming(event, now) && <p class="muted">No sign-up, just turn up</p>}
          </div>
          <div class="tile">
            <h2 class="tile__label">Meeting point</h2>
            <p class="tile__value">{event.location}</p>
          </div>
        </div>
        <section class="detail__section">
          <h2>Details &amp; what to bring</h2>
          <p class="pre-line">{event.description}</p>
        </section>
        {isUpcoming(event, now) && (
          <ShareLink
            title={event.title}
            url={`${window.location.origin}/events/${encodeURIComponent(event.event_id)}`}
          />
        )}
        <p class="muted detail__posted">Posted {postedDate(event.created_at)}</p>
        <BackLink />
      </article>
    </div>
  )
}
