import { useEffect, useRef } from 'preact/hooks'
import { ShareButton } from '../components/ShareButton'
import { longDateTime, parseLocal } from '../domain/dates'
import type { CleanUpEvent } from '../domain/event'

interface Props {
  event: CleanUpEvent
  onPostAnother: () => void
}

export function Confirmation({ event, onPostAnother }: Props) {
  const url = `${window.location.origin}/events/${encodeURIComponent(event.event_id)}`
  const when = parseLocal(event.date_time)
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The form has gone: move focus to the news, so it's announced and keyboard users start here.
  useEffect(() => headingRef.current?.focus(), [])

  return (
    <div class="container container--form">
      <div class="card confirmation">
        <h1 class="page-title" ref={headingRef} tabIndex={-1}>
          Your clean-up is live
        </h1>
        <dl class="summary">
          <div>
            <dt>Clean-up</dt>
            <dd>{event.title}</dd>
          </div>
          <div>
            <dt>When</dt>
            <dd>{when ? longDateTime(when) : event.date_time}</dd>
          </div>
          <div>
            <dt>Meeting point</dt>
            <dd>{event.location}</dd>
          </div>
        </dl>

        <ShareButton title={event.title} url={url} labelled />

        <p>You don't need to keep anything. You'll find it any time under Clean-ups, in date order.</p>

        <div class="confirmation__actions">
          <a class="button button--primary" href={`/events/${encodeURIComponent(event.event_id)}`}>
            View your clean-up
          </a>
          <button type="button" class="button button--secondary" onClick={onPostAnother}>
            Post another clean-up
          </button>
        </div>
      </div>
    </div>
  )
}
