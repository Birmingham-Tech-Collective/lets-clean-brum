import { cleanup, screen, waitFor, within } from '@testing-library/preact'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sampleReports } from '../src/api/sampleEvents'
import { ApiError, ValidationError } from '../src/api/EventsApi'
import { event, fakeResizer, MO, NOW, OLIVIA, PHOTOS, picture, renderAs, report, SAM, STRANGER } from './helpers'

let created = 0
beforeEach(() => {
  created = 0
  window.sessionStorage.clear()
  URL.createObjectURL = vi.fn(() => `blob:preview-${++created}`)
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

const cleaned = (overrides = {}) =>
  report({
    status: 'cleaned',
    resolved_at: '2027-01-03T10:00:00+00:00',
    resolution_note: 'Two of us, about an hour.',
    photos: [PHOTOS[0]!],
    after_photos: [PHOTOS[1]!],
    ...overrides,
  })

/** The file input the "Mark as cleaned" button opens (it is on the page, not shown). */
const pagePicker = () => document.querySelector<HTMLInputElement>('input[type="file"]')!

async function openSheet() {
  await userEvent.click(await screen.findByRole('button', { name: 'Mark as cleaned' }))
  return screen.findByRole('dialog', { name: "Show us it's clean" })
}

describe('marking a report cleaned', () => {
  it('is offered to the reporter and to moderators, not to anyone else', async () => {
    renderAs(SAM, '/reports/r1', { reports: [report()] })
    expect(await screen.findByRole('button', { name: 'Mark as cleaned' })).toBeInTheDocument()
    cleanup()
    renderAs(MO, '/reports/r1', { reports: [report()] })
    expect(await screen.findByRole('button', { name: 'Mark as cleaned' })).toBeInTheDocument()
    cleanup()
    renderAs(STRANGER, '/reports/r1', { reports: [report()] })
    await screen.findByRole('heading', { level: 1, name: 'Rubbish by the canal bridge' })
    expect(screen.queryByRole('button', { name: 'Mark as cleaned' })).toBeNull()
    cleanup()
    renderAs(null, '/reports/r1', { reports: [report()] })
    await screen.findByRole('heading', { level: 1, name: 'Rubbish by the canal bridge' })
    expect(screen.queryByRole('button', { name: 'Mark as cleaned' })).toBeNull()
  })

  it('is not offered on a report that is already cleaned', async () => {
    renderAs(SAM, '/reports/r1', { reports: [cleaned()] })
    await screen.findByRole('heading', { level: 1, name: 'Rubbish by the canal bridge' })
    expect(screen.queryByRole('button', { name: 'Mark as cleaned' })).toBeNull()
  })

  it('opens the photo picker the moment the button is pressed, then a sheet', async () => {
    renderAs(SAM, '/reports/r1', { reports: [report()], resizer: fakeResizer })
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    const dialog = await openSheet()
    // The picker opened straight from the press (a browser only allows that from a tap or click).
    expect(click).toHaveBeenCalled()
    expect(click.mock.contexts.some((el) => (el as HTMLInputElement).type === 'file')).toBe(true)
    expect(within(dialog).getByRole('button', { name: 'Take or choose a photo' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText(/Anything to add/)).toBeInTheDocument()
  })

  it('uploads the chosen photo and marks it cleaned, showing before and after', async () => {
    // The mock keeps a just-uploaded picture as a data: address, which the page only shows in mock mode.
    vi.stubEnv('VITE_API_MODE', 'mock')
    const { api } = renderAs(SAM, '/reports/r1', { reports: [report({ photos: [PHOTOS[0]!] })], resizer: fakeResizer })
    const dialog = await openSheet()
    await userEvent.upload(pagePicker(), picture('after.jpg'))
    await waitFor(() => expect(within(dialog).getByText('Ready')).toBeInTheDocument())
    expect(within(dialog).getByAltText('Photo 1 of the spot now')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText(/Anything to add/), '  Two of us, an hour ')
    const resolve = vi.spyOn(api, 'resolveReport')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as cleaned' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(resolve).toHaveBeenCalledWith('r1', { photo_ids: [expect.any(String)], note: 'Two of us, an hour' })
    expect(await screen.findByText('Cleaned')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Before' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'After' })).toBeInTheDocument()
    expect(screen.getByText('Two of us, an hour')).toBeInTheDocument()
    expect(screen.getByText(/It is now on the Our work page/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /See more of our work/ })).toHaveAttribute('href', '/our-work')
    expect(screen.queryByRole('button', { name: 'Mark as cleaned' })).toBeNull()
    const saved = await api.getReport('r1')
    expect(saved).toMatchObject({ status: 'cleaned', resolution_note: 'Two of us, an hour' })
    expect(saved!.after_photos).toHaveLength(1)
  })

  it('needs a photo, and says so without sending anything', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [report()], resizer: fakeResizer })
    const resolve = vi.spyOn(api, 'resolveReport')
    const dialog = await openSheet()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as cleaned' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Add a photo of the spot as it is now.')
    expect(resolve).not.toHaveBeenCalled()
  })

  it('will not go ahead while a photo has failed to upload', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [report()], resizer: fakeResizer })
    vi.spyOn(api, 'uploadPhoto').mockRejectedValue(new ApiError('Server trouble', 500))
    const resolve = vi.spyOn(api, 'resolveReport')
    const dialog = await openSheet()
    await userEvent.upload(pagePicker(), picture())
    await within(dialog).findByText(/Upload failed/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as cleaned' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('A photo has not uploaded')
    expect(resolve).not.toHaveBeenCalled()
  })

  it('can be cancelled, and nothing is sent', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [report()], resizer: fakeResizer })
    const resolve = vi.spyOn(api, 'resolveReport')
    const dialog = await openSheet()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await openSheet()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(resolve).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Mark as cleaned' })).toBeInTheDocument()
  })

  it('shows a problem from the server in the sheet and keeps what was added', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [report()], resizer: fakeResizer })
    vi.spyOn(api, 'resolveReport').mockRejectedValue(new ApiError("Couldn't reach the server."))
    const dialog = await openSheet()
    await userEvent.upload(pagePicker(), picture())
    await waitFor(() => expect(within(dialog).getByText('Ready')).toBeInTheDocument())
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as cleaned' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't reach the server.")
    expect(within(dialog).getByText('Ready')).toBeInTheDocument()
  })

  it('shows the note problem against the note', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [report()], resizer: fakeResizer })
    vi.spyOn(api, 'resolveReport').mockRejectedValue(new ValidationError({ note: 'Must be 500 characters or fewer' }))
    const dialog = await openSheet()
    await userEvent.upload(pagePicker(), picture())
    await waitFor(() => expect(within(dialog).getByText('Ready')).toBeInTheDocument())
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as cleaned' }))
    expect(await within(dialog).findByText('Must be 500 characters or fewer')).toBeInTheDocument()
  })

  it('asks the reporter to sign in again if their session ran out', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [report()], resizer: fakeResizer })
    vi.spyOn(api, 'resolveReport').mockRejectedValue(new ApiError('Sign in to do this', 401))
    const dialog = await openSheet()
    await userEvent.upload(pagePicker(), picture())
    await waitFor(() => expect(within(dialog).getByText('Ready')).toBeInTheDocument())
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as cleaned' }))
    const alert = await within(dialog).findByRole('alert')
    expect(within(alert).getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/signin?next=%2Freports%2Fr1')
  })
})

describe('taking "cleaned" back', () => {
  it('lets the reporter mark it as not cleaned, after asking, and removes the after photos', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [cleaned()] })
    expect(await screen.findByRole('heading', { name: 'After' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Mark as not cleaned' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark as not cleaned' }))
    expect(await screen.findByText(/back to needing a clean-up/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'After' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Mark as cleaned' })).toBeInTheDocument()
    expect(await api.getReport('r1')).toMatchObject({ status: 'open', after_photos: [], resolved_at: null, resolution_note: null })
  })

  it('keeps it cleaned if they change their mind', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [cleaned()] })
    const undo = vi.spyOn(api, 'unresolveReport')
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as not cleaned' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Keep it' }))
    expect(undo).not.toHaveBeenCalled()
    expect(screen.getByText('Cleaned')).toBeInTheDocument()
  })

  it('is not offered to other people', async () => {
    renderAs(STRANGER, '/reports/r1', { reports: [cleaned()] })
    await screen.findByRole('heading', { name: 'After' })
    expect(screen.queryByRole('button', { name: 'Mark as not cleaned' })).toBeNull()
  })

  it('lets a moderator delete one after photo for a takedown', async () => {
    const { api } = renderAs(MO, '/reports/r1', { reports: [cleaned()] })
    await userEvent.click(await screen.findByRole('button', { name: /Delete photo 1 of Rubbish by the canal bridge, after it was cleaned/ }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, delete the photo' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'After' })).toBeNull())
    expect((await api.getReport('r1'))!.after_photos).toHaveLength(0)
    expect((await api.getReport('r1'))!.photos).toHaveLength(1) // the before photo stays
  })
})

describe('the Our work page', () => {
  const sample = [
    cleaned({ report_id: 'c1', title: 'Fly-tipping at the bridge', location: 'Canal bridge', resolved_at: '2027-01-02T10:00:00+00:00' }),
    cleaned({ report_id: 'c2', title: 'Bins at the park gate', location: 'Park gate', resolved_at: '2027-01-03T10:00:00+00:00' }),
    cleaned({ report_id: 'c3', title: 'Hidden one', hidden: true }),
    report({ report_id: 'o1', title: 'Still dirty', status: 'open' }),
    // A moderator set this one to cleaned by hand: no after photo, no time.
    report({ report_id: 'c4', title: 'Cleaned the old way', status: 'cleaned', photos: [PHOTOS[0]!], created_at: '2026-12-01T10:00:00+00:00' }),
  ]

  it('counts the spots cleaned and the clean-ups held, leaving out hidden and open reports', async () => {
    renderAs(null, '/our-work', {
      reports: sample,
      seed: [event({ event_id: 'e1', status: 'completed' }), event({ event_id: 'e2', status: 'completed' }), event({ event_id: 'e3', status: 'upcoming' })],
    })
    expect(await screen.findByRole('heading', { level: 1, name: 'Our work' })).toBeInTheDocument()
    expect(screen.getByText('spots cleaned').previousElementSibling).toHaveTextContent('3')
    expect(screen.getByText('clean-ups held').previousElementSibling).toHaveTextContent('2')
    expect(screen.queryByText('Hidden one')).toBeNull()
    expect(screen.queryByText('Still dirty')).toBeNull()
  })

  it('lists the newest cleaned first, with before and after photos side by side', async () => {
    renderAs(null, '/our-work', { reports: sample, seed: [] })
    await screen.findByText('Bins at the park gate')
    const titles = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(titles).toEqual(['Bins at the park gate', 'Fly-tipping at the bridge', 'Cleaned the old way'])
    const first = screen.getByText('Bins at the park gate').closest('li')!
    expect(within(first).getByText('Before')).toBeInTheDocument()
    expect(within(first).getByText('After')).toBeInTheDocument()
    expect(within(first).getByAltText('Photo 1 of Bins at the park gate, after it was cleaned')).toBeInTheDocument()
    expect(within(first).getByRole('link', { name: 'Bins at the park gate' })).toHaveAttribute('href', '/reports/c2')
    // One that was set to cleaned by hand shows just its before photo.
    const old = screen.getByText('Cleaned the old way').closest('li')!
    expect(within(old).getByText('Before')).toBeInTheDocument()
    expect(within(old).queryByText('After')).toBeNull()
  })

  it('says so when nothing has been cleaned yet', async () => {
    renderAs(null, '/our-work', { reports: [report()], seed: [] })
    expect(await screen.findByRole('heading', { name: 'Nothing here yet' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'See what needs doing' })).toHaveAttribute('href', '/reports')
  })

  it('shows twelve at first and more on request', async () => {
    const many = Array.from({ length: 14 }, (_, i) => cleaned({ report_id: `m${i}`, title: `Spot ${i}`, resolved_at: `2027-01-02T10:${String(i).padStart(2, '0')}:00+00:00` }))
    renderAs(null, '/our-work', { reports: many, seed: [] })
    await screen.findByText('Spot 13')
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(12)
    await userEvent.click(screen.getByRole('button', { name: 'Show earlier work' }))
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(14)
    expect(screen.queryByRole('button', { name: 'Show earlier work' })).toBeNull()
  })

  it('is in the menu, and shows the demo cleaned report with its photos', async () => {
    renderAs(OLIVIA, '/our-work', { reports: sampleReports(NOW) })
    expect(await screen.findByText('Overflowing bins at the Cannon Hill Park gate')).toBeInTheDocument()
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Our work' })).toHaveAttribute('aria-current', 'page')
  })
})
