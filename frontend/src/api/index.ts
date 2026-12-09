import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import type { EventsApi } from './EventsApi'
import { HttpEventsApi } from './HttpEventsApi'
import { InMemoryEventsApi } from './InMemoryEventsApi'
import { sampleEvents } from './sampleEvents'

export type { EventsApi } from './EventsApi'
export { ApiError, ValidationError } from './EventsApi'

/** Picks the adapter from build-time settings: the mock for VITE_API_MODE=mock, else HTTP. */
export function createEventsApi(env: ImportMetaEnv = import.meta.env): EventsApi {
  if (env.VITE_API_MODE === 'mock') {
    return new InMemoryEventsApi(sampleEvents(), { delayMs: 300 })
  }
  return new HttpEventsApi(env.VITE_API_BASE_URL || '/api')
}

export const ApiContext = createContext<EventsApi | null>(null)

export function useEventsApi(): EventsApi {
  const api = useContext(ApiContext)
  if (!api) throw new Error('useEventsApi needs an <ApiContext.Provider>')
  return api
}
