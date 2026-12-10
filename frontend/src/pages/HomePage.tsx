import { useEffect, useState } from 'preact/hooks'
import { useEventsApi } from '../hooks/useEventsApi'
import { EventList } from '../components/EventRow'
import { LoadError, Loading } from '../components/States'
import { ACCOUNT_DELETED_MESSAGE, takeAccountDeletedFlag } from '../domain/accountNotice'
import { splitEvents } from '../domain/listing'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useLoad } from '../hooks/useLoad'
import { useLocalNow } from '../hooks/useNow'

export function HomePage() {
  const api = useEventsApi()
  const now = useLocalNow()
  const [state, reload] = useLoad(() => api.list())
  const [notice, setNotice] = useState('')
  // The region below is on the page from the first render and its text is filled in afterwards,
  // which is what makes screen readers announce it. The flag (set when sign-out went via Cognito)
  // is cleared as it's taken, and ?account=deleted is removed from the address, so a reload
  // doesn't show the notice again.
  useEffect(() => {
    const fromFlag = takeAccountDeletedFlag()
    const url = new URL(window.location.href)
    const fromQuery = url.searchParams.get('account') === 'deleted'
    if (fromQuery) {
      url.searchParams.delete('account')
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
    }
    if (fromFlag || fromQuery) setNotice(ACCOUNT_DELETED_MESSAGE)
  }, [])
  useDocumentTitle(null)

  return (
    <div class="container">
      <div role="status">{notice && <p class="notice notice--success">{notice}</p>}</div>
      <section class="hero">
        <p class="eyebrow">Birmingham litter picks</p>
        <h1 class="hero__title">An hour, a bin bag, and your neighbours.</h1>
        <p class="hero__lead">
          Find a clean-up near you and just turn up on the day. Running one yourself? Post it in under a minute with a
          free account. Spotted litter that needs clearing? Report it with a photo so someone can organise a clean-up.
        </p>
        <div class="hero__actions">
          <a class="button button--primary hero__organise" href="/organise">
            Organise a clean-up
          </a>
          <a class="button button--secondary hero__browse" href="/events">
            Browse all clean-ups
          </a>
          <a class="button button--secondary hero__report" href="/reports/new">
            Report litter
          </a>
        </div>
      </section>

      <section class="section" aria-labelledby="coming-up">
        <div class="section__head">
          <h2 id="coming-up">Coming up</h2>
          <a href="/events">See all clean-ups</a>
        </div>
        {state.status === 'loading' && <Loading label="Loading clean-ups…" />}
        {state.status === 'error' && <LoadError error={state.error} onRetry={reload} />}
        {state.status === 'ready' &&
          (() => {
            const next = splitEvents(state.data, now).upcoming.slice(0, 3)
            return next.length > 0 ? (
              <EventList events={next} now={now} />
            ) : (
              <p class="muted">
                No clean-ups scheduled yet. <a href="/organise">Organise the first one</a>.
              </p>
            )
          })()}
      </section>
    </div>
  )
}
