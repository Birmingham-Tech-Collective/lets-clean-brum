import type { JSX } from 'preact'
import { REPORT_MAX_LENGTHS, type ReportErrors, type ReportField, type ReportValues } from '../domain/report'
import { Field } from './Field'

export const REPORT_FIELD_ORDER: ReportField[] = ['title', 'location', 'description']

/** The title, place and description of a report, for both posting and editing one. */
export function ReportFields({
  values,
  onValues,
  errors,
}: {
  values: ReportValues
  onValues: (values: ReportValues) => void
  errors: ReportErrors
}) {
  const set = (field: ReportField) => (e: JSX.TargetedEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    onValues({ ...values, [field]: e.currentTarget.value })
  return (
    <>
      <Field id="title" label="Title" hint="A few words, e.g. Fly-tipping behind the bus stop" error={errors.title}>
        {(describedBy, invalid) => (
          <input
            id="title"
            class="input"
            type="text"
            value={values.title}
            onInput={set('title')}
            maxLength={REPORT_MAX_LENGTHS.title}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            autocomplete="off"
          />
        )}
      </Field>
      <Field
        id="location"
        label="Where is it?"
        hint="Be specific so people can find it, e.g. “Canal towpath by Typhoo Wharf, Digbeth B9”."
        error={errors.location}
      >
        {(describedBy, invalid) => (
          <input
            id="location"
            class="input"
            type="text"
            value={values.location}
            onInput={set('location')}
            maxLength={REPORT_MAX_LENGTHS.location}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            autocomplete="off"
          />
        )}
      </Field>
      <Field
        id="description"
        label="What can you see?"
        hint="What kind of rubbish, roughly how much, and anything that would help a clean-up (is it safe, is there a bin nearby)."
        error={errors.description}
      >
        {(describedBy, invalid) => (
          <textarea
            id="description"
            class="input input--textarea"
            rows={5}
            value={values.description}
            onInput={set('description')}
            maxLength={REPORT_MAX_LENGTHS.description}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
          />
        )}
      </Field>
    </>
  )
}
