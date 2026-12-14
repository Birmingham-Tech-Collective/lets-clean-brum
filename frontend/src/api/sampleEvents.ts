/** Sample clean-ups for mock mode, dated relative to today so they always look current. */
import { localNow, toIso } from '../domain/dates'
import type { EventStatus } from '../domain/event'
import type { StoredEvent, StoredReport, StoredSignup } from './InMemoryEventsApi'

function nextSaturday(now: Date): Date {
  const local = localNow(now)
  const date = new Date(Date.UTC(local.year, local.month - 1, local.day))
  const days = (6 - date.getUTCDay() + 7) % 7 || 7
  date.setUTCDate(date.getUTCDate() + days)
  return date
}

function at(base: Date, addDays: number, hour: number): string {
  const d = new Date(base)
  d.setUTCDate(d.getUTCDate() + addDays)
  return toIso({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour, minute: 0 })
}

/** Who organised the first two samples, so signing in as Olivia (or Sam's neighbour) shows the edit buttons. */
const ORGANISERS: Record<number, { organiser_id: string; organiser_name: string; report_id?: string }> = {
  0: { organiser_id: 'dev-olivia', organiser_name: 'Olivia Organiser' },
  1: { organiser_id: 'dev-sam', organiser_name: 'Sam Organiser', report_id: 'sample-report-2' },
}

export function sampleEvents(now: Date = new Date()): StoredEvent[] {
  const saturday = nextSaturday(now)
  const created = new Date(now.getTime() - 3 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, '+00:00')
  const rows: [string, string, string, EventStatus, string][] = [
    ['Cannon Hill Park monthly litter pick', 'Cannon Hill Park, main gate by the tennis courts', at(saturday, 0, 10), 'upcoming',
      'Friends of Cannon Hill Park monthly pick. Lasts about 2 hours.\nGloves, grabbers and bags provided. Wear sturdy shoes.'],
    ['Digbeth canal towpath clean-up', 'Typhoo Wharf steps, Digbeth B9', at(saturday, 1, 11), 'upcoming',
      'Clearing the towpath between Typhoo Wharf and Curzon Street. About 90 minutes.\nBring water and a hat. Hi-vis vests provided.'],
    ['Kings Heath high street tidy', 'Outside Kings Heath library, High Street B14', at(saturday, 7, 9), 'upcoming',
      'Quick hour along the high street before the shops open. Bring gloves if you can.'],
    ['Sutton Park Banners Gate pick', 'Banners Gate car park, Sutton Coldfield B73', at(saturday, 21, 10), 'upcoming',
      'A longer pick around the woodland paths, roughly 3 hours. Bring a packed lunch.'],
    ['Lickey Hills visitor centre sweep', 'Lickey Hills Country Park visitor centre, B45', at(saturday, 14, 10), 'cancelled',
      "Cancelled because of the weather warning. We'll post a new date soon."],
    ['Selly Oak park clear-up', 'Selly Oak Park, Gibbins Road entrance B29', at(saturday, -14, 10), 'completed',
      'Thanks to the 14 people who came. We filled 22 bags.'],
  ]
  return rows.map(([title, location, date_time, status, description], i) => ({
    event_id: `sample-${i + 1}`,
    title,
    description,
    location,
    date_time,
    status,
    created_at: created,
    // The rest are "legacy" clean-ups from before accounts: no organiser, so only moderators edit them.
    ...(ORGANISERS[i] ?? { organiser_id: null, organiser_name: null }),
  }))
}

/** A few confirmed sign-ups so the attendee counts look lived in: 8 for the first clean-up, 3 for the second. */
export function sampleSignups(events: StoredEvent[], now: Date = new Date()): StoredSignup[] {
  const created = now.toISOString().replace(/\.\d{3}Z$/, '+00:00')
  const counts: Record<string, number> = { 'sample-1': 8, 'sample-2': 3 }
  return events.flatMap((event) =>
    Array.from({ length: counts[event.event_id] ?? 0 }, (_, n) => ({
      signup_id: `signup:${event.event_id}:volunteer${n + 1}@example.com`,
      event_id: event.event_id,
      name: `Volunteer ${n + 1}`,
      email: `volunteer${n + 1}@example.com`,
      user_id: null,
      created_at: created,
      unsubscribe_token: `sample-token-${event.event_id}-${n + 1}`,
      confirmed: true,
      expires_at: null,
      confirmation_sent_at: null,
    })),
  )
}

/** A flat-colour stand-in for a photo, so the mock has something to show. */
function placeholderPhoto(colour: string, label: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">` +
    `<rect width="800" height="600" fill="${colour}"/>` +
    `<text x="400" y="310" font-family="sans-serif" font-size="44" text-anchor="middle" fill="#ffffff">${label}</text></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

/** A few reports to browse: one needs a clean-up, one has a clean-up planned, one is done. */
export function sampleReports(now: Date = new Date()): StoredReport[] {
  const stamp = (daysAgo: number) =>
    new Date(now.getTime() - daysAgo * 86_400_000).toISOString().replace(/\.\d{3}Z$/, '+00:00')
  return [
    {
      report_id: 'sample-report-1',
      title: 'Fly-tipping behind the Digbeth bus stop',
      description: 'Black bags, a mattress and some broken furniture dumped on the verge. It has been there a week.',
      location: 'Digbeth High Street, by the bus stop outside the coach station',
      status: 'open',
      hidden: false,
      created_at: stamp(1),
      reporter_id: 'dev-sam',
      reporter_name: 'Sam Organiser',
      photos: [
        { photo_id: 'sample-photo-1', url: placeholderPhoto('#6b705c', 'Fly-tipping (sample photo)') },
        { photo_id: 'sample-photo-2', url: placeholderPhoto('#7f5539', 'Mattress (sample photo)') },
      ],
      event_id: null,
    },
    {
      report_id: 'sample-report-2',
      title: 'Litter along the canal towpath',
      description: 'Cans and takeaway packaging along about 200 metres of the towpath.',
      location: 'Canal towpath between Typhoo Wharf and Curzon Street',
      status: 'planned',
      hidden: false,
      created_at: stamp(5),
      reporter_id: 'dev-olivia',
      reporter_name: 'Olivia Organiser',
      photos: [{ photo_id: 'sample-photo-3', url: placeholderPhoto('#31572c', 'Towpath (sample photo)') }],
      event_id: 'sample-2',
    },
    {
      report_id: 'sample-report-3',
      title: 'Bottles and wrappers in Selly Oak Park',
      description: 'Mostly around the benches near the Gibbins Road entrance.',
      location: 'Selly Oak Park, Gibbins Road entrance B29',
      status: 'cleaned',
      hidden: false,
      created_at: stamp(20),
      reporter_id: null,
      reporter_name: null,
      photos: [],
      event_id: null,
    },
    {
      report_id: 'sample-report-4',
      title: 'Overflowing bins at the Cannon Hill Park gate',
      description: 'Bin bags piled up beside the bins and blowing across the path.',
      location: 'Cannon Hill Park, main gate',
      status: 'cleaned',
      hidden: false,
      created_at: stamp(9),
      reporter_id: 'dev-olivia',
      reporter_name: 'Olivia Organiser',
      photos: [{ photo_id: 'sample-photo-4', url: placeholderPhoto('#6b705c', 'Before (sample photo)') }],
      after_photos: [{ photo_id: 'sample-photo-5', url: placeholderPhoto('#52796f', 'After (sample photo)') }],
      resolved_at: stamp(2),
      resolution_note: 'Two of us, about an hour. Bags taken to the council bins.',
      event_id: null,
    },
  ]
}
