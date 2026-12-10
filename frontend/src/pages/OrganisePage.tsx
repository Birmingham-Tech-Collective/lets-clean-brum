import type { JSX } from 'preact'
import { useRef, useState } from 'preact/hooks'
import { ValidationError } from '../api'
import { useEventsApi } from '../hooks/useEventsApi'
import { ErrorIcon, ErrorSummary } from '../components/ErrorSummary'
import { longDate, longDateTime, parseLocal, toIso } from '../domain/dates'
import { type CleanUpEvent, MAX_LENGTHS } from '../domain/event'
import {
  combineDateTime,
  EMPTY_VALUES,
  type FieldErrors,
  type OrganiseField,
  type OrganiseValues,
  validateOrganise,
} from '../domain/validation'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useLocalNow } from '../hooks/useNow'
import { Confirmation } from './Confirmation'

const FIELD_ORDER: OrganiseField[] = ['title', 'description', 'location', 'date', 'time']

/** Maps the API's field names onto the form's. */
function fromServer(fields: Record<string, string>): FieldErrors {
  const errors: FieldErrors = {}
  for (const [name, message] of Object.entries(fields)) {
    const field: OrganiseField | null =
      name === 'date_time' ? 'date' : (FIELD_ORDER as string[]).includes(name) ? (name as OrganiseField) : null
    if (field) errors[field] = message
  }
  return errors
}

interface FieldProps {
  id: OrganiseField
  label: string
  hint?: string
  error?: string
  children: (describedBy: string | undefined, invalid: boolean) => JSX.Element
  after?: JSX.Element | null
}

function Field({ id, label, hint, error, children, after }: FieldProps) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  return (
    <div class={`field${error ? ' field--error' : ''}`}>
      <label class="field__label" for={id}>
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} class="field__hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} class="field__error">
          <ErrorIcon />
          <span>
            <span class="visually-hidden">Error: </span>
            {error}
          </span>
        </p>
      )}
      {children(describedBy, Boolean(error))}
      {after}
    </div>
  )
}

export function OrganisePage() {
  const api = useEventsApi()
  const now = useLocalNow()
  const [values, setValues] = useState<OrganiseValues>(EMPTY_VALUES)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [posting, setPosting] = useState(false)
  const [created, setCreated] = useState<CleanUpEvent | null>(null)
  // A ref, not state: two submits in the same tick both see it straight away.
  const postingRef = useRef(false)
  useDocumentTitle(created ? 'Your clean-up is live' : 'Organise a clean-up')

  const set = (field: OrganiseField) => (e: JSX.TargetedEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setValues((v) => ({ ...v, [field]: e.currentTarget.value }))

  async function submit(e: JSX.TargetedSubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    if (postingRef.current) return
    setFormError(null)
    const found = validateOrganise(values, now)
    setErrors(found)
    setAttempt((n) => n + 1)
    if (Object.keys(found).length > 0) return

    postingRef.current = true
    setPosting(true)
    try {
      const event = await api.create({
        title: values.title,
        description: values.description,
        location: values.location,
        date_time: combineDateTime(values),
      })
      setCreated(event)
      window.scrollTo?.(0, 0)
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

  if (created) {
    return (
      <Confirmation
        event={created}
        onPostAnother={() => {
          setValues(EMPTY_VALUES)
          setErrors({})
          setCreated(null)
          window.scrollTo?.(0, 0)
        }}
      />
    )
  }

  const when = values.date && values.time ? parseLocal(combineDateTime(values)) : null
  // Date inputs don't show the weekday, so say it back (and it catches a wrong month or year).
  const parsedDay = values.date ? parseLocal(`${values.date}T00:00`) : null
  // Only once the year is complete: typing "1902" on the way to "2026" shouldn't be announced.
  const day = parsedDay && parsedDay.year >= 1000 ? parsedDay : null
  const summary = FIELD_ORDER.filter((f) => errors[f]).map((f) => ({ fieldId: f, message: errors[f]! }))
  const minDate = toIso(now).slice(0, 10)

  return (
    <div class="container container--form">
      <h1 class="page-title">Organise a clean-up</h1>
      <p class="lead">Tell people where to meet and when. It goes live straight away, no account needed.</p>

      <ErrorSummary items={summary} focusKey={attempt} />
      {formError && (
        <div class="notice notice--error" role="alert">
          {formError}
        </div>
      )}

      <form class="card form" onSubmit={submit} noValidate>
        <p class="form__note">All fields are required.</p>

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
          label="Details & what to bring"
          hint="Roughly how long it lasts, what's provided (gloves, bags, grabbers), what to wear and who to look for."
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

        <div class="form__actions">
          {/* aria-disabled rather than disabled, so keyboard focus stays on the button while posting. */}
          <button type="submit" class="button button--primary" aria-disabled={posting}>
            {posting ? 'Posting…' : 'Post clean-up'}
          </button>
        </div>
      </form>
    </div>
  )
}
