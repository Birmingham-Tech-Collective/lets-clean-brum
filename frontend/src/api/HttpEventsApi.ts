import type { Profile } from '../domain/badges'
import type { Attendee, EventChanges, GuestDetails, MySignup, SignUpResult, Signup, SignupNotice } from '../domain/account'
import type { CleanUpEvent, EventStatus, NewEvent } from '../domain/event'
import type { PlaceSuggestion } from '../domain/places'
import type { NewReport, NewResolution, Report, ReportChanges, UploadedPhoto } from '../domain/report'
import type { TokenSource } from '../auth/AuthClient'
import { ApiError, type EventsApi, ValidationError } from './EventsApi'

interface FastApiError {
  detail?: string | { loc?: (string | number)[]; msg?: string }[]
}

export class HttpEventsApi implements EventsApi {
  private readonly baseUrl: string
  private readonly fetchFn: typeof fetch
  private readonly tokens?: TokenSource

  /** `tokens`, when given, supplies the ID token sent as `Authorization: Bearer` while signed in. */
  constructor(baseUrl: string, fetchFn: typeof fetch = (...args) => fetch(...args), tokens?: TokenSource) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.fetchFn = fetchFn
    this.tokens = tokens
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

  update(eventId: string, changes: EventChanges): Promise<CleanUpEvent> {
    return this.request<CleanUpEvent>(`/events/${encodeURIComponent(eventId)}`, {
      method: 'PATCH',
      body: JSON.stringify(changes),
    })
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

  searchPlaces(text: string, signal?: AbortSignal): Promise<PlaceSuggestion[]> {
    return this.request<PlaceSuggestion[]>(`/locations/autocomplete?${new URLSearchParams({ input: text })}`, { signal })
  }

  async signUp(eventId: string, guest?: GuestDetails): Promise<SignUpResult> {
    const body = await this.request<Signup | { status: 'check_your_email' | 'signed_up' }>(
      `/events/${encodeURIComponent(eventId)}/signups`,
      { method: 'POST', ...(guest ? { body: JSON.stringify(guest) } : {}) },
    )
    if (!('status' in body)) return { kind: 'signed_up', signup: body }
    return body.status === 'signed_up' ? { kind: 'guest_signed_up' } : { kind: 'check_your_email' }
  }

  async signupCount(eventId: string): Promise<number> {
    const body = await this.request<{ count: number }>(`/events/${encodeURIComponent(eventId)}/signups/count`)
    return body.count
  }

  confirmSignup(token: string): Promise<SignupNotice> {
    return this.request<SignupNotice>('/signups/confirm', { method: 'POST', body: JSON.stringify({ token }) })
  }

  unsubscribe(token: string): Promise<SignupNotice> {
    return this.request<SignupNotice>('/unsubscribe', { method: 'POST', body: JSON.stringify({ token }) })
  }

  leave(eventId: string): Promise<void> {
    return this.request<void>(`/events/${encodeURIComponent(eventId)}/signups/me`, { method: 'DELETE' })
  }

  attendees(eventId: string): Promise<Attendee[]> {
    return this.request<Attendee[]>(`/events/${encodeURIComponent(eventId)}/signups`)
  }

  myEvents(): Promise<CleanUpEvent[]> {
    return this.request<CleanUpEvent[]>('/me/events')
  }

  mySignups(): Promise<MySignup[]> {
    return this.request<MySignup[]>('/me/signups')
  }

  myProfile(): Promise<Profile> {
    return this.request<Profile>('/me/profile')
  }

  deleteAccount(): Promise<void> {
    return this.request<void>('/me', { method: 'DELETE' })
  }

  listReports(options: { includeHidden?: boolean } = {}): Promise<Report[]> {
    return this.request<Report[]>(options.includeHidden ? '/reports?include_hidden=true' : '/reports')
  }

  async getReport(reportId: string): Promise<Report | null> {
    try {
      return await this.request<Report>(`/reports/${encodeURIComponent(reportId)}`)
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 422)) return null
      throw error
    }
  }

  uploadPhoto(photo: Blob, signal?: AbortSignal): Promise<UploadedPhoto> {
    const form = new FormData()
    form.append('file', photo, 'photo.jpg')
    return this.request<UploadedPhoto>('/photos', { method: 'POST', body: form, ...(signal ? { signal } : {}) })
  }

  createReport(report: NewReport): Promise<Report> {
    return this.request<Report>('/reports', { method: 'POST', body: JSON.stringify(report) })
  }

  updateReport(reportId: string, changes: ReportChanges): Promise<Report> {
    return this.request<Report>(`/reports/${encodeURIComponent(reportId)}`, {
      method: 'PATCH',
      body: JSON.stringify(changes),
    })
  }

  resolveReport(reportId: string, resolution: NewResolution): Promise<Report> {
    return this.request<Report>(`/reports/${encodeURIComponent(reportId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify(resolution),
    })
  }

  unresolveReport(reportId: string): Promise<Report> {
    return this.request<Report>(`/reports/${encodeURIComponent(reportId)}/unresolve`, { method: 'POST' })
  }

  deleteReport(reportId: string): Promise<void> {
    return this.request<void>(`/reports/${encodeURIComponent(reportId)}`, { method: 'DELETE' })
  }

  deleteReportPhoto(reportId: string, photoId: string): Promise<void> {
    return this.request<void>(`/reports/${encodeURIComponent(reportId)}/photos/${encodeURIComponent(photoId)}`, {
      method: 'DELETE',
    })
  }

  myReports(): Promise<Report[]> {
    return this.request<Report[]>('/me/reports')
  }

  protected async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = (await this.tokens?.getIdToken()) ?? null
    let response = await this.send(path, init, token)
    if (response.status === 401 && token && this.tokens) {
      // The API turned our token down, even on a public page. Try a fresh one; if there isn't
      // one the person is now signed out, so carry on as a guest.
      response = await this.send(path, init, await this.tokens.refreshIdToken())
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

  private async send(path: string, init: RequestInit, token: string | null): Promise<Response> {
    try {
      // Content-Type only when there's a body: on a cross-origin GET it would force an extra
      // CORS preflight request (and an extra Lambda call) for nothing. A token adds an
      // Authorization header, which needs the preflight anyway.
      const headers: Record<string, string> = { Accept: 'application/json' }
      // (A FormData body sets its own, with the multipart boundary.)
      if (init.body !== undefined && !(init.body instanceof FormData)) headers['Content-Type'] = 'application/json'
      if (token) headers.Authorization = `Bearer ${token}`
      return await this.fetchFn(`${this.baseUrl}${path}`, { ...init, headers })
    } catch {
      throw new ApiError("Couldn't reach the server. Check your connection and try again.")
    }
  }
}
