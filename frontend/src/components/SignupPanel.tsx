import { useEffect, useRef, useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { ValidationError, isUnauthorised } from '../api'
import type { SignUpResult } from '../domain/account'
import type { CleanUpEvent } from '../domain/event'
import { useUser } from '../hooks/useAuth'
import { useEventsApi } from '../hooks/useEventsApi'
import { signInPath } from '../hooks/useRequireSignIn'
import { Field } from './Field'
import { LeaveDialog } from './LeaveDialog'
import { Modal } from './Modal'

type Phase = 'form' | 'sending' | 'check_email' | 'signed_up'

function countText(count: number | null): string {
  if (count === null) return ''
  if (count === 0) return 'Nobody has signed up yet. Be the first!'
  return count === 1 ? '1 person going' : `${count} people going`
}

const EMAIL_LOOKS_RIGHT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * "Sign up" for a clean-up. Guests give a name and email and are sent a link to confirm; signed-in
 * people press one button. Either way they're emailed if anything changes.
 */
export function SignupPanel({ event }: { event: CleanUpEvent }) {
  const api = useEventsApi()
  const user = useUser()
  const { url: here } = useLocation()
  const [phase, setPhase] = useState<Phase>('form')
  const [count, setCount] = useState<number | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<{ message: string; signIn: boolean } | null>(null)
  const [sentTo, setSentTo] = useState('')
  const result = useRef<HTMLHeadingElement>(null)
  const sending = useRef(false)
  const [leaving, setLeaving] = useState(false)
  const [left, setLeft] = useState(false)
  const [refocus, setRefocus] = useState(false)
  // The guest's sign-up dialog.
  const [asking, setAsking] = useState(false)
  const signUpButton = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const leaveButton = useRef<HTMLButtonElement>(null)

  const loadCount = () =>
    api.signupCount(event.event_id).then(setCount, () => setCount(null))

  useEffect(() => {
    let cancelled = false
    api.signupCount(event.event_id).then(
      (n) => !cancelled && setCount(n),
      () => !cancelled && setCount(null),
    )
    // Signed in: were they already going? (There's no way to tell a guest, by design.)
    if (user) {
      api.mySignups().then(
        (mine) => {
          if (!cancelled && mine.some((s) => s.event_id === event.event_id)) setPhase('signed_up')
        },
        () => {},
      )
    }
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.event_id, user?.user_id])

  // Moves focus to the news once the form has gone, so it's read out and keyboard users start there.
  useEffect(() => {
    if (phase === 'check_email' || phase === 'signed_up') result.current?.focus()
  }, [phase])

  function didLeave() {
    setLeaving(false)
    setLeft(true)
    setPhase('form')
    void loadCount()
    setRefocus(true)
  }

  // After the dialog has unmounted (the page behind it is inert), and the Leave button is gone.
  useEffect(() => {
    if (refocus && !leaving) {
      signUpButton.current?.focus()
      setRefocus(false)
    }
  }, [refocus, leaving])

  async function submit(e?: Event) {
    e?.preventDefault()
    if (sending.current) return
    setProblem(null)
    setLeft(false)

    if (!user) {
      const found: Record<string, string> = {}
      if (!name.trim()) found.name = 'Enter your name'
      if (!email.trim()) found.email = 'Enter your email address'
      else if (!EMAIL_LOOKS_RIGHT.test(email.trim())) found.email = 'Enter an email address like name@example.com'
      setErrors(found)
      const first = Object.keys(found)[0]
      if (first) {
        document.getElementById(`signup-${first}`)?.focus()
        return
      }
    }

    sending.current = true
    setPhase('sending')
    try {
      const outcome: SignUpResult = await api.signUp(event.event_id, user ? undefined : { name: name.trim(), email: email.trim() })
      if (outcome.kind === 'check_your_email') {
        setSentTo(email.trim())
        setAsking(false)
        setPhase('check_email')
      } else {
        // Signed in, or a guest while the site doesn't ask guests to confirm: they count now.
        setAsking(false)
        setPhase('signed_up')
        void loadCount()
      }
    } catch (error) {
      setPhase('form')
      if (error instanceof ValidationError) {
        const fields = error.fields
        setErrors({ name: fields.name ?? '', email: fields.email ?? '' })
        if (!fields.name && !fields.email) setProblem({ message: Object.values(fields)[0] ?? 'Some details need fixing.', signIn: false })
      } else if (isUnauthorised(error)) {
        setProblem({ message: 'Your sign-in has run out.', signIn: true })
      } else {
        setProblem({ message: error instanceof Error ? error.message : 'Something went wrong. Please try again.', signIn: false })
      }
    } finally {
      sending.current = false
    }
  }

  const guestForm = (
    <form onSubmit={submit} noValidate class="signup__form">
      {problem && (
        <p class="notice notice--error" role="alert">
          {problem.message}{' '}
          {problem.signIn && <a href={signInPath(here)}>Sign in again</a>}
        </p>
      )}
      <p class="muted">
        No account needed. Tell us who you are and we'll email you if plans change.{' '}
        <a href="/privacy">How we use your details</a>
      </p>
      <Field id="signup-name" label="Your name" error={errors.name || undefined}>
        {(describedBy, invalid) => (
          <input
            id="signup-name"
            class="input"
            type="text"
            value={name}
            onInput={(e) => setName(e.currentTarget.value)}
            autocomplete="name"
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
          />
        )}
      </Field>
      <Field
        id="signup-email"
        label="Your email address"
        hint="We'll send you a link to confirm. We only use it for clean-ups you sign up to."
        error={errors.email || undefined}
      >
        {(describedBy, invalid) => (
          <input
            id="signup-email"
            class="input"
            type="email"
            value={email}
            onInput={(e) => setEmail(e.currentTarget.value)}
            autocomplete="email"
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
          />
        )}
      </Field>
      {/* aria-disabled rather than disabled, so keyboard focus stays put while sending. */}
      <div class="dialog__actions">
        <button type="button" class="button button--secondary" onClick={() => setAsking(false)}>
          Cancel
        </button>
        <button type="submit" class="button button--primary" aria-disabled={phase === 'sending'}>
          {phase === 'sending' ? 'Signing you up…' : 'Sign up'}
        </button>
      </div>
      <p class="muted">
        Got an account? <a href={signInPath(here)}>Sign in</a> to sign up in one click.
      </p>
    </form>
  )

  const choosing = phase === 'form' || phase === 'sending'

  return (
    <section class="card signup" aria-labelledby="signup-title">
      <h2 id="signup-title" ref={heading} tabIndex={-1} class="visually-hidden">
        Sign up
      </h2>

      <p class="visually-hidden" role="status">
        {left ? "You've left this clean-up." : ''}
      </p>

      {choosing && (
        <div class="signup__bar">
          <p class="signup__count" aria-live="polite">
            {countText(count)}
          </p>
          {/* A guest fills in a short form in a dialog; someone signed in just presses the button. */}
          <button
            ref={signUpButton}
            type="button"
            class="button button--primary"
            aria-disabled={phase === 'sending'}
            onClick={() => (user ? void submit() : setAsking(true))}
          >
            {phase === 'sending' && user ? 'Signing you up…' : 'Sign up'}
          </button>
        </div>
      )}

      {choosing && user && (
        <p class="muted signup__as">
          Signing up as <strong>{user.name}</strong> ({user.email}). We'll email you if plans change.{' '}
          <a href="/privacy">How we use your details</a>
        </p>
      )}

      {choosing && user && problem && (
        <p class="notice notice--error" role="alert">
          {problem.message}{' '}
          {problem.signIn && <a href={signInPath(here)}>Sign in again</a>}
        </p>
      )}

      {phase === 'check_email' && (
        <div class="signup__done">
          <p class="signup__count" aria-live="polite">
            {countText(count)}
          </p>
          <h3 ref={result} tabIndex={-1}>
            Check your email
          </h3>
          <p>
            We've sent a link to <strong>{sentTo}</strong>. Click it to confirm you're coming. It can take a minute, and
            it's worth a look in your junk folder.
          </p>
          <p class="muted">If you'd already confirmed, you're all set and there's nothing more to do.</p>
          <button type="button" class="button button--secondary" onClick={() => setPhase('form')}>
            Use a different email
          </button>
        </div>
      )}

      {phase === 'signed_up' && (
        <div class="signup__done">
          <p class="signup__count" aria-live="polite">
            {countText(count)}
          </p>
          <h3 ref={result} tabIndex={-1}>
            You're signed up
          </h3>
          <p>
            We'll email you if anything changes, and on the morning of the clean-up. Every email has an unsubscribe
            link, so you can change your mind any time.
          </p>
          {user && (
            <button
              ref={leaveButton}
              type="button"
              class="button button--secondary signup__leave"
              onClick={() => setLeaving(true)}
            >
              Leave
            </button>
          )}
        </div>
      )}

      {leaving && (
        <LeaveDialog
          eventId={event.event_id}
          eventTitle={event.title}
          returnFocusTo={leaveButton.current}
          onLeft={didLeave}
          onCancel={() => setLeaving(false)}
        />
      )}

      {asking && !user && choosing && (
        <Modal
          title={`Sign up to ${event.title}`}
          onClose={() => setAsking(false)}
          returnFocusTo={signUpButton.current}
          busy={phase === 'sending'}
        >
          {guestForm}
        </Modal>
      )}
    </section>
  )
}
