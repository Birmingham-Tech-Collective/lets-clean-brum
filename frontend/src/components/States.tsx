import type { ComponentChildren } from 'preact'

export function Loading({ label }: { label: string }) {
  return (
    <p class="state state--loading" role="status">
      {label}
    </p>
  )
}

export function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div class="state state--error" role="alert">
      <p>{error.message || 'Something went wrong.'}</p>
      <button type="button" class="button button--secondary" onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ComponentChildren }) {
  return (
    <div class="state state--empty">
      <h2 class="state__title">{title}</h2>
      {children}
    </div>
  )
}
