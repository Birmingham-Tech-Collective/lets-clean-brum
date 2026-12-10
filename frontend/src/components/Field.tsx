import type { JSX } from 'preact'
import { ErrorIcon } from './ErrorSummary'

interface FieldProps {
  id: string
  label: string
  hint?: string
  error?: string
  children: (describedBy: string | undefined, invalid: boolean) => JSX.Element
  after?: JSX.Element | null
}

/** A labelled form field with an optional hint and error, wired up with aria-describedby. */
export function Field({ id, label, hint, error, children, after }: FieldProps) {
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
