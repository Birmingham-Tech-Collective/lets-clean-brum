/** Reports of littered areas, as the API describes them. Field names match the JSON (snake_case). */
import type { EventStatus } from './event'

export type ReportStatus = 'open' | 'planned' | 'cleaned'

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  open: 'Needs a clean-up',
  planned: 'Clean-up planned',
  cleaned: 'Cleaned',
}

/** The statuses a moderator can set by hand: "planned" only happens by organising a clean-up. */
export const SETTABLE_STATUSES: readonly SettableStatus[] = ['open', 'cleaned']
export type SettableStatus = 'open' | 'cleaned'

export interface ReportPhoto {
  photo_id: string
  /** Public address of the picture. */
  url: string
}

/** The clean-up organised for a report, while there is one. */
export interface LinkedEvent {
  event_id: string
  title: string
  date_time: string
  status: EventStatus
}

export interface Report {
  report_id: string
  title: string
  description: string
  location: string
  /** Google's id for the place `location` was picked from, if it was (not just typed). */
  place_id?: string | null
  status: ReportStatus
  /** Hidden by a moderator: only moderators and the reporter can see it. */
  hidden: boolean
  /** UTC, ISO 8601 with offset. */
  created_at: string
  /** Null once the reporter has deleted their account. */
  reporter_name: string | null
  photos: ReportPhoto[]
  /** Pictures of the spot after it was cleaned, from when it was marked cleaned with a new photo. */
  after_photos: ReportPhoto[]
  /** When it was marked cleaned by hand (UTC, ISO 8601). Null for one set to cleaned some other way. */
  resolved_at: string | null
  resolution_note: string | null
  event_id: string | null
  event: LinkedEvent | null
  can_edit: boolean
  /** The reporter or a moderator, while it isn't cleaned. */
  can_resolve: boolean
  /** The reporter or a moderator, once it is cleaned. */
  can_unresolve: boolean
  can_delete: boolean
  can_moderate: boolean
}

export interface NewReport {
  title: string
  description: string
  location: string
  photo_ids: string[]
  /** The place `location` was picked from in the search, if it was. */
  place_id?: string
}

/** Marking a report cleaned: the photos (uploaded first) and an optional note. */
export interface NewResolution {
  photo_ids: string[]
  note?: string
}

export const MAX_RESOLUTION_NOTE = 500

export type ReportChanges = Partial<{
  title: string
  description: string
  location: string
  /** `''` forgets the place. */
  place_id: string
  hidden: boolean
  status: SettableStatus
}>

/** What a staged upload gives back: private until a report is posted with it. */
export interface UploadedPhoto {
  photo_id: string
}

export const REPORT_MAX_LENGTHS = { title: 100, description: 2000, location: 200 } as const
export const MAX_REPORT_PHOTOS = 4
/** What the server accepts for one upload. The browser shrinks pictures to a fraction of this first. */
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024

/** Shown where the reporter's name has been removed (their account was deleted). */
export const FORMER_MEMBER = 'a former member'

export interface ReportValues {
  title: string
  location: string
  description: string
  /** Set when the location was picked from the search, '' when it was typed. */
  place_id: string
}

export type ReportField = keyof ReportValues
export type ReportErrors = Partial<Record<ReportField, string>>

export const EMPTY_REPORT: ReportValues = { title: '', location: '', description: '', place_id: '' }

const REQUIRED: Record<Exclude<ReportField, 'place_id'>, string> = {
  title: 'Enter a short title, like "Rubbish by the canal bridge"',
  location: 'Say where it is',
  description: 'Describe what you can see',
}

export function validateReport(values: ReportValues): ReportErrors {
  const errors: ReportErrors = {}
  for (const field of ['title', 'location', 'description'] as const) {
    const value = values[field].trim()
    if (!value) errors[field] = REQUIRED[field]
    else if (value.length > REPORT_MAX_LENGTHS[field]) errors[field] = `Use ${REPORT_MAX_LENGTHS[field]} characters or fewer`
  }
  return errors
}

/** The alt text for a displayed photo. */
export const photoAlt = (index: number, title: string) => `Photo ${index + 1} of ${title}`
