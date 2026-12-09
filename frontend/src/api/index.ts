import type { EventsApi } from './EventsApi'
import { HttpEventsApi } from './HttpEventsApi'
import { InMemoryEventsApi } from './InMemoryEventsApi'
import { sampleEvents } from './sampleEvents'

export type { EventsApi } from './EventsApi'
export { ApiError, ValidationError } from './EventsApi'

/**
 * Picks the adapter from build-time settings: the mock for VITE_API_MODE=mock, else HTTP.
 * Vite replaces import.meta.env at build time, so a normal build drops the mock and its sample
 * data from the bundle.
 */
export function createEventsApi(): EventsApi {
  if (import.meta.env.VITE_API_MODE === 'mock') {
    return new InMemoryEventsApi(sampleEvents(), { delayMs: 300 })
  }
  return new HttpEventsApi(import.meta.env.VITE_API_BASE_URL || '/api')
}
