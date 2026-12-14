import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Ref } from 'preact'
import { BadgeCard } from '../components/BadgeCard'
import { DeleteAccountDialog } from '../components/DeleteAccountDialog'
import { LeaveDialog } from '../components/LeaveDialog'
import { NewBadgeSheet } from '../components/NewBadgeSheet'
import { EventList } from '../components/EventRow'
import { ReportList } from '../components/ReportCard'
import { LoadError, Loading } from '../components/States'
import { type Badge, badgeProgress, badgeSeenKey } from '../domain/badges'
import type { CleanUpEvent } from '../domain/event'
import { splitEvents } from '../domain/listing'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'
import { useLocalNow } from '../hooks/useNow'
import { useRequireSignIn } from '../hooks/useRequireSignIn'
import { useSignOut } from '../hooks/useSignOut'
import type { AuthUser } from '../domain/account'

function Section({
  title,
  events,
  empty,
  renderAction,
  headingRef,
}: {
  title: string
  events: CleanUpEvent[]
  empty: ComponentChildren
  /** Offered beside each upcoming clean-up in the list. */
  renderAction?: (event: CleanUpEvent) => ComponentChildren
  /** Given only to a heading that gets focus from script, which is what tabIndex -1 is for. */
  headingRef?: Ref<HTMLHeadingElement>
}) {
  const now = useLocalNow()
  const { upcoming, finished } = splitEvents(events, now)
  const id = `${title}-heading`.replace(/\W+/g, '-')
  return (
    <section class="section" aria-labelledby={id}>
      <h2 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
        {title}
      </h2>
      {events.length === 0 && <p class="muted">{empty}</p>}
      {upcoming.length > 0 && <EventList events={upcoming} now={now} renderAction={renderAction} />}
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
  const [leaving, setLeaving] = useState<CleanUpEvent | null>(null)
  const [left, setLeft] = useState<string[]>([])
  const [announcement, setAnnouncement] = useState('')
  const goingHeading = useRef<HTMLHeadingElement>(null)
  const [justLeft, setJustLeft] = useState(false)
  // The Leave button has gone, so put focus on the list it was in. Done after the dialog has
  // unmounted: the page behind a dialog is inert, and focus can't move into it.
  useEffect(() => {
    if (justLeft && !leaving) {
      goingHeading.current?.focus()
      setJustLeft(false)
    }
  }, [justLeft, leaving])
  if (state.status === 'loading') return <Loading label="Loading your clean-ups…" />
  if (state.status === 'error') return <LoadError error={state.error} onRetry={reload} />
  const going = state.data.going.filter((e) => !left.includes(e.event_id))

  function didLeave(event: CleanUpEvent) {
    setLeft((ids) => [...ids, event.event_id])
    setLeaving(null)
    setAnnouncement(`You've left ${event.title}.`)
    setJustLeft(true)
  }

  return (
    <>
      <p class="visually-hidden" role="status">
        {announcement}
      </p>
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
        events={going}
        headingRef={goingHeading}
        renderAction={(event) => (
          <button
            type="button"
            class="button button--secondary button--small"
            aria-label={`Leave ${event.title}`}
            onClick={() => setLeaving(event)}
          >
            Leave
          </button>
        )}
        empty={
          <>
            You haven't signed up to any yet. <a href="/events">Find a clean-up</a>.
          </>
        }
      />
      {leaving && (
        <LeaveDialog
          eventId={leaving.event_id}
          eventTitle={leaving.title}
          onLeft={() => didLeave(leaving)}
          onCancel={() => setLeaving(null)}
        />
      )}
    </>
  )
}

/** The highest badge this device has told the person about (0 for none), and remembering a new one. */
function seenTier(userId: string): number {
  try {
    const value = Number(window.localStorage.getItem(badgeSeenKey(userId)))
    return Number.isFinite(value) ? value : 0
  } catch {
    return 0 // storage blocked: the sheet may show again, which is harmless
  }
}

function rememberTier(userId: string, tier: number) {
  try {
    window.localStorage.setItem(badgeSeenKey(userId), String(tier))
  } catch {
    // as above
  }
}

/**
 * Your badges, at the top of the page. Loads on its own, so a failure here doesn't hide your
 * clean-ups. A badge earned since you last looked is announced once, in a sheet.
 */
function Badges({ user }: { user: AuthUser }) {
  const api = useEventsApi()
  const [state, reload] = useLoad(() => api.myProfile(), user.user_id)
  const [newBadge, setNewBadge] = useState<Badge | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const count = state.status === 'ready' ? state.data.cleanups : null

  // After the card has rendered, so the sheet can hand focus back to it when it closes.
  useEffect(() => {
    if (count === null) return
    const { current } = badgeProgress(count)
    if (current && current.at > seenTier(user.user_id)) {
      rememberTier(user.user_id, current.at)
      setNewBadge(current)
    }
  }, [count, user.user_id])

  if (state.status === 'loading') return <Loading label="Loading your badges…" />
  if (state.status === 'error') {
    const error = new Error(`Couldn't load your badges. ${state.error.message}`.trim())
    return <LoadError error={error} onRetry={reload} />
  }
  return (
    <>
      <BadgeCard profile={state.data} headingRef={heading} />
      {newBadge && <NewBadgeSheet badge={newBadge} returnFocusTo={heading.current} onClose={() => setNewBadge(null)} />}
    </>
  )
}

/** The litter reports you've posted, including any a moderator has hidden. */
function MyReports({ user }: { user: AuthUser }) {
  const api = useEventsApi()
  const [state, reload] = useLoad(() => api.myReports(), user.user_id)
  return (
    <section class="section" aria-labelledby="my-reports-heading">
      <h2 id="my-reports-heading">My reports</h2>
      {state.status === 'loading' && <Loading label="Loading your reports…" />}
      {state.status === 'error' && <LoadError error={state.error} onRetry={reload} />}
      {state.status === 'ready' &&
        (state.data.length === 0 ? (
          <p class="muted">
            You haven't reported any litter yet. <a href="/reports/new">Report litter</a>.
          </p>
        ) : (
          <ReportList reports={state.data} />
        ))}
    </section>
  )
}

/** Closing the account: what it does is spelled out in the dialog, and DELETE must be typed. */
function DeleteAccountSection() {
  const [confirming, setConfirming] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <section class="section" aria-labelledby="delete-account-heading">
      <h2 id="delete-account-heading">Delete my account</h2>
      <p>
        This removes your sign-ups, your badges and your sign-in, cancels any upcoming clean-ups you organise, and takes your name off the reports you posted (the reports and photos stay). See{' '}
        <a href="/privacy">how we use your details</a> for the full picture.
      </p>
      <button ref={button} type="button" class="button button--danger" onClick={() => setConfirming(true)}>
        Delete my account
      </button>
      {confirming && <DeleteAccountDialog returnFocusTo={button.current} onCancel={() => setConfirming(false)} />}
    </section>
  )
}

/** /my: your badges, the clean-ups you've posted and the ones you're going to. */
export function MyPage() {
  const user = useRequireSignIn()
  const signOut = useSignOut()
  useDocumentTitle('My clean-ups')
  if (!user) return <Loading label="Taking you to sign in…" />
  return (
    <div class="container">
      <div class="admin-head">
        <h1 class="page-title">My clean-ups</h1>
        <p class="muted account-line">Signed in as {user.name} ({user.email}).</p>
        <div class="account-actions">
          {user.is_moderator && (
            <a class="button button--secondary" href="/admin">
              Admin
            </a>
          )}
          <button type="button" class="button button--secondary" onClick={signOut}>
            Sign out
          </button>
        </div>
      </div>
      <Badges user={user} />
      <Lists user={user} />
      <MyReports user={user} />
      <DeleteAccountSection />
    </div>
  )
}
