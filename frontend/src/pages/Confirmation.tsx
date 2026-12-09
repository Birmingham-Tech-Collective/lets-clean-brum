import { useEffect, useRef, useState } from 'preact/hooks'
import { longDateTime, parseLocal } from '../domain/dates'
import type { CleanUpEvent } from '../domain/event'

interface Props {
  event: CleanUpEvent
  onPostAnother: (likeThis: boolean) => void
}

export function Confirmation({ event, onPostAnother }: Props) {
  const url = `${window.location.origin}/events/${encodeURIComponent(event.event_id)}`
  const when = parseLocal(event.date_time)
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The form has gone: move focus to the news, so it's announced and keyboard users start here.
  useEffect(() => headingRef.current?.focus(), [])
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied('copied')
    } catch {
      setCopied('failed')
    }
  }

  async function share() {
    try {
      await navigator.share({ title: event.title, url })
    } catch {
      // The person closed the share sheet; nothing to do.
    }
  }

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

        <div class="share">
          <label class="field__label" for="event-link">
            Link to share
          </label>
          <input id="event-link" class="input" type="text" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
          <div class="share__actions">
            <button type="button" class="button button--secondary" onClick={copy}>
              Copy link
            </button>
            {canShare && (
              <button type="button" class="button button--secondary" onClick={share}>
                Share…
              </button>
            )}
            <span role="status" class="share__status">
              {copied === 'copied' ? 'Link copied' : copied === 'failed' ? 'Couldn’t copy: select the link and copy it' : ''}
            </span>
          </div>
        </div>

        <p>You don't need to keep anything. You'll find it any time under Clean-ups, in date order.</p>

        <div class="confirmation__actions">
          <a class="button button--primary" href={`/events/${encodeURIComponent(event.event_id)}`}>
            View your clean-up
          </a>
          <button type="button" class="button button--secondary" onClick={() => onPostAnother(true)}>
            Post another like this
          </button>
          <button type="button" class="button button--secondary" onClick={() => onPostAnother(false)}>
            Post another
          </button>
        </div>
        <p class="reference">Reference: {event.event_id}</p>
      </div>
    </div>
  )
}
