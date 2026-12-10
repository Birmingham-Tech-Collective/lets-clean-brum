import { useEffect, useId, useRef, useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { needsAccount } from '../auth/AuthClient'
import { useAuthClient, useUser } from '../hooks/useAuth'
import { clearDraft } from '../domain/draft'
import { clearReportDraft } from '../domain/reportDraft'
import { signInPath } from '../hooks/useRequireSignIn'

/** "Sign in" for guests; for people signed in, their name with a small menu. */
export function AccountMenu() {
  const user = useUser()
  const auth = useAuthClient()
  const { url, route } = useLocation()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  // Close on a click elsewhere, on Escape (back to the button), and when focus tabs away.
  useEffect(() => {
    if (!open) return
    const onPointer = (e: Event) => !root.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // Sign-in isn't set up on this site: nothing to offer.
  if (!user && auth.kind === 'none') return null
  if (!user) {
    return (
      <a class="site-nav__link" href={signInPath(url)} aria-current={url.startsWith('/signin') ? 'page' : undefined}>
        Sign in
      </a>
    )
  }

  async function signOut() {
    setOpen(false)
    // Whatever was half-typed must not greet the next person on a shared computer.
    clearDraft()
    clearReportDraft()
    // Leave a page that needs an account first, or it would bounce the person to the sign-in page.
    if (needsAccount(url)) route('/', true)
    await auth.signOut()
    document.getElementById('main')?.focus()
  }

  return (
    <div class="account" ref={root} onFocusOut={(e) => !root.current?.contains(e.relatedTarget as Node | null) && setOpen(false)}>
      <button
        ref={button}
        type="button"
        class="account__button"
        aria-label={`Account menu for ${user.name}`}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen(!open)}
      >
        <span class="account__name">{user.name}</span>
        <svg class="account__chevron" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <ul id={menuId} class="account__menu" hidden={!open}>
        <li class="account__who">{user.email}</li>
        <li>
          <a href="/my" onClick={() => setOpen(false)}>
            My clean-ups
          </a>
        </li>
        {user.is_moderator && (
          <li>
            <a href="/admin" onClick={() => setOpen(false)}>
              Admin
            </a>
          </li>
        )}
        <li>
          <button type="button" onClick={signOut}>
            Sign out
          </button>
        </li>
      </ul>
    </div>
  )
}
