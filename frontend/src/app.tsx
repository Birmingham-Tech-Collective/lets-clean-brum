import { LocationProvider, Route, Router } from 'preact-iso'
import { ApiContext, type EventsApi } from './api'
import { Layout } from './components/Layout'
import { ClockContext } from './hooks/useNow'
import { EventDetailPage } from './pages/EventDetailPage'
import { EventsPage } from './pages/EventsPage'
import { HomePage } from './pages/HomePage'
import { NotFoundPage } from './pages/NotFoundPage'
import { OrganisePage } from './pages/OrganisePage'

interface AppProps {
  api: EventsApi
  clock?: () => Date
}

export function App({ api, clock = () => new Date() }: AppProps) {
  return (
    <ApiContext.Provider value={api}>
      <ClockContext.Provider value={clock}>
        <LocationProvider>
          <Layout>
            <Router onRouteChange={() => window.scrollTo?.(0, 0)}>
              <Route path="/" component={HomePage} />
              <Route path="/events" component={EventsPage} />
              <Route path="/events/:id" component={EventDetailPage} />
              <Route path="/organise" component={OrganisePage} />
              <Route default component={NotFoundPage} />
            </Router>
          </Layout>
        </LocationProvider>
      </ClockContext.Provider>
    </ApiContext.Provider>
  )
}
