import { describe, expect, it, vi } from 'vitest'
import { ApiError, ValidationError } from '../src/api/EventsApi'
import { HttpEventsApi } from '../src/api/HttpEventsApi'
import { InMemoryEventsApi } from '../src/api/InMemoryEventsApi'
import type { TokenSource } from '../src/auth/AuthClient'
import { event, makeBackend, MO, NOW, OLIVIA, SAM, STRANGER } from './helpers'

function jsonResponse(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('HttpEventsApi and the Authorization header', () => {
  const tokens = (current: string | null, refreshed: string | null = null): TokenSource => ({
    getIdToken: vi.fn().mockResolvedValue(current),
    refreshIdToken: vi.fn().mockResolvedValue(refreshed),
  })
  const headersOf = (fetchFn: ReturnType<typeof vi.fn>, call = 0) => fetchFn.mock.calls[call]![1].headers

  it('sends the ID token as a Bearer token while signed in, on reads and writes', async () => {
    const fetchFn = vi.fn().mockImplementation(async () => jsonResponse(200, []))
    const api = new HttpEventsApi('/api', fetchFn, tokens('the-id-token'))
    await api.list()
    await api.create({ title: 'a', description: 'b', location: 'c', date_time: '2027-01-09T10:00' })
    expect(headersOf(fetchFn, 0)).toEqual({ Accept: 'application/json', Authorization: 'Bearer the-id-token' })
    expect(headersOf(fetchFn, 1)).toMatchObject({ Authorization: 'Bearer the-id-token', 'Content-Type': 'application/json' })
  })

  it('sends no Authorization header to guests', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(200, []))
    await new HttpEventsApi('/api', fetchFn, tokens(null)).list()
    expect(headersOf(fetchFn)).toEqual({ Accept: 'application/json' })
  })

  it('refreshes the token and retries once when the API says 401', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(401, { detail: 'Invalid or expired token' }))
      .mockResolvedValueOnce(jsonResponse(200, [{ event_id: 'a' }]))
    const source = tokens('stale', 'fresh')
    expect(await new HttpEventsApi('/api', fetchFn, source).list()).toEqual([{ event_id: 'a' }])
    expect(source.refreshIdToken).toHaveBeenCalledTimes(1)
    expect(headersOf(fetchFn, 0).Authorization).toBe('Bearer stale')
    expect(headersOf(fetchFn, 1).Authorization).toBe('Bearer fresh')
  })

  it('carries on as a guest when there is no fresh token (the person has been signed out)', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(401, { detail: 'Invalid or expired token' }))
      .mockResolvedValueOnce(jsonResponse(200, []))
    await new HttpEventsApi('/api', fetchFn, tokens('stale', null)).list()
    expect(headersOf(fetchFn, 1)).toEqual({ Accept: 'application/json' })
  })

  it('gives up after one retry, and reports a guest’s 401 as it is', async () => {
    const fetchFn = vi.fn().mockImplementation(async () => jsonResponse(401, { detail: 'Sign in to do this' }))
    const source = tokens('stale', 'also-stale')
    await expect(new HttpEventsApi('/api', fetchFn, source).myEvents()).rejects.toMatchObject({ status: 401 })
    expect(fetchFn).toHaveBeenCalledTimes(2)

    const guest = vi.fn().mockResolvedValue(jsonResponse(401, { detail: 'Sign in to do this' }))
    await expect(new HttpEventsApi('/api', guest, tokens(null)).myEvents()).rejects.toMatchObject({ status: 401, message: 'Sign in to do this' })
    expect(guest).toHaveBeenCalledTimes(1)
  })

  it('retries each of two parallel 401s once, and never loops', async () => {
    const fetchFn = vi.fn().mockImplementation(async () => jsonResponse(401, { detail: 'Invalid or expired token' }))
    let refreshes = 0
    const source: TokenSource = {
      getIdToken: vi.fn().mockResolvedValue('stale'),
      // Like the real clients, simultaneous refreshes share one request.
      refreshIdToken: vi.fn().mockImplementation(async () => {
        refreshes++
        return 'still-bad'
      }),
    }
    const api = new HttpEventsApi('/api', fetchFn, source)
    const results = await Promise.allSettled([api.list(), api.myEvents()])
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(fetchFn).toHaveBeenCalledTimes(4) // each request: the original and one retry, never more
    expect(refreshes).toBe(2)
  })

  it('does not retry a 403', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(403, { detail: 'Only moderators can do this' }))
    await expect(new HttpEventsApi('/api', fetchFn, tokens('t', 'u')).remove('x')).rejects.toMatchObject({ status: 403 })
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('calls the sign-up, confirm, unsubscribe and "me" endpoints with the contract’s shapes', async () => {
    const fetchFn = vi.fn().mockImplementation(async () => jsonResponse(200, {}))
    const api = new HttpEventsApi('/api', fetchFn)
    await api.update('a b', { title: 'New' })
    await api.confirmSignup('tok')
    await api.unsubscribe('tok')
    await api.myEvents()
    await api.mySignups()
    const calls = fetchFn.mock.calls.map(([url, init]) => [url, init.method ?? 'GET', init.body])
    expect(calls).toEqual([
      ['/api/events/a%20b', 'PATCH', '{"title":"New"}'],
      ['/api/signups/confirm', 'POST', '{"token":"tok"}'],
      ['/api/unsubscribe', 'POST', '{"token":"tok"}'],
      ['/api/me/events', 'GET', undefined],
      ['/api/me/signups', 'GET', undefined],
    ])
  })

  it('maps the two kinds of sign-up answer, and sends a body only for guests', async () => {
    const signup = { signup_id: 's', event_id: 'e', name: 'Zoë', email: 'z@example.com', created_at: 'now' }
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { status: 'check_your_email' }))
      .mockResolvedValueOnce(jsonResponse(200, signup))
    const api = new HttpEventsApi('/api', fetchFn)
    expect(await api.signUp('e', { name: 'Zoë', email: 'z@example.com' })).toEqual({ kind: 'check_your_email' })
    expect(await api.signUp('e')).toEqual({ kind: 'signed_up', signup })
    expect(fetchFn.mock.calls[0]![0]).toBe('/api/events/e/signups')
    expect(fetchFn.mock.calls[0]![1].body).toBe('{"name":"Zoë","email":"z@example.com"}')
    expect(fetchFn.mock.calls[1]![1].body).toBeUndefined()
  })

  it('maps a guest sign-up the site counts at once (confirmation switched off)', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(jsonResponse(200, { status: 'signed_up' }))
    const api = new HttpEventsApi('/api', fetchFn)
    expect(await api.signUp('e', { name: 'Zoë', email: 'z@example.com' })).toEqual({ kind: 'guest_signed_up' })
  })

  it('reads the attendee count', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(200, { count: 8 }))
    expect(await new HttpEventsApi('/api', fetchFn).signupCount('e')).toBe(8)
    expect(fetchFn.mock.calls[0]![0]).toBe('/api/events/e/signups/count')
  })

  it('turns a 422 on sign-up into field errors', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse(422, { detail: [{ loc: ['body', 'email'], msg: 'Must be a valid email address', type: 'value_error' }] }),
    )
    const error = await new HttpEventsApi('/api', fetchFn).signUp('e', { name: 'a', email: 'nope' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ValidationError)
    expect((error as ValidationError).fields).toEqual({ email: 'Must be a valid email address' })
  })
})

describe('the mock follows the backend’s rules', () => {
  const upcoming = (overrides = {}) => event({ event_id: 'e1', organiser_id: 'dev-olivia', organiser_name: 'Olivia Organiser', ...overrides })
  const guest = { name: 'Gus Guest', email: 'Gus@Example.com' }

  describe('who can do what', () => {
    it('needs an account to post, and makes the poster the organiser', async () => {
      const guestApi = makeBackend({ seed: [] }).api
      await expect(guestApi.create({ title: 'a', description: 'b', location: 'c', date_time: '2027-02-01T10:00' })).rejects.toMatchObject({ status: 401 })
      const { api } = makeBackend({ seed: [], user: OLIVIA })
      const made = await api.create({ title: 'a', description: 'b', location: 'c', date_time: '2027-02-01T10:00' })
      expect(made).toMatchObject({ organiser_name: 'Olivia Organiser', can_edit: true })
      expect((await api.myEvents()).map((e) => e.event_id)).toEqual([made.event_id])
    })

    it('computes can_edit for the caller: organiser, moderator, others, legacy events, finished events', async () => {
      const seed = [
        upcoming(),
        upcoming({ event_id: 'legacy', organiser_id: null, organiser_name: null }),
        upcoming({ event_id: 'done', status: 'completed' }),
      ]
      const canEdit = async (user: typeof OLIVIA | null) => {
        const { api } = makeBackend({ seed, user })
        return Object.fromEntries((await api.list()).map((e) => [e.event_id, e.can_edit]))
      }
      expect(await canEdit(null)).toEqual({ e1: false, legacy: false, done: false })
      expect(await canEdit(STRANGER)).toEqual({ e1: false, legacy: false, done: false })
      expect(await canEdit(OLIVIA)).toEqual({ e1: true, legacy: false, done: false }) // not once it has finished
      expect(await canEdit(MO)).toEqual({ e1: true, legacy: true, done: true })
    })

    it('lets the organiser or a moderator edit details, and nobody else', async () => {
      const seed = [upcoming()]
      await expect(makeBackend({ seed }).api.update('e1', { title: 'X' })).rejects.toMatchObject({ status: 401 })
      await expect(makeBackend({ seed, user: STRANGER }).api.update('e1', { title: 'X' })).rejects.toMatchObject({ status: 403 })
      await expect(makeBackend({ seed, user: SAM }).api.update('e1', { title: 'X' })).rejects.toMatchObject({ status: 403 })
      expect((await makeBackend({ seed, user: OLIVIA }).api.update('e1', { title: 'X' })).title).toBe('X')
      expect((await makeBackend({ seed, user: MO }).api.update('e1', { title: 'Y' })).title).toBe('Y')
      await expect(makeBackend({ seed, user: OLIVIA }).api.update('missing', { title: 'X' })).rejects.toMatchObject({ status: 404 })
    })

    it('validates edits like a new event, but allows re-saving a date that has passed', async () => {
      const { api } = makeBackend({ seed: [upcoming({ date_time: '2027-01-02T10:00' })], user: MO })
      await expect(api.update('e1', { title: ' ' })).rejects.toMatchObject({ fields: { title: 'This field is required' } })
      await expect(api.update('e1', { date_time: '2027-01-03T10:00' })).rejects.toMatchObject({ fields: { date_time: 'Must be in the future' } })
      expect((await api.update('e1', { title: 'Fine', date_time: '2027-01-02T10:00' })).title).toBe('Fine')
      expect((await api.update('e1', { date_time: '2027-02-01T09:30' })).date_time).toBe('2027-02-01T09:30')
    })

    it('lets an organiser only cancel their own upcoming event; a moderator can set any status', async () => {
      const seed = [upcoming()]
      await expect(makeBackend({ seed }).api.updateStatus('e1', 'cancelled')).rejects.toMatchObject({ status: 401 })
      await expect(makeBackend({ seed, user: STRANGER }).api.updateStatus('e1', 'cancelled')).rejects.toMatchObject({ status: 403 })
      const organiser = makeBackend({ seed, user: OLIVIA }).api
      await expect(organiser.updateStatus('e1', 'completed')).rejects.toMatchObject({ status: 403 })
      expect((await organiser.updateStatus('e1', 'cancelled')).status).toBe('cancelled')
      await expect(organiser.updateStatus('e1', 'upcoming')).rejects.toMatchObject({ status: 403 }) // can't reopen
      expect((await makeBackend({ seed, user: MO }).api.updateStatus('e1', 'completed')).status).toBe('completed')
    })

    it('only lets moderators delete', async () => {
      const seed = [upcoming()]
      await expect(makeBackend({ seed }).api.remove('e1')).rejects.toMatchObject({ status: 401 })
      await expect(makeBackend({ seed, user: OLIVIA }).api.remove('e1')).rejects.toMatchObject({ status: 403 })
      await expect(makeBackend({ seed, user: MO }).api.remove('e1')).resolves.toBeUndefined()
    })

    it('needs an account for /me', async () => {
      const { api } = makeBackend({ seed: [] })
      await expect(api.myEvents()).rejects.toMatchObject({ status: 401 })
      await expect(api.mySignups()).rejects.toMatchObject({ status: 401 })
    })
  })

  describe('sign-ups', () => {
    it('gives a guest "check your email", emails a confirmation link, and does not count them yet', async () => {
      const { api } = makeBackend({ seed: [upcoming()] })
      expect(await api.signUp('e1', guest)).toEqual({ kind: 'check_your_email' })
      expect(await api.signupCount('e1')).toBe(0)
      const [email, ...rest] = api.outbox()
      expect(rest).toEqual([])
      expect(email).toMatchObject({ to: 'gus@example.com', subject: "Confirm you're coming to Cannon Hill Park litter pick" })
      expect(email!.links.map((l) => l.href)).toEqual([
        'https://clean.test/confirm?token=token-1',
        'https://clean.test/unsubscribe?token=token-1',
      ])
    })

    it('counts a guest once they confirm, and they are then emailed about changes', async () => {
      const { api } = makeBackend({ seed: [upcoming()] })
      await api.signUp('e1', guest)
      expect(await api.confirmSignup('token-1')).toEqual({ event_id: 'e1', event_title: 'Cannon Hill Park litter pick' })
      expect(await api.signupCount('e1')).toBe(1)
      expect(await api.confirmSignup('token-1')).toMatchObject({ event_id: 'e1' }) // clicking twice is fine
      expect(await api.signupCount('e1')).toBe(1)
    })

    it('answers a guest the same whether or not the address was already signed up, and never makes a second sign-up', async () => {
      const { api } = makeBackend({ seed: [upcoming()] })
      const first = await api.signUp('e1', guest)
      await api.confirmSignup('token-1')
      const again = await api.signUp('e1', { name: 'Someone else', email: 'gus@example.com' })
      expect(again).toEqual(first)
      expect(await api.signupCount('e1')).toBe(1)
      expect(api.outbox()).toHaveLength(1) // already confirmed: no second email
    })

    it('re-sends the confirmation to an unconfirmed guest at most every ten minutes', async () => {
      let now = NOW.getTime()
      const api = new InMemoryEventsApi([upcoming()], { now: () => new Date(now), siteUrl: 'https://clean.test' })
      await api.signUp('e1', guest)
      await api.signUp('e1', guest)
      expect(api.outbox()).toHaveLength(1)
      now += 11 * 60_000
      await api.signUp('e1', guest)
      expect(api.outbox()).toHaveLength(2)
    })

    it('confirms a signed-in person straight away, from their account details, and returns the sign-up', async () => {
      const { api } = makeBackend({ seed: [upcoming()], user: STRANGER })
      const result = await api.signUp('e1')
      expect(result).toMatchObject({ kind: 'signed_up', signup: { name: 'Ann Other', email: 'ann@example.com', event_id: 'e1' } })
      expect(JSON.stringify(result)).not.toContain('token') // the unsubscribe token only ever goes out by email
      expect(await api.signupCount('e1')).toBe(1)
      expect(api.outbox()).toEqual([])
      expect((await api.mySignups()).map((s) => [s.event_id, s.event.title])).toEqual([['e1', 'Cannon Hill Park litter pick']])
    })

    it('settles an earlier guest sign-up when the same person later signs in', async () => {
      const seed = [upcoming()]
      const { api, auth } = makeBackend({ seed })
      await api.signUp('e1', { name: 'Ann', email: 'ann@example.com' })
      await auth.signInAs(STRANGER)
      await api.signUp('e1')
      expect(await api.signupCount('e1')).toBe(1)
    })

    it('validates a guest’s name and email', async () => {
      const { api } = makeBackend({ seed: [upcoming()] })
      await expect(api.signUp('e1', { name: ' ', email: 'nope' })).rejects.toMatchObject({
        fields: { name: 'This field is required', email: 'Must be a valid email address' },
      })
      await expect(api.signUp('e1', { name: 'A', email: '' })).rejects.toMatchObject({ fields: { email: 'This field is required' } })
      await expect(api.signUp('e1')).rejects.toBeInstanceOf(ValidationError)
    })

    it('only opens sign-ups for upcoming clean-ups that exist', async () => {
      const { api } = makeBackend({ seed: [upcoming({ status: 'cancelled' })] })
      await expect(api.signUp('e1', guest)).rejects.toMatchObject({ fields: { event: "This clean-up isn't open for sign-ups" } })
      await expect(api.signUp('nope', guest)).rejects.toMatchObject({ status: 404 })
      await expect(api.signupCount('nope')).rejects.toMatchObject({ status: 404 })
    })

    it('expires unconfirmed sign-ups after a week', async () => {
      let now = NOW.getTime()
      const api = new InMemoryEventsApi([upcoming()], { now: () => new Date(now), newToken: () => 'tok' })
      await api.signUp('e1', guest)
      now += 8 * 86_400_000
      await expect(api.confirmSignup('tok')).rejects.toMatchObject({ status: 404 })
    })

    it('unsubscribes with the emailed token, and says 404 the second time', async () => {
      const { api } = makeBackend({ seed: [upcoming()] })
      await api.signUp('e1', guest)
      await api.confirmSignup('token-1')
      expect(await api.unsubscribe('token-1')).toEqual({ event_id: 'e1', event_title: 'Cannon Hill Park litter pick' })
      expect(await api.signupCount('e1')).toBe(0)
      await expect(api.unsubscribe('token-1')).rejects.toMatchObject({ status: 404 })
      await expect(api.confirmSignup('token-1')).rejects.toMatchObject({ status: 404 })
      await expect(api.unsubscribe('nonsense')).rejects.toBeInstanceOf(ApiError)
    })

    it('kills a link for a clean-up that has been deleted (its sign-ups go too)', async () => {
      const { api, auth } = makeBackend({ seed: [upcoming()] })
      await api.signUp('e1', guest)
      await api.confirmSignup('token-1')
      await auth.signInAs(MO)
      // Deleting removes the sign-ups too, so the link is simply dead.
      await api.remove('e1')
      await expect(api.unsubscribe('token-1')).rejects.toMatchObject({ status: 404 })
    })
  })

  describe('emails to people who are going', () => {
    async function withAttendees(user: typeof OLIVIA) {
      const backend = makeBackend({ seed: [upcoming()] })
      await backend.api.signUp('e1', guest)
      await backend.api.confirmSignup('token-1')
      await backend.api.signUp('e1', { name: 'Pending Pat', email: 'pat@example.com' }) // never confirms
      await backend.auth.signInAs(user)
      return backend
    }

    it('emails confirmed attendees (not unconfirmed ones) what changed, old to new', async () => {
      const { api } = await withAttendees(OLIVIA)
      const before = api.outbox().length
      await api.update('e1', { location: 'The boating lake', date_time: '2027-01-10T11:00' })
      const sent = api.outbox().slice(0, api.outbox().length - before)
      expect(sent).toHaveLength(1)
      expect(sent[0]).toMatchObject({ to: 'gus@example.com', subject: 'Changed: Cannon Hill Park litter pick' })
      expect(sent[0]!.text).toContain('Location: Cannon Hill Park, main gate → The boating lake')
      expect(sent[0]!.text).toContain('When: Sat 9 Jan, 10:00 → Sun 10 Jan, 11:00')
      expect(sent[0]!.links.map((l) => l.label)).toEqual(['See the clean-up', 'Unsubscribe'])
    })

    it('sends nothing when an edit changes nothing', async () => {
      const { api } = await withAttendees(OLIVIA)
      const before = api.outbox().length
      await api.update('e1', { title: 'Cannon Hill Park litter pick' })
      expect(api.outbox()).toHaveLength(before)
    })

    it('emails a cancellation when an organiser cancels, and when a moderator deletes', async () => {
      const { api } = await withAttendees(OLIVIA)
      const before = api.outbox().length
      await api.updateStatus('e1', 'cancelled')
      expect(api.outbox()).toHaveLength(before + 1)
      expect(api.outbox()[0]).toMatchObject({ to: 'gus@example.com', subject: 'Cancelled: Cannon Hill Park litter pick' })

      const deleted = await withAttendees(MO)
      const count = deleted.api.outbox().length
      await deleted.api.remove('e1')
      expect(deleted.api.outbox()).toHaveLength(count + 1)
      expect(deleted.api.outbox()[0]!.subject).toBe('Cancelled: Cannon Hill Park litter pick')
    })

    it('does not make a fuss about completing a clean-up', async () => {
      const { api } = await withAttendees(MO)
      const before = api.outbox().length
      await api.updateStatus('e1', 'completed')
      expect(api.outbox()).toHaveLength(before)
    })

    it('can clear the demo outbox', async () => {
      const { api } = await withAttendees(OLIVIA)
      api.clearOutbox()
      expect(api.outbox()).toEqual([])
    })
  })

  it('lists my clean-ups and sign-ups soonest first, confirmed only', async () => {
    const seed = [
      upcoming({ event_id: 'later', date_time: '2027-02-01T10:00' }),
      upcoming({ event_id: 'sooner', date_time: '2027-01-20T10:00' }),
      upcoming({ event_id: 'theirs', organiser_id: 'someone-else', date_time: '2027-01-05T10:00' }),
    ]
    const { api, auth } = makeBackend({ seed })
    await api.signUp('later', { name: 'Ann', email: 'ann@example.com' }) // pending
    await auth.signInAs(STRANGER)
    expect(await api.mySignups()).toEqual([]) // not counted until confirmed
    await api.signUp('later') // signed in: settles the earlier guest sign-up
    await api.signUp('theirs')
    expect((await api.mySignups()).map((s) => s.event_id)).toEqual(['theirs', 'later'])
    await auth.signInAs(OLIVIA)
    expect((await api.myEvents()).map((e) => e.event_id)).toEqual(['sooner', 'later'])
  })
})
