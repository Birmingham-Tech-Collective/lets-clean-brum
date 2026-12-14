import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { ValidationError } from '../api'
import { useEventsApi } from '../hooks/useEventsApi'
import { type Report, type ReportErrors, type ReportValues, validateReport } from '../domain/report'
import { ErrorSummary } from './ErrorSummary'
import { REPORT_FIELD_ORDER, ReportFields } from './ReportFields'

/** Changing a report's title, place and description (the reporter while it's open, or a moderator). */
export function ReportEditForm({
  report,
  onSaved,
  onCancel,
}: {
  report: Report
  onSaved: (report: Report) => void
  onCancel: () => void
}) {
  const api = useEventsApi()
  const [values, setValues] = useState<ReportValues>({
    title: report.title,
    location: report.location,
    description: report.description,
    place_id: report.place_id ?? '',
  })
  const [errors, setErrors] = useState<ReportErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  // The Edit button that opened this has gone: start at the first field.
  useEffect(() => {
    document.getElementById('title')?.focus()
  }, [])

  async function submit(e: JSX.TargetedSubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    if (savingRef.current) return
    setFormError(null)
    const found = validateReport(values)
    setErrors(found)
    setAttempt((n) => n + 1)
    if (Object.keys(found).length > 0) return
    savingRef.current = true
    setSaving(true)
    try {
      onSaved(await api.updateReport(report.report_id, values))
    } catch (error) {
      if (error instanceof ValidationError) {
        const mapped: ReportErrors = {}
        for (const field of REPORT_FIELD_ORDER) if (error.fields[field]) mapped[field] = error.fields[field]
        if (Object.keys(mapped).length > 0) {
          setErrors(mapped)
          setAttempt((n) => n + 1)
        } else setFormError(Object.values(error.fields)[0] ?? 'Some details need fixing.')
      } else setFormError(error instanceof Error ? `Couldn't save: ${error.message}` : "Couldn't save. Try again.")
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const summary = REPORT_FIELD_ORDER.filter((f) => errors[f]).map((f) => ({ fieldId: f, message: errors[f]! }))
  return (
    <>
      <ErrorSummary items={summary} focusKey={attempt} />
      {formError && (
        <div class="notice notice--error" role="alert">
          {formError}
        </div>
      )}
      <form class="form" onSubmit={submit} noValidate aria-label="Edit this report">
        <ReportFields values={values} onValues={setValues} errors={errors} />
        <div class="form__actions">
          <button type="submit" class="button button--primary" aria-disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
          <button type="button" class="button button--secondary" onClick={onCancel}>
            Discard changes
          </button>
        </div>
      </form>
    </>
  )
}
