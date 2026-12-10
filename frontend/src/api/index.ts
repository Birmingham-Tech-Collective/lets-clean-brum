import type { EventsApi } from './EventsApi'
import { HttpEventsApi } from './HttpEventsApi'

export type { EventsApi } from './EventsApi'
export { ApiError, ValidationError } from './EventsApi'

/**
 * Picks the adapter from build-time settings: the mock for VITE_API_MODE=mock, else HTTP.
 * The mock is a dynamic import, so it's a separate file that a normal build never loads.
 */
export async function createEventsApi(): Promise<EventsApi> {
  if (import.meta.env.VITE_API_MODE === 'mock') {
    const [{ InMemoryEventsApi }, { sampleEvents }] = await Promise.all([
      import('./InMemoryEventsApi'),
      import('./sampleEvents'),
    ])
    return new InMemoryEventsApi(sampleEvents(), { delayMs: 300, storage: window.sessionStorage })
  }
  return new HttpEventsApi(import.meta.env.VITE_API_BASE_URL || '/api')
}
