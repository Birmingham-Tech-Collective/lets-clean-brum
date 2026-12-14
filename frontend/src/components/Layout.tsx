import type { ComponentChildren } from 'preact'
import { useLocation } from 'preact-iso'
import { useEffect, useId, useRef, useState } from 'preact/hooks'
import { useAuthClient, useUser } from '../hooks/useAuth'
import { signInPath } from '../hooks/useRequireSignIn'

function Logo() {
  return (
    <svg class="logo-mark" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="15" fill="#1F5F3F" />
      <path d="M10 17l4 4 8-9" fill="none" stroke="#F6C445" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  )
}

/** Is this link's page the one on show? */
const current = (match: boolean) => (match ? 'page' : undefined)

/** The account link: a name (or "My account") for people signed in, "Sign in" for guests. */
function AccountLink() {
  const user = useUser()
  const auth = useAuthClient()
  const { url } = useLocation()
  // Sign-in isn't set up on this site: nothing to offer.
  if (!user && auth.kind === 'none') return null
  if (!user) {
    return (
      <a class="site-nav__link site-nav__account" href={signInPath(url)} aria-current={current(url.startsWith('/signin'))}>
        Sign in
      </a>
    )
  }
  return (
    <a
      class="site-nav__link site-nav__account"
      href="/my"
      aria-label={`My account (${user.name})`}
      title={user.name}
      aria-current={current(url.split(/[?#]/)[0] === '/my')}
    >
      <span class="site-nav__account-name">{user.name}</span>
    </a>
  )
}

export function Header() {
  const { path } = useLocation()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const navId = useId()

  // The menu is for small screens only (the stylesheet shows the links in the row on wide ones).
  // Going to another page closes it.
  useEffect(() => {
    setOpen(false)
  }, [path])

  // Escape closes it and gives focus back to the button; so does a click elsewhere.
  useEffect(() => {
    if (!open) return
    const onPointer = (e: Event) => !root.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Only take focus back if it was in the menu: someone who has tabbed on keeps their place.
        const inside = root.current?.contains(document.activeElement)
        setOpen(false)
        if (inside) button.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <header class="site-header" ref={root}>
      <div class="site-header__inner">
        <div class="brand-group">
          <a class="brand" href="/">
            <Logo />
            <span class="brand__name">Let's Clean Brum</span>
          </a>
          {path.startsWith('/admin') && <span class="admin-tag">Admin</span>}
        </div>
        <button
          ref={button}
          type="button"
          class="menu-button"
          aria-expanded={open}
          aria-controls={navId}
          onClick={() => setOpen(!open)}
        >
          <svg class="menu-button__icon" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            {open ? (
              <path d="M4 4l12 12M16 4L4 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            ) : (
              <path d="M3 5h14M3 10h14M3 15h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            )}
          </svg>
          Menu
        </button>
        <nav id={navId} class={open ? 'site-nav site-nav--open' : 'site-nav'} aria-label="Main" onClick={() => setOpen(false)}>
          <a class="site-nav__link" href="/events" aria-current={current(path.startsWith('/events'))}>
            Clean-ups
          </a>
          <a class="site-nav__link" href="/reports" aria-current={current(path.startsWith('/reports'))}>
            Reports
          </a>
          <a class="site-nav__link" href="/our-work" aria-current={current(path.startsWith('/our-work'))}>
            Our work
          </a>
          <a class="button button--primary site-nav__cta" href="/organise" aria-current={current(path === '/organise')}>
            Organise a clean-up
          </a>
          <AccountLink />
        </nav>
      </div>
    </header>
  )
}

export function Footer() {
  const user = useUser()
  return (
    <footer class="site-footer">
      <div class="site-footer__inner">
        <p class="site-footer__text">
          Let's Clean Brum · Powered by the{' '}
          <a class="site-footer__link" href="https://github.com/Birmingham-Tech-Collective">
            Birmingham Tech Collective
          </a>
          {' · '}
          <a class="site-footer__link" href="/privacy">
            Privacy
          </a>
          {user?.is_moderator && (
            <>
              {' · '}
              <a class="site-footer__link" href="/admin">
                Admin
              </a>
            </>
          )}
        </p>
      </div>
    </footer>
  )
}

export function Layout({ children }: { children: ComponentChildren }) {
  return (
    <div class="page">
      <a class="skip-link" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main" class="main" tabIndex={-1}>
        {children}
      </main>
      <Footer />
    </div>
  )
}
