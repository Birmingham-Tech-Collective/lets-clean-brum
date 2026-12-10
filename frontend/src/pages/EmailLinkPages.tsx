import type { ComponentChildren } from 'preact'
/** The pages that emailed links open: /confirm?token=… and /unsubscribe?token=… */
import { useEffect, useRef } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { ApiError } from '../api'
import { LoadError, Loading } from '../components/States'
import type { SignupNotice } from '../domain/account'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'

type Action = 'confirm' | 'unsubscribe'

/** Runs the action once on arrival. A missing token is the same as a dead link. */
function useTokenAction(action: Action) {
  const api = useEventsApi()
  const { query } = useLocation()
  const token = query.token
  return useLoad<SignupNotice | 'invalid'>(async () => {
    if (!token) return 'invalid'
    try {
      return await (action === 'confirm' ? api.confirmSignup(token) : api.unsubscribe(token))
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 422)) return 'invalid'
      throw error
    }
  }, token)
}

function Result({ title, children }: { title: string; children: ComponentChildren }) {
  const heading = useRef<HTMLHeadingElement>(null)
  // The page has just changed from "working" to the answer: put focus on it, so it's read out.
  useEffect(() => heading.current?.focus(), [])
  return (
    <div class="container container--form">
      <div class="card confirmation">
        <h1 class="page-title" ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {children}
      </div>
    </div>
  )
}

const eventLink = (notice: SignupNotice) => `/events/${encodeURIComponent(notice.event_id)}`

export function ConfirmPage() {
  const [state, reload] = useTokenAction('confirm')
  useDocumentTitle(state.status === 'ready' && state.data !== 'invalid' ? "You're going" : 'Confirm your sign-up')

  if (state.status === 'loading') {
    return (
      <div class="container container--form">
        <Loading label="Confirming…" />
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
  if (state.data === 'invalid') {
    return (
      <Result title="This link doesn't work">
        <p>
          It may have expired (confirmation links last a week) or already been used. If you've confirmed already, you're
          all set. If not, sign up again from the clean-up's page and we'll send you a fresh link.
        </p>
        <div class="confirmation__actions">
          <a class="button button--primary" href="/events">
            Browse clean-ups
          </a>
        </div>
      </Result>
    )
  }
  const notice = state.data
  return (
    <Result title="You're going!">
      {notice.event_title ? (
        <p>
          You're signed up to <strong>{notice.event_title}</strong>. We'll email you if anything changes, and on the
          morning of the clean-up.
        </p>
      ) : (
        <p>Thanks for confirming, though that clean-up has since been removed.</p>
      )}
      <p class="muted">Every email we send has an unsubscribe link, if you change your mind.</p>
      <div class="confirmation__actions">
        {notice.event_title ? (
          <a class="button button--primary" href={eventLink(notice)}>
            See the clean-up
          </a>
        ) : (
          <a class="button button--primary" href="/events">
            Browse clean-ups
          </a>
        )}
      </div>
    </Result>
  )
}

export function UnsubscribePage() {
  const [state, reload] = useTokenAction('unsubscribe')
  useDocumentTitle(state.status === 'ready' && state.data !== 'invalid' ? "You're unsubscribed" : 'Unsubscribe')

  if (state.status === 'loading') {
    return (
      <div class="container container--form">
        <Loading label="Unsubscribing…" />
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
  if (state.data === 'invalid') {
    return (
      <Result title="Nothing to unsubscribe from">
        <p>
          This link has already been used, or it isn't quite right. If you've unsubscribed before, you won't get any
          more emails about that clean-up.
        </p>
        <div class="confirmation__actions">
          <a class="button button--primary" href="/events">
            Browse clean-ups
          </a>
        </div>
      </Result>
    )
  }
  const notice = state.data
  return (
    <Result title="You're unsubscribed">
      <p>
        {notice.event_title ? (
          <>
            You won't get emails about <strong>{notice.event_title}</strong>.
          </>
        ) : (
          "You won't get any more emails about that clean-up."
        )}
      </p>
      <p class="muted">Changed your mind? You can sign up again from the clean-up's page.</p>
      <div class="confirmation__actions">
        {notice.event_title ? (
          <a class="button button--primary" href={eventLink(notice)}>
            Back to the clean-up
          </a>
        ) : (
          <a class="button button--primary" href="/events">
            Browse clean-ups
          </a>
        )}
      </div>
    </Result>
  )
}
