/** How events are split, grouped and searched on the public pages. */
import type { CleanUpEvent } from './event'
import { daysBetween, isBefore, type LocalDateTime, minutesBetween, parseLocal, weekday } from './dates'

/**
 * Upcoming means status "upcoming" and the day hasn't finished yet. A pick that started at 10:00
 * still counts at 11:00: it may well be going on, and latecomers can still find it.
 */
export function isUpcoming(event: CleanUpEvent, now: LocalDateTime): boolean {
  const when = parseLocal(event.date_time)
  return event.status === 'upcoming' && when !== null && daysBetween(now, when) >= 0
}

/** Its start time (Birmingham) has come. An unreadable date never has. */
export function hasStarted(event: Pick<CleanUpEvent, 'date_time'>, now: LocalDateTime): boolean {
  const when = parseLocal(event.date_time)
  return when !== null && !isBefore(now, when)
}

/** Status "upcoming" but its day has gone by: nobody marked it completed or cancelled. */
export function isOverdue(event: CleanUpEvent, now: LocalDateTime): boolean {
  const when = parseLocal(event.date_time)
  return event.status === 'upcoming' && when !== null && daysBetween(now, when) < 0
}

const byDate = (a: CleanUpEvent, b: CleanUpEvent) =>
  a.date_time.localeCompare(b.date_time) || a.created_at.localeCompare(b.created_at)

export function splitEvents(events: CleanUpEvent[], now: LocalDateTime) {
  const upcoming = events.filter((e) => isUpcoming(e, now)).sort(byDate)
  const finished = events.filter((e) => !isUpcoming(e, now)).sort((a, b) => byDate(b, a))
  return { upcoming, finished }
}

/** A clean-up drops off the main list once it started more than this long ago. */
export const EXPIRES_AFTER_MINUTES = 24 * 60

/** Under "Past", only the most recent this many are shown. */
export const MAX_PAST_SHOWN = 10

/** Started more than a day ago, whatever its status. An unreadable date is never expired. */
export function isExpired(event: CleanUpEvent, now: LocalDateTime): boolean {
  const when = parseLocal(event.date_time)
  return when !== null && minutesBetween(when, now) > EXPIRES_AFTER_MINUTES
}

/**
 * What the Clean-ups page shows. `current` is everything that hasn't expired, soonest first
 * (cancelled ones stay, with their badge, until a day after their date, so nobody turns up to a
 * cancelled pick). `past` is the expired ones, newest first: the page only shows these when there
 * is nothing current to show.
 */
export function splitForListing(events: CleanUpEvent[], now: LocalDateTime) {
  const current = events.filter((e) => !isExpired(e, now)).sort(byDate)
  const past = events.filter((e) => isExpired(e, now)).sort((a, b) => byDate(b, a))
  return { current, past }
}

export interface EventGroup {
  label: string
  events: CleanUpEvent[]
}

/** Days from today until the end of this coming Sunday (0 if today is Sunday). */
function daysToSunday(now: LocalDateTime): number {
  return (7 - weekday(now)) % 7
}

/**
 * Groups upcoming events (already sorted soonest first) by week, in date order:
 * up to the end of this coming Sunday, the following Monday to Sunday, then later.
 * A group is called "weekend" when everything in it is on a Saturday or Sunday, which is the
 * usual case for litter picks, and "week" otherwise.
 */
export function groupByWeekend(upcoming: CleanUpEvent[], now: LocalDateTime): EventGroup[] {
  const firstEnd = daysToSunday(now)
  const buckets: CleanUpEvent[][] = [[], [], []]
  for (const event of upcoming) {
    const when = parseLocal(event.date_time)
    const days = when ? daysBetween(now, when) : Number.POSITIVE_INFINITY
    const index = days <= firstEnd ? 0 : days <= firstEnd + 7 ? 1 : 2
    buckets[index]!.push(event)
  }
  const allWeekend = (events: CleanUpEvent[]) =>
    events.every((e) => {
      const when = parseLocal(e.date_time)
      return when !== null && [0, 6].includes(weekday(when))
    })
  const labels: [string, string, string] = [
    allWeekend(buckets[0]!) ? 'This weekend' : 'This week',
    allWeekend(buckets[1]!) ? 'Next weekend' : 'Next week',
    'Later',
  ]
  return buckets
    .map((events, i) => ({ label: labels[i]!, events }))
    .filter((group) => group.events.length > 0)
}

export function matchesSearch(event: CleanUpEvent, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return event.title.toLowerCase().includes(q) || event.location.toLowerCase().includes(q)
}
