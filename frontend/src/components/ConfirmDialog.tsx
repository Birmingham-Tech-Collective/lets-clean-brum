import type { ComponentChildren } from 'preact'
import { createPortal } from 'preact/compat'
import { useEffect, useId, useRef } from 'preact/hooks'

interface Props {
  title: string
  children: ComponentChildren
  confirmLabel: string
  cancelLabel: string
  /** Shown on the confirm button while `busy`, e.g. "Deleting…". */
  busyLabel?: string
  busy?: boolean
  /** How the confirm button looks: red for something destructive (the default), or the main green. */
  tone?: 'danger' | 'primary'
  error?: string | null
  /** Where focus goes back to when the dialog closes (if it's still on the page). */
  returnFocusTo?: HTMLElement | null
  onConfirm: () => void
  onCancel: () => void
}

const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * A modal confirm dialog. The safe choice (cancel) has focus first; Escape cancels; Tab stays
 * inside the dialog; the page behind can't be reached or scrolled; focus goes back to the opener
 * when it closes.
 *
 * While `busy`, both buttons use aria-disabled rather than disabled: a disabled button drops
 * keyboard focus to the page, which would break the Tab trap and Escape.
 */
export function ConfirmDialog(props: Props) {
  const { title, children, confirmLabel, cancelLabel, busyLabel, busy, tone = 'danger', error, onConfirm, onCancel } = props
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const bodyId = useId()
  const returnFocusTo = useRef(props.returnFocusTo)

  useEffect(() => {
    const opener = returnFocusTo.current ?? (document.activeElement as HTMLElement | null)
    const app = document.getElementById('app')
    app?.setAttribute('inert', '')
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    cancelRef.current?.focus()
    return () => {
      app?.removeAttribute('inert')
      document.body.style.overflow = overflow
      if (opener?.isConnected) opener.focus()
    }
  }, [])

  const cancel = () => !busy && onCancel()
  const confirm = () => !busy && onConfirm()

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      cancel()
      return
    }
    if (e.key !== 'Tab') return
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE)
    if (!focusable || focusable.length === 0) return
    const first = focusable[0]!
    const last = focusable[focusable.length - 1]!
    const inside = dialogRef.current?.contains(document.activeElement)
    if (e.shiftKey && (document.activeElement === first || !inside)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
      e.preventDefault()
      first.focus()
    }
  }

  return createPortal(
    <div class="dialog-backdrop" onClick={(e) => e.target === e.currentTarget && cancel()}>
      <div
        ref={dialogRef}
        class="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        aria-busy={busy}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} class="dialog__title">
          {title}
        </h2>
        <div id={bodyId} class="dialog__body">
          {children}
        </div>
        {error && (
          <p class="field__error" role="alert">
            {error}
          </p>
        )}
        <div class="dialog__actions">
          <button ref={cancelRef} type="button" class="button button--secondary" aria-disabled={busy} onClick={cancel}>
            {cancelLabel}
          </button>
          <button type="button" class={`button button--${tone}`} aria-disabled={busy} onClick={confirm}>
            {busy && busyLabel ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
