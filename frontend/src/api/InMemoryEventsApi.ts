/**
 * The API mock: keeps events, sign-ups and a fake outbox in memory and applies the same rules as
 * the backend (who can edit what, guests confirming by email, emails on changes), so the
 * frontend runs (and is tested) with no server. Used when VITE_API_MODE=mock.
 */
import type {
  Attendee,
  AuthUser,
  EventChanges,
  GuestDetails,
  MockEmail,
  MockEmailLink,
  MySignup,
  SignUpResult,
  Signup,
  SignupNotice,
} from '../domain/account'
import type { Profile } from '../domain/badges'
import { isBefore, localNow, parseLocal, toIso, whenShort } from '../domain/dates'
import { type CleanUpEvent, type EventStatus, MAX_LENGTHS, type NewEvent, STATUSES } from '../domain/event'
import { hasStarted } from '../domain/listing'
import { MIN_SEARCH_LENGTH, type PlaceSuggestion } from '../domain/places'
import { cleanWhatsAppUrl, WHATSAPP_ERROR } from '../domain/whatsapp'
import {
  MAX_PHOTO_BYTES,
  MAX_REPORT_PHOTOS,
  MAX_RESOLUTION_NOTE,
  REPORT_MAX_LENGTHS,
  type NewReport,
  type NewResolution,
  type Report,
  type ReportChanges,
  type ReportPhoto,
  type ReportStatus,
  type UploadedPhoto,
} from '../domain/report'
import type { EventsApi } from './EventsApi'
import { ApiError, ValidationError } from './EventsApi'

/** A report as stored: the backend keeps who posted it, and works out the `can_*` flags per request. */
export type StoredReport = Omit<
  Report,
  'can_edit' | 'can_resolve' | 'can_unresolve' | 'can_delete' | 'can_moderate' | 'event' | 'reporter_name' | 'after_photos' | 'resolved_at' | 'resolution_note'
> & {
  reporter_id: string | null
  reporter_name: string | null
  after_photos?: ReportPhoto[]
  resolved_at?: string | null
  resolution_note?: string | null
}

/** The same daily limits as the backend (per account, per UTC day). */
export const PHOTO_UPLOADS_PER_DAY = 20
export const REPORTS_PER_DAY = 10
const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** An event as stored: the backend keeps who organised it, and works out `can_edit` per request. */
export type StoredEvent = Omit<CleanUpEvent, 'can_edit' | 'can_view_attendees' | 'organiser_name'> & {
  organiser_id?: string | null
  organiser_name?: string | null
}

export interface StoredSignup extends Signup {
  user_id: string | null
  unsubscribe_token: string
  confirmed: boolean
  /** Milliseconds since the epoch; unconfirmed sign-ups lapse after a week. */
  expires_at: number | null
  confirmation_sent_at: number | null
}

export interface InMemoryOptions {
  now?: () => Date
  /** Simulated network delay in milliseconds, so loading states can be seen. */
  delayMs?: number
  newId?: () => string
  newToken?: () => string
  /** Who is signed in right now (the mock has no tokens to read). */
  currentUser?: () => AuthUser | null
  /** Sign-ups to start with (ignored if saved ones are found in `storage`). */
  signups?: StoredSignup[]
  /** Reports to start with (ignored if saved ones are found in `storage`). */
  reports?: StoredReport[]
  /** Where links in mock emails point, e.g. https://site.example. Defaults to this page's origin. */
  siteUrl?: string
  /** Where to keep things between page loads (mock mode uses sessionStorage). Omit for memory only. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>
  storageKey?: string
  /**
   * Each account's badge counts, by user id (anyone else has none). The mock doesn't work them
   * out from what happens in it: they're fixed, to show the badge card in its different states.
   */
  profiles?: Record<string, Omit<Profile, 'cleanups'>>
}

const TEXT_FIELDS = ['event_id', 'title', 'description', 'location', 'date_time', 'created_at'] as const
/** A few Birmingham places for the demo: the location box suggests these in mock mode. */
const MOCK_PLACES: readonly [string, string, string][] = [
  ['mock-place-cannon-hill-park', 'Cannon Hill Park', 'Edgbaston Rd, Birmingham, UK'],
  ['mock-place-digbeth-high-street', 'Digbeth High Street', 'Digbeth, Birmingham, UK'],
  ['mock-place-typhoo-wharf', 'Typhoo Wharf', 'Digbeth, Birmingham B5, UK'],
  ['mock-place-selly-oak-park', 'Selly Oak Park', 'Gibbins Rd, Birmingham, UK'],
  ['mock-place-sutton-park', 'Sutton Park', 'Sutton Coldfield, UK'],
  ['mock-place-bullring', 'Bullring & Grand Central', 'Birmingham, UK'],
  ['mock-place-edgbaston-reservoir', 'Edgbaston Reservoir', 'Reservoir Rd, Birmingham, UK'],
]

const PENDING_LIFETIME_MS = 7 * 86_400_000
const RESEND_AFTER_MS = 10 * 60_000
const EMAIL_SHAPE = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/

/** Stored data can be anything (old versions, hand edits), so check it before trusting it. */
function isEvent(value: unknown): value is StoredEvent {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    TEXT_FIELDS.every((f) => typeof record[f] === 'string') &&
    typeof record.status === 'string' &&
    (STATUSES as readonly string[]).includes(record.status)
  )
}

function isSignup(value: unknown): value is StoredSignup {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return ['signup_id', 'event_id', 'name', 'email', 'created_at', 'unsubscribe_token'].every((f) => typeof r[f] === 'string') && typeof r.confirmed === 'boolean'
}

function isReport(value: unknown): value is StoredReport {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return (
    ['report_id', 'title', 'description', 'location', 'created_at'].every((f) => typeof r[f] === 'string') &&
    ['open', 'planned', 'cleaned'].includes(r.status as string) &&
    typeof r.hidden === 'boolean' &&
    Array.isArray(r.photos)
  )
}

function isEmail(value: unknown): value is MockEmail {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return ['id', 'to', 'subject', 'text', 'sent_at'].every((f) => typeof r[f] === 'string') && Array.isArray(r.links)
}

const unauthorised = () => new ApiError('Sign in to do this', 401)

export class InMemoryEventsApi implements EventsApi {
  protected events = new Map<string, StoredEvent>()
  private signups = new Map<string, StoredSignup>()
  private reports = new Map<string, StoredReport>()
  /** Uploaded but not yet used in a report: photo id to who uploaded it and where it can be seen. */
  private staged = new Map<string, { owner: string; url: string }>()
  private quotas = new Map<string, number>()
  private sent: MockEmail[] = []
  protected readonly now: () => Date
  private readonly delayMs: number
  private readonly newId: () => string
  private readonly newToken: () => string
  private readonly currentUser: () => AuthUser | null
  private readonly siteUrl?: string
  private readonly profiles: Record<string, Omit<Profile, 'cleanups'>>
  private readonly storage?: InMemoryOptions['storage']
  private readonly storageKey: string
  private counter = 0

  constructor(seed: StoredEvent[] = [], options: InMemoryOptions = {}) {
    this.storage = options.storage
    this.storageKey = options.storageKey ?? 'lets-clean-brum:mock-events'
    for (const event of this.restore(this.storageKey, isEvent) ?? seed) this.events.set(event.event_id, { ...event })
    for (const signup of this.restore(`${this.storageKey}:signups`, isSignup) ?? options.signups ?? []) {
      this.signups.set(signup.signup_id, { ...signup })
    }
    for (const report of this.restore(`${this.storageKey}:reports`, isReport) ?? options.reports ?? []) {
      this.reports.set(report.report_id, { ...report })
    }
    this.sent = this.restore(`${this.storageKey}:outbox`, isEmail) ?? []
    this.now = options.now ?? (() => new Date())
    this.delayMs = options.delayMs ?? 0
    this.newId = options.newId ?? (() => crypto.randomUUID())
    this.newToken = options.newToken ?? (() => crypto.randomUUID().replace(/-/g, ''))
    this.currentUser = options.currentUser ?? (() => null)
    this.siteUrl = options.siteUrl
    this.profiles = options.profiles ?? {}
  }

  // ---- events ----

  async list(): Promise<CleanUpEvent[]> {
    await this.pause()
    return [...this.events.values()].map((e) => this.view(e)).sort(byDate)
  }

  async get(eventId: string): Promise<CleanUpEvent | null> {
    await this.pause()
    const event = this.events.get(eventId)
    return event ? this.view(event) : null
  }

  async create(input: NewEvent): Promise<CleanUpEvent> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const fields = this.checkDetails(input, null)
    const whatsapp = cleanWhatsAppUrl(input.whatsapp_url ?? '')
    const report = input.report_id ? this.reports.get(input.report_id) : undefined
    if (input.report_id && (!report || report.hidden || report.status !== 'open')) {
      fields.report_id = 'That report is not open for a clean-up'
    }
    if (Object.keys(fields).length > 0) throw new ValidationError(fields)

    const event: StoredEvent = {
      event_id: this.newId(),
      title: input.title.trim(),
      description: input.description.trim(),
      location: input.location.trim(),
      date_time: toIso(parseLocal(input.date_time)!),
      status: 'upcoming',
      created_at: this.stamp(),
      organiser_id: user.user_id,
      organiser_name: user.name,
      ...(report ? { report_id: report.report_id } : {}),
      ...(input.place_id ? { place_id: input.place_id } : {}),
      ...(whatsapp ? { whatsapp_url: whatsapp } : {}),
    }
    this.events.set(event.event_id, event)
    if (report) this.reports.set(report.report_id, { ...report, status: 'planned', event_id: event.event_id })
    this.persist()
    return this.view(event)
  }

  async update(eventId: string, changes: EventChanges): Promise<CleanUpEvent> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const event = this.events.get(eventId)
    if (!event) throw new ApiError('Event not found', 404)
    if (!this.canEdit(event, user)) throw new ApiError('Only the organiser or a moderator can edit this clean-up', 403)

    const merged = { title: event.title, description: event.description, location: event.location, date_time: event.date_time, whatsapp_url: event.whatsapp_url ?? '', place_id: event.place_id ?? undefined, ...definedOnly(changes) }
    const fields = this.checkDetails(merged, event, Object.keys(changes) as (keyof EventChanges)[])
    if (Object.keys(fields).length > 0) throw new ValidationError(fields)

    const next: StoredEvent = {
      ...event,
      title: merged.title.trim(),
      description: merged.description.trim(),
      location: merged.location.trim(),
      date_time: toIso(parseLocal(merged.date_time)!),
    }
    const whatsapp = cleanWhatsAppUrl(merged.whatsapp_url) ?? ''
    if (whatsapp) next.whatsapp_url = whatsapp
    else delete next.whatsapp_url
    // Typing over the location forgets the place it was picked from, as the API does.
    const place = changes.place_id !== undefined ? changes.place_id : merged.location.trim() === event.location ? merged.place_id : ''
    if (place) next.place_id = place
    else delete next.place_id
    const labels: [string, string, string][] = [
      ['Title', event.title, next.title],
      ['Description', event.description || 'none', next.description || 'none'],
      ['Location', event.location, next.location],
      ['When', whenLabel(event.date_time), whenLabel(next.date_time)],
      ['WhatsApp group', event.whatsapp_url || 'none', next.whatsapp_url || 'none'],
    ]
    const changed = labels.filter(([, before, after]) => before !== after)
    if (changed.length === 0 && (next.place_id ?? null) === (event.place_id ?? null)) return this.view(event)
    this.events.set(eventId, next)
    if (changed.length > 0 && next.status === 'upcoming') this.emailAttendees(next, 'updated', changed)
    this.persist()
    return this.view(next)
  }

  async updateStatus(eventId: string, status: EventStatus): Promise<CleanUpEvent> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    if (!STATUSES.includes(status)) throw new ValidationError({ status: 'Must be one of: upcoming, cancelled, completed' })
    const event = this.events.get(eventId)
    if (!event) throw new ApiError('Event not found', 404)
    // An organiser can cancel their upcoming clean-up, or mark it completed once it has started.
    const started = hasStarted(event, localNow(this.now()))
    const allowed =
      user.is_moderator ||
      (this.isOrganiser(event, user) && event.status === 'upcoming' && (status === 'cancelled' || (status === 'completed' && started)))
    if (!allowed) throw new ApiError("You can't change this clean-up's status", 403)
    if (event.status === status) return this.view(event)

    const updated = { ...event, status }
    this.events.set(eventId, updated)
    this.followEvent(updated)
    if (status === 'cancelled') this.emailAttendees(updated, 'cancelled')
    else if (status === 'upcoming') this.emailAttendees(updated, 'updated', [['Status', event.status, status]])
    this.persist()
    return this.view(updated)
  }

  async remove(eventId: string): Promise<void> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    if (!user.is_moderator) throw new ApiError('Only moderators can do this', 403)
    const event = this.events.get(eventId)
    if (!event) throw new ApiError('Event not found', 404)
    const attendees = this.confirmedFor(eventId)
    this.events.delete(eventId)
    this.followEvent({ ...event, status: 'cancelled' })
    for (const signup of this.signupsFor(eventId)) this.signups.delete(signup.signup_id)
    // Deleting an event is news too, but only to people who were going to turn up.
    if (event.status === 'upcoming') this.emailAttendees(event, 'cancelled', undefined, attendees)
    this.persist()
  }

  // ---- sign-ups ----

  async searchPlaces(text: string): Promise<PlaceSuggestion[]> {
    await this.pause()
    if (!this.currentUser()) throw unauthorised()
    const needle = text.trim().toLowerCase()
    if (needle.length < MIN_SEARCH_LENGTH) return []
    return MOCK_PLACES.filter(([, main, secondary]) => `${main} ${secondary}`.toLowerCase().includes(needle))
      .slice(0, 5)
      .map(([place_id, main_text, secondary_text]) => ({ place_id, main_text, secondary_text, text: `${main_text}, ${secondary_text}` }))
  }

  async signUp(eventId: string, guest?: GuestDetails): Promise<SignUpResult> {
    await this.pause()
    const user = this.currentUser()
    const event = this.events.get(eventId)
    if (!event) throw new ApiError('Event not found', 404)
    if (event.status !== 'upcoming') throw new ValidationError({ event: "This clean-up isn't open for sign-ups" })

    const fields: Record<string, string> = {}
    const name = (user?.name ?? guest?.name ?? '').replace(/\s+/g, ' ').trim()
    const email = (user?.email ?? guest?.email ?? '').trim().toLowerCase()
    if (!name) fields.name = 'This field is required'
    else if (name.length > MAX_LENGTHS_PERSON.name) fields.name = `Must be ${MAX_LENGTHS_PERSON.name} characters or fewer`
    if (!email) fields.email = 'This field is required'
    else if (email.length > MAX_LENGTHS_PERSON.email || !EMAIL_SHAPE.test(email)) fields.email = 'Must be a valid email address'
    if (Object.keys(fields).length > 0) throw new ValidationError(fields)

    const now = this.now().getTime()
    let existing = this.find(eventId, email)
    if (existing?.expires_at != null && existing.expires_at <= now) {
      this.signups.delete(existing.signup_id)
      existing = undefined
    }

    if (user) {
      const signup = existing ?? this.newSignup(eventId, name, email, user.user_id, true)
      // Signing in proves the address is theirs, which settles an earlier guest sign-up.
      signup.confirmed = true
      signup.expires_at = null
      signup.user_id ??= user.user_id
      this.signups.set(signup.signup_id, signup)
      this.persist()
      return { kind: 'signed_up', signup: publicSignup(signup) }
    }

    if (existing) {
      if (!existing.confirmed && now - (existing.confirmation_sent_at ?? 0) >= RESEND_AFTER_MS) {
        existing.confirmation_sent_at = now
        this.sendConfirmation(event, existing)
      }
    } else {
      const signup = this.newSignup(eventId, name, email, null, false)
      this.signups.set(signup.signup_id, signup)
      this.sendConfirmation(event, signup)
    }
    this.persist()
    return { kind: 'check_your_email' }
  }

  async signupCount(eventId: string): Promise<number> {
    await this.pause()
    if (!this.events.has(eventId)) throw new ApiError('Event not found', 404)
    return this.confirmedFor(eventId).length
  }

  async confirmSignup(token: string): Promise<SignupNotice> {
    await this.pause()
    const signup = this.byToken(token)
    if (!signup) throw new ApiError('Sign-up not found', 404)
    if (signup.expires_at != null && signup.expires_at <= this.now().getTime()) {
      this.signups.delete(signup.signup_id)
      this.persist()
      throw new ApiError('Sign-up not found', 404)
    }
    signup.confirmed = true
    signup.expires_at = null
    this.persist()
    return this.notice(signup)
  }

  async unsubscribe(token: string): Promise<SignupNotice> {
    await this.pause()
    const signup = this.byToken(token)
    if (!signup) throw new ApiError('Sign-up not found', 404)
    this.signups.delete(signup.signup_id)
    this.persist()
    return this.notice(signup)
  }

  async leave(eventId: string): Promise<void> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const event = this.events.get(eventId)
    if (!event) throw new ApiError('Event not found', 404)
    if (event.status !== 'upcoming') throw new ApiError('This clean-up is no longer upcoming', 409)
    const signup = this.find(eventId, user.email.toLowerCase())
    if (!signup || !signup.confirmed) throw new ApiError('Sign-up not found', 404)
    this.signups.delete(signup.signup_id)
    this.persist()
  }

  async attendees(eventId: string): Promise<Attendee[]> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const event = this.events.get(eventId)
    if (!event) throw new ApiError('Event not found', 404)
    if (!this.canViewAttendees(event, user)) {
      throw new ApiError("Only the organiser can see who's coming", 403)
    }
    return this.confirmedFor(eventId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((s) => ({ name: s.name, signed_up_at: s.created_at, guest: s.user_id === null }))
  }

  async myEvents(): Promise<CleanUpEvent[]> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    return [...this.events.values()].filter((e) => e.organiser_id === user.user_id).map((e) => this.view(e)).sort(byDate)
  }

  async mySignups(): Promise<MySignup[]> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const rows: MySignup[] = []
    for (const signup of this.signups.values()) {
      const event = this.events.get(signup.event_id)
      if (event && signup.confirmed && signup.email === user.email.toLowerCase()) {
        rows.push({ ...publicSignup(signup), event: this.view(event) })
      }
    }
    return rows.sort((a, b) => byDate(a.event, b.event))
  }

  async myProfile(): Promise<Profile> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const { joined = 0, organised = 0, spots_cleaned = 0 } = this.profiles[user.user_id] ?? {}
    return { cleanups: joined + organised + spots_cleaned, joined, organised, spots_cleaned }
  }

  async deleteAccount(): Promise<void> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const email = user.email.toLowerCase()
    delete this.profiles[user.user_id] // their badge credits
    // Their sign-ups first, so they aren't emailed about clean-ups they organise.
    for (const signup of [...this.signups.values()]) {
      if (signup.email === email || signup.user_id === user.user_id) this.signups.delete(signup.signup_id)
    }
    for (const event of [...this.events.values()]) {
      if (event.organiser_id !== user.user_id) continue
      let current = event
      if (event.status === 'upcoming') {
        current = { ...event, status: 'cancelled' }
        this.events.set(event.event_id, current)
        this.followEvent(current)
        this.emailAttendees(current, 'cancelled', [], undefined, 'the organiser closed their account')
      }
      this.events.set(event.event_id, { ...current, organiser_id: null, organiser_name: null })
    }
    // Their reports (and photos) stay, but lose their name.
    for (const report of [...this.reports.values()]) {
      if (report.reporter_id === user.user_id) {
        this.reports.set(report.report_id, { ...report, reporter_id: null, reporter_name: null })
      }
    }
    this.persist()
  }

  // ---- reports ----

  async listReports(options: { includeHidden?: boolean } = {}): Promise<Report[]> {
    await this.pause()
    const user = this.currentUser()
    if (options.includeHidden) {
      if (!user) throw unauthorised()
      if (!user.is_moderator) throw new ApiError('Only moderators can see hidden reports', 403)
    }
    return this.newestFirst([...this.reports.values()])
      .filter((r) => options.includeHidden || !r.hidden)
      .map((r) => this.reportView(r))
  }

  async getReport(reportId: string): Promise<Report | null> {
    await this.pause()
    const report = this.reports.get(reportId)
    return report && this.canSeeReport(report, this.currentUser()) ? this.reportView(report) : null
  }

  async uploadPhoto(photo: Blob, signal?: AbortSignal): Promise<UploadedPhoto> {
    await this.pause()
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    const user = this.currentUser()
    if (!user) throw unauthorised()
    if (photo.size > MAX_PHOTO_BYTES) throw new ApiError('Pictures can be at most 4 MB', 413)
    if (photo.size === 0) throw new ValidationError({ file: 'This field is required' })
    // Counted before the picture is checked, like the backend: an unusable upload costs the same.
    if (!this.consume(user, 'photos', PHOTO_UPLOADS_PER_DAY)) {
      throw new ApiError(`You can upload ${PHOTO_UPLOADS_PER_DAY} pictures a day. Try again tomorrow.`, 429)
    }
    if (!PICTURE_TYPES.includes(photo.type)) {
      throw new ValidationError({ file: 'That file is not a picture we can use: send a JPEG, PNG or WebP' })
    }
    const photoId = `photo-${this.newId()}`
    this.staged.set(photoId, { owner: user.user_id, url: await blobToUrl(photo) })
    return { photo_id: photoId }
  }

  async createReport(input: NewReport): Promise<Report> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const fields = this.checkReport(input, ['title', 'description', 'location'])
    const photoIds = [...new Set(input.photo_ids)]
    if (photoIds.length > MAX_REPORT_PHOTOS) {
      fields.photo_ids = `At most ${MAX_REPORT_PHOTOS} pictures per report`
    } else if (photoIds.some((id) => this.staged.get(id)?.owner !== user.user_id)) {
      fields.photo_ids = "A picture wasn't found: upload it again"
    }
    if (Object.keys(fields).length > 0) throw new ValidationError(fields)
    if (!this.consume(user, 'reports', REPORTS_PER_DAY)) {
      throw new ApiError(`You can post ${REPORTS_PER_DAY} reports a day. Try again tomorrow.`, 429)
    }
    const photos: ReportPhoto[] = photoIds.map((id) => ({ photo_id: id, url: this.staged.get(id)!.url }))
    for (const id of photoIds) this.staged.delete(id)
    const report: StoredReport = {
      report_id: this.newId(),
      title: input.title.trim(),
      description: input.description.trim(),
      location: input.location.trim(),
      status: 'open',
      hidden: false,
      created_at: this.stamp(),
      reporter_id: user.user_id,
      reporter_name: user.name,
      photos,
      event_id: null,
      ...(input.place_id ? { place_id: input.place_id } : {}),
    }
    this.reports.set(report.report_id, report)
    this.persist()
    return this.reportView(report)
  }

  async updateReport(reportId: string, changes: ReportChanges): Promise<Report> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const report = this.reports.get(reportId)
    if (!report || !this.canSeeReport(report, user)) throw new ApiError('Report not found', 404)
    const touched = Object.keys(definedOnly(changes)) as (keyof ReportChanges)[]
    if (touched.length === 0) throw new ValidationError({ report: 'Send at least one thing to change' })
    const details = touched.filter((f) => f === 'title' || f === 'description' || f === 'location' || f === 'place_id')
    if (details.length > 0 && !this.canEditReport(report, user)) throw new ApiError("You can't edit this report", 403)
    if (touched.some((f) => f === 'hidden' || f === 'status') && !user.is_moderator) {
      throw new ApiError('Only moderators can hide a report or change its status', 403)
    }
    const fields = this.checkReport({ ...report, ...definedOnly(changes) }, details.filter((f) => f !== 'place_id') as ('title' | 'description' | 'location')[])
    if ((changes.status as ReportStatus | undefined) === 'planned') {
      fields.status = 'Must be open or cleaned: planned is set by organising'
    }
    if (Object.keys(fields).length > 0) throw new ValidationError(fields)

    const next: StoredReport = { ...report }
    for (const field of details) {
      if (field !== 'place_id') next[field as 'title' | 'description' | 'location'] = (changes[field as 'title'] as string).trim()
    }
    // The place goes with the location: the one picked, or none if the text was typed over.
    if (changes.place_id !== undefined || changes.location !== undefined) {
      const place = changes.place_id !== undefined ? changes.place_id : next.location === report.location ? report.place_id : ''
      if (place) next.place_id = place
      else delete next.place_id
    }
    if (changes.hidden !== undefined) next.hidden = changes.hidden
    if (changes.status !== undefined) {
      next.status = changes.status
      if (changes.status === 'open') {
        // Forcing a report open lets go of its clean-up, which forgets the report.
        const linked = report.event_id ? this.events.get(report.event_id) : undefined
        if (linked) {
          const { report_id: _dropped, ...rest } = linked
          void _dropped
          this.events.set(linked.event_id, rest)
        }
        next.event_id = null
      }
    }
    this.reports.set(reportId, next)
    this.persist()
    return this.reportView(next)
  }

  async resolveReport(reportId: string, resolution: NewResolution): Promise<Report> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const report = this.reports.get(reportId)
    if (!report || !this.canSeeReport(report, user)) throw new ApiError('Report not found', 404)
    if (!(user.is_moderator || this.isReporter(report, user))) {
      throw new ApiError('Only the person who reported this, or a moderator, can mark it cleaned', 403)
    }
    if (report.status === 'cleaned') throw new ValidationError({ status: 'This report is already marked as cleaned' })
    const fields: Record<string, string> = {}
    const ids = [...new Set(resolution.photo_ids)]
    if (ids.length === 0) fields.photo_ids = 'Add a photo of the spot as it is now'
    else if (ids.length > MAX_REPORT_PHOTOS) fields.photo_ids = `At most ${MAX_REPORT_PHOTOS} pictures per report`
    else if (ids.some((id) => this.staged.get(id)?.owner !== user.user_id)) fields.photo_ids = "A picture wasn't found: upload it again"
    const note = (resolution.note ?? '').trim()
    if (note.length > MAX_RESOLUTION_NOTE) fields.note = `Must be ${MAX_RESOLUTION_NOTE} characters or fewer`
    if (Object.keys(fields).length > 0) throw new ValidationError(fields)

    const after: ReportPhoto[] = ids.map((id) => ({ photo_id: id, url: this.staged.get(id)!.url }))
    for (const id of ids) this.staged.delete(id)
    // A clean-up planned for it is let go, so cancelling that later can't reopen the report.
    const linked = report.event_id ? this.events.get(report.event_id) : undefined
    if (linked) {
      const { report_id: _dropped, ...rest } = linked
      void _dropped
      this.events.set(linked.event_id, rest)
    }
    const next: StoredReport = { ...report, status: 'cleaned', event_id: null, after_photos: after, resolved_at: this.stamp(), resolution_note: note || null }
    this.reports.set(reportId, next)
    this.persist()
    return this.reportView(next)
  }

  async unresolveReport(reportId: string): Promise<Report> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const report = this.reports.get(reportId)
    if (!report || !this.canSeeReport(report, user)) throw new ApiError('Report not found', 404)
    if (report.status !== 'cleaned') throw new ValidationError({ status: "This report isn't marked as cleaned" })
    if (!(user.is_moderator || this.isReporter(report, user))) {
      throw new ApiError('Only the person who reported this, or a moderator, can undo it', 403)
    }
    const { after_photos: _a, resolved_at: _r, resolution_note: _n, ...rest } = report
    void _a
    void _r
    void _n
    const next: StoredReport = { ...rest, status: 'open', event_id: null }
    this.reports.set(reportId, next)
    this.persist()
    return this.reportView(next)
  }

  async deleteReport(reportId: string): Promise<void> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const report = this.reports.get(reportId)
    if (!report || !this.canSeeReport(report, user)) throw new ApiError('Report not found', 404)
    if (!this.canDeleteReport(report, user)) throw new ApiError("You can't delete this report", 403)
    this.reports.delete(reportId)
    for (const event of this.events.values()) {
      if (event.report_id === reportId) {
        const { report_id: _dropped, ...rest } = event
        void _dropped
        this.events.set(event.event_id, rest)
      }
    }
    this.persist()
  }

  async deleteReportPhoto(reportId: string, photoId: string): Promise<void> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const report = this.reports.get(reportId)
    if (!report || !this.canSeeReport(report, user)) throw new ApiError('Report not found', 404)
    if (!this.canDeleteReport(report, user)) throw new ApiError("You can't remove this picture", 403)
    const inAfter = (report.after_photos ?? []).some((p) => p.photo_id === photoId)
    if (!inAfter && !report.photos.some((p) => p.photo_id === photoId)) throw new ApiError('Photo not found', 404)
    this.reports.set(
      reportId,
      inAfter
        ? { ...report, after_photos: (report.after_photos ?? []).filter((p) => p.photo_id !== photoId) }
        : { ...report, photos: report.photos.filter((p) => p.photo_id !== photoId) },
    )
    this.persist()
  }

  async myReports(): Promise<Report[]> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    return this.newestFirst([...this.reports.values()])
      .filter((r) => r.reporter_id === user.user_id)
      .map((r) => this.reportView(r))
  }

  // ---- the demo outbox ----

  /** Everything the mock has "emailed", newest first. Only the mock has this. */
  outbox(): MockEmail[] {
    return [...this.sent].reverse()
  }

  clearOutbox() {
    this.sent = []
    this.persist()
  }

  // ---- helpers ----

  private view(event: StoredEvent): CleanUpEvent {
    const { organiser_id: _organiserId, ...rest } = event
    void _organiserId
    return {
      ...rest,
      organiser_name: event.organiser_name ?? null,
      ...(event.report_id ? { report_id: event.report_id } : {}),
      can_edit: this.canEdit(event, this.currentUser()),
      can_view_attendees: this.canViewAttendees(event, this.currentUser()),
    }
  }

  /** Newest first; reports made in the same second keep the order they were added in, latest first. */
  private newestFirst(reports: StoredReport[]): StoredReport[] {
    return reports.reverse().sort((a, b) => b.created_at.localeCompare(a.created_at))
  }

  private reportView(report: StoredReport): Report {
    const user = this.currentUser()
    const { reporter_id: _reporterId, ...rest } = report
    void _reporterId
    const event = report.event_id ? this.events.get(report.event_id) : undefined
    return {
      ...rest,
      reporter_name: report.reporter_name ?? null,
      after_photos: report.after_photos ?? [],
      resolved_at: report.resolved_at ?? null,
      resolution_note: report.resolution_note ?? null,
      can_resolve: user !== null && report.status !== 'cleaned' && (user.is_moderator || this.isReporter(report, user)),
      can_unresolve: user !== null && report.status === 'cleaned' && (user.is_moderator || this.isReporter(report, user)),
      event: event
        ? { event_id: event.event_id, title: event.title, date_time: event.date_time, status: event.status }
        : null,
      can_edit: this.canEditReport(report, user),
      can_delete: this.canDeleteReport(report, user),
      can_moderate: user?.is_moderator ?? false,
    }
  }

  private isReporter(report: StoredReport, user: AuthUser | null): boolean {
    return user !== null && report.reporter_id != null && report.reporter_id === user.user_id
  }

  /** A hidden report is for moderators and the person who posted it. */
  private canSeeReport(report: StoredReport, user: AuthUser | null): boolean {
    return !report.hidden || (user !== null && (user.is_moderator || this.isReporter(report, user)))
  }

  private canEditReport(report: StoredReport, user: AuthUser | null): boolean {
    return user !== null && (user.is_moderator || (this.isReporter(report, user) && report.status === 'open'))
  }

  private canDeleteReport(report: StoredReport, user: AuthUser | null): boolean {
    return user !== null && (user.is_moderator || this.isReporter(report, user))
  }

  private checkReport(input: { title: string; description: string; location: string }, fieldsToCheck: ('title' | 'description' | 'location')[]) {
    const fields: Record<string, string> = {}
    for (const field of fieldsToCheck) {
      const value = input[field].trim()
      if (!value) fields[field] = 'This field is required'
      else if (value.length > REPORT_MAX_LENGTHS[field]) fields[field] = `Must be ${REPORT_MAX_LENGTHS[field]} characters or fewer`
    }
    return fields
  }

  /** Uses one of today's allowance (UTC day) for `what`; false if it has run out. */
  private consume(user: AuthUser, what: 'photos' | 'reports', limit: number): boolean {
    const key = `${user.user_id}|${what}|${this.now().toISOString().slice(0, 10)}`
    const used = this.quotas.get(key) ?? 0
    if (used >= limit) return false
    this.quotas.set(key, used + 1)
    return true
  }

  /** Keeps the report a clean-up was organised for in step with what happens to the clean-up. */
  private followEvent(event: StoredEvent) {
    const report = event.report_id ? this.reports.get(event.report_id) : undefined
    if (!report) return
    if (event.status === 'completed') {
      this.reports.set(report.report_id, { ...report, status: 'cleaned', event_id: event.event_id })
    } else if (event.status === 'cancelled') {
      if (report.event_id === event.event_id) this.reports.set(report.report_id, { ...report, status: 'open', event_id: null })
    } else if (report.status === 'open' && !report.hidden && report.event_id == null) {
      // A cancelled clean-up that is back on takes its report again, if nobody else has.
      this.reports.set(report.report_id, { ...report, status: 'planned', event_id: event.event_id })
    }
  }

  private isOrganiser(event: StoredEvent, user: AuthUser | null): boolean {
    return user !== null && event.organiser_id != null && event.organiser_id === user.user_id
  }

  /** A moderator, or the organiser whatever the status. */
  private canViewAttendees(event: StoredEvent, user: AuthUser | null): boolean {
    return user !== null && this.isOrganiser(event, user)
  }

  /** A moderator, or the organiser while the event is still upcoming. */
  private canEdit(event: StoredEvent, user: AuthUser | null): boolean {
    if (!user) return false
    return user.is_moderator || (this.isOrganiser(event, user) && event.status === 'upcoming')
  }

  /**
   * The same checks as the backend. `existing` is the event being edited: re-sending its stored
   * time is fine even if it has passed, and only fields in `touched` are checked.
   */
  private checkDetails(input: NewEvent, existing: StoredEvent | null, touched?: (keyof EventChanges)[]) {
    const fields: Record<string, string> = {}
    const check = (f: keyof EventChanges) => !touched || touched.includes(f)
    for (const field of ['title', 'description', 'location'] as const) {
      if (!check(field)) continue
      const value = input[field].trim()
      if (!value && field !== 'description') fields[field] = 'This field is required'
      else if (value.length > MAX_LENGTHS[field]) fields[field] = `Must be ${MAX_LENGTHS[field]} characters or fewer`
    }
    if (check('whatsapp_url') && cleanWhatsAppUrl(input.whatsapp_url ?? '') === null) fields.whatsapp_url = WHATSAPP_ERROR
    if (check('date_time')) {
      const when = parseLocal(input.date_time)
      if (!when) fields.date_time = 'Must be a valid date and time'
      else if (toIso(when) !== existing?.date_time && !isBefore(localNow(this.now()), when)) fields.date_time = 'Must be in the future'
    }
    return fields
  }

  private find(eventId: string, email: string): StoredSignup | undefined {
    return this.signupsFor(eventId).find((s) => s.email === email)
  }

  private signupsFor(eventId: string): StoredSignup[] {
    return [...this.signups.values()].filter((s) => s.event_id === eventId)
  }

  private confirmedFor(eventId: string): StoredSignup[] {
    return this.signupsFor(eventId).filter((s) => s.confirmed)
  }

  private byToken(token: string): StoredSignup | undefined {
    return [...this.signups.values()].find((s) => s.unsubscribe_token === token)
  }

  private notice(signup: StoredSignup): SignupNotice {
    return { event_id: signup.event_id, event_title: this.events.get(signup.event_id)?.title ?? null }
  }

  private newSignup(eventId: string, name: string, email: string, userId: string | null, confirmed: boolean): StoredSignup {
    const now = this.now().getTime()
    return {
      signup_id: `signup:${eventId}:${email}`,
      event_id: eventId,
      name,
      email,
      user_id: userId,
      created_at: this.stamp(),
      unsubscribe_token: this.newToken(),
      confirmed,
      expires_at: confirmed ? null : now + PENDING_LIFETIME_MS,
      confirmation_sent_at: confirmed ? null : now,
    }
  }

  private stamp(): string {
    return this.now().toISOString().replace(/\.\d{3}Z$/, '+00:00')
  }

  private origin(): string {
    return (this.siteUrl ?? window.location.origin).replace(/\/+$/, '')
  }

  private sendConfirmation(event: StoredEvent, signup: StoredSignup) {
    const when = whenLabel(event.date_time)
    this.send(signup.email, `Confirm you're coming to ${event.title}`, [
      `Hi ${signup.name},`,
      `Thanks for saying you're coming to ${event.title} (${when}, ${event.location}).`,
      'Please confirm with the link below, so we know this address is yours. Until then we won\'t email you again.',
    ], [
      { label: 'Confirm I\'m coming', href: `${this.origin()}/confirm?token=${signup.unsubscribe_token}` },
      this.unsubscribeLink(signup),
    ])
  }

  private emailAttendees(
    event: StoredEvent,
    kind: 'updated' | 'cancelled',
    changes: [string, string, string][] = [],
    to = this.confirmedFor(event.event_id),
    reason?: string,
  ) {
    const when = whenLabel(event.date_time)
    for (const signup of to) {
      const links: MockEmailLink[] = [
        ...(kind === 'updated' ? [{ label: 'See the clean-up', href: `${this.origin()}/events/${event.event_id}` }] : []),
        this.unsubscribeLink(signup),
      ]
      if (kind === 'cancelled') {
        this.send(signup.email, `Cancelled: ${event.title}`, [
          `Hi ${signup.name},`,
          `Sorry: ${event.title} (${when}, ${event.location}) has been cancelled${reason ? ` (${reason})` : ''}.`,
          'Thanks for being up for it. We hope to see you at another clean-up soon.',
        ], links)
      } else {
        this.send(signup.email, `Changed: ${event.title}`, [
          `Hi ${signup.name},`,
          `Something has changed about ${event.title}:`,
          ...changes.map(([label, before, after]) => `${label}: ${before} → ${after}`),
          `It's now ${when}, ${event.location}.`,
        ], links)
      }
    }
  }

  private unsubscribeLink(signup: StoredSignup): MockEmailLink {
    return { label: 'Unsubscribe', href: `${this.origin()}/unsubscribe?token=${signup.unsubscribe_token}` }
  }

  private send(to: string, subject: string, lines: string[], links: MockEmailLink[]) {
    this.sent.push({ id: `email-${++this.counter}-${this.now().getTime()}`, to, subject, text: lines.join('\n\n'), links, sent_at: this.stamp() })
  }

  /** Things saved earlier in this tab, if any (so a reload or a copied link still finds them). */
  private restore<T>(key: string, valid: (item: unknown) => item is T): T[] | null {
    try {
      const saved = this.storage?.getItem(key)
      const parsed: unknown = saved ? JSON.parse(saved) : null
      return Array.isArray(parsed) && parsed.every(valid) ? parsed : null
    } catch {
      return null
    }
  }

  private persist() {
    // One key at a time: a full store must not stop the others from being saved.
    const save = (key: string, value: unknown): boolean => {
      try {
        this.storage?.setItem(key, JSON.stringify(value))
        return true
      } catch {
        return false // Storage full or blocked: carry on in memory.
      }
    }
    save(this.storageKey, [...this.events.values()])
    save(`${this.storageKey}:signups`, [...this.signups.values()])
    save(`${this.storageKey}:outbox`, this.sent)
    const reports = [...this.reports.values()]
    // Pictures are what fills storage. If they don't fit, keep the reports without them (a
    // reload shows the report with no photos) rather than losing everything.
    if (!save(`${this.storageKey}:reports`, reports)) {
      save(`${this.storageKey}:reports`, reports.map((r) => ({ ...r, photos: [] })))
    }
  }

  protected pause(): Promise<void> {
    return this.delayMs > 0 ? new Promise((r) => setTimeout(r, this.delayMs)) : Promise.resolve()
  }
}

/** A data: address, so a picture shown in mock mode survives a page reload (object URLs don't). */
function blobToUrl(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => resolve(URL.createObjectURL(blob))
    reader.readAsDataURL(blob)
  })
}

const MAX_LENGTHS_PERSON = { name: 100, email: 254 } as const

const byDate = (a: { date_time: string }, b: { date_time: string }) => a.date_time.localeCompare(b.date_time)

const whenLabel = (dateTime: string) => {
  const when = parseLocal(dateTime)
  return when ? whenShort(when) : dateTime
}

function definedOnly<T extends object>(changes: T): T {
  return Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) as T
}

/** The sign-up as the API returns it: never with the secret token. */
function publicSignup(signup: StoredSignup): Signup {
  return { signup_id: signup.signup_id, event_id: signup.event_id, name: signup.name, email: signup.email, created_at: signup.created_at }
}

/** The mock has an outbox the real API doesn't. */
export function hasOutbox(api: EventsApi): api is InMemoryEventsApi {
  return typeof (api as Partial<InMemoryEventsApi>).outbox === 'function'
}
