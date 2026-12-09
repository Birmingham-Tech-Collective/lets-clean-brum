import { useDocumentTitle } from '../hooks/useDocumentTitle'

export function NotFoundPage() {
  useDocumentTitle('Page not found')
  return (
    <div class="container container--detail">
      <div class="card">
        <h1 class="page-title">Page not found</h1>
        <p>
          Try the <a href="/events">list of clean-ups</a> or go back to the <a href="/">home page</a>.
        </p>
      </div>
    </div>
  )
}
