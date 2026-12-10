import { useEffect, useRef } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { Loading } from '../components/States'
import { useAuthClient } from '../hooks/useAuth'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useLoad } from '../hooks/useLoad'

/** Where Cognito sends people back to after signing in: swaps the code for tokens, then carries on. */
export function AuthCallbackPage() {
  const auth = useAuthClient()
  const { route } = useLocation()
  const [state] = useLoad(() => auth.handleCallback(window.location.href))
  const heading = useRef<HTMLHeadingElement>(null)
  useDocumentTitle(state.status === 'error' ? "Couldn't sign you in" : 'Signing you in')

  useEffect(() => {
    if (state.status === 'ready') route(state.data, true)
    if (state.status === 'error') heading.current?.focus()
  }, [state, route])

  if (state.status === 'error') {
    return (
      <div class="container container--form">
        <div class="card">
          <h1 class="page-title" ref={heading} tabIndex={-1}>
            We couldn't sign you in
          </h1>
          <p role="alert">{state.error.message}</p>
          <div class="confirmation__actions">
            <a class="button button--primary" href="/signin">
              Try again
            </a>
            <a class="button button--secondary" href="/">
              Carry on as a guest
            </a>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div class="container container--form">
      <Loading label="Signing you in…" />
    </div>
  )
}
