import { describe, expect, it, vi } from 'vitest'
import { ApiError, ValidationError } from '../src/api/EventsApi'
import { HttpEventsApi } from '../src/api/HttpEventsApi'
import { InMemoryEventsApi } from '../src/api/InMemoryEventsApi'
import { makeApi, NOW, MO, OLIVIA } from './helpers'

describe('InMemoryEventsApi (the mock)', () => {
  it('creates, lists and gets events like the backend', async () => {
    const api = makeApi([], OLIVIA)
    const created = await api.create({
      title: ' Pick ',
      description: 'Gloves',
      location: 'Park',
      date_time: '2027-01-09T10:00',
    })
    expect(created).toMatchObject({ event_id: 'new-1', title: 'Pick', status: 'upcoming', organiser_name: 'Olivia Organiser', can_edit: true })
    expect(created.created_at).toBe(NOW.toISOString().replace('.000Z', '+00:00'))
    expect(await api.list()).toEqual([created])
    expect(await api.get('new-1')).toEqual(created)
    expect(await api.get('missing')).toBeNull()
  })

  it('rejects invalid input with field errors', async () => {
    const api = makeApi([], OLIVIA)
    await expect(
      api.create({ title: '', description: 'x', location: 'y', date_time: '2026-01-01T10:00' }),
    ).rejects.toMatchObject({ fields: { title: 'This field is required', date_time: 'Must be in the future' } })
  })
})

function jsonResponse(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('HttpEventsApi', () => {
  it('calls the configured base URL, with no Content-Type on GETs (no CORS preflight)', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(200, []))
    await new HttpEventsApi('/api/', fetchFn).list()
    expect(fetchFn).toHaveBeenCalledWith('/api/events', { headers: { Accept: 'application/json' } })
  })

  it('rejects a 200 that is not JSON, such as an HTML page', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response('<!doctype html>', { status: 200 }))
    await expect(new HttpEventsApi('/api', fetchFn).list()).rejects.toBeInstanceOf(ApiError)
  })

  it('maps 404 to null', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(404, { detail: 'Event not found' }))
    expect(await new HttpEventsApi('/api', fetchFn).get('x')).toBeNull()
  })

  it('maps 422 on create to a ValidationError keyed by field', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse(422, { detail: [{ loc: ['body', 'date_time'], msg: 'Must be in the future', type: 'value_error' }] }),
    )
    const error = await new HttpEventsApi('/api', fetchFn)
      .create({ title: 'a', description: 'b', location: 'c', date_time: '2020-01-01T10:00' })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ValidationError)
    expect((error as ValidationError).fields).toEqual({ date_time: 'Must be in the future' })
  })

  it('turns network failures and server errors into ApiError', async () => {
    const offline = new HttpEventsApi('/api', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(offline.list()).rejects.toBeInstanceOf(ApiError)
    const broken = new HttpEventsApi('/api', vi.fn().mockResolvedValue(new Response('oops', { status: 500 })))
    await expect(broken.list()).rejects.toMatchObject({ status: 500 })
  })
})

describe('updateStatus', () => {
  it('changes only the status in the mock', async () => {
    const api = makeApi(undefined, MO)
    const before = (await api.get('sample-1'))!
    const after = await api.updateStatus('sample-1', 'cancelled')
    expect(after).toEqual({ ...before, status: 'cancelled' })
    await expect(api.updateStatus('missing', 'cancelled')).rejects.toMatchObject({ status: 404 })
  })

  it('sends a PATCH with only the status over HTTP', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(200, { event_id: 'a b', status: 'completed' }))
    await new HttpEventsApi('/api', fetchFn).updateStatus('a b', 'completed')
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/events/a%20b',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ status: 'completed' }) }),
    )
  })
})

describe('remove', () => {
  it('deletes from the mock, and 404s the second time', async () => {
    const api = makeApi(undefined, MO)
    await api.remove('sample-1')
    expect(await api.get('sample-1')).toBeNull()
    await expect(api.remove('sample-1')).rejects.toMatchObject({ status: 404 })
  })

  it('sends DELETE and accepts 204 over HTTP', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    await expect(new HttpEventsApi('/api', fetchFn).remove('x')).resolves.toBeUndefined()
    expect(fetchFn).toHaveBeenCalledWith('/api/events/x', expect.objectContaining({ method: 'DELETE' }))
  })
})

describe('InMemoryEventsApi persistence', () => {
  const store = () => {
    const data = new Map<string, string>()
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
  }
  const input = { title: 'Canal pick', description: 'Gloves.', location: 'Wharf', date_time: '2027-01-16T10:00' }

  it('keeps created, edited and deleted events for the next page load in the same store', async () => {
    const storage = store()
    const as = { currentUser: () => MO }
    const first = new InMemoryEventsApi([], { now: () => new Date('2027-01-04T09:00:00Z'), storage, ...as })
    const made = await first.create(input)
    await first.updateStatus(made.event_id, 'cancelled')
    const second = new InMemoryEventsApi([], { storage, ...as })
    expect((await second.get(made.event_id))?.status).toBe('cancelled')
    await second.remove(made.event_id)
    expect(await new InMemoryEventsApi([], { storage, ...as }).list()).toEqual([])
  })

  it('falls back to the seed when the stored data is unreadable', async () => {
    const storage = store()
    storage.setItem('lets-clean-brum:mock-events', '{nope')
    const api = new InMemoryEventsApi([{ ...input, event_id: 's1', status: 'upcoming', created_at: '2027-01-01T00:00:00+00:00' }], { storage })
    expect(await api.list()).toHaveLength(1)
  })

  it.each([['[null]'], ['[{}]'], ['[1]'], ['{}'], ['[{"event_id":"a","title":"t","description":"d","location":"l","date_time":"x","created_at":"c","status":"bogus"}]'], ['[{"event_id":1,"title":"t","description":"d","location":"l","date_time":"x","created_at":"c","status":"upcoming"}]']])(
    'ignores stored data that is not a list of events (%s)',
    async (bad) => {
      const storage = store()
      storage.setItem('lets-clean-brum:mock-events', bad)
      const seed = { ...input, event_id: 's1', status: 'upcoming' as const, created_at: '2027-01-01T00:00:00+00:00' }
      expect(await new InMemoryEventsApi([seed], { storage }).list()).toEqual([{ ...seed, organiser_name: null, can_edit: false, can_view_attendees: false }])
    },
  )

  it('carries on when storage throws', async () => {
    const storage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      },
    }
    const api = new InMemoryEventsApi([], { now: () => new Date('2027-01-04T09:00:00Z'), storage, currentUser: () => OLIVIA })
    await api.create(input)
    expect(await api.list()).toHaveLength(1)
  })
})
