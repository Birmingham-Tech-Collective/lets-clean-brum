import { useEffect, useRef } from 'preact/hooks'

export interface SummaryItem {
  fieldId: string
  message: string
}

/** Lists every problem at the top of a form, with links to the fields. Takes focus when shown. */
export function ErrorSummary({ items, focusKey }: { items: SummaryItem[]; focusKey: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (items.length > 0) ref.current?.focus()
    // focusKey changes on every submit attempt, so focus moves even if the errors are the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey])

  if (items.length === 0) return null
  const heading = items.length === 1 ? "There's 1 thing to fix" : `There are ${items.length} things to fix`
  return (
    <div class="error-summary" ref={ref} tabIndex={-1} role="alert" aria-labelledby="error-summary-title">
      <h2 id="error-summary-title" class="error-summary__title">
        {heading}
      </h2>
      <ul class="error-summary__list">
        {items.map((item) => (
          <li key={item.fieldId}>
            <a
              href={`#${item.fieldId}`}
              onClick={(e) => {
                e.preventDefault()
                document.getElementById(item.fieldId)?.focus()
              }}
            >
              {item.message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ErrorIcon() {
  return (
    <svg class="field__error-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.6" />
      <path d="M8 4.5v4M8 11v.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
    </svg>
  )
}
