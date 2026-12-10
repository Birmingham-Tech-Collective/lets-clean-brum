import type { ComponentChildren } from 'preact'
/** The pages that emailed links open: /confirm?token=… and /unsubscribe?token=… */
import { useEffect, useRef, useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { ApiError } from '../api'
import { LoadError } from '../components/States'
import type { SignupNotice } from '../domain/account'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'

type Action = 'confirm' | 'unsubscribe'

type Phase =
  | { name: 'ready' }
  | { name: 'working' }
  | { name: 'done'; result: SignupNotice | 'invalid' }
  | { name: 'error'; error: Error }

/**
 * Waits for a button press before doing anything: some mail programs open every link in an email
 * to scan it, and that mustn't confirm or cancel anyone's sign-up. A missing token is a dead link.
 * The token is read once and then removed from the address bar, so it doesn't linger in history
 * or get shared by copying the URL.
 */
function useTokenAction(action: Action) {
  const api = useEventsApi()
  const { query } = useLocation()
  const [token] = useState(() => query.token ?? '')
  const [phase, setPhase] = useState<Phase>(token ? { name: 'ready' } : { name: 'done', result: 'invalid' })

  useEffect(() => {
    if (window.location.search) window.history.replaceState(window.history.state, '', window.location.pathname)
  }, [])

  async function run() {
    setPhase({ name: 'working' })
    try {
      const result = await (action === 'confirm' ? api.confirmSignup(token) : api.unsubscribe(token))
      setPhase({ name: 'done', result })
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 422)) {
        setPhase({ name: 'done', result: 'invalid' })
      } else {
        setPhase({ name: 'error', error: error instanceof Error ? error : new Error(String(error)) })
      }
    }
  }
  return [phase, run] as const
}

function Prompt({ title, children, button, busy, onClick }: { title: string; children: ComponentChildren; button: string; busy: boolean; onClick: () => void }) {
  return (
    <div class="container container--form">
      <div class="card confirmation">
        <h1 class="page-title">{title}</h1>
        {children}
        <div class="confirmation__actions">
          {/* aria-disabled rather than disabled, so keyboard focus stays on the button. */}
          <button type="button" class="button button--primary" aria-disabled={busy} onClick={() => !busy && onClick()}>
            {busy ? 'Just a moment…' : button}
          </button>
        </div>
      </div>
    </div>
  )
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
  const [phase, run] = useTokenAction('confirm')
  useDocumentTitle(phase.name === 'done' && phase.result !== 'invalid' ? "You're going" : 'Confirm your sign-up')

  if (phase.name === 'ready' || phase.name === 'working') {
    return (
      <Prompt title="Confirm you're coming" button="Confirm I'm coming" busy={phase.name === 'working'} onClick={run}>
        <p>One click and you're on the list. We'll email you if anything changes, and on the morning of the clean-up.</p>
      </Prompt>
    )
  }
  if (phase.name === 'error') {
    return (
      <div class="container container--form">
        <LoadError error={phase.error} onRetry={run} />
      </div>
    )
  }
  if (phase.result === 'invalid') {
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
  const notice = phase.result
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
  const [phase, run] = useTokenAction('unsubscribe')
  useDocumentTitle(phase.name === 'done' && phase.result !== 'invalid' ? "You're unsubscribed" : 'Unsubscribe')

  if (phase.name === 'ready' || phase.name === 'working') {
    return (
      <Prompt title="Unsubscribe" button="Stop emails about this clean-up" busy={phase.name === 'working'} onClick={run}>
        <p>Press the button and we'll stop emailing you about this clean-up.</p>
      </Prompt>
    )
  }
  if (phase.name === 'error') {
    return (
      <div class="container container--form">
        <LoadError error={phase.error} onRetry={run} />
      </div>
    )
  }
  if (phase.result === 'invalid') {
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
  const notice = phase.result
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
