/**
 * The reports half of /admin: every report, hidden ones included. A moderator can hide or unhide
 * one, set its status to open or cleaned (planned happens by organising a clean-up), delete it, or
 * delete one of its photos. Each destructive action asks first.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { ApiError } from '../api/EventsApi'
import { postedDateTime } from '../domain/dates'
import {
  FORMER_MEMBER,
  photoAlt,
  REPORT_STATUS_LABELS,
  type Report,
  type SettableStatus,
  SETTABLE_STATUSES,
} from '../domain/report'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'
import { ConfirmDialog } from './ConfirmDialog'
import { ReportStatusPill } from './ReportStatusPill'
import { LoadError, Loading } from './States'

type Confirming = { kind: 'report'; report: Report } | { kind: 'photo'; report: Report; photoId: string; number: number }

const firstLine = (text: string) => text.split('\n').find((line) => line.trim()) ?? ''

function failure(action: string, error: unknown): string {
  const reason = (error instanceof Error && error.message.trim()) || 'Something went wrong.'
  const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`
  return `Couldn't ${action}: ${sentence}${/try again/i.test(sentence) ? '' : ' Try again.'}`
}

export function AdminReports() {
  const api = useEventsApi()
  const [state, reload] = useLoad(() => api.listReports({ includeHidden: true }))
  // Reports changed on this page, by id, laid over what was loaded; deleted ones are dropped.
  const [updates, setUpdates] = useState<Record<string, Report>>({})
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const [drafts, setDrafts] = useState<Record<string, SettableStatus>>({})
  const [pending, setPending] = useState<Set<string>>(new Set())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [announcement, setAnnouncement] = useState('')
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const [done, setDone] = useState<{ message: string } | null>(null)
  const doneRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (done) doneRef.current?.focus()
  }, [done])

  const reports = useMemo(
    () => (state.status === 'ready' ? state.data.filter((r) => !removed.has(r.report_id)).map((r) => updates[r.report_id] ?? r) : []),
    [state, updates, removed],
  )

  const setBusy = (id: string, on: boolean) =>
    setPending((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  async function change(report: Report, changes: { hidden?: boolean; status?: SettableStatus }, announce: (r: Report) => string) {
    if (pending.has(report.report_id)) return
    setBusy(report.report_id, true)
    setErrors((current) => ({ ...current, [report.report_id]: '' }))
    try {
      const updated = await api.updateReport(report.report_id, changes)
      setUpdates((current) => ({ ...current, [updated.report_id]: updated }))
      setDrafts((current) => {
        const next = { ...current }
        delete next[report.report_id]
        return next
      })
      setAnnouncement(announce(updated))
    } catch (error) {
      const message =
        error instanceof ApiError && error.status === 404
          ? 'This report has been deleted. Reload the page to see the latest list.'
          : failure('save', error)
      setErrors((current) => ({ ...current, [report.report_id]: message }))
    } finally {
      setBusy(report.report_id, false)
    }
  }

  async function confirmDelete() {
    if (!confirming) return
    const { report } = confirming
    setDeleting(true)
    setDeleteError(null)
    try {
      if (confirming.kind === 'report') await api.deleteReport(report.report_id)
      else await api.deleteReportPhoto(report.report_id, confirming.photoId)
    } catch (error) {
      // Already gone (another moderator got there first): the outcome is the same.
      if (!(error instanceof ApiError && error.status === 404)) {
        setDeleting(false)
        setDeleteError(failure('delete', error))
        return
      }
    }
    if (confirming.kind === 'report') {
      setRemoved((current) => new Set(current).add(report.report_id))
      setDone({ message: `Deleted report: ${report.title}` })
    } else {
      const photoId = confirming.photoId
      setUpdates((current) => ({
        ...current,
        [report.report_id]: { ...(current[report.report_id] ?? report), photos: (current[report.report_id] ?? report).photos.filter((p) => p.photo_id !== photoId) },
      }))
      setDone({ message: `Deleted photo ${confirming.number} of ${report.title}` })
    }
    setDeleting(false)
    setConfirming(null)
  }

  const ask = (what: Confirming) => (e: Event) => {
    opener.current = e.currentTarget as HTMLElement
    setDeleteError(null)
    setDone(null)
    setConfirming(what)
  }

  return (
    <section class="section" aria-labelledby="admin-reports-heading">
      <div class="admin-head">
        <h2 id="admin-reports-heading">Manage reports</h2>
        <p class="muted">
          Hide a report to take it off the public list (the reporter and moderators can still open it), or delete it, or
          one of its photos, if it shouldn't be here. Hidden reports are included below.
        </p>
      </div>
      <p class="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>
      {done && (
        <p class="notice notice--success" ref={doneRef} tabIndex={-1}>
          {done.message}
        </p>
      )}
      {state.status === 'loading' && <Loading label="Loading reports…" />}
      {state.status === 'error' && <LoadError error={state.error} onRetry={reload} />}
      {state.status === 'ready' &&
        (reports.length === 0 ? (
          <p class="state">No reports have been posted yet.</p>
        ) : (
          <ul class="admin-list">
            {reports.map((report) => {
              const id = report.report_id
              const draft = drafts[id] ?? (report.status === 'planned' ? undefined : report.status)
              const changed = draft !== undefined && draft !== report.status
              const busy = pending.has(id)
              const selectId = `report-status-${id}`
              return (
                <li key={id} class="admin-card">
                  <div class="admin-card__info">
                    <div class="admin-card__tags">
                      <ReportStatusPill status={report.status} />
                      {report.hidden && <span class="flag">Hidden</span>}
                    </div>
                    <h3 class="admin-card__title">
                      <a href={`/reports/${encodeURIComponent(id)}`} target="_blank" rel="noopener">
                        {report.title}
                        <span class="visually-hidden"> (opens in a new tab)</span>
                      </a>
                    </h3>
                    <p>{report.location}</p>
                    <p class="admin-card__desc">{firstLine(report.description)}</p>
                    <p class="muted admin-card__posted">
                      Reported by {report.reporter_name ?? FORMER_MEMBER} · {postedDateTime(report.created_at)}
                    </p>
                    {report.photos.length > 0 && (
                      <ul class="admin-photos">
                        {report.photos.map((photo, index) => (
                          <li key={photo.photo_id} class="admin-photos__item">
                            <img class="admin-photos__image" src={photo.url} alt={photoAlt(index, report.title)} loading="lazy" />
                            <button
                              type="button"
                              class="button button--secondary button--small"
                              aria-label={`Delete photo ${index + 1} of ${report.title}`}
                              onClick={ask({ kind: 'photo', report, photoId: photo.photo_id, number: index + 1 })}
                            >
                              Delete photo
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div class="admin-card__actions">
                    <div class="admin-card__status">
                      <label class="field__label" for={selectId}>
                        Status<span class="visually-hidden"> of {report.title}</span>
                      </label>
                      <select
                        id={selectId}
                        class="input select"
                        value={draft ?? 'planned'}
                        onChange={(e) => setDrafts((current) => ({ ...current, [id]: e.currentTarget.value as SettableStatus }))}
                      >
                        {report.status === 'planned' && draft === undefined && (
                          <option value="planned" disabled>
                            {REPORT_STATUS_LABELS.planned}
                          </option>
                        )}
                        {SETTABLE_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {REPORT_STATUS_LABELS[s]}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        class="button button--primary admin-card__save"
                        aria-disabled={!changed || busy}
                        onClick={() =>
                          changed &&
                          change(report, { status: draft }, (r) => `Saved: ${r.title} is now ${REPORT_STATUS_LABELS[r.status]}`)
                        }
                      >
                        {busy ? 'Saving…' : 'Save'}
                        <span class="visually-hidden"> status of {report.title}</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      class="button button--secondary button--small"
                      aria-disabled={busy}
                      onClick={() =>
                        change(report, { hidden: !report.hidden }, (r) => (r.hidden ? `${r.title} is now hidden` : `${r.title} is visible again`))
                      }
                    >
                      {report.hidden ? 'Unhide' : 'Hide'}
                      <span class="visually-hidden"> {report.title}</span>
                    </button>
                    <button type="button" class="button button--secondary button--small" onClick={ask({ kind: 'report', report })}>
                      Delete<span class="visually-hidden"> report {report.title}</span>
                    </button>
                    {errors[id] && (
                      <p class="field__error" role="alert">
                        {errors[id]}
                      </p>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        ))}

      {confirming && (
        <ConfirmDialog
          title={confirming.kind === 'report' ? 'Delete this report?' : `Delete photo ${confirming.number}?`}
          confirmLabel={confirming.kind === 'report' ? 'Yes, delete the report' : 'Yes, delete the photo'}
          cancelLabel="Keep it"
          busyLabel="Deleting…"
          busy={deleting}
          error={deleteError}
          returnFocusTo={opener.current}
          onConfirm={confirmDelete}
          onCancel={() => setConfirming(null)}
        >
          {confirming.kind === 'report' ? (
            <p>
              <strong>{confirming.report.title}</strong> and all of its photos will be removed for good.
            </p>
          ) : (
            <p>
              Photo {confirming.number} of <strong>{confirming.report.title}</strong> will be removed for good.
            </p>
          )}
          <p class="dialog__warning">This can't be undone.</p>
        </ConfirmDialog>
      )}
    </section>
  )
}
