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
import { isBefore, localNow, parseLocal, toIso, whenShort } from '../domain/dates'
import { type CleanUpEvent, type EventStatus, MAX_LENGTHS, type NewEvent, STATUSES } from '../domain/event'
import type { EventsApi } from './EventsApi'
import { ApiError, ValidationError } from './EventsApi'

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
  /** Where links in mock emails point, e.g. https://site.example. Defaults to this page's origin. */
  siteUrl?: string
  /** Where to keep things between page loads (mock mode uses sessionStorage). Omit for memory only. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>
  storageKey?: string
}

const TEXT_FIELDS = ['event_id', 'title', 'description', 'location', 'date_time', 'created_at'] as const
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

function isEmail(value: unknown): value is MockEmail {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return ['id', 'to', 'subject', 'text', 'sent_at'].every((f) => typeof r[f] === 'string') && Array.isArray(r.links)
}

const unauthorised = () => new ApiError('Sign in to do this', 401)

export class InMemoryEventsApi implements EventsApi {
  protected events = new Map<string, StoredEvent>()
  private signups = new Map<string, StoredSignup>()
  private sent: MockEmail[] = []
  protected readonly now: () => Date
  private readonly delayMs: number
  private readonly newId: () => string
  private readonly newToken: () => string
  private readonly currentUser: () => AuthUser | null
  private readonly siteUrl?: string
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
    this.sent = this.restore(`${this.storageKey}:outbox`, isEmail) ?? []
    this.now = options.now ?? (() => new Date())
    this.delayMs = options.delayMs ?? 0
    this.newId = options.newId ?? (() => crypto.randomUUID())
    this.newToken = options.newToken ?? (() => crypto.randomUUID().replace(/-/g, ''))
    this.currentUser = options.currentUser ?? (() => null)
    this.siteUrl = options.siteUrl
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
    }
    this.events.set(event.event_id, event)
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

    const merged = { title: event.title, description: event.description, location: event.location, date_time: event.date_time, ...definedOnly(changes) }
    const fields = this.checkDetails(merged, event, Object.keys(changes) as (keyof EventChanges)[])
    if (Object.keys(fields).length > 0) throw new ValidationError(fields)

    const next: StoredEvent = {
      ...event,
      title: merged.title.trim(),
      description: merged.description.trim(),
      location: merged.location.trim(),
      date_time: toIso(parseLocal(merged.date_time)!),
    }
    const labels: [string, string, string][] = [
      ['Title', event.title, next.title],
      ['Description', event.description, next.description],
      ['Location', event.location, next.location],
      ['When', whenLabel(event.date_time), whenLabel(next.date_time)],
    ]
    const changed = labels.filter(([, before, after]) => before !== after)
    if (changed.length === 0) return this.view(event)
    this.events.set(eventId, next)
    if (next.status === 'upcoming') this.emailAttendees(next, 'updated', changed)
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
    const allowed = user.is_moderator || (this.isOrganiser(event, user) && event.status === 'upcoming' && status === 'cancelled')
    if (!allowed) throw new ApiError("You can't change this clean-up's status", 403)
    if (event.status === status) return this.view(event)

    const updated = { ...event, status }
    this.events.set(eventId, updated)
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
    for (const signup of this.signupsFor(eventId)) this.signups.delete(signup.signup_id)
    // Deleting an event is news too, but only to people who were going to turn up.
    if (event.status === 'upcoming') this.emailAttendees(event, 'cancelled', undefined, attendees)
    this.persist()
  }

  // ---- sign-ups ----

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
      throw new ApiError("Only the organiser or a moderator can see who's coming", 403)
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

  async deleteAccount(): Promise<void> {
    await this.pause()
    const user = this.currentUser()
    if (!user) throw unauthorised()
    const email = user.email.toLowerCase()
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
        this.emailAttendees(current, 'cancelled', [], undefined, 'the organiser closed their account')
      }
      this.events.set(event.event_id, { ...current, organiser_id: null, organiser_name: null })
    }
    this.persist()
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
      organiser_name: event.organiser_name ?? null, can_edit: this.canEdit(event, this.currentUser()),
      can_view_attendees: this.canViewAttendees(event, this.currentUser()),
    }
  }

  private isOrganiser(event: StoredEvent, user: AuthUser | null): boolean {
    return user !== null && event.organiser_id != null && event.organiser_id === user.user_id
  }

  /** A moderator, or the organiser whatever the status. */
  private canViewAttendees(event: StoredEvent, user: AuthUser | null): boolean {
    return user !== null && (user.is_moderator || this.isOrganiser(event, user))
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
    const check = (f: keyof NewEvent) => !touched || touched.includes(f)
    for (const field of ['title', 'description', 'location'] as const) {
      if (!check(field)) continue
      const value = input[field].trim()
      if (!value) fields[field] = 'This field is required'
      else if (value.length > MAX_LENGTHS[field]) fields[field] = `Must be ${MAX_LENGTHS[field]} characters or fewer`
    }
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
    try {
      this.storage?.setItem(this.storageKey, JSON.stringify([...this.events.values()]))
      this.storage?.setItem(`${this.storageKey}:signups`, JSON.stringify([...this.signups.values()]))
      this.storage?.setItem(`${this.storageKey}:outbox`, JSON.stringify(this.sent))
    } catch {
      // Storage full or blocked: carry on in memory.
    }
  }

  protected pause(): Promise<void> {
    return this.delayMs > 0 ? new Promise((r) => setTimeout(r, this.delayMs)) : Promise.resolve()
  }
}

const MAX_LENGTHS_PERSON = { name: 100, email: 254 } as const

const byDate = (a: { date_time: string }, b: { date_time: string }) => a.date_time.localeCompare(b.date_time)

const whenLabel = (dateTime: string) => {
  const when = parseLocal(dateTime)
  return when ? whenShort(when) : dateTime
}

function definedOnly(changes: EventChanges): EventChanges {
  return Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) as EventChanges
}

/** The sign-up as the API returns it: never with the secret token. */
function publicSignup(signup: StoredSignup): Signup {
  return { signup_id: signup.signup_id, event_id: signup.event_id, name: signup.name, email: signup.email, created_at: signup.created_at }
}

/** The mock has an outbox the real API doesn't. */
export function hasOutbox(api: EventsApi): api is InMemoryEventsApi {
  return typeof (api as Partial<InMemoryEventsApi>).outbox === 'function'
}
