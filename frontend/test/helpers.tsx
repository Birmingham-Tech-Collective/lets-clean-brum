import { render } from '@testing-library/preact'
import { InMemoryEventsApi, type StoredEvent, type StoredSignup } from '../src/api/InMemoryEventsApi'
import { sampleEvents, sampleSignups } from '../src/api/sampleEvents'
import { App } from '../src/app'
import type { AuthClient } from '../src/auth/AuthClient'
import { base64Url } from '../src/auth/pkce'
import { DEV_USERS, DevAuthClient } from '../src/auth/DevAuthClient'
import type { AuthUser } from '../src/domain/account'
import type { CleanUpEvent } from '../src/domain/event'

/** Monday 4 January 2027, 09:00 in Birmingham (GMT, so the same in UTC). */
export const NOW = new Date('2027-01-04T09:00:00Z')
export const clock = () => NOW

export const [OLIVIA, MO] = DEV_USERS as [AuthUser, AuthUser]
/** Organises sample-2, and can edit nothing else. */
export const SAM: AuthUser = { user_id: 'dev-sam', name: 'Sam Organiser', email: 'sam@example.com', is_moderator: false }
export const STRANGER: AuthUser = { user_id: 'dev-ann', name: 'Ann Other', email: 'ann@example.com', is_moderator: false }

/** In-memory storage, so each test starts signed out and tests can't leak into each other. */
export function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  }
}

export interface TestOptions {
  seed?: StoredEvent[]
  signups?: StoredSignup[]
  /** Who is signed in to start with (default: nobody). */
  user?: AuthUser | null
}

/** A mock API and an auth client that agree about who is signed in. */
export function makeBackend({ seed, signups, user = null }: TestOptions = {}) {
  const auth = new DevAuthClient(memoryStorage())
  if (user) void auth.signInAs(user)
  let n = 0
  let t = 0
  const events = seed ?? sampleEvents(NOW)
  const api = new InMemoryEventsApi(events, {
    now: clock,
    newId: () => `new-${++n}`,
    newToken: () => `token-${++t}`,
    currentUser: () => auth.currentUser(),
    signups: signups ?? (seed ? [] : sampleSignups(events, NOW)),
    siteUrl: 'https://clean.test',
  })
  return { api, auth }
}

const authFor = new WeakMap<object, DevAuthClient>()

/** Just the API, with no sign-ups. `user` is who is signed in (nobody, unless given). */
export function makeApi(seed: StoredEvent[] = sampleEvents(NOW), user: AuthUser | null = null) {
  const { api, auth } = makeBackend({ seed, signups: [], user })
  authFor.set(api, auth)
  return api
}

/** Renders the app. By default it signs in whoever `makeApi(..., user)` was given. */
export function renderAt(path: string, api = makeApi(), auth: AuthClient = authFor.get(api) ?? new DevAuthClient(memoryStorage())) {
  window.history.replaceState(null, '', path)
  // Almost every test uses the dev client, whose signInAs lets a test sign someone in mid-way.
  return { api, auth: auth as DevAuthClient, ...render(<App api={api} auth={auth} clock={clock} />) }
}

/** Renders with a signed-in person; `seed`/`signups` default to the sample data. */
export function renderAs(user: AuthUser | null, path: string, options: Omit<TestOptions, 'user'> = {}) {
  const { api, auth } = makeBackend({ ...options, user })
  return renderAt(path, api, auth)
}

/** Usable both as a seed for the mock and as an event the API returned. */
export function event(overrides: Partial<StoredEvent> = {}): StoredEvent & CleanUpEvent {
  return {
    event_id: 'e1',
    title: 'Cannon Hill Park litter pick',
    description: 'Gloves provided.',
    location: 'Cannon Hill Park, main gate',
    date_time: '2027-01-09T10:00',
    status: 'upcoming',
    created_at: '2027-01-01T12:00:00+00:00',
    organiser_id: null,
    organiser_name: null,
    can_edit: false,
    can_view_attendees: false,
    ...overrides,
  }
}

/** An unsigned JWT with the given claims: enough for the browser, which only reads them. */
export function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => base64Url(new TextEncoder().encode(JSON.stringify(value)))
  return `${part({ alg: 'none' })}.${part(claims)}.signature`
}
