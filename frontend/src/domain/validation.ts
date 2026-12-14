/** Client-side checks for the organise form. The API applies the same rules. */
import { daysBetween, isBefore, type LocalDateTime, parseLocal } from './dates'
import { MAX_LENGTHS } from './event'
import { cleanWhatsAppUrl, WHATSAPP_ERROR, WHATSAPP_MAX_LENGTH } from './whatsapp'

export interface OrganiseValues {
  title: string
  description: string
  location: string
  date: string // YYYY-MM-DD from <input type="date">
  time: string // HH:MM from <input type="time">
  whatsapp: string // optional: a WhatsApp group invite link
  place_id: string // set when the location was picked from the search, '' when typed
}

export type OrganiseField = keyof OrganiseValues
export type FieldErrors = Partial<Record<OrganiseField, string>>

export const EMPTY_VALUES: OrganiseValues = { title: '', description: '', location: '', date: '', time: '', whatsapp: '', place_id: '' }

const REQUIRED: Record<Exclude<OrganiseField, 'whatsapp' | 'description' | 'place_id'>, string> = {
  title: 'Enter a name for your clean-up',
  location: 'Enter a meeting point',
  date: 'Enter the date',
  time: 'Enter the start time',
}

export function combineDateTime(values: Pick<OrganiseValues, 'date' | 'time'>): string {
  return `${values.date}T${values.time}`
}

export function validateOrganise(values: OrganiseValues, now: LocalDateTime): FieldErrors {
  const errors: FieldErrors = {}
  for (const field of ['title', 'location'] as const) {
    const value = values[field].trim()
    if (!value) errors[field] = REQUIRED[field]
    else if (value.length > MAX_LENGTHS[field]) {
      errors[field] = `Use ${MAX_LENGTHS[field]} characters or fewer`
    }
  }
  // Details are optional: only the length is checked.
  if (values.description.trim().length > MAX_LENGTHS.description) {
    errors.description = `Use ${MAX_LENGTHS.description} characters or fewer`
  }
  if (values.whatsapp.trim() && (values.whatsapp.trim().length > WHATSAPP_MAX_LENGTH || cleanWhatsAppUrl(values.whatsapp) === null)) {
    errors.whatsapp = WHATSAPP_ERROR
  }
  if (!values.date) errors.date = REQUIRED.date
  if (!values.time) errors.time = REQUIRED.time
  if (values.date && values.time) {
    const when = parseLocal(combineDateTime(values))
    if (!when) errors.date = 'Enter a real date, like 9 January 2027'
    else if (daysBetween(now, when) < 0) errors.date = 'Pick a date in the future'
    else if (!isBefore(now, when)) errors.time = 'That time has passed. Pick a later time'

  }
  return errors
}
