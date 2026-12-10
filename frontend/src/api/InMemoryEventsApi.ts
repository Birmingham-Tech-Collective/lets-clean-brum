/**
 * The API mock: keeps events in memory and applies the same rules as the backend, so the
 * frontend runs (and is tested) with no server. Used when VITE_API_MODE=mock.
 */
import { isBefore, localNow, parseLocal, toIso } from '../domain/dates'
import { type CleanUpEvent, type EventStatus, MAX_LENGTHS, type NewEvent, STATUSES } from '../domain/event'
import type { EventsApi } from './EventsApi'
import { ApiError, ValidationError } from './EventsApi'

export interface InMemoryOptions {
  now?: () => Date
  /** Simulated network delay in milliseconds, so loading states can be seen. */
  delayMs?: number
  newId?: () => string
  /** Where to keep events between page loads (mock mode uses sessionStorage). Omit for memory only. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>
  storageKey?: string
}

const TEXT_FIELDS = ['event_id', 'title', 'description', 'location', 'date_time', 'created_at'] as const

/** Stored data can be anything (old versions, hand edits), so check it before trusting it. */
function isEvent(value: unknown): value is CleanUpEvent {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    TEXT_FIELDS.every((f) => typeof record[f] === 'string') &&
    typeof record.status === 'string' &&
    (STATUSES as readonly string[]).includes(record.status)
  )
}

export class InMemoryEventsApi implements EventsApi {
  protected events = new Map<string, CleanUpEvent>()
  protected readonly now: () => Date
  private readonly delayMs: number
  private readonly newId: () => string
  private readonly storage?: InMemoryOptions['storage']
  private readonly storageKey: string

  constructor(seed: CleanUpEvent[] = [], options: InMemoryOptions = {}) {
    this.storage = options.storage
    this.storageKey = options.storageKey ?? 'lets-clean-brum:mock-events'
    for (const event of this.restore() ?? seed) this.events.set(event.event_id, { ...event })
    this.now = options.now ?? (() => new Date())
    this.delayMs = options.delayMs ?? 0
    this.newId = options.newId ?? (() => crypto.randomUUID())
  }

  async list(): Promise<CleanUpEvent[]> {
    await this.pause()
    return [...this.events.values()]
      .map((e) => ({ ...e }))
      .sort((a, b) => a.date_time.localeCompare(b.date_time))
  }

  async get(eventId: string): Promise<CleanUpEvent | null> {
    await this.pause()
    const event = this.events.get(eventId)
    return event ? { ...event } : null
  }

  async create(input: NewEvent): Promise<CleanUpEvent> {
    await this.pause()
    const fields: Record<string, string> = {}
    for (const field of ['title', 'description', 'location'] as const) {
      const value = input[field].trim()
      if (!value) fields[field] = 'This field is required'
      else if (value.length > MAX_LENGTHS[field]) {
        fields[field] = `Must be ${MAX_LENGTHS[field]} characters or fewer`
      }
    }
    const when = parseLocal(input.date_time)
    if (!when) fields.date_time = 'Must be a valid date and time'
    else if (!isBefore(localNow(this.now()), when)) fields.date_time = 'Must be in the future'
    if (Object.keys(fields).length > 0) throw new ValidationError(fields)

    const event: CleanUpEvent = {
      event_id: this.newId(),
      title: input.title.trim(),
      description: input.description.trim(),
      location: input.location.trim(),
      date_time: toIso(when!),
      status: 'upcoming',
      created_at: this.now().toISOString().replace(/\.\d{3}Z$/, '+00:00'),
    }
    this.events.set(event.event_id, event)
    this.persist()
    return { ...event }
  }

  async updateStatus(eventId: string, status: EventStatus): Promise<CleanUpEvent> {
    await this.pause()
    if (!STATUSES.includes(status)) throw new ValidationError({ status: 'Must be one of: upcoming, cancelled, completed' })
    const event = this.events.get(eventId)
    if (!event) throw new ApiError('Event not found', 404)
    const updated = { ...event, status }
    this.events.set(eventId, updated)
    this.persist()
    return { ...updated }
  }

  async remove(eventId: string): Promise<void> {
    await this.pause()
    if (!this.events.delete(eventId)) throw new ApiError('Event not found', 404)
    this.persist()
  }

  /** Events saved earlier in this tab, if any (so a reload or a copied link still finds them). */
  private restore(): CleanUpEvent[] | null {
    try {
      const saved = this.storage?.getItem(this.storageKey)
      const parsed: unknown = saved ? JSON.parse(saved) : null
      return Array.isArray(parsed) && parsed.every(isEvent) ? parsed : null
    } catch {
      return null
    }
  }

  private persist() {
    try {
      this.storage?.setItem(this.storageKey, JSON.stringify([...this.events.values()]))
    } catch {
      // Storage full or blocked: carry on in memory.
    }
  }

  protected pause(): Promise<void> {
    return this.delayMs > 0 ? new Promise((r) => setTimeout(r, this.delayMs)) : Promise.resolve()
  }
}
