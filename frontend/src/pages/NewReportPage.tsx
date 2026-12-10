import type { JSX } from 'preact'
import { useRef, useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { ApiError, isUnauthorised, ValidationError } from '../api'
import { ErrorSummary, type SummaryItem } from '../components/ErrorSummary'
import { PhotoPicker } from '../components/PhotoPicker'
import { REPORT_FIELD_ORDER, ReportFields } from '../components/ReportFields'
import { Loading } from '../components/States'
import { EMPTY_REPORT, type Report, type ReportErrors, type ReportValues, validateReport } from '../domain/report'
import { clearReportDraft, loadReportDraft, saveReportDraft } from '../domain/reportDraft'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { usePhotoUploads } from '../hooks/usePhotoUploads'
import { useResizer } from '../hooks/useResizer'
import { signInPath, useRequireSignIn } from '../hooks/useRequireSignIn'

/** The server's field names for a report, mapped onto this form's. */
function fromServer(fields: Record<string, string>): { errors: ReportErrors; photos?: string; other?: string } {
  const errors: ReportErrors = {}
  let photos: string | undefined
  let other: string | undefined
  for (const [name, message] of Object.entries(fields)) {
    if ((REPORT_FIELD_ORDER as string[]).includes(name)) errors[name as keyof ReportValues] = message
    else if (name === 'photo_ids') photos = message
    else other ??= message
  }
  return { errors, photos, other }
}

/**
 * Reporting needs an account (it keeps spam out). A guest is sent to sign in and comes back here;
 * what has been typed is kept in sessionStorage the whole time (the photos can't be, so they are
 * picked again).
 */
export function NewReportPage() {
  const api = useEventsApi()
  const resize = useResizer()
  const user = useRequireSignIn()
  const { route } = useLocation()
  const [draft] = useState(loadReportDraft)
  const [values, setValues] = useState<ReportValues>(draft ?? EMPTY_REPORT)
  const [errors, setErrors] = useState<ReportErrors>({})
  const [photoError, setPhotoError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [posting, setPosting] = useState(false)
  const postingRef = useRef(false)
  const [created, setCreated] = useState<Report | null>(null)
  const uploads = usePhotoUploads(api, resize)
  useDocumentTitle(created ? 'Your report is live' : 'Report litter')

  if (!user) return <Loading label="Taking you to sign in…" />

  if (created) {
    return (
      <div class="container container--detail">
        <div class="card" role="status">
          <h1 class="page-title">Thanks, your report is live</h1>
          <p>
            <strong>{created.title}</strong> is now on the list of reported litter. Anyone can organise a clean-up from it.
          </p>
          <div class="confirmation__actions">
            <a class="button button--primary" href={`/reports/${encodeURIComponent(created.report_id)}`}>
              See your report
            </a>
            <a class="button button--secondary" href="/reports">
              All reports
            </a>
          </div>
        </div>
      </div>
    )
  }

  async function submit(e: JSX.TargetedSubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    // Photos still on their way: the button says so, and does nothing until they've landed.
    if (postingRef.current || uploads.busy) return
    setFormError(null)
    const found = validateReport(values)
    const photoProblem = uploads.failed ? 'A photo has not uploaded. Retry it or remove it.' : undefined
    setErrors(found)
    setPhotoError(photoProblem)
    setAttempt((n) => n + 1)
    if (Object.keys(found).length > 0 || photoProblem) return

    postingRef.current = true
    setPosting(true)
    try {
      const report = await api.createReport({
        title: values.title,
        description: values.description,
        location: values.location,
        photo_ids: uploads.photoIds,
      })
      clearReportDraft()
      setCreated(report)
      window.scrollTo?.(0, 0)
    } catch (error) {
      if (isUnauthorised(error)) {
        route(signInPath('/reports/new'), true) // the draft is saved; the photos will need picking again
      } else if (error instanceof ValidationError) {
        const mapped = fromServer(error.fields)
        setErrors(mapped.errors)
        setPhotoError(mapped.photos)
        if (Object.keys(mapped.errors).length > 0 || mapped.photos) setAttempt((n) => n + 1)
        else setFormError(mapped.other ?? 'Some details need fixing. Please check the form.')
      } else if (error instanceof ApiError && error.status === 429) {
        setFormError(error.message || "You've posted as many reports as you can today. Try again tomorrow.")
      } else if (error instanceof ApiError && error.status === 409) {
        setFormError('A photo was already used. Remove it, add it again, and post the report.')
      } else {
        setFormError(error instanceof Error ? error.message : 'Something went wrong. Please try again.')
      }
    } finally {
      postingRef.current = false
      setPosting(false)
    }
  }

  const summary: SummaryItem[] = [
    ...REPORT_FIELD_ORDER.filter((f) => errors[f]).map((f) => ({ fieldId: f, message: errors[f]! })),
    ...(photoError ? [{ fieldId: 'photos', message: photoError }] : []),
  ]

  return (
    <div class="container container--form">
      <h1 class="page-title">Report litter</h1>
      <p class="lead">Tell people where the litter is, with a photo or two, so someone can organise a clean-up.</p>

      <ErrorSummary items={summary} focusKey={attempt} />
      {formError && (
        <div class="notice notice--error" role="alert">
          {formError}
        </div>
      )}
      {draft && (
        <p class="notice" role="status">
          Welcome back, we've kept what you'd typed. You'll need to add your photos again.
        </p>
      )}
      <form class="card form" onSubmit={submit} noValidate>
        <p class="form__note">Title, place and description are required. Photos are optional.</p>
        <ReportFields
          values={values}
          onValues={(next) => {
            setValues(next)
            saveReportDraft(next)
          }}
          errors={errors}
        />
        <PhotoPicker uploads={uploads} title={values.title} error={photoError} />
        <p class="muted">Posting as {user.name}. Your name is shown with the report.</p>
        <div class="form__actions">
          {/* aria-disabled rather than disabled, so keyboard focus stays on the button. */}
          <button type="submit" class="button button--primary" aria-disabled={posting || uploads.busy}>
            {posting ? 'Posting…' : uploads.busy ? 'Waiting for photos to upload…' : 'Post report'}
          </button>
          <a class="button button--secondary" href="/reports">
            Cancel
          </a>
        </div>
      </form>
    </div>
  )
}
