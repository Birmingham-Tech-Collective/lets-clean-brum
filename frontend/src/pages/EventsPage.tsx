import { useRef, useState } from 'preact/hooks'
import { useEventsApi } from '../hooks/useEventsApi'
import { EventList } from '../components/EventRow'
import { Empty, LoadError, Loading } from '../components/States'
import { groupByWeekend, matchesSearch, MAX_PAST_SHOWN, splitForListing } from '../domain/listing'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useLoad } from '../hooks/useLoad'
import { useLocalNow } from '../hooks/useNow'

export function EventsPage() {
  const api = useEventsApi()
  const now = useLocalNow()
  const [state, reload] = useLoad(() => api.list())
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  useDocumentTitle('Clean-ups')

  return (
    <div class="container">
      <h1 class="page-title">Clean-ups</h1>
      {state.status === 'loading' && <Loading label="Loading clean-ups…" />}
      {state.status === 'error' && <LoadError error={state.error} onRetry={reload} />}
      {state.status === 'ready' && state.data.length === 0 && (
        <Empty title="No clean-ups scheduled yet">
          <p>Be the first: it takes under a minute.</p>
          <a class="button button--primary" href="/organise">
            Organise a clean-up
          </a>
        </Empty>
      )}
      {state.status === 'ready' &&
        state.data.length > 0 &&
        (() => {
          const matching = state.data.filter((e) => matchesSearch(e, query))
          const { current, past } = splitForListing(matching, now)
          const groups = groupByWeekend(current, now)
          // Old clean-ups only appear when there's nothing current to show, so the page isn't bare.
          const shownPast = groups.length === 0 ? past.slice(0, MAX_PAST_SHOWN) : []
          return (
            <>
              <div class="search">
                <label class="field__label" for="search">
                  Search by name or place
                </label>
                <input
                  id="search"
                  ref={searchRef}
                  class="input"
                  type="search"
                  value={query}
                  onInput={(e) => setQuery(e.currentTarget.value)}
                  autocomplete="off"
                />
              </div>
              <p class="visually-hidden" role="status">
                {query ? `${matching.length} ${matching.length === 1 ? 'clean-up matches' : 'clean-ups match'} “${query}”` : ''}
              </p>

              <section class="section" aria-labelledby="upcoming">
                <h2 id="upcoming">Upcoming</h2>
                {groups.length === 0 && (
                  <p class="muted">
                    {query ? 'No upcoming clean-ups match your search.' : 'Nothing coming up right now.'}{' '}
                    {query && (
                      <button
                        type="button"
                        class="button button--secondary button--small"
                        onClick={() => {
                          setQuery('')
                          searchRef.current?.focus()
                        }}
                      >
                        Clear search
                      </button>
                    )}{' '}
                    <a href="/organise">Organise one</a>
                  </p>
                )}
                {groups.map((group) => (
                  <div class="group" key={group.label}>
                    <h3 class="group__title">{group.label}</h3>
                    <EventList events={group.events} now={now} />
                  </div>
                ))}
              </section>

              {shownPast.length > 0 && (
                <section class="section" aria-labelledby="past">
                  <h2 id="past">Past</h2>
                  <EventList events={shownPast} now={now} />
                </section>
              )}
            </>
          )
        })()}
    </div>
  )
}
