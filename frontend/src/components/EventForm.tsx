import type { JSX } from 'preact'
import { useRef, useState } from 'preact/hooks'
import { ValidationError } from '../api'
import { longDate, longDateTime, parseLocal, toIso } from '../domain/dates'
import { MAX_LENGTHS } from '../domain/event'
import { WHATSAPP_MAX_LENGTH } from '../domain/whatsapp'
import {
  combineDateTime,
  type FieldErrors,
  type OrganiseField,
  type OrganiseValues,
  validateOrganise,
} from '../domain/validation'
import { useLocalNow } from '../hooks/useNow'
import { ErrorSummary } from './ErrorSummary'
import { Field } from './Field'

const FIELD_ORDER: OrganiseField[] = ['title', 'description', 'location', 'date', 'time', 'whatsapp']

/** Maps the API's field names onto the form's. */
function fromServer(fields: Record<string, string>): FieldErrors {
  const errors: FieldErrors = {}
  for (const [name, message] of Object.entries(fields)) {
    const field: OrganiseField | null =
      name === 'date_time' ? 'date' : name === 'whatsapp_url' ? 'whatsapp' : (FIELD_ORDER as string[]).includes(name) ? (name as OrganiseField) : null
    if (field) errors[field] = message
  }
  return errors
}

interface Props {
  values: OrganiseValues
  onValues: (values: OrganiseValues) => void
  /** Wording for the button, and while it's working. */
  submitLabel: string
  busyLabel: string
  /**
   * Called with valid values. Throw ValidationError to show server-side field errors, or any other
   * error to show its message at the top of the form.
   */
  onSubmit: (values: OrganiseValues) => Promise<void>
  /** Editing: the clean-up's current `YYYY-MM-DDTHH:MM`. Re-saving it is fine even if it has passed. */
  currentDateTime?: string
  /** Something to show above the fields (e.g. "We've kept what you typed"). */
  intro?: JSX.Element | null
  /** A link beside the main button, e.g. "Discard changes". */
  secondary?: JSX.Element | null
}

/** The clean-up form, shared by Organise (new) and Edit (pre-filled). */
export function EventForm({ values, onValues, submitLabel, busyLabel, onSubmit, currentDateTime, intro, secondary }: Props) {
  const now = useLocalNow()
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [posting, setPosting] = useState(false)
  // A ref, not state: two submits in the same tick both see it straight away.
  const postingRef = useRef(false)

  const set = (field: OrganiseField) => (e: JSX.TargetedEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    onValues({ ...values, [field]: e.currentTarget.value })

  async function submit(e: JSX.TargetedSubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    if (postingRef.current) return
    setFormError(null)
    const found = validateOrganise(values, now)
    // Leaving a date that has already gone by alone is allowed when editing other details.
    if (currentDateTime && combineDateTime(values) === currentDateTime) {
      delete found.date
      delete found.time
    }
    setErrors(found)
    setAttempt((n) => n + 1)
    if (Object.keys(found).length > 0) return

    postingRef.current = true
    setPosting(true)
    try {
      await onSubmit(values)
    } catch (error) {
      const fieldErrors = error instanceof ValidationError ? fromServer(error.fields) : {}
      if (Object.keys(fieldErrors).length > 0) {
        setErrors(fieldErrors)
        setAttempt((n) => n + 1)
      } else if (error instanceof ValidationError) {
        setFormError(Object.values(error.fields)[0] ?? 'Some details need fixing. Please check the form.')
      } else {
        setFormError(error instanceof Error ? error.message : 'Something went wrong. Please try again.')
      }
    } finally {
      postingRef.current = false
      setPosting(false)
    }
  }

  const when = values.date && values.time ? parseLocal(combineDateTime(values)) : null
  // Date inputs don't show the weekday, so say it back (and it catches a wrong month or year).
  const parsedDay = values.date ? parseLocal(`${values.date}T00:00`) : null
  // Only once the year is complete: typing "1902" on the way to "2026" shouldn't be announced.
  const day = parsedDay && parsedDay.year >= 1000 ? parsedDay : null
  const summary = FIELD_ORDER.filter((f) => errors[f]).map((f) => ({ fieldId: f, message: errors[f]! }))
  const minDate = currentDateTime ? undefined : toIso(now).slice(0, 10)

  return (
    <>
      <ErrorSummary items={summary} focusKey={attempt} />
      {formError && (
        <div class="notice notice--error" role="alert">
          {formError}
        </div>
      )}
      {intro}

      <form class="card form" onSubmit={submit} noValidate>
        <p class="form__note">All fields are required except the details and the WhatsApp link.</p>

        <Field id="title" label="Name of your clean-up" hint="e.g. Friends of Cannon Hill Park monthly litter pick" error={errors.title}>
          {(describedBy, invalid) => (
            <input
              id="title"
              class="input"
              type="text"
              value={values.title}
              onInput={set('title')}
              maxLength={MAX_LENGTHS.title}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              autocomplete="off"
            />
          )}
        </Field>

        <Field
          id="description"
          label="Details & what to bring (optional)"
          hint="Roughly how long it lasts, what's provided (gloves, bags, grabbers), what to wear and who to look for. You can add this later."
          error={errors.description}
        >
          {(describedBy, invalid) => (
            <textarea
              id="description"
              class="input input--textarea"
              rows={5}
              value={values.description}
              onInput={set('description')}
              maxLength={MAX_LENGTHS.description}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
            />
          )}
        </Field>

        <Field
          id="location"
          label="Meeting point"
          hint="Be specific so people can find you, e.g. “Typhoo Wharf steps, Digbeth B9”."
          error={errors.location}
        >
          {(describedBy, invalid) => (
            <input
              id="location"
              class="input"
              type="text"
              value={values.location}
              onInput={set('location')}
              maxLength={MAX_LENGTHS.location}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              autocomplete="off"
            />
          )}
        </Field>

        <div class="form__row">
          <Field
            id="date"
            label="Date"
            hint="For example, 19/12/2026"
            error={errors.date}
            after={
              <p id="date-day" class="field__hint date-day">
                {day ? longDate(day) : ''}
              </p>
            }
          >
            {(describedBy, invalid) => (
              <input
                id="date"
                class="input input--date"
                type="date"
                min={minDate}
                value={values.date}
                onInput={set('date')}
                aria-describedby={[describedBy, day ? 'date-day' : '', when ? 'when-echo' : ''].filter(Boolean).join(' ') || undefined}
                aria-invalid={invalid || undefined}
              />
            )}
          </Field>
          <Field id="time" label="Start time" error={errors.time}>
            {(describedBy, invalid) => (
              <input
                id="time"
                class="input input--time"
                type="time"
                value={values.time}
                onInput={set('time')}
                aria-describedby={[describedBy, when ? 'when-echo' : ''].filter(Boolean).join(' ') || undefined}
                aria-invalid={invalid || undefined}
              />
            )}
          </Field>
        </div>
        {when && (
          <p id="when-echo" class="when-echo">
            {longDateTime(when)}
          </p>
        )}

        <Field
          id="whatsapp"
          label="WhatsApp group link (optional)"
          hint="Anyone who sees this clean-up can join the group, so only add one you're happy to share. In WhatsApp: open the group, then Group info, then Invite via link."
          error={errors.whatsapp}
        >
          {(describedBy, invalid) => (
            <input
              id="whatsapp"
              class="input"
              type="url"
              inputMode="url"
              placeholder="https://chat.whatsapp.com/…"
              value={values.whatsapp}
              onInput={set('whatsapp')}
              maxLength={WHATSAPP_MAX_LENGTH}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
            />
          )}
        </Field>

        <div class="form__actions">
          {/* aria-disabled rather than disabled, so keyboard focus stays on the button while posting. */}
          <button type="submit" class="button button--primary" aria-disabled={posting}>
            {posting ? busyLabel : submitLabel}
          </button>
          {secondary}
        </div>
      </form>
    </>
  )
}
