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
  /** Null for clean-ups posted before accounts existed. */
  organiser_name: string | null
  /** Whether the person asking may edit the details (the organiser, or a moderator). */
  can_edit: boolean
  /** Whether they may see who's coming (the organiser at any status, or a moderator). */
  can_view_attendees: boolean
  /** The litter report this clean-up was organised for, if any. */
  report_id?: string | null
  /** An invite link to the organiser's WhatsApp group, if they added one. Public. */
  whatsapp_url?: string | null
  /** Google's id for the place `location` was picked from, if it was (not just typed). */
  place_id?: string | null
}

export interface NewEvent {
  title: string
  description: string
  location: string
  date_time: string
  /** Organise the clean-up for this (open, visible) report. */
  report_id?: string
  /** Optional WhatsApp group invite link. */
  whatsapp_url?: string
  /** The place `location` was picked from in the search, if it was. */
  place_id?: string
}

export const STATUSES: readonly EventStatus[] = ['upcoming', 'cancelled', 'completed']

export const STATUS_LABELS: Record<EventStatus, string> = {
  upcoming: 'Upcoming',
  cancelled: 'Cancelled',
  completed: 'Completed',
}

export const MAX_LENGTHS = { title: 120, description: 2000, location: 200 } as const
