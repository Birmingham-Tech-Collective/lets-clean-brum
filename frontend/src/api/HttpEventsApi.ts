import type { CleanUpEvent, EventStatus, NewEvent } from '../domain/event'
import { ApiError, type EventsApi, ValidationError } from './EventsApi'

interface FastApiError {
  detail?: string | { loc?: (string | number)[]; msg?: string }[]
}

export class HttpEventsApi implements EventsApi {
  private readonly baseUrl: string
  private readonly fetchFn: typeof fetch

  constructor(baseUrl: string, fetchFn: typeof fetch = (...args) => fetch(...args)) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.fetchFn = fetchFn
  }

  list(): Promise<CleanUpEvent[]> {
    return this.request<CleanUpEvent[]>('/events')
  }

  async get(eventId: string): Promise<CleanUpEvent | null> {
    try {
      return await this.request<CleanUpEvent>(`/events/${encodeURIComponent(eventId)}`)
    } catch (error) {
      // 404 is "no such event"; 422 here means the id itself was malformed, which is the same thing.
      if (error instanceof ApiError && (error.status === 404 || error.status === 422)) return null
      throw error
    }
  }

  create(event: NewEvent): Promise<CleanUpEvent> {
    return this.request<CleanUpEvent>('/events', { method: 'POST', body: JSON.stringify(event) })
  }

  updateStatus(eventId: string, status: EventStatus): Promise<CleanUpEvent> {
    return this.request<CleanUpEvent>(`/events/${encodeURIComponent(eventId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    })
  }

  remove(eventId: string): Promise<void> {
    return this.request<void>(`/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' })
  }

  protected async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response
    try {
      // Content-Type only when there's a body: on a cross-origin GET it would force an extra
      // CORS preflight request (and an extra Lambda call) for nothing.
      const headers: Record<string, string> = { Accept: 'application/json' }
      if (init.body !== undefined) headers['Content-Type'] = 'application/json'
      response = await this.fetchFn(`${this.baseUrl}${path}`, { ...init, headers })
    } catch {
      throw new ApiError("Couldn't reach the server. Check your connection and try again.")
    }
    if (response.status === 204) return undefined as T
    const body: unknown = await response.json().catch(() => undefined)
    if (response.ok) {
      // e.g. index.html from a misrouted request: fail loudly rather than hand back undefined.
      if (body === undefined) throw new ApiError('The server sent something unexpected. Please try again.', response.status)
      return body as T
    }

    const detail = (body as FastApiError | undefined)?.detail
    if (response.status === 422 && Array.isArray(detail) && init.method && init.method !== 'GET') {
      const fields: Record<string, string> = {}
      for (const item of detail) {
        const field = String(item.loc?.[item.loc.length - 1] ?? 'form')
        fields[field] ??= item.msg ?? 'Check this'
      }
      throw new ValidationError(fields)
    }
    const message = typeof detail === 'string' ? detail : 'Something went wrong on our side. Please try again.'
    throw new ApiError(message, response.status)
  }
}
