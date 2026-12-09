import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import type { EventsApi } from '../api/EventsApi'

export const ApiContext = createContext<EventsApi | null>(null)

export function useEventsApi(): EventsApi {
  const api = useContext(ApiContext)
  if (!api) throw new Error('useEventsApi needs an <ApiContext.Provider>')
  return api
}
