/**
 * Dates for people in Birmingham. Event times are stored as Birmingham wall-clock strings
 * (`YYYY-MM-DDTHH:MM`), so they're parsed as local fields and formatted with en-GB words
 * without any timezone arithmetic. `created_at` is a real UTC instant, shown in Europe/London.
 */

const TIME_ZONE = 'Europe/London'

export interface LocalDateTime {
  year: number
  month: number // 1-12
  day: number
  hour: number
  minute: number
}

const PATTERN = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/

export function parseLocal(value: string): LocalDateTime | null {
  const match = PATTERN.exec(value)
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ]
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute))
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59) {
    return null
  }
  return { year, month, day, hour, minute }
}

/** A Date whose UTC fields equal the local fields: safe for weekday and day arithmetic. */
function asUtc(d: LocalDateTime): Date {
  return new Date(Date.UTC(d.year, d.month - 1, d.day, d.hour, d.minute))
}

/**
 * Formats with en-GB names but our own punctuation: ICU versions disagree about commas
 * ("Saturday, 9 January" vs "Saturday 9 January"), so the parts are joined with spaces.
 */
function fmt(d: LocalDateTime, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' })
    .formatToParts(asUtc(d))
    .filter((part) => part.type !== 'literal')
    .map((part) => part.value)
    .join(' ')
}

const pad = (n: number) => String(n).padStart(2, '0')

export function time(d: LocalDateTime): string {
  return `${pad(d.hour)}:${pad(d.minute)}`
}

/** "Jan" */
export function monthShort(d: LocalDateTime): string {
  return fmt(d, { month: 'short' })
}

/** "Sat 9 Jan" */
export function shortDate(d: LocalDateTime): string {
  return fmt(d, { weekday: 'short', day: 'numeric', month: 'short' })
}

/** "Sat 9 Jan, 10:00" */
export function whenShort(d: LocalDateTime): string {
  return `${shortDate(d)}, ${time(d)}`
}

/** "Saturday 9 January 2027" */
export function longDate(d: LocalDateTime): string {
  return fmt(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

/** "Saturday 9 January 2027 at 10:00" */
export function longDateTime(d: LocalDateTime): string {
  return `${longDate(d)} at ${time(d)}`
}

/** The current Birmingham wall-clock time. */
export function localNow(now: Date = new Date()): LocalDateTime {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') }
}

/** `YYYY-MM-DDTHH:MM`, which sorts and compares as text. */
export function toIso(d: LocalDateTime): string {
  return `${d.year}-${pad(d.month)}-${pad(d.day)}T${time(d)}`
}

export function isBefore(a: LocalDateTime, b: LocalDateTime): boolean {
  return toIso(a) < toIso(b)
}

/** Days from `from`'s date to `to`'s date, ignoring the time of day. */
export function daysBetween(from: LocalDateTime, to: LocalDateTime): number {
  const start = Date.UTC(from.year, from.month - 1, from.day)
  const end = Date.UTC(to.year, to.month - 1, to.day)
  return Math.round((end - start) / 86_400_000)
}

/**
 * The moment a Birmingham wall-clock time is, as a real instant. London is an hour ahead of UTC in
 * summer, so this looks at the offset at the time asked for (twice, in case that moves it across
 * the clocks changing).
 */
export function londonToUtc(d: LocalDateTime): Date {
  const wall = asUtc(d).getTime()
  const offsetAt = (instant: number) => asUtc(localNow(new Date(instant))).getTime() - instant
  const first = wall - offsetAt(wall)
  return new Date(wall - offsetAt(first))
}

/** Minutes from `from` to `to` (negative if `to` is earlier). Wall-clock: DST can make it an hour out. */
export function minutesBetween(from: LocalDateTime, to: LocalDateTime): number {
  return Math.round((asUtc(to).getTime() - asUtc(from).getTime()) / 60_000)
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(d: LocalDateTime): number {
  return asUtc(d).getUTCDay()
}

/** "6 December 2026" for a UTC instant, in Birmingham. */
export function postedDate(isoInstant: string): string {
  const date = new Date(isoInstant)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date)
}

/** "6 Dec 2026, 21:53" for a UTC instant, in Birmingham. */
export function postedDateTime(isoInstant: string): string {
  const date = new Date(isoInstant)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')}`
}
