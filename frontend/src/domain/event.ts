/** A clean-up event as the API returns it. Field names match the JSON contract (snake_case). */
export type EventStatus = 'upcoming' | 'cancelled' | 'completed'

export interface CleanUpEvent {
  event_id: string
  title: string
  description: string
  location: string
  /** Birmingham wall-clock time, `YYYY-MM-DDTHH:MM` with no offset. */
  date_time: string
  status: EventStatus
  /** UTC, ISO 8601 with offset. */
  created_at: string
}

export interface NewEvent {
  title: string
  description: string
  location: string
  date_time: string
}

export const STATUSES: readonly EventStatus[] = ['upcoming', 'cancelled', 'completed']

export const STATUS_LABELS: Record<EventStatus, string> = {
  upcoming: 'Upcoming',
  cancelled: 'Cancelled',
  completed: 'Completed',
}

export const MAX_LENGTHS = { title: 120, description: 2000, location: 200 } as const
