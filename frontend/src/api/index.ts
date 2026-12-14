import type { AuthClient } from '../auth/AuthClient'
import type { EventsApi } from './EventsApi'
import { HttpEventsApi } from './HttpEventsApi'

export type { EventsApi } from './EventsApi'
export { ApiError, isUnauthorised, ValidationError } from './EventsApi'

/**
 * Picks the adapter from build-time settings: the mock for VITE_API_MODE=mock, else HTTP.
 * The mock is a dynamic import, so it's a separate file that a normal build never loads.
 * Either way it learns who is signed in from `auth`.
 */
export async function createEventsApi(auth: AuthClient): Promise<EventsApi> {
  if (import.meta.env.VITE_API_MODE === 'mock') {
    const [{ InMemoryEventsApi }, { sampleEvents, sampleReports, sampleSignups }] = await Promise.all([
      import('./InMemoryEventsApi'),
      import('./sampleEvents'),
    ])
    const events = sampleEvents()
    return new InMemoryEventsApi(events, {
      delayMs: 300,
      storage: window.sessionStorage,
      currentUser: () => auth.currentUser(),
      signups: sampleSignups(events),
      reports: sampleReports(),
      // Olivia has a Street star badge, 9 from Park champion; Mo hasn't done one yet.
      profiles: { 'dev-olivia': { joined: 29, organised: 8, spots_cleaned: 4 } },
    })
  }
  return new HttpEventsApi(import.meta.env.VITE_API_BASE_URL || '/api', undefined, auth)
}
