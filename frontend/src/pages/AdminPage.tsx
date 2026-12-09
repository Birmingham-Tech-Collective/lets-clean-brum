/**
 * /admin: for moderators (Birmingham Tech Collective volunteers). Not linked from public pages;
 * moderators bookmark it. Lists every event by date so spam and duplicates can be spotted, and
 * lets a moderator change an event's status.
 */
import { useEffect, useState } from 'preact/hooks'
import { useEventsApi } from '../hooks/useEventsApi'
import { StatusPill } from '../components/StatusPill'
import { LoadError, Loading } from '../components/States'
import { parseLocal, postedDateTime, whenShort } from '../domain/dates'
import { type CleanUpEvent, type EventStatus, STATUS_LABELS, STATUSES } from '../domain/event'
import { isOverdue } from '../domain/listing'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useLoad } from '../hooks/useLoad'
import { useLocalNow } from '../hooks/useNow'

type Filter = 'all' | 'overdue' | EventStatus

interface RowState {
  draft: EventStatus
  saving: boolean
  saved: boolean
  error: string | null
}

const firstLine = (text: string) => text.split('\n').find((line) => line.trim()) ?? ''

export function AdminPage() {
  const api = useEventsApi()
  const now = useLocalNow()
  const [state, reload] = useLoad(() => api.list())
  const [events, setEvents] = useState<CleanUpEvent[]>([])
  const [rows, setRows] = useState<Record<string, RowState>>({})
  const [filter, setFilter] = useState<Filter>('all')
  const [announcement, setAnnouncement] = useState('')
  useDocumentTitle('Admin')

  useEffect(() => {
    if (state.status !== 'ready') return
    setEvents([...state.data].sort((a, b) => a.date_time.localeCompare(b.date_time)))
    setRows({})
  }, [state])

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
    const { draft } = rowFor(event)
    patchRow(event.event_id, { saving: true, saved: false, error: null }, event)
    try {
      const updated = await api.updateStatus(event.event_id, draft)
      setEvents((list) => list.map((e) => (e.event_id === updated.event_id ? updated : e)))
      patchRow(event.event_id, { draft: updated.status, saving: false, saved: true }, event)
      setAnnouncement(`Saved: ${updated.title} is now ${STATUS_LABELS[updated.status]}`)
      // Save becomes disabled again, which would drop focus to the page: put it back on the select.
      document.getElementById(`status-${event.event_id}`)?.focus()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Something went wrong'
      patchRow(event.event_id, { saving: false, error: `Couldn't save: ${message}. Try again.` }, event)
      setAnnouncement(`Couldn't save ${event.title}`)
    }
  }

  const visible = events.filter((e) =>
    filter === 'all' ? true : filter === 'overdue' ? isOverdue(e, now) : e.status === filter,
  )
  const overdueCount = events.filter((e) => isOverdue(e, now)).length

  return (
    <div class="container">
      <div class="admin-head">
        <h1 class="page-title">Manage clean-ups</h1>
        <p class="muted">
          Change a clean-up's status, or spot spam and duplicates. Titles open in a new tab.
        </p>
      </div>

      <p class="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>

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
                onChange={(e) => setFilter(e.currentTarget.value as Filter)}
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
              <p class="admin-toolbar__unsaved" role="status">
                {unsavedCount === 1 ? '1 unsaved change' : `${unsavedCount} unsaved changes`}
              </p>
            )}
          </div>

          {visible.length === 0 ? (
            <p class="state">{events.length === 0 ? 'No clean-ups have been posted yet.' : 'Nothing matches this filter.'}</p>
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
                        <button
                          type="button"
                          class="button button--primary admin-card__save"
                          disabled={!unsaved || row.saving}
                          onClick={() => save(event)}
                        >
                          {row.saving ? 'Saving…' : 'Save'}
                          <span class="visually-hidden"> status of {event.title}</span>
                        </button>
                        {row.saved && !unsaved && <span class="saved">Saved ✓</span>}
                      </div>
                      {row.error && (
                        <p id={errorId} class="field__error" role="alert">
                          {row.error}
                        </p>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
