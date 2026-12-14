import { useEffect, useRef, useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { needsAccount, safeReturnTo } from '../auth/AuthClient'
import { NOT_CONFIGURED_MESSAGE } from '../auth/NotConfiguredAuthClient'
import { DEV_USERS, type DevAuthClient, devUserFor } from '../auth/DevAuthClient'
import { Field } from '../components/Field'
import type { AuthUser } from '../domain/account'
import { useAuthClient, useUser } from '../hooks/useAuth'
import { useDocumentTitle } from '../hooks/useDocumentTitle'

/** Why the person was sent here, so it doesn't feel like a random wall. */
function reasonFor(next: string): string | null {
  if (/^\/organise/.test(next)) {
    return "Posting a clean-up needs an account. It keeps spam out, and it means you can edit or cancel your clean-up later. Anything you've typed is kept."
  }
  if (/^\/events\/[^/]+\/edit/.test(next)) return 'Sign in to edit your clean-up.'
  if (/^\/my/.test(next)) return 'Sign in to see your clean-ups.'
  if (/^\/admin/.test(next)) return 'Moderators sign in here.'
  return null
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.97 10.72A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.05l3.01-2.33z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
    </svg>
  )
}

function CognitoChoices({ next }: { next: string }) {
  const auth = useAuthClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A ref, not state: a double click must not start two sign-ins (the second would overwrite the
  // first one's PKCE secrets, and the way back would fail).
  const starting = useRef(false)

  async function go(provider?: 'google') {
    if (starting.current) return
    starting.current = true
    setBusy(true)
    setError(null)
    try {
      await auth.signIn(provider, next)
    } catch {
      starting.current = false
      setBusy(false)
      setError("We couldn't start signing you in. Please try again.")
    }
  }

  return (
    <div class="auth__choices">
      {error && (
        <p class="notice notice--error" role="alert">
          {error}
        </p>
      )}
      {/* aria-disabled rather than disabled, so keyboard focus stays put while we leave the page. */}
      <button type="button" class="button button--secondary auth__button" aria-disabled={busy} onClick={() => go('google')}>
        <GoogleMark />
        Continue with Google
      </button>
      <button type="button" class="button button--primary auth__button" aria-disabled={busy} onClick={() => go()}>
        Sign in or create an account with email
      </button>
      {busy && (
        <p class="muted" role="status">
          Taking you to sign in…
        </p>
      )}
    </div>
  )
}

function DevChoices({ next }: { next: string }) {
  const auth = useAuthClient() as DevAuthClient
  const { route } = useLocation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({})

  async function signInAs(user: AuthUser) {
    await auth.signInAs(user)
    route(next, true)
  }

  function submit(e: Event) {
    e.preventDefault()
    const found: typeof errors = {}
    if (!name.trim()) found.name = 'Enter a name'
    if (!email.trim()) found.email = 'Enter an email address'
    else if (!/^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/.test(email.trim())) found.email = 'Enter an email address like name@example.com'
    setErrors(found)
    if (found.name) document.getElementById('dev-name')?.focus()
    else if (found.email) document.getElementById('dev-email')?.focus()
    else void signInAs(devUserFor(name, email))
  }

  return (
    <div class="auth__choices">
      <p class="notice">
        This is a stand-in for real sign-in, for demos and local development. There's no password, so just pick someone.
      </p>
      <ul class="auth__people">
        {DEV_USERS.map((u) => (
          <li key={u.user_id}>
            <button type="button" class="button button--secondary auth__button" onClick={() => signInAs(u)}>
              Sign in as {u.name}
              <span class="auth__role">{u.is_moderator ? 'Moderator: can manage every clean-up' : 'Organiser: can post and edit clean-ups'}</span>
            </button>
          </li>
        ))}
      </ul>
      <form class="auth__custom" onSubmit={submit} noValidate>
        <h2>Or make someone up</h2>
        <Field id="dev-name" label="Name" error={errors.name}>
          {(describedBy, invalid) => (
            <input id="dev-name" class="input" value={name} onInput={(e) => setName(e.currentTarget.value)} autocomplete="name" aria-describedby={describedBy} aria-invalid={invalid || undefined} />
          )}
        </Field>
        <Field id="dev-email" label="Email address" error={errors.email}>
          {(describedBy, invalid) => (
            <input id="dev-email" class="input" type="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} autocomplete="email" aria-describedby={describedBy} aria-invalid={invalid || undefined} />
          )}
        </Field>
        <div>
          <button type="submit" class="button button--primary">
            Sign in
          </button>
        </div>
      </form>
    </div>
  )
}

export function SignInPage() {
  const auth = useAuthClient()
  const user = useUser()
  const { query, route } = useLocation()
  // Never back to this page (a loop), whatever the link says.
  const requested = safeReturnTo(query.next)
  const next = /^\/signin(\/|\?|#|$)/.test(requested) ? '/' : requested
  const reason = reasonFor(next)
  // Guests can't go back to a page that needs an account, so offer the clean-ups instead.
  const guestPath = needsAccount(next) ? '/events' : next
  useDocumentTitle('Sign in')

  // Already signed in on this device: there's nothing to do here, so carry straight on (to the
  // page they were heading for, or the home page). Replaces this page in the history, so Back
  // doesn't land on it again.
  useEffect(() => {
    if (user) route(next, true)
  }, [user, next, route])

  return (
    <div class="container container--form">
      <h1 class="page-title">Sign in</h1>
      {user ? (
        <div class="card auth">
          <p>
            You're signed in as <strong>{user.name}</strong>.
          </p>
          <div class="confirmation__actions">
            <a class="button button--primary" href={next}>
              Carry on
            </a>
          </div>
        </div>
      ) : (
        <div class="card auth">
          {reason && <p class="lead">{reason}</p>}
          {auth.kind === 'dev' && <DevChoices next={next} />}
          {auth.kind === 'cognito' && <CognitoChoices next={next} />}
          {auth.kind === 'none' && (
            <p class="notice" role="status">
              {NOT_CONFIGURED_MESSAGE} You can still browse every clean-up and sign up to one as a guest.
            </p>
          )}
          <p class="muted">
            <a href="/privacy">How we use your details</a>
          </p>
          <p class="auth__guest">
            <a href={guestPath}>Continue as a guest</a>
            <span class="muted"> You can browse every clean-up and sign up to one without an account.</span>
          </p>
        </div>
      )}
    </div>
  )
}
