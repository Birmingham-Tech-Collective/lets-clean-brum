import { describe, expect, it } from 'vitest'
import {
  localNow,
  londonToUtc,
  longDateTime,
  parseLocal,
  postedDate,
  postedDateTime,
  shortDate,
  whenShort,
} from '../src/domain/dates'
import { groupByWeekend, isExpired, isOverdue, matchesSearch, splitEvents, splitForListing } from '../src/domain/listing'
import { validateOrganise } from '../src/domain/validation'
import { buildIcs, calendarFileName, googleCalendarUrl } from '../src/domain/calendar'
import { mapsUrl } from '../src/domain/places'
import { cleanWhatsAppUrl } from '../src/domain/whatsapp'
import { event, NOW } from './helpers'

const now = localNow(NOW)

describe('dates', () => {
  it('formats Birmingham wall-clock times in en-GB words', () => {
    const d = parseLocal('2027-01-09T10:00')!
    expect(whenShort(d)).toBe('Sat 9 Jan, 10:00')
    expect(shortDate(d)).toBe('Sat 9 Jan')
    expect(longDateTime(d)).toBe('Saturday 9 January 2027 at 10:00')
  })

  it('rejects impossible dates', () => {
    expect(parseLocal('2027-02-30T10:00')).toBeNull()
    expect(parseLocal('next week')).toBeNull()
    expect(parseLocal('2027-01-09T24:00')).toBeNull()
  })

  it('reads "now" in Birmingham time, including summer time', () => {
    expect(localNow(new Date('2027-07-01T09:30:00Z'))).toMatchObject({ month: 7, day: 1, hour: 10, minute: 30 })
  })

  it('shows posted dates in Birmingham', () => {
    expect(postedDate('2027-06-30T23:30:00+00:00')).toBe('1 July 2027')
    // British Summer Time is UTC+1; Greenwich Mean Time is UTC+0.
    expect(postedDateTime('2027-06-30T23:30:00+00:00')).toBe('1 Jul 2027, 00:30')
    expect(postedDateTime('2027-01-15T09:05:00Z')).toBe('15 Jan 2027, 09:05')
    expect(postedDateTime('not a date')).toBe('')
  })
})

describe('listing', () => {
  it('splits upcoming (soonest first) from finished or cancelled (latest first)', () => {
    const events = [
      event({ event_id: 'later', date_time: '2027-02-01T10:00' }),
      event({ event_id: 'soon', date_time: '2027-01-09T10:00' }),
      event({ event_id: 'cancelled', status: 'cancelled' }),
      event({ event_id: 'old', date_time: '2026-12-01T10:00', status: 'completed' }),
      event({ event_id: 'overdue', date_time: '2027-01-02T10:00' }),
    ]
    const { upcoming, finished } = splitEvents(events, now)
    expect(upcoming.map((e) => e.event_id)).toEqual(['soon', 'later'])
    expect(finished.map((e) => e.event_id)).toEqual(['cancelled', 'overdue', 'old'])
    expect(isOverdue(events[4]!, now)).toBe(true)
  })

  it('expires a clean-up a day after it started, whatever its status', () => {
    // NOW is 09:00 on 4 January 2027.
    const at = (date_time: string, status: 'upcoming' | 'cancelled' | 'completed' = 'upcoming') => event({ date_time, status })
    expect(isExpired(at('2027-01-03T09:00'), now)).toBe(false) // exactly a day ago: not yet
    expect(isExpired(at('2027-01-03T08:59'), now)).toBe(true)
    expect(isExpired(at('2027-01-04T08:00'), now)).toBe(false)
    expect(isExpired(at('2027-03-01T10:00', 'cancelled'), now)).toBe(false) // cancelled but still ahead
    expect(isExpired(at('2026-12-01T10:00', 'completed'), now)).toBe(true)
    expect(isExpired(event({ date_time: 'soon' }), now)).toBe(false) // unreadable: never hidden
  })

  it('splits the Clean-ups page into current (soonest first) and past (latest first)', () => {
    const events = [
      event({ event_id: 'later', date_time: '2027-02-01T10:00' }),
      event({ event_id: 'cancelled', date_time: '2027-01-20T10:00', status: 'cancelled' }),
      event({ event_id: 'yesterday', date_time: '2027-01-03T14:00' }),
      event({ event_id: 'old', date_time: '2026-12-01T10:00', status: 'completed' }),
      event({ event_id: 'older', date_time: '2026-11-01T10:00', status: 'completed' }),
    ]
    const { current, past } = splitForListing(events, now)
    expect(current.map((e) => e.event_id)).toEqual(['yesterday', 'cancelled', 'later'])
    expect(past.map((e) => e.event_id)).toEqual(['old', 'older'])
  })

  it('keeps a clean-up that started earlier today in Upcoming until the day ends', () => {
    const today = event({ date_time: '2027-01-04T08:00' }) // NOW is 09:00 the same day
    expect(splitEvents([today], now).upcoming).toEqual([today])
    expect(isOverdue(today, now)).toBe(false)
  })

  it('groups by this weekend, next weekend and later', () => {
    const upcoming = [
      event({ event_id: 'sat', date_time: '2027-01-09T10:00' }),
      event({ event_id: 'sun', date_time: '2027-01-10T10:00' }),
      event({ event_id: 'next-sat', date_time: '2027-01-16T10:00' }),
      event({ event_id: 'feb', date_time: '2027-02-06T10:00' }),
    ]
    expect(groupByWeekend(upcoming, now).map((g) => [g.label, g.events.length])).toEqual([
      ['This weekend', 2],
      ['Next weekend', 1],
      ['Later', 1],
    ])
  })

  it('calls a group a week when it has a weekday event, keeping date order', () => {
    const upcoming = [event({ event_id: 'wed', date_time: '2027-01-06T18:00' }), event({ date_time: '2027-01-09T10:00' })]
    expect(groupByWeekend(upcoming, now).map((g) => g.label)).toEqual(['This week'])
  })

  it('treats today as part of this weekend on a Saturday', () => {
    const saturday = localNow(new Date('2027-01-09T08:00:00Z'))
    const groups = groupByWeekend([event({ date_time: '2027-01-09T10:00' }), event({ date_time: '2027-01-16T10:00' })], saturday)
    expect(groups.map((g) => g.label)).toEqual(['This weekend', 'Next weekend'])
  })

  it('searches title and place, ignoring case', () => {
    expect(matchesSearch(event(), 'cannon')).toBe(true)
    expect(matchesSearch(event(), 'MAIN GATE')).toBe(true)
    expect(matchesSearch(event(), 'digbeth')).toBe(false)
    expect(matchesSearch(event(), '  ')).toBe(true)
  })
})

describe('validateOrganise', () => {
  const valid = { title: 'Pick', description: 'Gloves', location: 'Park', date: '2027-01-09', time: '10:00', whatsapp: '', place_id: '' }

  it('accepts a complete future event', () => {
    expect(validateOrganise(valid, now)).toEqual({})
  })

  it('reports every missing field', () => {
    expect(Object.keys(validateOrganise({ title: ' ', description: '', location: '', date: '', time: '', whatsapp: '', place_id: '' }, now))).toEqual([
      'title',
      'location',
      'date',
      'time',
    ])
  })

  it('does not need details, but still limits their length', () => {
    expect(validateOrganise({ ...valid, description: '' }, now)).toEqual({})
    expect(validateOrganise({ ...valid, description: '   ' }, now)).toEqual({})
    expect(validateOrganise({ ...valid, description: 'x'.repeat(2001) }, now).description).toMatch(/2000 characters/)
  })

  it('rejects past dates and long titles', () => {
    expect(validateOrganise({ ...valid, date: '2027-01-03', time: '10:00' }, now)).toEqual({
      date: 'Pick a date in the future',
    })
    // Today, but the time has gone: that's the time field's problem.
    expect(validateOrganise({ ...valid, date: '2027-01-04', time: '09:00' }, now)).toEqual({
      time: 'That time has passed. Pick a later time',
    })
    expect(validateOrganise({ ...valid, title: 'x'.repeat(121) }, now).title).toMatch(/120 characters/)
  })

  it('treats the WhatsApp link as optional, but only accepts group invites', () => {
    expect(validateOrganise({ ...valid, whatsapp: '' }, now)).toEqual({})
    expect(validateOrganise({ ...valid, whatsapp: '  ' }, now)).toEqual({})
    expect(validateOrganise({ ...valid, whatsapp: 'https://chat.whatsapp.com/AbCdEfGh12345' }, now)).toEqual({})
    expect(validateOrganise({ ...valid, whatsapp: 'chat.whatsapp.com/AbCdEfGh12345' }, now)).toEqual({})
    for (const bad of ['https://evil.example/AbCdEfGh12345', 'https://chat.whatsapp.com.evil.example/AbCdEfGh12345', 'https://wa.me/447700900123', 'hello']) {
      expect(validateOrganise({ ...valid, whatsapp: bad }, now).whatsapp, bad).toMatch(/WhatsApp group invite link/)
    }
  })
})

describe('cleanWhatsAppUrl', () => {
  it('trims, adds https and refuses anything that is not a group invite', () => {
    expect(cleanWhatsAppUrl('')).toBe('')
    expect(cleanWhatsAppUrl('  chat.whatsapp.com/AbCdEfGh12345?mode=r_t ')).toBe('https://chat.whatsapp.com/AbCdEfGh12345?mode=r_t')
    expect(cleanWhatsAppUrl('http://chat.whatsapp.com/AbCdEfGh12345')).toBe('https://chat.whatsapp.com/AbCdEfGh12345')
    expect(cleanWhatsAppUrl('javascript:alert(1)')).toBeNull()
    expect(cleanWhatsAppUrl('https://chat.whatsapp.com/short')).toBeNull()
  })
})

describe('mapsUrl', () => {
  it('searches for the typed text', () => {
    expect(mapsUrl('Typhoo Wharf steps, Digbeth B9')).toBe(
      'https://www.google.com/maps/search/?api=1&query=Typhoo+Wharf+steps%2C+Digbeth+B9',
    )
  })

  it('points at the exact place when one was picked', () => {
    const url = new URL(mapsUrl('Cannon Hill Park', 'ChIJ-park_1'))
    expect(url.searchParams.get('query')).toBe('Cannon Hill Park')
    expect(url.searchParams.get('query_place_id')).toBe('ChIJ-park_1')
  })

  it('cannot be tricked into another site by what was typed', () => {
    const url = new URL(mapsUrl('https://evil.example/?x=1&query_place_id=zzz'))
    expect(url.origin).toBe('https://www.google.com')
    expect(url.searchParams.get('query_place_id')).toBeNull()
  })
})

describe('londonToUtc', () => {
  it('is the same as UTC in winter and an hour earlier in summer', () => {
    expect(londonToUtc(parseLocal('2027-01-09T10:00')!).toISOString()).toBe('2027-01-09T10:00:00.000Z')
    expect(londonToUtc(parseLocal('2027-07-10T10:00')!).toISOString()).toBe('2027-07-10T09:00:00.000Z')
  })

  it('gets the days the clocks change right', () => {
    // Clocks go forward at 01:00 on 28 March 2027 and back at 02:00 on 31 October 2027.
    expect(londonToUtc(parseLocal('2027-03-28T12:00')!).toISOString()).toBe('2027-03-28T11:00:00.000Z')
    expect(londonToUtc(parseLocal('2027-03-27T12:00')!).toISOString()).toBe('2027-03-27T12:00:00.000Z')
    expect(londonToUtc(parseLocal('2027-10-31T12:00')!).toISOString()).toBe('2027-10-31T12:00:00.000Z')
    expect(londonToUtc(parseLocal('2027-10-30T12:00')!).toISOString()).toBe('2027-10-30T11:00:00.000Z')
  })
})

describe('calendar entries', () => {
  const url = 'https://letscleanbrum.example/events/e1'
  const at = new Date('2027-01-04T09:00:00Z')
  const lines = (ics: string) => ics.split('\r\n')

  it('builds an .ics file with the time in UTC and a two-hour end', () => {
    const ics = buildIcs(event({ event_id: 'e1', date_time: '2027-07-10T10:00' }), url, at)!
    expect(ics.endsWith('\r\n')).toBe(true)
    const l = lines(ics)
    expect(l.slice(0, 3)).toEqual(['BEGIN:VCALENDAR', 'VERSION:2.0', "PRODID:-//Let's Clean Brum//Clean-ups//EN"])
    expect(l).toContain('DTSTART:20270710T090000Z') // 10:00 in Birmingham in summer
    expect(l).toContain('DTEND:20270710T110000Z')
    expect(l).toContain('DTSTAMP:20270104T090000Z')
    expect(l).toContain('UID:e1@letscleanbrum.example')
    expect(l).toContain('SUMMARY:Cannon Hill Park litter pick')
    expect(l).toContain('LOCATION:Cannon Hill Park\\, main gate')
    expect(l).toContain('URL:https://letscleanbrum.example/events/e1')
    expect(l.filter((x) => x.startsWith('END:')).length).toBe(2)
  })

  it('puts the details and the address in the description', () => {
    const ics = buildIcs(event({ description: 'Gloves provided.\nBring a hat; wear boots.' }), url, at)!.replace(/\r\n /g, '')
    expect(ics).toContain('DESCRIPTION:Gloves provided.\\nBring a hat\\; wear boots.\\n\\nMore: https://letscleanbrum.example/events/e1')
  })

  it('has no details line to speak of when there are none', () => {
    const ics = buildIcs(event({ description: '' }), url, at)!
    expect(ics).toContain('DESCRIPTION:More: https://letscleanbrum.example/events/e1')
  })

  it('escapes special characters, and a title cannot add lines or properties', () => {
    const ics = buildIcs(event({ title: 'Tidy, sweep; \\ done\r\nEND:VEVENT\r\nATTENDEE:x' }), url, at)!
    const summary = lines(ics).find((x) => x.startsWith('SUMMARY:'))!
    expect(summary).toBe('SUMMARY:Tidy\\, sweep\\; \\\\ done\\nEND:VEVENT\\nATTENDEE:x')
    expect(lines(ics).filter((x) => x.startsWith('END:VEVENT'))).toHaveLength(1)
    expect(ics).not.toContain('\r\nATTENDEE')
    const control = buildIcs(event({ title: 'a\u0007b\u0000c' }), url, at)!
    expect(control).toContain('SUMMARY:abc')
  })

  it('folds long lines at 75 bytes, never inside a character', () => {
    const ics = buildIcs(event({ description: 'é'.repeat(200) }), url, at)!
    for (const line of lines(ics)) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    // Unfolding gives the original text back.
    const unfolded = ics.replace(/\r\n /g, '')
    expect(unfolded).toContain('é'.repeat(200))
  })

  it('has nothing to give for a time that cannot be read', () => {
    expect(buildIcs(event({ date_time: 'soon' }), url, at)).toBeNull()
    expect(googleCalendarUrl(event({ date_time: 'soon' }), url)).toBeNull()
  })

  it('builds a Google Calendar link with the same times', () => {
    const link = new URL(googleCalendarUrl(event({ date_time: '2027-07-10T10:00' }), url)!)
    expect(link.origin + link.pathname).toBe('https://calendar.google.com/calendar/render')
    expect(link.searchParams.get('action')).toBe('TEMPLATE')
    expect(link.searchParams.get('text')).toBe('Cannon Hill Park litter pick')
    expect(link.searchParams.get('dates')).toBe('20270710T090000Z/20270710T110000Z')
    expect(link.searchParams.get('location')).toBe('Cannon Hill Park, main gate')
    expect(link.searchParams.get('details')).toContain(url)
  })

  it('names the file after the clean-up', () => {
    expect(calendarFileName(event({ title: "Cannon Hill Park: litter pick!" }))).toBe('clean-up-cannon-hill-park-litter-pick.ics')
    expect(calendarFileName(event({ title: '???' }))).toBe('clean-up-event.ics')
    expect(calendarFileName(event({ title: 'x'.repeat(100) })).length).toBeLessThanOrEqual(55)
  })
})
