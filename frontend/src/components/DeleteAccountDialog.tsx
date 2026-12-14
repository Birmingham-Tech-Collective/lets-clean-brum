import { useId, useRef, useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { ApiError, isUnauthorised } from '../api'
import { useAuthClient } from '../hooks/useAuth'
import { useEventsApi } from '../hooks/useEventsApi'
import { ACCOUNT_DELETED_PATH, flagAccountDeleted } from '../domain/accountNotice'
import { clearDraft } from '../domain/draft'
import { clearReportDraft } from '../domain/reportDraft'
import { ConfirmDialog } from './ConfirmDialog'
import { Field } from './Field'

export const CONFIRM_WORD = 'DELETE'

interface Props {
  /** The "Delete my account" button, so focus goes back to it if they change their mind. */
  returnFocusTo?: HTMLElement | null
  onCancel: () => void
}

/**
 * "Delete my account": says what will happen and only goes ahead once DELETE has been typed.
 * Afterwards the person is signed out here and, if the site uses Cognito, on its sign-in page too,
 * and ends up on the home page with a notice.
 */
export function DeleteAccountDialog({ returnFocusTo, onCancel }: Props) {
  const api = useEventsApi()
  const auth = useAuthClient()
  const { route } = useLocation()
  const inputId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState('')
  const [fieldError, setFieldError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    if (typed.trim() !== CONFIRM_WORD) {
      setFieldError(`Type ${CONFIRM_WORD} in capital letters to confirm.`)
      input.current?.focus()
      return
    }
    setFieldError(undefined)
    setBusy(true)
    setError(null)
    try {
      await api.deleteAccount()
    } catch (problem) {
      setBusy(false)
      setError(
        isUnauthorised(problem)
          ? 'Your sign-in has run out. Sign in again, then delete your account.'
          : problem instanceof ApiError || problem instanceof Error
            ? `Couldn't delete your account: ${problem.message}. Please try again: it's safe to repeat.`
            : "Couldn't delete your account. You can try again.",
      )
      return
    }
    clearDraft()
    clearReportDraft()
    // The account is gone. Forget the session here; Cognito's own session ends too.
    if (auth.kind === 'cognito') {
      // signOut leaves the site for Cognito's logout page, which can only return to the plain
      // home address, so the notice travels in a flag. (It doesn't tell this page's listeners
      // first, so /my doesn't bounce to the sign-in page on the way out.)
      flagAccountDeleted()
      await auth.signOut()
    } else {
      route(ACCOUNT_DELETED_PATH, true) // away from /my first, which would bounce a guest to sign-in
      await auth.signOut()
    }
  }

  return (
    <ConfirmDialog
      title="Delete your account?"
      confirmLabel="Delete my account"
      cancelLabel="Keep my account"
      busyLabel="Deleting…"
      busy={busy}
      error={error}
      returnFocusTo={returnFocusTo}
      onConfirm={remove}
      onCancel={onCancel}
    >
      <p class="dialog__warning">This can't be undone.</p>
      <ul>
        <li>Your sign-ups and your badges are removed.</li>
        <li>Clean-ups you organise that haven't happened yet are cancelled, and everyone signed up is emailed.</li>
        <li>Clean-ups that have already happened stay on the site, shown as organised by "a former organiser".</li>
        <li>Your sign-in is deleted, so you'd need a new account to use the site as a member again.</li>
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void (busy ? undefined : remove())
        }}
        noValidate
      >
        <Field
          id={inputId}
          label={`Type ${CONFIRM_WORD} to confirm`}
          hint={`Type ${CONFIRM_WORD} in capital letters, then choose "Delete my account".`}
          error={fieldError}
        >
          {(describedBy, invalid) => (
            <input
              ref={input}
              id={inputId}
              class="input"
              type="text"
              value={typed}
              onInput={(e) => setTyped(e.currentTarget.value)}
              autocomplete="off"
              autocapitalize="characters"
              spellcheck={false}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
            />
          )}
        </Field>
      </form>
    </ConfirmDialog>
  )
}
