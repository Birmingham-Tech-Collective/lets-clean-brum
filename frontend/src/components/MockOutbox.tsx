import { useState } from 'preact/hooks'
import type { InMemoryEventsApi } from '../api/InMemoryEventsApi'
import { postedDateTime } from '../domain/dates'

/**
 * Mock mode only: the emails the demo API "sent", newest first, so notifications can be seen
 * without a mail server. Re-reads the outbox whenever the page around it re-renders.
 */
export function MockOutbox({ api }: { api: InMemoryEventsApi }) {
  const [, refresh] = useState(0)
  const emails = api.outbox()
  return (
    <section class="section outbox" aria-labelledby="outbox-title">
      <div class="section__head">
        <h2 id="outbox-title">Emails sent (demo)</h2>
        {emails.length > 0 && (
          <button
            type="button"
            class="button button--secondary button--small"
            onClick={() => {
              api.clearOutbox()
              refresh((n) => n + 1)
            }}
          >
            Clear
          </button>
        )}
      </div>
      <p class="muted">
        In the real app these go out by email. In demo mode nothing leaves your browser, so they're listed here instead.
      </p>
      <p role="status" class="visually-hidden">
        {emails.length === 1 ? '1 email sent' : `${emails.length} emails sent`}
      </p>
      {emails.length === 0 ? (
        <p class="state">No emails yet. Sign up to a clean-up, or cancel one, and they'll appear here.</p>
      ) : (
        <ul class="outbox__list">
          {emails.map((email, i) => (
            <li key={email.id} class="outbox__email">
              <details open={i === 0}>
                <summary>
                  <strong>{email.subject}</strong>
                  <span class="outbox__meta">
                    To {email.to} · {postedDateTime(email.sent_at)}
                  </span>
                </summary>
                <p class="pre-line outbox__text">{email.text}</p>
                <ul class="outbox__links">
                  {email.links.map((link) => (
                    <li key={link.href}>
                      <a href={link.href}>{link.label}</a>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
