import type { ComponentChildren } from 'preact'
import { monthShort, parseLocal, whenShort } from '../domain/dates'
import type { CleanUpEvent } from '../domain/event'
import { isOverdue } from '../domain/listing'
import type { LocalDateTime } from '../domain/dates'
import { StatusPill } from './StatusPill'

export function EventRow({
  event,
  now,
  action,
}: {
  event: CleanUpEvent
  now: LocalDateTime
  /** Something to offer beside the link, e.g. a Leave button. */
  action?: ComponentChildren
}) {
  const when = parseLocal(event.date_time)
  const overdue = isOverdue(event, now)
  return (
    <li>
      <a class="event-row" href={`/events/${encodeURIComponent(event.event_id)}`}>
        <span class="date-block" aria-hidden="true">
          <span class="date-block__month">{when ? monthShort(when) : '?'}</span>
          <span class="date-block__day">{when ? when.day : ''}</span>
        </span>
        <span class="event-row__body">
          <span class="event-row__title">{event.title}</span>
          <span class="event-row__when">{when ? whenShort(when) : event.date_time}</span>
          <span class="event-row__where">{event.location}</span>
        </span>
        {(event.status !== 'upcoming' || overdue) && (
          <span class="event-row__badge">
            <StatusPill status={event.status} overdue={overdue} />
          </span>
        )}
      </a>
      {action && <div class="event-row__action">{action}</div>}
    </li>
  )
}

export function EventList({
  events,
  now,
  renderAction,
}: {
  events: CleanUpEvent[]
  now: LocalDateTime
  renderAction?: (event: CleanUpEvent) => ComponentChildren
}) {
  return (
    <ul class="event-list">
      {events.map((event) => (
        <EventRow key={event.event_id} event={event} now={now} action={renderAction?.(event)} />
      ))}
    </ul>
  )
}
