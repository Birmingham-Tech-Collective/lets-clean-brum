import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/preact'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EventsApi } from '../src/api'
import { ApiError } from '../src/api/EventsApi'
import { sampleEvents } from '../src/api/sampleEvents'
import { event, makeApi, NOW, OLIVIA, renderAt } from './helpers'

describe('home', () => {
  it('shows the hero and the next three upcoming clean-ups', async () => {
    renderAt('/')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('An hour, a bin bag, and your neighbours.')
    const list = await screen.findByRole('list')
    expect(within(list).getAllByRole('link')).toHaveLength(3)
    expect(within(list).getAllByRole('link')[0]).toHaveTextContent('Cannon Hill Park monthly litter pick')
    expect(within(list).getAllByRole('link')[0]).toHaveTextContent('Sat 9 Jan, 10:00')
  })
})

describe('footer', () => {
  it('credits the Birmingham Tech Collective with a link', () => {
    renderAt('/')
    const footer = screen.getByRole('contentinfo')
    expect(footer).toHaveTextContent('Powered by the Birmingham Tech Collective')
    expect(within(footer).getByRole('link', { name: 'Birmingham Tech Collective' })).toHaveAttribute(
      'href',
      'https://github.com/Birmingham-Tech-Collective',
    )
  })
})

describe('events list', () => {
  it('groups what is coming up, keeps a cancelled one visible with its badge, and hides expired ones', async () => {
    renderAt('/events')
    expect(await screen.findByRole('heading', { name: 'This weekend' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Next weekend' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Later' })).toBeInTheDocument()
    const upcoming = screen.getByRole('heading', { name: 'Upcoming' }).parentElement!
    // The cancelled one is still in the future, so people can see it was called off.
    expect(within(upcoming).getByText('Cancelled')).toBeInTheDocument()
    // Upcoming rows carry no badge.
    expect(within(upcoming).queryByText('Upcoming', { selector: '.pill' })).toBeNull()
    // The completed clean-up from two weeks ago has expired, and there is plenty to show instead.
    expect(screen.queryByText('Selly Oak park clear-up')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Past' })).toBeNull()
  })

  describe('past clean-ups', () => {
    const past = (n: number, extra = {}) =>
      event({ event_id: `p${n}`, title: `Old pick ${n}`, date_time: `2026-12-${String(30 - n).padStart(2, '0')}T10:00`, status: 'completed', ...extra })

    it('shows them under "Past", most recent first, when nothing else is on', async () => {
      renderAt('/events', makeApi([past(1), past(2), past(3)]))
      const heading = await screen.findByRole('heading', { name: 'Past' })
      expect(screen.getByText('Nothing coming up right now.')).toBeInTheDocument()
      const titles = within(heading.parentElement!).getAllByRole('link').map((l) => l.textContent)
      expect(titles[0]).toContain('Old pick 1')
      expect(titles[2]).toContain('Old pick 3')
    })

    it('shows only the 10 most recent', async () => {
      renderAt('/events', makeApi(Array.from({ length: 14 }, (_, i) => past(i + 1))))
      const heading = await screen.findByRole('heading', { name: 'Past' })
      expect(within(heading.parentElement!).getAllByRole('link')).toHaveLength(10)
      expect(screen.queryByText('Old pick 14')).toBeNull()
    })

    it('keeps something that started less than a day ago in the main list', async () => {
      // NOW is 09:00 on 4 January 2027: this started 20 hours earlier, so it hasn't expired.
      renderAt('/events', makeApi([event({ event_id: 'recent', title: 'Last night pick', date_time: '2027-01-03T13:00' }), past(1)]))
      expect(await screen.findByText('Last night pick')).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Past' })).toBeNull()
      expect(screen.queryByText('Old pick 1')).toBeNull()
    })

    it('lets a search find an old one, under Past', async () => {
      renderAt('/events', makeApi([...sampleEvents(NOW), past(1, { title: 'Moseley bog tidy' })]))
      await userEvent.type(await screen.findByLabelText('Search by name or place'), 'moseley')
      expect(await screen.findByRole('heading', { name: 'Past' })).toBeInTheDocument()
      expect(screen.getByText('Moseley bog tidy')).toBeInTheDocument()
    })
  })

  it('filters by name or place', async () => {
    renderAt('/events')
    await userEvent.type(await screen.findByLabelText('Search by name or place'), 'digbeth')
    expect(screen.getByText('Digbeth canal towpath clean-up')).toBeInTheDocument()
    expect(screen.queryByText('Cannon Hill Park monthly litter pick')).toBeNull()
  })

  it('offers Clear search and Organise one when a search matches nothing', async () => {
    renderAt('/events')
    const search = await screen.findByLabelText('Search by name or place')
    await userEvent.type(search, 'zzzz')
    expect(screen.getByText(/No upcoming clean-ups match your search/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Organise one' })).toHaveAttribute('href', '/organise')
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
    expect(screen.getByText('Digbeth canal towpath clean-up')).toBeInTheDocument()
  })

  it('has a friendly empty state', async () => {
    renderAt('/events', makeApi([]))
    expect(await screen.findByRole('heading', { name: 'No clean-ups scheduled yet' })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Organise a clean-up' }).length).toBeGreaterThan(1)
  })

  it('shows an error with a retry when loading fails', async () => {
    const api = makeApi()
    const list = vi.spyOn(api, 'list').mockRejectedValueOnce(new ApiError("Couldn't reach the server."))
    renderAt('/events', api)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach the server.")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'This weekend' })).toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(2)
  })
})

describe('event detail', () => {
  it('shows when and where in two plain rows, and a dated document title', async () => {
    renderAt('/events/sample-2')
    expect(await screen.findByRole('heading', { level: 1, name: 'Digbeth canal towpath clean-up' })).toBeInTheDocument()
    expect(screen.getByText('Sunday 10 January 2027 at 11:00')).toBeInTheDocument()
    expect(screen.getByText('When')).toBeInTheDocument()
    expect(screen.getByText('Where')).toBeInTheDocument()
    expect(screen.getByText(/Typhoo Wharf steps, Digbeth B9/)).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: '← All clean-ups' })).toHaveLength(1)
    // A plain upcoming clean-up doesn't need a status badge.
    expect(screen.queryByText('Upcoming')).toBeNull()
    await waitFor(() => expect(document.title).toBe('Digbeth canal towpath clean-up · Sun 10 Jan'))
  })

  it('has a not-found state', async () => {
    renderAt('/events/nope')
    expect(await screen.findByRole('heading', { name: 'Clean-up not found' })).toBeInTheDocument()
  })
})

describe('adding to a calendar', () => {
  afterEach(() => vi.restoreAllMocks())

  it('offers a calendar file and a Google Calendar link on an upcoming clean-up', async () => {
    renderAt('/events/sample-2')
    await screen.findByRole('heading', { level: 1, name: 'Digbeth canal towpath clean-up' })
    expect(screen.getByRole('button', { name: 'Add to calendar' })).toBeInTheDocument()
    const google = screen.getByRole('link', { name: /Google Calendar/ })
    expect(google).toHaveAttribute('target', '_blank')
    const url = new URL(google.getAttribute('href')!)
    expect(url.hostname).toBe('calendar.google.com')
    expect(url.searchParams.get('text')).toBe('Digbeth canal towpath clean-up')
  })

  it('downloads an .ics file named after the clean-up when pressed', async () => {
    const clicked: { download: string; href: string }[] = []
    URL.createObjectURL = vi.fn(() => 'blob:calendar')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ download: this.download, href: this.href })
    })
    renderAt('/events/sample-2')
    await userEvent.click(await screen.findByRole('button', { name: 'Add to calendar' }))
    expect(clicked).toHaveLength(1)
    expect(clicked[0]!.download).toBe('clean-up-digbeth-canal-towpath-clean-up.ics')
    expect(clicked[0]!.href).toMatch(/^blob:/)
    const blob = vi.mocked(URL.createObjectURL).mock.calls.at(-1)![0] as Blob
    expect(blob.type).toBe('text/calendar;charset=utf-8')
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(blob)
    })
    expect(text).toContain('BEGIN:VCALENDAR')
    expect(text).toContain('SUMMARY:Digbeth canal towpath clean-up')
    expect(text).toContain(`URL:${window.location.origin}/events/sample-2`)
  })

  it('is not offered for a cancelled or finished clean-up', async () => {
    renderAt('/events/e1', makeApi([event({ status: 'cancelled' })]))
    await screen.findByRole('heading', { level: 1, name: 'Cannon Hill Park litter pick' })
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBeNull()
    cleanup()
    renderAt('/events/e1', makeApi([event({ status: 'completed' })]))
    await screen.findByRole('heading', { level: 1, name: 'Cannon Hill Park litter pick' })
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBeNull()
  })
})

describe('sharing from the event page', () => {
  const setShare = (share: unknown) => Object.defineProperty(navigator, 'share', { value: share, configurable: true })
  const setClipboard = (writeText: unknown) => Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  afterEach(() => {
    delete (navigator as { share?: unknown }).share
    vi.restoreAllMocks()
  })

  it('is a single icon button at the top, not a box with the link in it', async () => {
    renderAt('/events/sample-2')
    expect(await screen.findByRole('button', { name: 'Share this clean-up' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Link to share')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull()
  })

  it('opens the share sheet where there is one', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    setShare(share)
    renderAt('/events/sample-2')
    await userEvent.click(await screen.findByRole('button', { name: 'Share this clean-up' }))
    expect(share).toHaveBeenCalledWith({ title: 'Digbeth canal towpath clean-up', url: `${window.location.origin}/events/sample-2` })
  })

  it('copies the link and says so where there is no share sheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    setClipboard(writeText)
    renderAt('/events/sample-2')
    await userEvent.click(await screen.findByRole('button', { name: 'Share this clean-up' }))
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/events/sample-2`)
    expect(await screen.findByText('Link copied')).toBeInTheDocument()
  })

  it('copies instead if the share sheet fails, but not when it was just closed', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    setClipboard(writeText)
    setShare(vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError')))
    renderAt('/events/sample-2')
    await userEvent.click(await screen.findByRole('button', { name: 'Share this clean-up' }))
    expect(writeText).not.toHaveBeenCalled()

    setShare(vi.fn().mockRejectedValue(new Error('not allowed')))
    await userEvent.click(screen.getByRole('button', { name: 'Share this clean-up' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
  })

  it('shows the link itself if copying fails, so it can still be copied by hand', async () => {
    setClipboard(vi.fn().mockRejectedValue(new Error('denied')))
    renderAt('/events/sample-2')
    await userEvent.click(await screen.findByRole('button', { name: 'Share this clean-up' }))
    expect(await screen.findByText(new RegExp(`Couldn't copy. The link is ${window.location.origin}/events/sample-2`))).toBeInTheDocument()
  })

  it('clears "Link copied" after a few seconds so the next copy is announced', async () => {
    setClipboard(vi.fn().mockResolvedValue(undefined))
    renderAt('/events/sample-2')
    const button = await screen.findByRole('button', { name: 'Share this clean-up' })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      fireEvent.click(button)
      expect(await screen.findByText('Link copied')).toBeInTheDocument()
      await vi.advanceTimersByTimeAsync(4100)
      expect(screen.queryByText('Link copied')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('is not shown for a clean-up that has finished', async () => {
    renderAt('/events/e1', makeApi([event({ status: 'completed' })]))
    await screen.findByRole('heading', { level: 1, name: 'Cannon Hill Park litter pick' })
    expect(screen.queryByRole('button', { name: 'Share this clean-up' })).toBeNull()
  })

  it('also has a labelled Share button on the page after posting', async () => {
    renderAt('/organise', makeApi([], OLIVIA))
    fireEvent.input(screen.getByLabelText('Name of your clean-up'), { target: { value: 'Canal pick' } })
    fireEvent.input(screen.getByLabelText('Meeting point'), { target: { value: 'Typhoo Wharf steps' } })
    fireEvent.input(screen.getByLabelText('Date'), { target: { value: '2027-01-16' } })
    fireEvent.input(screen.getByLabelText('Start time'), { target: { value: '10:00' } })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    expect(await screen.findByRole('button', { name: 'Share this clean-up' })).toHaveTextContent('Share this clean-up')
    expect(screen.queryByLabelText('Link to share')).toBeNull()
  })
})

describe('organise', () => {
  async function fill(values: Partial<Record<string, string>> = {}) {
    const defaults = {
      title: 'Canal pick',
      description: 'About an hour. Gloves provided.',
      location: 'Typhoo Wharf steps',
      date: '2027-01-16',
      time: '10:00',
    }
    const v = { ...defaults, ...values } as typeof defaults & { whatsapp?: string }
    const set = (label: string, value: string) => fireEvent.input(screen.getByLabelText(label), { target: { value } })
    set('Name of your clean-up', v.title)
    set('Details & what to bring (optional)', v.description)
    set('Meeting point', v.location)
    set('Date', v.date)
    set('Start time', v.time)
    if (v.whatsapp !== undefined) set('WhatsApp group link (optional)', v.whatsapp)
  }

  it('shows an error summary, focuses it and keeps what was typed', async () => {
    renderAt('/organise', makeApi([], OLIVIA))
    await fill({ title: '', date: '2027-01-01' })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))

    const summary = screen.getByRole('heading', { name: 'There are 2 things to fix' }).parentElement!
    expect(summary).toHaveFocus()
    const title = screen.getByLabelText('Name of your clean-up')
    expect(title).toHaveAttribute('aria-invalid', 'true')
    expect(title.getAttribute('aria-describedby')).toContain('title-error')
    expect(screen.getByLabelText('Meeting point')).toHaveValue('Typhoo Wharf steps')
  })

  it('echoes the date in words', async () => {
    renderAt('/organise', makeApi([], OLIVIA))
    await fill()
    expect(screen.getByText('Saturday 16 January 2027 at 10:00')).toBeInTheDocument()
  })

  it('shows a format example and says the weekday of the chosen date', async () => {
    renderAt('/organise', makeApi([], OLIVIA))
    expect(screen.getByText('For example, 19/12/2026')).toBeInTheDocument()
    expect(screen.getByLabelText('Date')).toHaveAccessibleDescription(/For example, 19\/12\/2026/)
    fireEvent.input(screen.getByLabelText('Date'), { target: { value: '2026-12-19' } })
    expect(screen.getByText('Saturday 19 December 2026')).toBeInTheDocument()
    expect(screen.getByLabelText('Date')).toHaveAccessibleDescription(/Saturday 19 December 2026/)
    fireEvent.input(screen.getByLabelText('Date'), { target: { value: '' } })
    expect(screen.queryByText(/Saturday 19 December/)).toBeNull()
  })

  it('does not announce a weekday for a partly typed year', async () => {
    renderAt('/organise', makeApi([], OLIVIA))
    fireEvent.input(screen.getByLabelText('Date'), { target: { value: '0020-12-19' } })
    expect(document.getElementById('date-day')?.textContent).toBe('')
    fireEvent.input(screen.getByLabelText('Date'), { target: { value: '1902-12-19' } })
    expect(screen.getByText('Friday 19 December 1902')).toBeInTheDocument()
    expect(document.getElementById('date-day')).not.toHaveAttribute('aria-live')
  })

  it('posts once, shows the confirmation and can start another', async () => {
    const api = makeApi([], OLIVIA)
    const create = vi.spyOn(api, 'create')
    renderAt('/organise', api)
    await fill()
    const button = screen.getByRole('button', { name: 'Post clean-up' })
    fireEvent.submit(button.closest('form')!)
    fireEvent.submit(button.closest('form')!)

    const live = await screen.findByRole('heading', { name: 'Your clean-up is live' })
    await waitFor(() => expect(live).toHaveFocus()) // Preact runs effects after paint
    expect(create).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Share this clean-up' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View your clean-up' })).toHaveAttribute('href', '/events/new-1')
    expect(screen.queryByText(/Reference:/)).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Post another clean-up' }))
    expect(screen.getByLabelText('Name of your clean-up')).toHaveValue('')
    expect(screen.getByLabelText('Date')).toHaveValue('')
  })

  it('has an optional WhatsApp link, which is sent with the clean-up and shown on its page', async () => {
    const api = makeApi([], OLIVIA)
    const create = vi.spyOn(api, 'create')
    renderAt('/organise', api)
    expect(screen.getByText('All fields are required except the details and the WhatsApp link.')).toBeInTheDocument()
    await fill({ whatsapp: ' chat.whatsapp.com/AbCdEfGh12345 ' })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await userEvent.click(await screen.findByRole('link', { name: 'View your clean-up' }))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ whatsapp_url: 'https://chat.whatsapp.com/AbCdEfGh12345' }))
    const join = await screen.findByRole('link', { name: /Join the WhatsApp group/ })
    expect(join).toHaveAttribute('href', 'https://chat.whatsapp.com/AbCdEfGh12345')
    expect(join).toHaveAttribute('target', '_blank')
    expect(join.getAttribute('rel')).toContain('noopener')
  })

  it('posts without a WhatsApp link, and the page then has no WhatsApp section', async () => {
    const api = makeApi([], OLIVIA)
    const create = vi.spyOn(api, 'create')
    renderAt('/organise', api)
    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await userEvent.click(await screen.findByRole('link', { name: 'View your clean-up' }))
    expect(create.mock.calls[0]![0]).not.toHaveProperty('whatsapp_url')
    await screen.findByRole('heading', { level: 1, name: 'Canal pick' })
    expect(screen.queryByText('WhatsApp group')).toBeNull()
  })

  it('refuses a link that is not a WhatsApp group invite, next to the field', async () => {
    const api = makeApi([], OLIVIA)
    const create = vi.spyOn(api, 'create')
    renderAt('/organise', api)
    await fill({ whatsapp: 'https://evil.example/AbCdEfGh12345' })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    const field = screen.getByLabelText('WhatsApp group link (optional)')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getAllByText(/WhatsApp group invite link/).length).toBeGreaterThan(0)
    expect(create).not.toHaveBeenCalled()
    window.sessionStorage.clear() // the form is kept as a draft: don't leak it into the next test
  })

  it('posts without details, and the page then has no details section', async () => {
    const api = makeApi([], OLIVIA)
    renderAt('/organise', api)
    await fill({ description: '' })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await userEvent.click(await screen.findByRole('link', { name: 'View your clean-up' }))
    await screen.findByRole('heading', { level: 1, name: 'Canal pick' })
    expect(screen.queryByRole('heading', { name: /Details/ })).toBeNull()
    expect((await api.get('new-1'))?.description).toBe('')
  })

  describe('the meeting point search', () => {
    const type = async (text: string) => {
      const box = screen.getByRole('combobox', { name: 'Meeting point' })
      await userEvent.clear(box)
      await userEvent.type(box, text)
      return box
    }

    it('suggests places while typing, and picking one fills in the box', async () => {
      renderAt('/organise', makeApi([], OLIVIA))
      const box = await type('cannon')
      const option = await screen.findByRole('option', { name: /Cannon Hill Park/ })
      expect(box).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByText('Powered by Google')).toBeInTheDocument()
      await userEvent.click(option)
      expect(box).toHaveValue('Cannon Hill Park, Edgbaston Rd, Birmingham, UK')
      expect(box).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('option')).toBeNull()
    })

    it('works from the keyboard: arrows, Enter to pick (without posting), Escape to close', async () => {
      const api = makeApi([], OLIVIA)
      const create = vi.spyOn(api, 'create')
      renderAt('/organise', api)
      const box = await type('digbeth')
      await screen.findAllByRole('option')
      await userEvent.keyboard('{ArrowDown}')
      expect(box.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0]!.id)
      await userEvent.keyboard('{ArrowDown}{ArrowUp}{Enter}')
      expect(box).toHaveValue('Digbeth High Street, Digbeth, Birmingham, UK')
      expect(create).not.toHaveBeenCalled() // Enter picked the place, it didn't submit the form

      await type('sutton')
      await screen.findByRole('option', { name: /Sutton Park/ })
      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('option')).toBeNull()
    })

    it('searches only from three characters', async () => {
      const api = makeApi([], OLIVIA)
      const search = vi.spyOn(api, 'searchPlaces')
      renderAt('/organise', api)
      await type('ca')
      await new Promise((r) => setTimeout(r, 400))
      expect(search).not.toHaveBeenCalled()
    })

    it('sends the picked place with the clean-up, and a typed one without', async () => {
      const api = makeApi([], OLIVIA)
      const create = vi.spyOn(api, 'create')
      renderAt('/organise', api)
      await fill({ location: '' })
      await type('cannon')
      await userEvent.click(await screen.findByRole('option', { name: /Cannon Hill Park/ }))
      await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
      await screen.findByRole('heading', { name: 'Your clean-up is live' })
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ location: 'Cannon Hill Park, Edgbaston Rd, Birmingham, UK', place_id: 'mock-place-cannon-hill-park' }),
      )
      cleanup()
      window.sessionStorage.clear()

      const typed = makeApi([], OLIVIA)
      const createTyped = vi.spyOn(typed, 'create')
      renderAt('/organise', typed)
      await fill()
      await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
      await screen.findByRole('heading', { name: 'Your clean-up is live' })
      expect(createTyped.mock.calls[0]![0]).not.toHaveProperty('place_id')
    })

    it('forgets the place when the text is typed over, so the link can not point somewhere else', async () => {
      const api = makeApi([], OLIVIA)
      const create = vi.spyOn(api, 'create')
      renderAt('/organise', api)
      await fill({ location: '' })
      await type('cannon')
      await userEvent.click(await screen.findByRole('option', { name: /Cannon Hill Park/ }))
      await userEvent.type(screen.getByRole('combobox', { name: 'Meeting point' }), ' car park')
      await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
      await screen.findByRole('heading', { name: 'Your clean-up is live' })
      expect(create.mock.calls[0]![0]).not.toHaveProperty('place_id')
    })

    it('is still a plain text box when place search is not set up, and stops asking', async () => {
      const api = makeApi([], OLIVIA)
      const search = vi.spyOn(api, 'searchPlaces').mockRejectedValue(new ApiError("Place search isn't available right now", 503))
      renderAt('/organise', api)
      await type('typhoo')
      await waitFor(() => expect(search).toHaveBeenCalledTimes(1))
      expect(screen.queryByRole('option')).toBeNull()
      await userEvent.type(screen.getByRole('combobox', { name: 'Meeting point' }), ' wharf')
      await new Promise((r) => setTimeout(r, 400))
      expect(search).toHaveBeenCalledTimes(1) // not asked again
      expect(screen.getByRole('combobox', { name: 'Meeting point' })).toHaveValue('typhoo wharf')
    })
  })

  it('links the meeting point to Google Maps, exactly when it was picked from the search', async () => {
    const api = makeApi([], OLIVIA)
    renderAt('/organise', api)
    await fill({ location: '' })
    const box = screen.getByRole('combobox', { name: 'Meeting point' })
    await userEvent.type(box, 'cannon')
    await userEvent.click(await screen.findByRole('option', { name: /Cannon Hill Park/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await userEvent.click(await screen.findByRole('link', { name: 'View your clean-up' }))
    const link = await screen.findByRole('link', { name: /Open in Google Maps/ })
    const url = new URL(link.getAttribute('href')!)
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/search/')
    expect(url.searchParams.get('query_place_id')).toBe('mock-place-cannon-hill-park')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('opens the posted clean-up from the confirmation and lists it', async () => {
    renderAt('/organise', makeApi([], OLIVIA))
    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await userEvent.click(await screen.findByRole('link', { name: 'View your clean-up' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Canal pick' })).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('link', { name: '← All clean-ups' })[0]!)
    expect(await screen.findByRole('link', { name: /Canal pick/ })).toBeInTheDocument()
  })

  it('shows "Posting…" and disables the button while waiting', async () => {
    let resolve!: (value: Awaited<ReturnType<EventsApi['create']>>) => void
    const api = makeApi([], OLIVIA)
    vi.spyOn(api, 'create').mockImplementation(() => new Promise((r) => (resolve = r)))
    renderAt('/organise', api)
    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    expect(screen.getByRole('button', { name: 'Posting…' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'Posting…' })).toHaveFocus()
    resolve(event({ event_id: 'x' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your clean-up is live' })).toBeInTheDocument())
  })

  it('shows server-side validation errors against the right field', async () => {
    const api = makeApi([], OLIVIA)
    const { ValidationError } = await import('../src/api/EventsApi')
    vi.spyOn(api, 'create').mockRejectedValue(new ValidationError({ location: 'Must be 200 characters or fewer' }))
    renderAt('/organise', api)
    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    expect(await screen.findByRole('heading', { name: "There's 1 thing to fix" })).toBeInTheDocument()
    expect(screen.getByLabelText('Meeting point')).toHaveAttribute('aria-invalid', 'true')
  })

  it('shows a server error that is not about one field at the top of the form', async () => {
    const api = makeApi([], OLIVIA)
    const { ValidationError } = await import('../src/api/EventsApi')
    vi.spyOn(api, 'create').mockRejectedValue(new ValidationError({ body: 'Field required' }))
    renderAt('/organise', api)
    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Field required')
  })
})

describe('navigation', () => {
  it('has a not-found page for unknown paths', () => {
    renderAt('/nowhere')
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })

  it('moves focus to the main content after following a link', async () => {
    renderAt('/')
    await userEvent.click(screen.getByRole('link', { name: 'See all clean-ups' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Clean-ups' })).toBeInTheDocument()
    expect(document.getElementById('main')).toHaveFocus()
  })

  it('shows a message instead of a blank page when a page breaks', async () => {
    const api = makeApi()
    vi.spyOn(api, 'list').mockResolvedValue(undefined as never)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderAt('/events', api)
    expect(await screen.findByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument()
  })
})

describe('malformed addresses', () => {
  it.each(['/events/abc%', '/events/%E0%A4%A'])('shows the not-found page for %s, inside the layout', async (path) => {
    renderAt(path)
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: "Let's Clean Brum" })).toBeInTheDocument()
    await waitFor(() => expect(document.title).toContain('Page not found'))
  })
})

describe('loading, error and empty states', () => {
  const never = () => new Promise<never>(() => {})
  const down = () => new ApiError("Couldn't reach the server.")

  it('home: loading, error with a working retry, and no clean-ups at all', async () => {
    const loading = makeApi()
    vi.spyOn(loading, 'list').mockImplementation(never)
    renderAt('/', loading)
    await waitFor(() =>
      expect(screen.getAllByRole('status').map((s) => s.textContent)).toContain('Loading clean-ups…'),
    )
    cleanup()

    const api = makeApi()
    const list = vi.spyOn(api, 'list').mockRejectedValueOnce(down())
    renderAt('/', api)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach the server.")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('list')).toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(2)
    cleanup()

    renderAt('/', makeApi([]))
    expect(await screen.findByText(/No clean-ups scheduled yet/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Organise the first one' })).toHaveAttribute('href', '/organise')
  })

  it('events list: shows a loading message', async () => {
    const api = makeApi()
    vi.spyOn(api, 'list').mockImplementation(never)
    renderAt('/events', api)
    expect(await screen.findByRole('status')).toHaveTextContent('Loading clean-ups…')
  })

  it('event page: loading, then an error with a working retry', async () => {
    const loading = makeApi()
    vi.spyOn(loading, 'get').mockImplementation(never)
    renderAt('/events/sample-1', loading)
    expect(await screen.findByRole('status')).toHaveTextContent('Loading clean-up…')
    cleanup()

    const api = makeApi()
    const get = vi.spyOn(api, 'get').mockRejectedValueOnce(down())
    renderAt('/events/sample-1', api)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach the server.")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Cannon Hill Park monthly litter pick' })).toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('organise: a failed post keeps the form and posting again works', async () => {
    const api = makeApi([], OLIVIA)
    vi.spyOn(api, 'create').mockRejectedValueOnce(down())
    renderAt('/organise', api)
    fireEvent.input(screen.getByLabelText('Name of your clean-up'), { target: { value: 'Canal pick' } })
    fireEvent.input(screen.getByLabelText('Details & what to bring (optional)'), { target: { value: 'Gloves' } })
    fireEvent.input(screen.getByLabelText('Meeting point'), { target: { value: 'Wharf' } })
    fireEvent.input(screen.getByLabelText('Date'), { target: { value: '2027-01-16' } })
    fireEvent.input(screen.getByLabelText('Start time'), { target: { value: '10:00' } })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach the server.")
    expect(screen.getByLabelText('Name of your clean-up')).toHaveValue('Canal pick')
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    expect(await screen.findByRole('heading', { name: 'Your clean-up is live' })).toBeInTheDocument()
  })
})
