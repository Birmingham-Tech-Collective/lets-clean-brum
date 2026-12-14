import { useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { isUnauthorised } from '../api'
import { LoadError, Loading } from '../components/States'
import { EventForm } from '../components/EventForm'
import type { CleanUpEvent } from '../domain/event'
import { MAX_LENGTHS } from '../domain/event'
import { clearDraft, loadDraft, saveDraft } from '../domain/draft'
import type { Report } from '../domain/report'
import { combineDateTime, EMPTY_VALUES, type OrganiseValues } from '../domain/validation'
import { cleanWhatsAppUrl } from '../domain/whatsapp'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'
import { signInPath, useRequireSignIn } from '../hooks/useRequireSignIn'
import { Confirmation } from './Confirmation'

/** What a report fills in: a title that says what it is for, and the report's own place and details. */
function prefillFrom(report: Report): OrganiseValues {
  return {
    ...EMPTY_VALUES,
    title: `Clean-up: ${report.title}`.slice(0, MAX_LENGTHS.title),
    location: report.location.slice(0, MAX_LENGTHS.location),
    // The same place, unless the text had to be cut short.
    place_id: report.location.length <= MAX_LENGTHS.location ? (report.place_id ?? '') : '',
    description: report.description.slice(0, MAX_LENGTHS.description),
  }
}

/**
 * Posting a clean-up needs an account (it keeps spam out). A guest is sent to sign in and comes
 * back here; whatever has been typed is kept in sessionStorage the whole time, so a sign-in that
 * lapses mid-way doesn't lose the form either.
 *
 * `/organise?report=<id>` starts from a litter report: its details fill the form, and the
 * clean-up is posted with that report's id so the report becomes "planned".
 */
export function OrganisePage() {
  const api = useEventsApi()
  const user = useRequireSignIn()
  const { query } = useLocation()
  const reportId = query.report || null
  const [state, reload] = useLoad(
    () => (reportId ? api.getReport(reportId) : Promise.resolve(null)),
    `${reportId ?? ''}:${user?.user_id ?? ''}`,
  )
  useDocumentTitle('Organise a clean-up')

  if (!user) return <Loading label="Taking you to sign in…" />
  if (reportId && state.status === 'loading') return <Loading label="Loading the report…" />
  // Not being able to reach the server is not the same as the report being unavailable: don't
  // start an unlinked clean-up behind the person's back.
  if (reportId && state.status === 'error') {
    return (
      <div class="container container--form">
        <h1 class="page-title">Organise a clean-up</h1>
        <LoadError error={state.error} onRetry={reload} />
      </div>
    )
  }
  // A report that can't be loaded just means starting from a blank form, with a note saying so.
  const report = state.status === 'ready' && state.data?.status === 'open' && !state.data.hidden ? state.data : null
  const unusable = reportId !== null && !report
  return <OrganiseFlow key={report?.report_id ?? ''} report={report} unusable={unusable} userName={user.name} />
}

function OrganiseFlow({ report, unusable, userName }: { report: Report | null; unusable: boolean; userName: string }) {
  const api = useEventsApi()
  const { route } = useLocation()
  const reportId = report?.report_id ?? null
  const [draft] = useState(() => loadDraft(reportId))
  const [restored, setRestored] = useState(draft !== null)
  const [values, setValues] = useState<OrganiseValues>(draft ?? (report ? prefillFrom(report) : EMPTY_VALUES))
  const [created, setCreated] = useState<CleanUpEvent | null>(null)
  useDocumentTitle(created ? 'Your clean-up is live' : 'Organise a clean-up')

  if (created) {
    return (
      <Confirmation
        event={created}
        onPostAnother={() => {
          setValues(EMPTY_VALUES)
          setRestored(false)
          setCreated(null)
          // That report now has a clean-up: the next one starts plain, without ?report=.
          if (reportId) route('/organise', true)
          window.scrollTo?.(0, 0)
        }}
      />
    )
  }

  async function post(v: OrganiseValues) {
    const whatsapp = cleanWhatsAppUrl(v.whatsapp)
    try {
      const event = await api.create({
        title: v.title,
        description: v.description,
        location: v.location,
        date_time: combineDateTime(v),
        ...(reportId ? { report_id: reportId } : {}),
        ...(whatsapp ? { whatsapp_url: whatsapp } : {}),
        ...(v.place_id ? { place_id: v.place_id } : {}),
      })
      clearDraft()
      setCreated(event)
      window.scrollTo?.(0, 0)
    } catch (error) {
      // The sign-in has run out. The draft is already saved, so it'll be here when they're back.
      if (isUnauthorised(error)) {
        route(signInPath(reportId ? `/organise?report=${encodeURIComponent(reportId)}` : '/organise'), true)
      } else throw error
    }
  }

  return (
    <div class="container container--form">
      <h1 class="page-title">Organise a clean-up</h1>
      <p class="lead">Tell people where to meet and when. It goes live straight away.</p>

      {unusable && (
        <p class="notice" role="status">
          That report isn't available for a new clean-up (it may already have one, or have been removed), so this form
          starts empty.
        </p>
      )}

      <EventForm
        values={values}
        onValues={(next) => {
          setValues(next)
          saveDraft(next, reportId)
        }}
        submitLabel="Post clean-up"
        busyLabel="Posting…"
        onSubmit={post}
        intro={
          <>
            {report && (
              <p class="notice" role="status">
                From report: <a href={`/reports/${encodeURIComponent(report.report_id)}`}>{report.title}</a>. We've filled in
                the details, so change anything you like and pick a date.
              </p>
            )}
            {restored ? (
              <p class="notice" role="status">
                Welcome back, we've kept what you'd typed.
              </p>
            ) : (
              <p class="muted">Posting as {userName}. You'll be able to edit or cancel it afterwards.</p>
            )}
          </>
        }
      />
    </div>
  )
}
