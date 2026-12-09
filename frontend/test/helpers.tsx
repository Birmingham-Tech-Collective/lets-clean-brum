import { render } from '@testing-library/preact'
import { InMemoryEventsApi } from '../src/api/InMemoryEventsApi'
import { sampleEvents } from '../src/api/sampleEvents'
import { App } from '../src/app'
import type { CleanUpEvent } from '../src/domain/event'

/** Monday 4 January 2027, 09:00 in Birmingham (GMT, so the same in UTC). */
export const NOW = new Date('2027-01-04T09:00:00Z')
export const clock = () => NOW

export function makeApi(seed: CleanUpEvent[] = sampleEvents(NOW)) {
  let n = 0
  return new InMemoryEventsApi(seed, { now: clock, newId: () => `new-${++n}` })
}

export function renderAt(path: string, api = makeApi()) {
  window.history.replaceState(null, '', path)
  return { api, ...render(<App api={api} clock={clock} />) }
}

export function event(overrides: Partial<CleanUpEvent> = {}): CleanUpEvent {
  return {
    event_id: 'e1',
    title: 'Cannon Hill Park litter pick',
    description: 'Gloves provided.',
    location: 'Cannon Hill Park, main gate',
    date_time: '2027-01-09T10:00',
    status: 'upcoming',
    created_at: '2027-01-01T12:00:00+00:00',
    ...overrides,
  }
}
