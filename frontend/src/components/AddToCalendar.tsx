import { buildIcs, calendarFileName, googleCalendarUrl } from '../domain/calendar'
import type { CleanUpEvent } from '../domain/event'

/**
 * Two ways to put a clean-up in a calendar: a .ics file (the button builds it and downloads it, so
 * it opens in whatever calendar the phone or computer uses) and a link into Google Calendar.
 */
export function AddToCalendar({ event, url }: { event: CleanUpEvent; url: string }) {
  const google = googleCalendarUrl(event, url)
  if (google === null) return null

  function download() {
    const ics = buildIcs(event, url)
    if (ics === null) return
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
    const address = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = address
    link.download = calendarFileName(event)
    document.body.appendChild(link)
    link.click()
    link.remove()
    // After the download has started.
    setTimeout(() => URL.revokeObjectURL(address), 10_000)
  }

  return (
    <span class="facts__actions">
      <button type="button" class="link-button" onClick={download}>
        Add to calendar
      </button>
      <a class="facts__link" href={google} target="_blank" rel="noopener noreferrer">
        Google Calendar<span class="visually-hidden"> (opens in a new tab)</span>
      </a>
    </span>
  )
}
