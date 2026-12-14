/**
 * "Add to calendar": a .ics file (works in Apple, Outlook and most phones) and a Google Calendar
 * link, both built in the browser from what the page already knows, so there is nothing to host.
 *
 * Clean-ups have a start time but no end time, so the calendar entry runs for two hours.
 */
import { londonToUtc, parseLocal } from './dates'
import type { CleanUpEvent } from './event'

export const DEFAULT_DURATION_MINUTES = 120

const two = (n: number) => String(n).padStart(2, '0')

/** `20270109T100000Z` */
function stamp(d: Date): string {
  return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}T${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`
}

/** Start and end as real instants, or null if the clean-up's time can't be read. */
function span(event: CleanUpEvent): { start: Date; end: Date } | null {
  const when = parseLocal(event.date_time)
  if (!when) return null
  const start = londonToUtc(when)
  return { start, end: new Date(start.getTime() + DEFAULT_DURATION_MINUTES * 60_000) }
}

/** The text of the entry: the details (if any), then where to find the clean-up. */
function describe(event: CleanUpEvent, url: string): string {
  return [event.description.trim(), `More: ${url}`].filter(Boolean).join('\n\n')
}

/** No control characters: a title with a stray one must not be able to break the file. */
// eslint-disable-next-line no-control-regex
const cleanText = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')

/** iCalendar text values escape backslash, semicolon, comma and line breaks. */
const escapeText = (text: string) =>
  cleanText(text).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n')

/** Lines longer than 75 bytes are continued on the next line, which starts with a space. */
function fold(line: string): string {
  const encoder = new TextEncoder()
  const out: string[] = []
  let current = ''
  let bytes = 0
  for (const char of line) {
    const size = encoder.encode(char).length
    // The continuation lines start with a space, so they hold one byte less.
    const limit = out.length === 0 ? 75 : 74
    if (bytes + size > limit) {
      out.push(current)
      current = ''
      bytes = 0
    }
    current += char
    bytes += size
  }
  out.push(current)
  return out.join('\r\n ')
}

/** The .ics file for a clean-up, or null if its time can't be read. `url` is the clean-up's page. */
export function buildIcs(event: CleanUpEvent, url: string, now: Date = new Date()): string | null {
  const when = span(event)
  if (!when) return null
  const host = (() => {
    try {
      return new URL(url).host
    } catch {
      return 'letscleanbrum'
    }
  })()
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    "PRODID:-//Let's Clean Brum//Clean-ups//EN",
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.event_id.replace(/[^A-Za-z0-9-]/g, '')}@${host}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(when.start)}`,
    `DTEND:${stamp(when.end)}`,
    `SUMMARY:${escapeText(event.title)}`,
    `LOCATION:${escapeText(event.location)}`,
    `DESCRIPTION:${escapeText(describe(event, url))}`,
    `URL:${cleanText(url).replace(/[\r\n]/g, '')}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** A link that opens Google Calendar's "new event" form filled in, or null if the time can't be read. */
export function googleCalendarUrl(event: CleanUpEvent, url: string): string | null {
  const when = span(event)
  if (!when) return null
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: cleanText(event.title),
    dates: `${stamp(when.start)}/${stamp(when.end)}`,
    location: cleanText(event.location),
    details: cleanText(describe(event, url)),
  })
  return `https://calendar.google.com/calendar/render?${params}`
}

/** `clean-up-cannon-hill-park-litter-pick.ics` */
export function calendarFileName(event: CleanUpEvent): string {
  const slug = event.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  return `clean-up-${slug || 'event'}.ics`
}
