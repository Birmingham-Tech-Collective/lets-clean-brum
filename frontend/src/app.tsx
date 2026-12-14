import { useEffect } from 'preact/hooks'
import { Component, type ComponentChildren } from 'preact'
import { LocationProvider, Route, Router, useLocation } from 'preact-iso'
import type { EventsApi } from './api'
import type { AuthClient } from './auth/AuthClient'
import { Layout } from './components/Layout'
import { AuthContext } from './hooks/useAuth'
import { ApiContext } from './hooks/useEventsApi'
import { ClockContext } from './hooks/useNow'
import { AuthCallbackPage } from './pages/AuthCallbackPage'
import { EditEventPage } from './pages/EditEventPage'
import { ConfirmPage, UnsubscribePage } from './pages/EmailLinkPages'
import { EventDetailPage } from './pages/EventDetailPage'
import { MyPage } from './pages/MyPage'
import { SignInPage } from './pages/SignInPage'
import { EventsPage } from './pages/EventsPage'
import { HomePage } from './pages/HomePage'
import { AdminPage } from './pages/AdminPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { OrganisePage } from './pages/OrganisePage'
import { OurWorkPage } from './pages/OurWorkPage'
import { PrivacyPage } from './pages/PrivacyPage'
import { NewReportPage } from './pages/NewReportPage'
import { ReportDetailPage } from './pages/ReportDetailPage'
import { ReportsPage } from './pages/ReportsPage'
import { ResizerContext } from './hooks/useResizer'
import { type ImageResizer, resizeImage } from './images/resizeImage'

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
      <Route path="/events/:id/edit" component={EditEventPage} />
      <Route path="/organise" component={OrganisePage} />
      <Route path="/reports" component={ReportsPage} />
      <Route path="/our-work" component={OurWorkPage} />
      <Route path="/reports/new" component={NewReportPage} />
      <Route path="/reports/:id" component={ReportDetailPage} />
      <Route path="/admin" component={AdminPage} />
      <Route path="/my" component={MyPage} />
      <Route path="/privacy" component={PrivacyPage} />
      <Route path="/signin" component={SignInPage} />
      <Route path="/auth/callback" component={AuthCallbackPage} />
      <Route path="/confirm" component={ConfirmPage} />
      <Route path="/unsubscribe" component={UnsubscribePage} />
      <Route default component={NotFoundPage} />
    </Router>
  )
}

interface AppProps {
  api: EventsApi
  auth: AuthClient
  clock?: () => Date
  /** How photos are shrunk before upload: the browser's, unless a test supplies a stand-in. */
  resizer?: ImageResizer
}

export function App({ api, auth, clock = () => new Date(), resizer }: AppProps) {
  return (
    <ErrorBoundary>
    <AuthContext.Provider value={auth}>
    <ApiContext.Provider value={api}>
      <ClockContext.Provider value={clock}>
      <ResizerContext.Provider value={resizer ?? resizeImage}>
        <LocationProvider>
          <Layout>
            <Routes />
          </Layout>
        </LocationProvider>
      </ResizerContext.Provider>
      </ClockContext.Provider>
    </ApiContext.Provider>
    </AuthContext.Provider>
    </ErrorBoundary>
  )
}
