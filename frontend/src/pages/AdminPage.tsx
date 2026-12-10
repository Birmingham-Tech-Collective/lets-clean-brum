/**
 * /admin: for moderators (members of the Cognito `moderators` group). Linked only from a
 * moderator's account menu. Lists every event by date so spam and duplicates can be spotted, and
 * lets a moderator change an event's status or delete it. Everyone else gets a friendly message.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { ApiError } from '../api/EventsApi'
import { hasOutbox } from '../api/InMemoryEventsApi'
import { AdminReports } from '../components/AdminReports'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { MockOutbox } from '../components/MockOutbox'
import { StatusPill } from '../components/StatusPill'
import { LoadError, Loading } from '../components/States'
import { parseLocal, postedDateTime, shortDate, whenShort } from '../domain/dates'
import { type CleanUpEvent, type EventStatus, STATUS_LABELS, STATUSES } from '../domain/event'
import { isOverdue } from '../domain/listing'
import { useUser } from '../hooks/useAuth'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'
import { useLocalNow } from '../hooks/useNow'
import { signInPath } from '../hooks/useRequireSignIn'

type Filter = 'all' | 'overdue' | EventStatus

interface RowState {
  draft: EventStatus
  saving: boolean
  saved: boolean
  error: string | null
}

const firstLine = (text: string) => text.split('\n').find((line) => line.trim()) ?? ''

/** "Couldn't save: <reason>", with a nudge to try again unless the reason already says so. */
function failure(action: string, error: unknown): string {
  const reason = (error instanceof Error && error.message.trim()) || 'Something went wrong.'
  const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`
  return `Couldn't ${action}: ${sentence}${/try again/i.test(sentence) ? '' : ' Try again.'}`
}

export function AdminPage() {
  const user = useUser()
  const { url } = useLocation()
  if (user?.is_moderator) return <Moderation />
  return <ModeratorsOnly signedInAs={user?.name ?? null} next={url} />
}

function ModeratorsOnly({ signedInAs, next }: { signedInAs: string | null; next: string }) {
  useDocumentTitle('Moderators only')
  return (
    <div class="container container--form">
      <div class="card">
        <h1 class="page-title">Moderators only</h1>
        {signedInAs ? (
          <p>
            You're signed in as {signedInAs}, which isn't a moderator account. If you think it should be, ask a Birmingham
            Tech Collective volunteer.
          </p>
        ) : (
          <p>This page is for the volunteers who look after the clean-ups. If that's you, sign in to carry on.</p>
        )}
        <div class="confirmation__actions">
          {!signedInAs && (
            <a class="button button--primary" href={signInPath(next)}>
              Sign in
            </a>
          )}
          <a class="button button--secondary" href="/events">
            Browse clean-ups
          </a>
        </div>
      </div>
    </div>
  )
}

function Moderation() {
  const api = useEventsApi()
  const now = useLocalNow()
  const [state, reload] = useLoad(() => api.list())
  // Events saved on this page, by id, laid over what was loaded (so there's no extra render
  // where the list is empty while it's copied into state).
  const [updates, setUpdates] = useState<Record<string, CleanUpEvent>>({})
  const [rows, setRows] = useState<Record<string, RowState>>({})
  const [filter, setFilter] = useState<Filter>('all')
  // Rows saved since the filter last changed stay on screen even if they no longer match it, so
  // "Saved ✓" is seen and focus isn't lost while working down a filtered list.
  const [pinned, setPinned] = useState<Set<string>>(new Set())
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const [announcement, setAnnouncement] = useState('')
  const [confirming, setConfirming] = useState<CleanUpEvent | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deleteOpener = useRef<HTMLElement | null>(null)
  // A new object per delete, so deleting two identical duplicates in a row still moves focus.
  const [deleted, setDeleted] = useState<{ message: string } | null>(null)
  const deletedRef = useRef<HTMLParagraphElement>(null)

  // The Delete button that opened the dialog has gone with its row: focus the confirmation, which
  // also gets it read out.
  useEffect(() => {
    if (deleted) deletedRef.current?.focus()
  }, [deleted])
  useDocumentTitle('Admin')

  const events = useMemo(
    () =>
      state.status === 'ready'
        ? state.data
            .filter((e) => !removed.has(e.event_id))
            .map((e) => updates[e.event_id] ?? e)
            .sort((a, b) => a.date_time.localeCompare(b.date_time))
        : [],
    [state, updates, removed],
  )

  const rowFor = (event: CleanUpEvent): RowState =>
    rows[event.event_id] ?? { draft: event.status, saving: false, saved: false, error: null }
  const isUnsaved = (event: CleanUpEvent) => rowFor(event).draft !== event.status
  const unsavedCount = events.filter(isUnsaved).length

  // Warn before leaving with unsaved status changes: reloading or closing the tab, and following
  // a link inside the app (which doesn't fire beforeunload). Links that open a new tab are fine.
  useEffect(() => {
    if (unsavedCount === 0) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    const guardLinks = (e: MouseEvent) => {
      // Ctrl/Cmd/Shift-click and middle-click open a new tab or window: nothing is lost.
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      const link = (e.target as Element | null)?.closest?.('a[href]')
      if (!link || link.getAttribute('target') === '_blank') return
      if (!window.confirm('You have unsaved status changes. Leave this page without saving them?')) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    window.addEventListener('beforeunload', warn)
    window.addEventListener('click', guardLinks, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('click', guardLinks, true)
    }
  }, [unsavedCount])

  const patchRow = (id: string, patch: Partial<RowState>, event: CleanUpEvent) =>
    setRows((current) => ({ ...current, [id]: { ...(current[id] ?? rowFor(event)), ...patch } }))

  async function save(event: CleanUpEvent) {
    const row = rowFor(event)
    if (row.saving || row.draft === event.status) return
    const sent = row.draft
    patchRow(event.event_id, { saving: true, saved: false, error: null }, event)
    try {
      const updated = await api.updateStatus(event.event_id, sent)
      setUpdates((current) => ({ ...current, [updated.event_id]: updated }))
      setPinned((current) => new Set(current).add(updated.event_id))
      // If the moderator picked another status while this was saving, keep their new choice.
      setRows((current) => {
        const latest = current[event.event_id]
        const draft = latest && latest.draft !== sent ? latest.draft : updated.status
        return { ...current, [event.event_id]: { draft, saving: false, saved: true, error: null } }
      })
      setAnnouncement(`Saved: ${updated.title} is now ${STATUS_LABELS[updated.status]}`)
    } catch (error) {
      const message =
        error instanceof ApiError && error.status === 404
          ? 'This clean-up has been deleted. Reload the page to see the latest list.'
          : failure('save', error)
      patchRow(event.event_id, { saving: false, error: message }, event)
    }
  }

  async function confirmDelete() {
    if (!confirming) return
    const event = confirming
    setDeleting(true)
    setDeleteError(null)
    try {
      await api.remove(event.event_id)
    } catch (error) {
      const gone = error instanceof ApiError && error.status === 404
      if (!gone) {
        setDeleting(false)
        setDeleteError(failure('delete', error))
        return
      }
      // Already deleted (by another moderator, say): the outcome is the same.
    }
    const when = parseLocal(event.date_time)
    const message = `Deleted: ${event.title} (${when ? shortDate(when) : event.date_time})`
    setRemoved((current) => new Set(current).add(event.event_id))
    setRows((current) => {
      const next = { ...current }
      delete next[event.event_id]
      return next
    })
    setDeleting(false)
    setConfirming(null)
    setDeleted({ message })
  }

  const matchesFilter = (e: CleanUpEvent, f: Filter) =>
    f === 'all' ? true : f === 'overdue' ? isOverdue(e, now) : e.status === f

  const changeFilter = (next: Filter) => {
    setFilter(next)
    setPinned(new Set())
    const count = events.filter((e) => matchesFilter(e, next)).length
    setAnnouncement(
      count === 0 ? 'Nothing matches this filter' : `Showing ${count} ${count === 1 ? 'clean-up' : 'clean-ups'}`,
    )
  }

  const visible = events.filter(
    (e) => pinned.has(e.event_id) || matchesFilter(e, filter),
  )
  const overdueCount = events.filter((e) => isOverdue(e, now)).length

  return (
    <div class="container">
      <div class="admin-head">
        <h1 class="page-title">Manage clean-ups</h1>
        <p class="muted">
          Change a clean-up's status, or spot spam and duplicates. Titles open in a new tab. Anyone signed up is emailed
          when a clean-up is cancelled or deleted.
        </p>
      </div>

      <p class="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>

      {deleted && (
        <p class="notice notice--success" ref={deletedRef} tabIndex={-1}>
          {deleted.message}
        </p>
      )}

      {state.status === 'loading' && <Loading label="Loading clean-ups…" />}
      {state.status === 'error' && <LoadError error={state.error} onRetry={reload} />}
      {state.status === 'ready' && (
        <>
          <div class="admin-toolbar">
            <div class="field">
              <label class="field__label" for="status-filter">
                Show
              </label>
              <select
                id="status-filter"
                class="input select"
                value={filter}
                onChange={(e) => changeFilter(e.currentTarget.value as Filter)}
              >
                <option value="all">All clean-ups ({events.length})</option>
                <option value="overdue">Date passed, still Upcoming ({overdueCount})</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]} ({events.filter((e) => e.status === s).length})
                  </option>
                ))}
              </select>
            </div>
            {unsavedCount > 0 && (
              <p class="admin-toolbar__unsaved">
                {unsavedCount === 1 ? '1 unsaved change' : `${unsavedCount} unsaved changes`}
              </p>
            )}
          </div>

          {visible.length === 0 ? (
            <p class="state">
              {events.length === 0 ? 'No clean-ups have been posted yet.' : 'Nothing matches this filter.'}
            </p>
          ) : (
            <ul class="admin-list">
              {visible.map((event) => {
                const row = rowFor(event)
                const when = parseLocal(event.date_time)
                const overdue = isOverdue(event, now)
                const unsaved = isUnsaved(event)
                const selectId = `status-${event.event_id}`
                const errorId = `error-${event.event_id}`
                return (
                  <li key={event.event_id} class={`admin-card${unsaved ? ' admin-card--unsaved' : ''}`}>
                    <div class="admin-card__info">
                      <div class="admin-card__tags">
                        <StatusPill status={event.status} />
                        {overdue && <span class="flag">Date passed, still Upcoming</span>}
                        {unsaved && <span class="flag flag--unsaved">Unsaved</span>}
                      </div>
                      <h2 class="admin-card__title">
                        <a href={`/events/${encodeURIComponent(event.event_id)}`} target="_blank" rel="noopener">
                          {event.title}
                          <span class="visually-hidden"> (opens in a new tab)</span>
                        </a>
                      </h2>
                      <p class="admin-card__when">{when ? whenShort(when) : event.date_time}</p>
                      <p>{event.location}</p>
                      <p class="admin-card__desc">{firstLine(event.description)}</p>
                      <p class="muted admin-card__posted">Posted {postedDateTime(event.created_at)}</p>
                    </div>

                    <div class="admin-card__actions">
                      <div class="admin-card__status">
                        <label class="field__label" for={selectId}>
                          Status<span class="visually-hidden"> of {event.title}</span>
                        </label>
                        <select
                          id={selectId}
                          class="input select"
                          value={row.draft}
                          aria-describedby={row.error ? errorId : undefined}
                          onChange={(e) =>
                            patchRow(
                              event.event_id,
                              { draft: e.currentTarget.value as EventStatus, saved: false, error: null },
                              event,
                            )
                          }
                        >
                          {STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {STATUS_LABELS[s]}
                            </option>
                          ))}
                        </select>
                        {/* aria-disabled rather than disabled, so keyboard focus stays on the
                            button through a save (a disabled button drops focus to the page). */}
                        <button
                          type="button"
                          class="button button--primary admin-card__save"
                          aria-disabled={!unsaved || row.saving}
                          onClick={() => save(event)}
                        >
                          {row.saving ? 'Saving…' : 'Save'}
                          <span class="visually-hidden"> status of {event.title}</span>
                        </button>
                        {row.saved && !unsaved && <span class="saved">Saved ✓</span>}
                        {row.saved && !unsaved && !matchesFilter(event, filter) && (
                          <span class="muted saved__note">No longer matches this filter</span>
                        )}
                      </div>
                      {row.error && (
                        <p id={errorId} class="field__error" role="alert">
                          {row.error}
                        </p>
                      )}
                      <button
                        type="button"
                        class="button button--secondary button--small admin-card__delete"
                        onClick={(e) => {
                          deleteOpener.current = e.currentTarget
                          setDeleteError(null)
                          setDeleted(null)
                          setConfirming(event)
                        }}
                      >
                        Delete<span class="visually-hidden"> {event.title}</span>
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}

      <AdminReports />

      {hasOutbox(api) && <MockOutbox api={api} />}

      {confirming &&
        (() => {
          const when = parseLocal(confirming.date_time)
          return (
            <ConfirmDialog
              title="Delete this clean-up?"
              confirmLabel="Yes, delete"
              cancelLabel="Keep it"
              busyLabel="Deleting…"
              busy={deleting}
              error={deleteError}
              returnFocusTo={deleteOpener.current}
              onConfirm={confirmDelete}
              onCancel={() => setConfirming(null)}
            >
              <dl class="summary">
                <div>
                  <dt>Clean-up</dt>
                  <dd>{confirming.title}</dd>
                </div>
                <div>
                  <dt>When</dt>
                  <dd>{when ? whenShort(when) : confirming.date_time}</dd>
                </div>
                <div>
                  <dt>Meeting point</dt>
                  <dd>{confirming.location}</dd>
                </div>
                <div>
                  <dt>Posted</dt>
                  <dd>{postedDateTime(confirming.created_at)}</dd>
                </div>
              </dl>
              <p class="dialog__warning">This can't be undone.</p>
            </ConfirmDialog>
          )
        })()}
    </div>
  )
}
