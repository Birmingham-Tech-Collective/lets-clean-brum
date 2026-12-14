import { fireEvent, screen, waitFor, within } from '@testing-library/preact'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api/EventsApi'
import { failure } from '../src/api/failure'
import { InMemoryEventsApi } from '../src/api/InMemoryEventsApi'
import { isSafePhotoUrl, safePhotos } from '../src/domain/safeUrl'
import { OLIVIA, PHOTOS, SAM, MO, event, fakeResizer, makeBackend, picture, renderAs, renderAt, report } from './helpers'

beforeEach(() => {
  window.sessionStorage.clear()
  let n = 0
  URL.createObjectURL = vi.fn(() => `blob:preview-${++n}`)
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => vi.restoreAllMocks())

const upload = (files: File | File[]) => userEvent.upload(screen.getByLabelText(/^Photos/), files)
const source = report({ title: 'Fly-tipping at the bridge', location: 'Canal bridge', description: 'Bags everywhere.' })

async function fillIn() {
  fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Dumped sofa' } })
  fireEvent.input(screen.getByLabelText('Where is it?'), { target: { value: 'Digbeth' } })
  fireEvent.input(screen.getByLabelText('What can you see?'), { target: { value: 'A sofa.' } })
}

describe('organising from a report: edge cases', () => {
  it('"Post another" starts a plain form without the used report', async () => {
    const { api } = renderAs(OLIVIA, '/organise?report=r1', { seed: [], reports: [source] })
    await screen.findByText(/From report:/)
    fireEvent.input(screen.getByLabelText('Date'), { target: { value: '2027-01-16' } })
    fireEvent.input(screen.getByLabelText('Start time'), { target: { value: '10:00' } })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await userEvent.click(await screen.findByRole('button', { name: /another/i }))

    await waitFor(() => expect(window.location.search).toBe(''))
    expect(screen.queryByText(/From report:/)).toBeNull()
    expect(screen.getByLabelText('Name of your clean-up')).toHaveValue('')

    const create = vi.spyOn(api, 'create')
    fireEvent.input(screen.getByLabelText('Name of your clean-up'), { target: { value: 'Another' } })
    fireEvent.input(screen.getByLabelText('Details & what to bring (optional)'), { target: { value: 'd' } })
    fireEvent.input(screen.getByLabelText('Meeting point'), { target: { value: 'l' } })
    fireEvent.input(screen.getByLabelText('Date'), { target: { value: '2027-01-17' } })
    fireEvent.input(screen.getByLabelText('Start time'), { target: { value: '10:00' } })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(create.mock.calls[0]![0]).not.toHaveProperty('report_id')
  })

  it('offers a retry when loading the report fails, and then fills the form', async () => {
    const { api, auth } = makeBackend({ seed: [], reports: [source], user: OLIVIA })
    const spy = vi.spyOn(api, 'getReport').mockRejectedValueOnce(new ApiError('Boom', 503))
    renderAt('/organise?report=r1', api, auth)
    expect(await screen.findByRole('alert')).toHaveTextContent('Boom')
    expect(screen.queryByLabelText('Name of your clean-up')).toBeNull()
    expect(screen.queryByText(/isn't available/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByLabelText('Name of your clean-up')).toHaveValue('Clean-up: Fly-tipping at the bridge')
    expect(spy).toHaveBeenCalledTimes(2)
  })
})

describe('photo upload feedback', () => {
  it('announces changes in one persistent live region, not per photo', async () => {
    renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    const region = screen.getAllByRole('status').find((r) => r.classList.contains('visually-hidden') && r.textContent === '')!
    expect(region).toBeTruthy()
    await upload([picture('a.jpg'), picture('b.jpg')])
    await waitFor(() => expect(screen.getAllByText('Ready')).toHaveLength(2))
    const texts = screen.getAllByRole('status').map((r) => r.textContent)
    expect(texts.some((t) => /^Photo \d uploaded$/.test(t ?? ''))).toBe(true)
    expect(document.querySelectorAll('.photo-picker__status[role]')).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: /^Remove photo 1/ }))
    expect(screen.getAllByRole('status').some((r) => r.textContent === 'Photo 1 removed')).toBe(true)
  })

  it.each([
    [413, 'That photo is too big'],
    [429, "today's limit"],
    [409, 'already used'],
  ])('offers no Retry for a %i, just the reason and Remove', async (status, reason) => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    vi.spyOn(api, 'uploadPhoto').mockRejectedValue(new ApiError('x', status))
    await upload(picture('big.jpg'))
    const item = (await screen.findByText(new RegExp(reason), { selector: '.photo-picker__status' })).closest('li')!
    expect(within(item).queryByRole('button', { name: /Retry/ })).toBeNull()
    expect(within(item).getByRole('button', { name: /Remove photo 1/ })).toBeInTheDocument()
  })

  it('offers no Retry for a refused picture (422)', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    const { ValidationError } = await import('../src/api/EventsApi')
    vi.spyOn(api, 'uploadPhoto').mockRejectedValue(new ValidationError({ file: 'Not a picture we can use' }))
    await upload(picture())
    const item = (await screen.findByText(/Not a picture we can use/, { selector: '.photo-picker__status' })).closest('li')!
    expect(within(item).queryByRole('button', { name: /Retry/ })).toBeNull()
  })

  it('offers Retry for a server error, and a sign-in link when the sign-in has run out', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    const spy = vi.spyOn(api, 'uploadPhoto').mockRejectedValueOnce(new ApiError('Server trouble', 503))
    await upload(picture('one.jpg'))
    const item = (await screen.findByText(/Server trouble/, { selector: '.photo-picker__status' })).closest('li')!
    expect(within(item).getByRole('button', { name: 'Retry uploading photo 1' })).toBeInTheDocument()

    spy.mockRejectedValueOnce(new ApiError('Sign in to do this', 401))
    await upload(picture('two.jpg'))
    const second = (await screen.findByText(/Your sign-in has run out/, { selector: '.photo-picker__status' })).closest('li')!
    expect(within(second).queryByRole('button', { name: /Retry/ })).toBeNull()
    expect(within(second).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/signin?next=%2Freports%2Fnew')
  })

  it('uploads again when the server says a photo was already used', async () => {
    const { api } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    const uploadSpy = vi.spyOn(api, 'uploadPhoto')
    vi.spyOn(api, 'createReport').mockRejectedValueOnce(new ApiError('A picture has already been used', 409))
    await fillIn()
    await upload(picture())
    await screen.findByText('Ready')
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/uploading all of them again/)
    await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(2))
    await screen.findByText('Ready')
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    await screen.findByRole('heading', { name: 'Thanks, your report is live' })
  })

  it('cancels an upload in flight when the photo is removed, and when the form goes away', async () => {
    const { api, unmount } = renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    const signals: AbortSignal[] = []
    vi.spyOn(api, 'uploadPhoto').mockImplementation((_blob, signal) => {
      signals.push(signal!)
      return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError'))))
    })
    await upload([picture('a.jpg'), picture('b.jpg')])
    await waitFor(() => expect(signals).toHaveLength(2))
    await userEvent.click(screen.getByRole('button', { name: /^Remove photo 1/ }))
    expect(signals[0]!.aborted).toBe(true)
    expect(signals[1]!.aborted).toBe(false)
    expect(screen.queryByText(/Upload failed/)).toBeNull() // the cancelled one doesn't turn into an error
    unmount()
    expect(signals[1]!.aborted).toBe(true)
  })

  it('does not break when the form goes away mid-resize', async () => {
    let finish: (b: Blob) => void = () => {}
    const resizer = () => new Promise<Blob>((resolve) => (finish = resolve))
    const { unmount, api } = renderAs(OLIVIA, '/reports/new', { resizer })
    const spy = vi.spyOn(api, 'uploadPhoto')
    await upload(picture())
    unmount()
    finish(new Blob(['x'], { type: 'image/jpeg' }))
    await new Promise((r) => setTimeout(r, 10))
    expect(spy).not.toHaveBeenCalled()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })
})

describe('focus', () => {
  it('moves to the heading of the success card after posting', async () => {
    renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    await fillIn()
    await userEvent.click(screen.getByRole('button', { name: 'Post report' }))
    const heading = await screen.findByRole('heading', { name: 'Thanks, your report is live' })
    await waitFor(() => expect(document.activeElement).toBe(heading))
  })

  it('moves to the message after deleting the report', async () => {
    renderAs(SAM, '/reports/r1', { reports: [report()] })
    await userEvent.click(await screen.findByRole('button', { name: 'Delete report' }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete the report' }))
    const message = await screen.findByText(/Deleted: /)
    await waitFor(() => expect(document.activeElement).toBe(message))
  })

  it('moves to the message after deleting a photo', async () => {
    renderAs(SAM, '/reports/r1', { reports: [report({ photos: PHOTOS })] })
    await userEvent.click(await screen.findByRole('button', { name: /Delete photo 1/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete the photo' }))
    const message = await screen.findByText('Photo 1 has been deleted.')
    await waitFor(() => expect(document.activeElement).toBe(message))
  })

  it('goes to the first field when editing starts, and back to the Edit button on cancel and on save', async () => {
    renderAs(SAM, '/reports/r1', { reports: [report()] })
    await userEvent.click(await screen.findByRole('button', { name: 'Edit details' }))
    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveFocus())
    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit details' })).toHaveFocus())

    await userEvent.click(screen.getByRole('button', { name: 'Edit details' }))
    fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Renamed' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit details' })).toHaveFocus())
    expect(screen.getByText('Your changes have been saved.')).toHaveAttribute('role', 'status')
  })
})

describe('/admin: planned to open', () => {
  it('lets a moderator reopen a planned report, which lets go of its clean-up', async () => {
    const { api } = renderAs(MO, '/admin', {
      seed: [event({ event_id: 'e9', title: 'Canal pick', report_id: 'r1' })],
      reports: [report({ status: 'planned', event_id: 'e9' })],
    })
    const card = (await screen.findByRole('link', { name: /Rubbish by the canal bridge/ })).closest('li')!
    const select = within(card).getByLabelText(/^Status/)
    fireEvent.change(select, { target: { value: 'open' } })
    await userEvent.click(within(card).getByRole('button', { name: /Save/ }))
    expect(await screen.findByText('Saved: Rubbish by the canal bridge is now Needs a clean-up')).toBeInTheDocument()
    expect(await api.getReport('r1')).toMatchObject({ status: 'open', event_id: null, event: null })
    expect((await api.get('e9'))?.report_id ?? null).toBeNull()
  })
})

describe('photo addresses', () => {
  it('allows http(s) and site paths, and data: only in mock mode', () => {
    expect(isSafePhotoUrl('https://x.test/photos/a.jpg')).toBe(true)
    expect(isSafePhotoUrl('http://localhost:8000/photos/a.jpg')).toBe(true)
    expect(isSafePhotoUrl('/photos/a.jpg')).toBe(true)
    expect(isSafePhotoUrl('//evil.test/a.jpg')).toBe(false)
    expect(isSafePhotoUrl('javascript:alert(1)')).toBe(false)
    expect(isSafePhotoUrl('data:text/html;base64,AAAA')).toBe(false)
    expect(isSafePhotoUrl('data:image/jpeg;base64,AAAA')).toBe(false)
    vi.stubEnv('VITE_API_MODE', 'mock')
    expect(isSafePhotoUrl('data:image/jpeg;base64,AAAA')).toBe(true)
    expect(isSafePhotoUrl('data:text/html;base64,AAAA')).toBe(false)
    vi.unstubAllEnvs()
  })

  it('leaves out photos with unsafe addresses', async () => {
    expect(safePhotos([...PHOTOS, { photo_id: 'bad', url: 'javascript:alert(1)' }])).toHaveLength(2)
    renderAs(null, '/reports/r1', { reports: [report({ photos: [{ photo_id: 'bad', url: 'javascript:alert(1)' }, PHOTOS[0]!] })] })
    await screen.findByRole('heading', { level: 1 })
    expect(screen.getAllByRole('img')).toHaveLength(1)
    expect(document.querySelector('[href^="javascript:"]')).toBeNull()
  })
})

describe('drafts and sign-out', () => {
  it('clears the report and organise drafts when signing out from the menu', async () => {
    renderAs(OLIVIA, '/reports/new', { resizer: fakeResizer })
    fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Private text' } })
    window.sessionStorage.setItem('lets-clean-brum:organise-draft', '{"title":"x"}')
    expect(window.sessionStorage.getItem('lets-clean-brum:report-draft')).toContain('Private text')
    await userEvent.click(screen.getByRole('link', { name: /My account/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(window.sessionStorage.getItem('lets-clean-brum:report-draft')).toBeNull()
    expect(window.sessionStorage.getItem('lets-clean-brum:organise-draft')).toBeNull()
  })
})

describe('mock persistence', () => {
  it('keeps events (and reports, without photos) when the pictures do not fit in storage', async () => {
    const data = new Map<string, string>()
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (v.includes('data:image') || v.includes('base64')) throw new DOMException('full', 'QuotaExceededError')
        data.set(k, v)
      },
    }
    const user = OLIVIA
    const api = new InMemoryEventsApi([], { storage, currentUser: () => user, newId: (() => { let n = 0; return () => `id-${++n}` })() })
    const { photo_id } = await api.uploadPhoto(new Blob(['abc'], { type: 'image/jpeg' }))
    await api.createReport({ title: 'With photo', description: 'd', location: 'l', photo_ids: [photo_id] })
    await api.create({ title: 'Pick', description: 'd', location: 'l', date_time: '2099-01-20T10:00' })

    const reloaded = new InMemoryEventsApi([], { storage, currentUser: () => user })
    expect((await reloaded.list()).map((e) => e.title)).toEqual(['Pick'])
    expect(await reloaded.listReports()).toMatchObject([{ title: 'With photo', photos: [] }])
  })
})

describe('failure wording', () => {
  it('is shared: a reason and a nudge, or a prompt to sign in again', () => {
    expect(failure('delete', new Error('Nope'))).toBe("Couldn't delete: Nope. Try again.")
    expect(failure('delete', new Error('Please try again later.'))).toBe("Couldn't delete: Please try again later.")
    expect(failure('hide it', new ApiError('x', 401))).toBe('Your sign-in has run out. Sign in again to hide it.')
    expect(failure('save', 'weird')).toBe("Couldn't save: Something went wrong. Try again.")
  })
})
