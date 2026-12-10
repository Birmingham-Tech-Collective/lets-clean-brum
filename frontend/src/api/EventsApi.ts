import type {
  Attendee,
  EventChanges,
  GuestDetails,
  MySignup,
  SignUpResult,
  SignupNotice,
} from '../domain/account'
import type { CleanUpEvent, EventStatus, NewEvent } from '../domain/event'

/** The port the UI depends on. HttpEventsApi talks to the backend; InMemoryEventsApi is the mock. */
export interface EventsApi {
  list(): Promise<CleanUpEvent[]>
  /** Resolves to null when there's no such event. */
  get(eventId: string): Promise<CleanUpEvent | null>
  /** Needs an account (ApiError 401 otherwise): the signed-in person becomes the organiser. */
  create(event: NewEvent): Promise<CleanUpEvent>
  /** Changes the title, description, location or date. Organiser or moderator only. */
  update(eventId: string, changes: EventChanges): Promise<CleanUpEvent>
  /**
   * Changes only the status. A moderator can set any status; an organiser can only cancel.
   * Rejects with ApiError (status 404) if the event is gone.
   */
  updateStatus(eventId: string, status: EventStatus): Promise<CleanUpEvent>
  /** Permanently deletes (moderators only). Rejects with ApiError (status 404) if it's already gone. */
  remove(eventId: string): Promise<void>

  /** Guests pass their details; signed-in people pass nothing. */
  signUp(eventId: string, guest?: GuestDetails): Promise<SignUpResult>
  /** How many people have confirmed they're going. */
  signupCount(eventId: string): Promise<number>
  /** The link in a guest's confirmation email. Rejects with ApiError 404 if it's invalid or expired. */
  confirmSignup(token: string): Promise<SignupNotice>
  /** The link in any email. Rejects with ApiError 404 if it's invalid or already used. */
  unsubscribe(token: string): Promise<SignupNotice>
  /**
   * Takes the signed-in person off a clean-up. Rejects with ApiError 404 if they weren't signed
   * up (already left), or 409 if the clean-up isn't upcoming any more.
   */
  leave(eventId: string): Promise<void>
  /**
   * Who's coming: names only, in sign-up order. The organiser or a moderator only (ApiError 403
   * otherwise).
   */
  attendees(eventId: string): Promise<Attendee[]>
  /** Clean-ups the signed-in person organised, soonest first. */
  myEvents(): Promise<CleanUpEvent[]>
  /** Clean-ups the signed-in person is going to, soonest first. */
  mySignups(): Promise<MySignup[]>
  /**
   * Deletes the signed-in person's account and data: their sign-ups go, clean-ups they organise
   * are cancelled (if upcoming; attendees are emailed) and lose their name, and their sign-in is
   * removed. Safe to repeat. The caller then signs out locally.
   */
  deleteAccount(): Promise<void>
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

/** 401: not signed in, or the session has run out. */
export function isUnauthorised(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401
}
