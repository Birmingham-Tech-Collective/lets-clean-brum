import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/preact'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api/EventsApi'
import { ImageError } from '../src/images/resizeImage'
import { event, fakeResizer, MO, OLIVIA, PHOTOS, picture, renderAs, renderAt, report, SAM, STRANGER, makeBackend } from './helpers'

let created = 0
beforeEach(() => {
  created = 0
  window.sessionStorage.clear()
  URL.createObjectURL = vi.fn(() => `blob:preview-${++created}`)
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  vi.restoreAllMocks()
})

const upload = (files: File | File[]) => userEvent.upload(screen.getByLabelText(/^Photos/), files)

async function fillIn(title = 'Dumped sofa', where = 'Digbeth High Street', what = 'A sofa and some bags.') {
  fireEvent.input(screen.getByLabelText('Title'), { target: { value: title } })
  fireEvent.input(screen.getByLabelText('Where is it?'), { target: { value: where } })
  fireEvent.input(screen.getByLabelText('What can you see?'), { target: { value: what } })
}

describe('navigation', () => {
  it('has Reports in the header, and Report litter as a call to action on the home page', async () => {
    renderAt('/')
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '/reports')
    expect(within(nav).queryByRole('link', { name: 'Report litter' })).toBeNull()
    expect(screen.getAllByRole('link', { name: 'Report litter' })).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Report litter' })).toHaveAttribute('href', '/reports/new')
  })
})

describe('/reports', () => {
  it('lists reports newest first with a status in words, a photo and who reported it', async () => {
    renderAs(null, '/reports', {
      reports: [
        report({ report_id: 'old', title: 'Old mess', created_at: '2027-01-01T10:00:00+00:00', status: 'cleaned' }),
        report({ report_id: 'new', title: 'New mess', created_at: '2027-01-03T10:00:00+00:00', photos: PHOTOS }),
        report({ report_id: 'mid', title: 'Planned mess', created_at: '2027-01-02T10:00:00+00:00', status: 'planned', reporter_id: null, reporter_name: null }),
      ],
    })
    const links = await screen.findAllByRole('link', { name: /mess/ })
    expect(links.map((l) => l.querySelector('.report-card__title')?.textContent)).toEqual(['New mess', 'Planned mess', 'Old mess'])
    expect(within(links[0]!).getByText('Needs a clean-up')).toBeInTheDocument()
    expect(within(links[0]!).getByText(/2 photos/)).toBeInTheDocument()
    expect(links[0]!.querySelector('img')).toHaveAttribute('src', PHOTOS[0]!.url)
    expect(within(links[1]!).getByText('Clean-up planned')).toBeInTheDocument()
    expect(within(links[1]!).getByText(/Reported by a former member/)).toBeInTheDocument()
    expect(within(links[2]!).getByText('Cleaned')).toBeInTheDocument()
    expect(links[0]).toHaveAttribute('href', '/reports/new')
  })

  it('leaves hidden reports out', async () => {
    renderAs(null, '/reports', { reports: [report({ title: 'Seen' }), report({ report_id: 'h', title: 'Secret', hidden: true })] })
    expect(await screen.findByText('Seen')).toBeInTheDocument()
    expect(screen.queryByText('Secret')).toBeNull()
  })

  it('has an empty state that points at reporting', async () => {
    renderAs(null, '/reports')
    expect(await screen.findByRole('heading', { name: 'No reports yet' })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /Report it|Report litter/ }).length).toBeGreaterThan(0)
  })
})

describe('/reports/new', () => {
  it('sends a guest to sign in and back', async () => {
    renderAs(null, '/reports/new')
    await waitFor(() => expect(window.location.pathname).toBe('/signin'))
    expect(new URLSearchParams(window.location.search).get('next')).toBe('/reports/new')
  })

  it('posts a report with photos that are uploaded as they are picked', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    await fillIn()
    await upload([picture('one.jpg'), picture('two.png', 'image/png')])
    await waitFor(() => expect(screen.getAllByText('Ready')).toHaveLength(2))
    expect(screen.getByAltText('Photo 1 of Dumped sofa')).toHaveAttribute('src', 'blob:preview-1')
    expect(screen.getByAltText('Photo 2 of Dumped sofa')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    expect(await screen.findByRole('heading', { name: 'Thanks, your report is live' })).toBeInTheDocument()
    const [saved] = await api.myReports()
    expect(saved).toMatchObject({ title: 'Dumped sofa', location: 'Digbeth High Street', status: 'open', reporter_name: 'Olivia Organiser' })
    expect(saved!.photos).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'See your report' })).toHaveAttribute('href', `/reports/${saved!.report_id}`)
  })

  it('queues a post pressed while photos are uploading, and sends it by itself afterwards', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    let finish: () => void = () => {}
    const real = api.uploadPhoto.bind(api)
    vi.spyOn(api, 'uploadPhoto').mockImplementation((blob) => new Promise((resolve) => (finish = () => resolve(real(blob)))))
    const post = vi.spyOn(api, 'createReport')
    await fillIn()
    await upload(picture())
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled())
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    const button = await screen.findByRole('button', { name: 'Waiting for photos to upload…' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getAllByRole('status').some((r) => r.textContent === 'Waiting for photos to upload…')).toBe(true)
    expect(post).not.toHaveBeenCalled()
    finish()
    await screen.findByRole('heading', { name: 'Thanks, your report is live' })
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('cancels a queued post when a photo fails, and says so', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    let fail: () => void = () => {}
    vi.spyOn(api, 'uploadPhoto').mockImplementation(() => new Promise((_, reject) => (fail = () => reject(new ApiError('Boom', 500)))))
    const post = vi.spyOn(api, 'createReport')
    await fillIn()
    await upload(picture())
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled())
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    await screen.findByRole('button', { name: 'Waiting for photos to upload…' })
    fail()
    expect(await screen.findByRole('link', { name: 'A photo has not uploaded. Retry it or remove it.' })).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Post report' })).toHaveAttribute('aria-disabled', 'false')
  })

  it('lists every missing field in the error summary, and keeps what was typed', async () => {
    renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'x'.repeat(100) } })
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    const summary = (await screen.findByText('There are 2 things to fix')).closest('div')!
    expect(within(summary).getByRole('link', { name: 'Say where it is' })).toBeInTheDocument()
    expect(within(summary).getByRole('link', { name: 'Describe what you can see' })).toBeInTheDocument()
    expect(screen.getByLabelText('Title')).toHaveValue('x'.repeat(100))
    expect(screen.getByLabelText('Title')).toHaveAttribute('maxlength', '100')
  })

  it('shows a failed upload with Retry and Remove, and will not post until it is dealt with', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    const real = api.uploadPhoto.bind(api)
    vi.spyOn(api, 'uploadPhoto').mockRejectedValueOnce(new ApiError('Boom', 500))
    await fillIn()
    await upload(picture('flaky.jpg'))
    const item = (await screen.findByText(/Upload failed: Boom/)).closest('li')!
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    expect(await screen.findByRole('link', { name: 'A photo has not uploaded. Retry it or remove it.' })).toBeInTheDocument()

    vi.spyOn(api, 'uploadPhoto').mockImplementation(real)
    await userEvent.click(within(item).getByRole('button', { name: 'Retry uploading photo 1' }))
    expect(await within(item).findByText('Ready')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    await screen.findByRole('heading', { name: 'Thanks, your report is live' })
  })

  it('removes a photo (revoking its preview) and allows at most four', async () => {
    renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    await upload([1, 2, 3, 4, 5].map((n) => picture(`p${n}.jpg`)))
    await waitFor(() => expect(screen.getAllByText('Ready')).toHaveLength(4))
    expect(screen.getByText(/one was left out/)).toBeInTheDocument()
    expect(screen.getByLabelText(/^Photos/)).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Remove photo 2 (p2.jpg)' }))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-2')
    expect(screen.getAllByText('Ready')).toHaveLength(3)
    expect(screen.getByLabelText(/^Photos/)).toBeEnabled()
    expect(screen.getByLabelText(/^Photos/)).toHaveFocus()
  })

  it('revokes previews when the form goes away', async () => {
    const { unmount } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    await upload(picture())
    await screen.findByText('Ready')
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1')
  })

  it('says why a file was refused, in words', async () => {
    const resizer = vi.fn(async (file: File) => {
      if (!file.type.startsWith('image/')) throw new ImageError('That file is not a picture. Choose a photo (JPEG, PNG or WebP).')
      return fakeResizer(file)
    })
    renderAs(OLIVIA, '/reports/new', { resizer })
    const user = userEvent.setup({ applyAccept: false })
    await user.upload(screen.getByLabelText(/^Photos/), picture('notes.txt', 'text/plain'))
    expect(await screen.findByText(/Upload failed: That file is not a picture/)).toBeInTheDocument()
    // Nothing to retry (it never became a picture), but it can be removed.
    expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: /Remove photo 1/ }))
    expect(screen.queryByText(/not a picture/)).toBeNull()
  })

  it('explains the daily photo limit', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    vi.spyOn(api, 'uploadPhoto').mockRejectedValue(new ApiError('You can upload 20 pictures a day. Try again tomorrow.', 429))
    await upload(picture())
    expect(await screen.findByText("Upload failed: You've reached today's limit for photos. Try again tomorrow.")).toBeInTheDocument()
  })

  it('explains the daily report limit and keeps the form', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    vi.spyOn(api, 'createReport').mockRejectedValue(new ApiError('You can post 10 reports a day. Try again tomorrow.', 429))
    await fillIn()
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('You can post 10 reports a day. Try again tomorrow.')
    expect(screen.getByLabelText('Title')).toHaveValue('Dumped sofa')
  })

  it('keeps the text, not the photos, across a lapsed sign-in', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    vi.spyOn(api, 'createReport').mockRejectedValue(new ApiError('Sign in to do this', 401))
    await fillIn()
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    await waitFor(() => expect(window.location.pathname).toBe('/signin'))
    expect(new URLSearchParams(window.location.search).get('next')).toBe('/reports/new')
    expect(JSON.parse(window.sessionStorage.getItem('lets-clean-brum:report-draft')!)).toMatchObject({ title: 'Dumped sofa' })
  })
})

describe('/reports/:id', () => {
  const withPhotos = report({ photos: PHOTOS, status: 'open' })

  it('shows the photos with descriptive alt text, the details and the reporter', async () => {
    renderAs(null, '/reports/r1', { reports: [withPhotos] })
    expect(await screen.findByRole('heading', { level: 1, name: 'Rubbish by the canal bridge' })).toBeInTheDocument()
    expect(screen.getByAltText('Photo 1 of Rubbish by the canal bridge')).toHaveAttribute('src', PHOTOS[0]!.url)
    expect(screen.getByAltText('Photo 2 of Rubbish by the canal bridge')).toBeInTheDocument()
    expect(screen.getByText('Canal bridge, Digbeth')).toBeInTheDocument()
    expect(screen.getByText(/About ten metres of towpath/)).toBeInTheDocument()
    expect(screen.getByText(/Reported by Sam Organiser/)).toBeInTheDocument()
    expect(screen.getByText('Needs a clean-up')).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('Rubbish by the canal bridge'))
    // A guest can browse, and can start organising (which sends them to sign in).
    expect(screen.getByRole('link', { name: 'Organise a clean-up here' })).toHaveAttribute('href', '/organise?report=r1')
    expect(screen.queryByRole('button', { name: /Delete|Edit|Hide/ })).toBeNull()
  })

  it('says a former member when the reporter has gone, and links the clean-up', async () => {
    renderAs(null, '/reports/r1', {
      seed: [event({ event_id: 'e9', title: 'Canal pick', date_time: '2027-01-12T10:00', report_id: 'r1' })],
      reports: [report({ reporter_id: null, reporter_name: null, status: 'planned', event_id: 'e9' })],
    })
    expect(await screen.findByText(/Reported by a former member/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Canal pick' })).toHaveAttribute('href', '/events/e9')
    expect(screen.queryByRole('link', { name: 'Organise a clean-up here' })).toBeNull()
  })

  it('is not found for a hidden report unless you posted it or moderate', async () => {
    const hidden = report({ hidden: true })
    renderAs(STRANGER, '/reports/r1', { reports: [hidden] })
    expect(await screen.findByRole('heading', { name: 'Report not found' })).toBeInTheDocument()
  })

  it('shows a hidden report to its reporter with a note', async () => {
    renderAs(SAM, '/reports/r1', { reports: [report({ hidden: true })] })
    expect(await screen.findByText(/Only moderators and the person who posted this can see it/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Organise a clean-up here' })).toBeNull()
  })

  it('lets the reporter edit while it is open', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [report()] })
    await userEvent.click(await screen.findByRole('button', { name: 'Edit details' }))
    const title = screen.getByLabelText('Title')
    expect(title).toHaveValue('Rubbish by the canal bridge')
    fireEvent.input(title, { target: { value: '' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('link', { name: /Enter a short title/ })).toBeInTheDocument()
    fireEvent.input(title, { target: { value: 'Rubbish by the bridge' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Rubbish by the bridge' })).toBeInTheDocument()
    expect(screen.getByText('Your changes have been saved.')).toBeInTheDocument()
    expect((await api.getReport('r1'))?.title).toBe('Rubbish by the bridge')
  })

  it('does not offer the reporter edit once it is planned, but a moderator can', async () => {
    renderAs(SAM, '/reports/r1', { reports: [report({ status: 'planned' })] })
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('button', { name: 'Edit details' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete report' })).toBeInTheDocument()
  })

  it('deletes a photo after asking', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [withPhotos] })
    await userEvent.click(await screen.findByRole('button', { name: 'Delete photo 1 of Rubbish by the canal bridge' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete photo 1?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }))
    expect((await api.getReport('r1'))?.photos).toHaveLength(2)

    await userEvent.click(screen.getByRole('button', { name: 'Delete photo 1 of Rubbish by the canal bridge' }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete the photo' }))
    expect(await screen.findByText('Photo 1 has been deleted.')).toBeInTheDocument()
    expect(screen.getAllByRole('img')).toHaveLength(1)
    expect((await api.getReport('r1'))?.photos.map((p) => p.photo_id)).toEqual(['p2'])
  })

  it('deletes the report after asking', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [withPhotos] })
    await userEvent.click(await screen.findByRole('button', { name: 'Delete report' }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete the report' }))
    expect(await screen.findByText(/Deleted: Rubbish by the canal bridge/)).toBeInTheDocument()
    expect(await api.getReport('r1')).toBeNull()
  })

  it('lets a moderator hide and unhide', async () => {
    const { api } = renderAs(MO, '/reports/r1', { reports: [report()] })
    await userEvent.click(await screen.findByRole('button', { name: 'Hide report' }))
    expect(await screen.findByText(/This report is now hidden/)).toBeInTheDocument()
    expect((await api.listReports()).map((r) => r.report_id)).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Unhide report' }))
    expect(await screen.findByText('This report is visible to everyone again.')).toBeInTheDocument()
    expect(await api.listReports()).toHaveLength(1)
  })
})

describe('picking a place for a report', () => {
  it('suggests places for "Where is it?", sends the place, and links it to Google Maps', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Dumped sofa' } })
    fireEvent.input(screen.getByLabelText('What can you see?'), { target: { value: 'A sofa.' } })
    const where = screen.getByRole('combobox', { name: 'Where is it?' })
    await userEvent.type(where, 'typhoo')
    await userEvent.click(await screen.findByRole('option', { name: /Typhoo Wharf/ }))
    expect(where).toHaveValue('Typhoo Wharf, Digbeth, Birmingham B5, UK')
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    await screen.findByRole('heading', { name: 'Thanks, your report is live' })
    const [saved] = await api.myReports()
    expect(saved).toMatchObject({ place_id: 'mock-place-typhoo-wharf' })

    cleanup()
    renderAs(OLIVIA, `/reports/${saved!.report_id}`, { reports: [{ ...report(), report_id: saved!.report_id, place_id: saved!.place_id, reporter_id: 'dev-olivia' }] })
    const link = await screen.findByRole('link', { name: /Open in Google Maps/ })
    expect(new URL(link.getAttribute('href')!).searchParams.get('query_place_id')).toBe('mock-place-typhoo-wharf')
  })

  it('links a typed location to a Google Maps search instead', async () => {
    renderAs(SAM, '/reports/r1', { reports: [report({ location: 'Canal bridge, Digbeth' })] })
    const link = await screen.findByRole('link', { name: /Open in Google Maps/ })
    const url = new URL(link.getAttribute('href')!)
    expect(url.searchParams.get('query')).toBe('Canal bridge, Digbeth')
    expect(url.searchParams.has('query_place_id')).toBe(false)
  })

  it('forgets the place when the location is edited by hand', async () => {
    const { api } = renderAs(SAM, '/reports/r1', { reports: [report({ place_id: 'mock-place-bullring' })] })
    await userEvent.click(await screen.findByRole('button', { name: 'Edit details' }))
    fireEvent.input(screen.getByRole('combobox', { name: 'Where is it?' }), { target: { value: 'Moseley Road bridge' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByText('Your changes have been saved.')
    expect((await api.getReport('r1'))?.place_id ?? null).toBeNull()
  })

  it('carries the place over when organising a clean-up from the report', async () => {
    const { api } = renderAs(OLIVIA, '/organise?report=r1', {
      seed: [],
      reports: [report({ location: 'Typhoo Wharf, Digbeth', place_id: 'mock-place-typhoo-wharf' })],
    })
    await screen.findByText(/From report:/)
    fireEvent.input(screen.getByLabelText('Date'), { target: { value: '2027-01-16' } })
    fireEvent.input(screen.getByLabelText('Start time'), { target: { value: '10:00' } })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await screen.findByText(/is live/i)
    const [saved] = await api.myEvents()
    expect(saved).toMatchObject({ place_id: 'mock-place-typhoo-wharf' })
  })
})

describe('organising from a report', () => {
  const source = report({ title: 'Fly-tipping at the bridge', location: 'Canal bridge', description: 'Bags everywhere.' })

  it('fills the form in from the report and sends its id', async () => {
    const { api } = renderAs(OLIVIA, '/organise?report=r1', { seed: [], reports: [source] })
    expect(await screen.findByText(/From report:/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Fly-tipping at the bridge' })).toHaveAttribute('href', '/reports/r1')
    expect(screen.getByLabelText('Name of your clean-up')).toHaveValue('Clean-up: Fly-tipping at the bridge')
    expect(screen.getByLabelText('Meeting point')).toHaveValue('Canal bridge')
    expect(screen.getByLabelText('Details & what to bring (optional)')).toHaveValue('Bags everywhere.')

    fireEvent.input(screen.getByLabelText('Date'), { target: { value: '2027-01-16' } })
    fireEvent.input(screen.getByLabelText('Start time'), { target: { value: '10:00' } })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await screen.findByText(/Your clean-up is live|is live/i)

    const [saved] = await api.myEvents()
    expect(saved).toMatchObject({ report_id: 'r1' })
    expect(await api.getReport('r1')).toMatchObject({ status: 'planned', event: { event_id: saved!.event_id } })
  })

  it('starts empty, with a note, when the report cannot be used', async () => {
    renderAs(OLIVIA, '/organise?report=r1', { seed: [], reports: [report({ status: 'planned' })] })
    expect(await screen.findByText(/isn't available for a new clean-up/)).toBeInTheDocument()
    expect(screen.getByLabelText('Name of your clean-up')).toHaveValue('')
  })

  it('goes through sign-in and back, keeping the report in the address', async () => {
    renderAs(null, '/organise?report=r1', { seed: [], reports: [source] })
    await waitFor(() => expect(window.location.pathname).toBe('/signin'))
    expect(new URLSearchParams(window.location.search).get('next')).toBe('/organise?report=r1')
  })

  it('shows "Started from a litter report" on the clean-up', async () => {
    renderAs(null, '/events/e1', { seed: [event({ report_id: 'r1' })], reports: [source] })
    expect(await screen.findByRole('link', { name: 'litter report' })).toHaveAttribute('href', '/reports/r1')
    expect(screen.getByText(/Started from a/)).toBeInTheDocument()
  })
})

describe('/my', () => {
  it('lists your reports, hidden ones included', async () => {
    renderAs(SAM, '/my', { reports: [report({ title: 'Mine' }), report({ report_id: 'h', title: 'Hidden one', hidden: true }), report({ report_id: 'x', title: 'Not mine', reporter_id: 'dev-ann' })] })
    const section = (await screen.findByRole('heading', { name: 'My reports' })).closest('section')!
    expect(await within(section).findByText('Mine')).toBeInTheDocument()
    expect(within(section).getByText('Hidden one')).toBeInTheDocument()
    expect(within(section).getByText('Hidden by a moderator')).toBeInTheDocument()
    expect(within(section).queryByText('Not mine')).toBeNull()
  })

  it('has an empty state', async () => {
    renderAs(SAM, '/my')
    expect(await screen.findByText(/You haven't reported any litter yet/)).toBeInTheDocument()
  })
})

describe('/admin reports', () => {
  const reports = [
    report({ report_id: 'a', title: 'Visible one', photos: PHOTOS, created_at: '2027-01-03T10:00:00+00:00' }),
    report({ report_id: 'b', title: 'Hidden one', hidden: true, created_at: '2027-01-02T10:00:00+00:00' }),
    report({ report_id: 'c', title: 'Planned one', status: 'planned', created_at: '2027-01-01T10:00:00+00:00' }),
  ]
  const card = (title: string) => screen.getByRole('link', { name: new RegExp(title) }).closest('li')!

  it('lists every report including hidden ones', async () => {
    renderAs(MO, '/admin', { reports })
    await screen.findByRole('link', { name: /Visible one/ })
    expect(within(card('Hidden one')).getByText('Hidden')).toBeInTheDocument()
    expect(card('Planned one').querySelector('.pill')).toHaveTextContent('Clean-up planned')
  })

  it('hides, unhides and announces', async () => {
    const { api } = renderAs(MO, '/admin', { reports })
    await screen.findByRole('link', { name: /Visible one/ })
    await userEvent.click(within(card('Visible one')).getByRole('button', { name: /^Hide/ }))
    expect(await screen.findByText('Visible one is now hidden')).toBeInTheDocument()
    expect((await api.listReports({ includeHidden: true })).find((r) => r.report_id === 'a')?.hidden).toBe(true)
    await userEvent.click(within(card('Hidden one')).getByRole('button', { name: /^Unhide/ }))
    expect(await screen.findByText('Hidden one is visible again')).toBeInTheDocument()
  })

  it('sets the status to open or cleaned (and not planned)', async () => {
    const { api } = renderAs(MO, '/admin', { reports })
    await screen.findByRole('link', { name: /Visible one/ })
    const row = card('Visible one')
    const select = within(row).getByLabelText(/^Status/)
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Needs a clean-up', 'Cleaned'])
    const save = within(row).getByRole('button', { name: /Save/ })
    expect(save).toHaveAttribute('aria-disabled', 'true')
    fireEvent.change(select, { target: { value: 'cleaned' } })
    await userEvent.click(save)
    expect(await screen.findByText('Saved: Visible one is now Cleaned')).toBeInTheDocument()
    expect((await api.getReport('a'))?.status).toBe('cleaned')
  })

  it('deletes a report and a photo, each after asking', async () => {
    const { api } = renderAs(MO, '/admin', { reports })
    await screen.findByRole('link', { name: /Visible one/ })
    await userEvent.click(within(card('Visible one')).getByRole('button', { name: 'Delete photo 2 of Visible one' }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete the photo' }))
    expect(await screen.findByText('Deleted photo 2 of Visible one')).toBeInTheDocument()
    expect((await api.getReport('a'))?.photos).toHaveLength(1)

    await userEvent.click(within(card('Hidden one')).getByRole('button', { name: /^Delete/ }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this report?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }))
    expect(await api.getReport('b')).not.toBeNull()
    await userEvent.click(within(card('Hidden one')).getByRole('button', { name: /^Delete/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete the report' }))
    expect(await screen.findByText('Deleted report: Hidden one')).toBeInTheDocument()
    expect(screen.queryByText('Hidden one')).toBeNull()
  })
})

describe('the mock API, like the real one', () => {
  const blob = (type = 'image/jpeg', size = 10) => new Blob([new Uint8Array(size)], { type })
  const setup = (user = OLIVIA, reports = [report()]) => makeBackend({ seed: [event()], reports, user }).api

  it('needs an account to upload or report, and checks the picture', async () => {
    const guest = makeBackend({}).api
    await expect(guest.uploadPhoto(blob())).rejects.toMatchObject({ status: 401 })
    await expect(guest.createReport({ title: 'a', description: 'b', location: 'c', photo_ids: [] })).rejects.toMatchObject({ status: 401 })

    const api = setup()
    await expect(api.uploadPhoto(blob('text/plain'))).rejects.toMatchObject({ fields: { file: expect.any(String) } })
    await expect(api.uploadPhoto(blob('image/jpeg', 4 * 1024 * 1024 + 1))).rejects.toMatchObject({ status: 413 })
  })

  it('allows 20 photos and 10 reports a day', async () => {
    const api = setup()
    for (let i = 0; i < 20; i++) await api.uploadPhoto(blob())
    await expect(api.uploadPhoto(blob())).rejects.toMatchObject({ status: 429 })
    for (let i = 0; i < 10; i++) await api.createReport({ title: `r${i}`, description: 'd', location: 'l', photo_ids: [] })
    await expect(api.createReport({ title: 'one more', description: 'd', location: 'l', photo_ids: [] })).rejects.toMatchObject({ status: 429 })
  })

  it('only takes your own staged photos, at most four, each once', async () => {
    const api = makeBackend({ seed: [], user: OLIVIA })
    const { photo_id } = await api.api.uploadPhoto(blob())
    await expect(api.api.createReport({ title: 'a', description: 'b', location: 'c', photo_ids: ['nope'] })).rejects.toMatchObject({
      fields: { photo_ids: expect.any(String) },
    })
    const ids = [photo_id, ...(await Promise.all([1, 2, 3, 4].map(() => api.api.uploadPhoto(blob())))).map((p) => p.photo_id)]
    await expect(api.api.createReport({ title: 'a', description: 'b', location: 'c', photo_ids: ids })).rejects.toMatchObject({
      fields: { photo_ids: 'At most 4 pictures per report' },
    })
    const made = await api.api.createReport({ title: 'a', description: 'b', location: 'c', photo_ids: [photo_id] })
    expect(made.photos).toHaveLength(1)
    // Used once: a second report can't use it.
    await expect(api.api.createReport({ title: 'a', description: 'b', location: 'c', photo_ids: [photo_id] })).rejects.toMatchObject({
      fields: { photo_ids: expect.any(String) },
    })
  })

  it('enforces who may do what to a report', async () => {
    const { api, auth } = makeBackend({ seed: [], reports: [report()], user: SAM })
    expect(await api.getReport('r1')).toMatchObject({ can_edit: true, can_delete: true, can_moderate: false })
    await expect(api.updateReport('r1', { hidden: true })).rejects.toMatchObject({ status: 403 })
    await expect(api.listReports({ includeHidden: true })).rejects.toMatchObject({ status: 403 })

    await auth.signInAs(STRANGER)
    expect(await api.getReport('r1')).toMatchObject({ can_edit: false, can_delete: false })
    await expect(api.updateReport('r1', { title: 'x' })).rejects.toMatchObject({ status: 403 })
    await expect(api.deleteReport('r1')).rejects.toMatchObject({ status: 403 })

    await auth.signOut()
    await expect(api.listReports({ includeHidden: true })).rejects.toMatchObject({ status: 401 })

    await auth.signInAs(MO)
    await expect(api.updateReport('r1', { status: 'planned' as never })).rejects.toMatchObject({ fields: { status: expect.any(String) } })
    expect(await api.updateReport('r1', { hidden: true, status: 'cleaned' })).toMatchObject({ hidden: true, status: 'cleaned' })
    // The reporter can no longer edit once it isn't open.
    await auth.signInAs(SAM)
    await expect(api.updateReport('r1', { title: 'late' })).rejects.toMatchObject({ status: 403 })
  })

  it('keeps a report and its clean-up in step', async () => {
    const { api, auth } = makeBackend({ seed: [], reports: [report()], user: OLIVIA })
    const made = await api.create({ title: 'Pick', description: 'd', location: 'l', date_time: '2027-01-20T10:00', report_id: 'r1' })
    expect(made.report_id).toBe('r1')
    expect(await api.getReport('r1')).toMatchObject({ status: 'planned', event_id: made.event_id })
    // Only one clean-up per report.
    await expect(api.create({ title: 'Again', description: 'd', location: 'l', date_time: '2027-01-21T10:00', report_id: 'r1' })).rejects.toMatchObject({
      fields: { report_id: expect.any(String) },
    })

    await api.updateStatus(made.event_id, 'cancelled')
    expect(await api.getReport('r1')).toMatchObject({ status: 'open', event_id: null, event: null })

    await api.updateStatus(made.event_id, 'upcoming').catch(() => undefined)
    await auth.signInAs(MO)
    await api.updateStatus(made.event_id, 'upcoming')
    expect((await api.getReport('r1'))?.status).toBe('planned')
    await api.updateStatus(made.event_id, 'completed')
    expect((await api.getReport('r1'))?.status).toBe('cleaned')
  })

  it('turns a hidden report down for a new clean-up', async () => {
    const api = makeBackend({ seed: [], reports: [report({ hidden: true })], user: OLIVIA }).api
    await expect(api.create({ title: 'Pick', description: 'd', location: 'l', date_time: '2027-01-20T10:00', report_id: 'r1' })).rejects.toMatchObject({
      fields: { report_id: expect.any(String) },
    })
  })

  it('removes the name from reports when the account is deleted', async () => {
    const api = makeBackend({ seed: [], reports: [report()], user: SAM }).api
    await api.deleteAccount()
    expect(await api.getReport('r1')).toMatchObject({ reporter_name: null })
  })

  it('turns a failed photo delete into 404', async () => {
    const api = setup(SAM)
    await expect(api.deleteReportPhoto('r1', 'nope')).rejects.toMatchObject({ status: 404 })
  })
})
