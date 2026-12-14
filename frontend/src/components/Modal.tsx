import type { ComponentChildren } from 'preact'
import { createPortal } from 'preact/compat'
import { useEffect, useId, useRef } from 'preact/hooks'

interface Props {
  title: string
  children: ComponentChildren
  onClose: () => void
  /** Where focus goes back to when it closes (if that is still on the page). */
  returnFocusTo?: HTMLElement | null
  /** Ignore Escape and a click outside, e.g. while something is being sent. */
  busy?: boolean
  /** On a phone, slide up from the bottom of the screen like a sheet instead of floating in the middle. */
  sheet?: boolean
}

const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * A modal dialog for a short form (ConfirmDialog is for yes/no questions). The first field has
 * focus; Escape or a click outside closes it; Tab stays inside; the page behind can't be reached or
 * scrolled; focus goes back to the opener when it closes.
 */
export function Modal({ title, children, onClose, returnFocusTo, busy = false, sheet = false }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const opener = useRef(returnFocusTo)

  useEffect(() => {
    const from = opener.current ?? (document.activeElement as HTMLElement | null)
    const app = document.getElementById('app')
    app?.setAttribute('inert', '')
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    // The first thing to fill in, not the close button.
    const first = dialogRef.current?.querySelector<HTMLElement>('input:not([aria-hidden="true"]), select, textarea')
    ;(first ?? dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus()
    return () => {
      app?.removeAttribute('inert')
      document.body.style.overflow = overflow
      if (from?.isConnected) from.focus()
    }
  }, [])

  const close = () => !busy && onClose()

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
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
    <div class={sheet ? 'dialog-backdrop dialog-backdrop--sheet' : 'dialog-backdrop'} onClick={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={dialogRef}
        class={sheet ? 'dialog dialog--sheet' : 'dialog'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy}
        onKeyDown={onKeyDown}
      >
        <div class="dialog__header">
          <h2 id={titleId} class="dialog__title">
            {title}
          </h2>
          <button type="button" class="icon-button dialog__close" aria-label="Close" aria-disabled={busy} onClick={close}>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
              <path d="M4 4l12 12M16 4L4 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}
