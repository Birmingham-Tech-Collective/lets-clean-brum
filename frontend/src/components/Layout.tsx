import type { ComponentChildren } from 'preact'
import { useLocation } from 'preact-iso'
import { AccountMenu } from './AccountMenu'

function Logo() {
  return (
    <svg class="logo-mark" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="15" fill="#1F5F3F" />
      <path d="M10 17l4 4 8-9" fill="none" stroke="#F6C445" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  )
}

export function Header() {
  const { path } = useLocation()
  const current = (match: boolean) => (match ? 'page' : undefined)
  return (
    <header class="site-header">
      <div class="site-header__inner">
        <div class="brand-group">
          <a class="brand" href="/">
            <Logo />
            <span class="brand__name">Let's Clean Brum</span>
          </a>
          {path.startsWith('/admin') && <span class="admin-tag">Admin</span>}
        </div>
        <nav class="site-nav" aria-label="Main">
          <a class="site-nav__link" href="/events" aria-current={current(path.startsWith('/events'))}>
            Clean-ups
          </a>
          <a class="site-nav__link" href="/reports" aria-current={current(path === '/reports' || (path.startsWith('/reports/') && path !== '/reports/new'))}>
            Reports
          </a>
          <a class="button button--secondary" href="/reports/new" aria-current={current(path === '/reports/new')}>
            Report litter
          </a>
          <a class="button button--primary" href="/organise" aria-current={current(path === '/organise')}>
            Organise a clean-up
          </a>
          <AccountMenu />
        </nav>
      </div>
    </header>
  )
}

export function Footer() {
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
