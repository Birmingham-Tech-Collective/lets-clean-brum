import { useEffect } from 'preact/hooks'
import { Component, type ComponentChildren } from 'preact'
import { LocationProvider, Route, Router, useLocation } from 'preact-iso'
import type { EventsApi } from './api'
import { Layout } from './components/Layout'
import { ApiContext } from './hooks/useEventsApi'
import { ClockContext } from './hooks/useNow'
import { EventDetailPage } from './pages/EventDetailPage'
import { EventsPage } from './pages/EventsPage'
import { HomePage } from './pages/HomePage'
import { AdminPage } from './pages/AdminPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { OrganisePage } from './pages/OrganisePage'

/** Last line of defence: a broken page shows a message instead of a blank screen. */
class ErrorBoundary extends Component<{ children: ComponentChildren }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div class="container container--detail">
        <div class="card" role="alert">
          <h1 class="page-title">Something went wrong</h1>
          <p>
            This page couldn't be shown. Try the <a href="/events">list of clean-ups</a> or the{' '}
            <a href="/">home page</a>.
          </p>
        </div>
      </div>
    )
  }
}

/** After moving to another page, start keyboard and screen reader users at the new content. */
function focusMain() {
  window.scrollTo?.(0, 0)
  document.getElementById('main')?.focus({ preventScroll: true })
}

/** True for paths like /events/abc% that the router can't decode (it would throw a URIError). */
function isMalformed(path: string): boolean {
  try {
    decodeURIComponent(path)
    return false
  } catch {
    return true
  }
}

function Routes() {
  const { path } = useLocation()
  const malformed = isMalformed(path)
  useEffect(() => {
    if (malformed) focusMain()
  }, [malformed, path])
  if (malformed) return <NotFoundPage />
  return (
    <Router onRouteChange={focusMain}>
      <Route path="/" component={HomePage} />
      <Route path="/events" component={EventsPage} />
      <Route path="/events/:id" component={EventDetailPage} />
      <Route path="/organise" component={OrganisePage} />
      <Route path="/admin" component={AdminPage} />
      <Route default component={NotFoundPage} />
    </Router>
  )
}

interface AppProps {
  api: EventsApi
  clock?: () => Date
}

export function App({ api, clock = () => new Date() }: AppProps) {
  return (
    <ErrorBoundary>
    <ApiContext.Provider value={api}>
      <ClockContext.Provider value={clock}>
        <LocationProvider>
          <Layout>
            <Routes />
          </Layout>
        </LocationProvider>
      </ClockContext.Provider>
    </ApiContext.Provider>
    </ErrorBoundary>
  )
}
