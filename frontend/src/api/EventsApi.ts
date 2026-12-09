import type { CleanUpEvent, EventStatus, NewEvent } from '../domain/event'

/** The port the UI depends on. HttpEventsApi talks to the backend; InMemoryEventsApi is the mock. */
export interface EventsApi {
  list(): Promise<CleanUpEvent[]>
  /** Resolves to null when there's no such event. */
  get(eventId: string): Promise<CleanUpEvent | null>
  create(event: NewEvent): Promise<CleanUpEvent>
  /** Changes only the status. Rejects with ApiError (status 404) if the event is gone. */
  updateStatus(eventId: string, status: EventStatus): Promise<CleanUpEvent>
  /** Permanently deletes. Rejects with ApiError (status 404) if it's already gone. */
  remove(eventId: string): Promise<void>
}

/** The server rejected the input. `fields` maps a field name (e.g. "date_time") to a message. */
export class ValidationError extends Error {
  readonly fields: Record<string, string>

  constructor(fields: Record<string, string>) {
    super('Some details need fixing')
    this.name = 'ValidationError'
    this.fields = fields
  }
}

/** Anything else that went wrong: network down, server error. */
export class ApiError extends Error {
  readonly status: number | undefined

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}
