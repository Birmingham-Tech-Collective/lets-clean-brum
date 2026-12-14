import type { Profile } from '../domain/badges'
import type {
  Attendee,
  EventChanges,
  GuestDetails,
  MySignup,
  SignUpResult,
  SignupNotice,
} from '../domain/account'
import type { CleanUpEvent, EventStatus, NewEvent } from '../domain/event'
import type { PlaceSuggestion } from '../domain/places'
import type { NewReport, NewResolution, Report, ReportChanges, UploadedPhoto } from '../domain/report'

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
  /** The signed-in person's own badge counts (ApiError 401 if signed out). */
  myProfile(): Promise<Profile>
  /**
   * Deletes the signed-in person's account and data: their sign-ups go, clean-ups they organise
   * are cancelled (if upcoming; attendees are emailed) and lose their name, and their sign-in is
   * removed. Safe to repeat. The caller then signs out locally.
   */
  deleteAccount(): Promise<void>

  /**
   * Places matching what has been typed, for the location box. Needs an account. Rejects with
   * ApiError 503 if place search isn't set up (the box then works as plain text), or 429 if the
   * person has searched too much today. `signal` cancels the request.
   */
  searchPlaces(text: string, signal?: AbortSignal): Promise<PlaceSuggestion[]>

  // ---- reports of littered areas ----

  /**
   * Everyone's reports, newest first. Hidden ones are left out unless a moderator asks for them
   * (`includeHidden`; ApiError 401 or 403 for anyone else).
   */
  listReports(options?: { includeHidden?: boolean }): Promise<Report[]>
  /** Resolves to null when there's no such report (or it's hidden and the caller can't see it). */
  getReport(reportId: string): Promise<Report | null>
  /**
   * Uploads one (already resized) picture. It stays private until a report is posted with its
   * id. Rejects with ApiError 429 over the daily limit, 413 if too big, ValidationError if the
   * server doesn't accept it as a picture. `signal` cancels the request.
   */
  uploadPhoto(photo: Blob, signal?: AbortSignal): Promise<UploadedPhoto>
  /** Needs an account. ApiError 429 over the daily limit; ValidationError for bad details or photos. */
  createReport(report: NewReport): Promise<Report>
  /**
   * The reporter (while it's open) or a moderator edits the details; moderators can also hide it
   * or set its status to open or cleaned.
   */
  updateReport(reportId: string, changes: ReportChanges): Promise<Report>
  /**
   * Marks it cleaned, with new photos of the spot (uploaded first; one to four) and an optional
   * note: the reporter or a moderator. ValidationError without a photo or if it is already cleaned.
   */
  resolveReport(reportId: string, resolution: NewResolution): Promise<Report>
  /** Takes "cleaned" back: the after photos go and it needs a clean-up again. */
  unresolveReport(reportId: string): Promise<Report>
  /** The reporter or a moderator. Deletes its photos too. */
  deleteReport(reportId: string): Promise<void>
  /** The reporter or a moderator. ApiError 404 if the report or photo is already gone. */
  deleteReportPhoto(reportId: string, photoId: string): Promise<void>
  /** The signed-in person's reports, newest first, including any a moderator has hidden. */
  myReports(): Promise<Report[]>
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
