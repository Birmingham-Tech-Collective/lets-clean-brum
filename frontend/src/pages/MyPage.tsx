import type { ComponentChildren } from 'preact'
import { EventList } from '../components/EventRow'
import { LoadError, Loading } from '../components/States'
import type { CleanUpEvent } from '../domain/event'
import { splitEvents } from '../domain/listing'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'
import { useLocalNow } from '../hooks/useNow'
import { useRequireSignIn } from '../hooks/useRequireSignIn'
import type { AuthUser } from '../domain/account'

function Section({ title, events, empty }: { title: string; events: CleanUpEvent[]; empty: ComponentChildren }) {
  const now = useLocalNow()
  const { upcoming, finished } = splitEvents(events, now)
  return (
    <section class="section" aria-labelledby={`${title}-heading`.replace(/\W+/g, '-')}>
      <h2 id={`${title}-heading`.replace(/\W+/g, '-')}>{title}</h2>
      {events.length === 0 && <p class="muted">{empty}</p>}
      {upcoming.length > 0 && <EventList events={upcoming} now={now} />}
      {finished.length > 0 && (
        <>
          <h3 class="group__title">Finished or cancelled</h3>
          <EventList events={finished} now={now} />
        </>
      )}
    </section>
  )
}

function Lists({ user }: { user: AuthUser }) {
  const api = useEventsApi()
  const [state, reload] = useLoad(
    async () => {
      const [organised, signups] = await Promise.all([api.myEvents(), api.mySignups()])
      return { organised, going: signups.map((s) => s.event) }
    },
    user.user_id,
  )
  if (state.status === 'loading') return <Loading label="Loading your clean-ups…" />
  if (state.status === 'error') return <LoadError error={state.error} onRetry={reload} />
  return (
    <>
      <Section
        title="Clean-ups you're organising"
        events={state.data.organised}
        empty={
          <>
            You haven't posted one yet. <a href="/organise">Organise a clean-up</a>.
          </>
        }
      />
      <Section
        title="Clean-ups you're going to"
        events={state.data.going}
        empty={
          <>
            You haven't signed up to any yet. <a href="/events">Find a clean-up</a>.
          </>
        }
      />
    </>
  )
}

/** /my: the clean-ups you've posted and the ones you're going to. */
export function MyPage() {
  const user = useRequireSignIn()
  useDocumentTitle('My clean-ups')
  if (!user) return <Loading label="Taking you to sign in…" />
  return (
    <div class="container">
      <div class="admin-head">
        <h1 class="page-title">My clean-ups</h1>
        <p class="muted">Signed in as {user.name} ({user.email}).</p>
      </div>
      <Lists user={user} />
    </div>
  )
}
