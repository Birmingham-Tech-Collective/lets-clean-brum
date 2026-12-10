import { useState } from 'preact/hooks'
import { ApiError, isUnauthorised } from '../api'
import { useEventsApi } from '../hooks/useEventsApi'
import { ConfirmDialog } from './ConfirmDialog'

interface Props {
  eventId: string
  eventTitle: string
  returnFocusTo?: HTMLElement | null
  /** Called once they're off the list (also when they had already left). */
  onLeft: () => void
  onCancel: () => void
}

/** "Leave this clean-up?": the one dialog used on /my and on the clean-up's own page. */
export function LeaveDialog({ eventId, eventTitle, returnFocusTo, onLeft, onCancel }: Props) {
  const api = useEventsApi()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function leave() {
    setBusy(true)
    setError(null)
    try {
      await api.leave(eventId)
      onLeft()
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 404) {
        onLeft() // They weren't on the list any more, which is what they wanted.
        return
      }
      setBusy(false)
      setError(
        isUnauthorised(problem)
          ? 'Your sign-in has run out. Sign in again to leave.'
          : problem instanceof Error
            ? `Couldn't leave: ${problem.message}`
            : "Couldn't leave. Try again.",
      )
    }
  }

  return (
    <ConfirmDialog
      title="Leave this clean-up?"
      confirmLabel="Yes, leave"
      cancelLabel="Keep my place"
      busyLabel="Leaving…"
      busy={busy}
      error={error}
      returnFocusTo={returnFocusTo}
      onConfirm={leave}
      onCancel={onCancel}
    >
      <p>
        You'll be taken off <strong>{eventTitle}</strong> and won't get emails about it. You can sign up again any time.
      </p>
    </ConfirmDialog>
  )
}
