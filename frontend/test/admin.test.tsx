import { fireEvent, screen, waitFor, within } from '@testing-library/preact'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api/EventsApi'
import type { StoredEvent } from '../src/api/InMemoryEventsApi'
import { event, makeApi as makeApiAs, MO, NOW, renderAt } from './helpers'
import { sampleEvents } from '../src/api/sampleEvents'

/** Everything on /admin is for moderators, so these tests sign one in. */
const makeApi = (seed: StoredEvent[] = sampleEvents(NOW)) => makeApiAs(seed, MO)

function card(title: string) {
  return screen.getByRole('link', { name: new RegExp(title) }).closest('li')!
}

describe('admin', () => {
  it('lists every event by date with the details moderators need', async () => {
    renderAt('/admin', makeApi())
    await screen.findByRole('list')
    const titles = (await screen.findAllByRole('heading', { level: 2 })).map((h) => h.textContent)
    expect(titles[0]).toMatch(/Selly Oak/) // oldest first
    const row = card('Digbeth canal towpath clean-up')
    expect(within(row).getByText('Sun 10 Jan, 11:00')).toBeInTheDocument()
    expect(within(row).getByText('Typhoo Wharf steps, Digbeth B9')).toBeInTheDocument()
    expect(within(row).getByText(/^Clearing the towpath/)).toBeInTheDocument()
    expect(within(row).getByText(/^Posted /)).toBeInTheDocument()
    expect(within(row).getByRole('link', { name: /Digbeth/ })).toHaveAttribute('target', '_blank')
    expect(screen.getByText('Admin', { selector: '.admin-tag' })).toBeInTheDocument()
  })

  it('flags events whose date passed while still upcoming, and can filter to them', async () => {
    const api = makeApi([event({ event_id: 'old', title: 'Forgotten pick', date_time: '2027-01-02T10:00' }), event()])
    renderAt('/admin', api)
    await screen.findByRole('list')
    expect(within(card('Forgotten pick')).getByText('Date passed, still Upcoming')).toBeInTheDocument()
    expect(within(card('Cannon Hill')).queryByText('Date passed, still Upcoming')).toBeNull()
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'overdue' } })
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  it('keeps Save disabled until the status changes, marks the row Unsaved, then saves', async () => {
    const api = makeApi()
    renderAt('/admin', api)
    await screen.findByRole('list')
    const row = card('Digbeth canal towpath clean-up')
    const select = within(row).getByLabelText(/Status/)
    const save = within(row).getByRole('button', { name: /Save/ })
    expect(save).toHaveAttribute('aria-disabled', 'true')

    fireEvent.change(select, { target: { value: 'cancelled' } })
    expect(save).toHaveAttribute('aria-disabled', 'false')
    expect(within(row).getByText('Unsaved')).toBeInTheDocument()

    await userEvent.click(save)
    expect(await within(row).findByText('Saved ✓')).toBeInTheDocument()
    expect(within(row).queryByText('Unsaved')).toBeNull()
    expect(screen.getByText('Saved: Digbeth canal towpath clean-up is now Cancelled')).toBeInTheDocument()
    expect((await api.get('sample-2'))?.status).toBe('cancelled')
    expect(save).toHaveAttribute('aria-disabled', 'true')
    expect(save).toHaveFocus() // focus isn't dropped to the page when the save finishes
  })

  it("keeps a status picked while an earlier save was still running", async () => {
    const api = makeApi()
    let finish: () => void = () => {}
    const original = api.updateStatus.bind(api)
    vi.spyOn(api, 'updateStatus').mockImplementation(
      (id, status) => new Promise((resolve) => (finish = () => resolve(original(id, status)))),
    )
    renderAt('/admin', api)
    await screen.findByRole('list')
    const row = card('Digbeth canal towpath clean-up')
    const select = within(row).getByLabelText(/Status/)
    fireEvent.change(select, { target: { value: 'cancelled' } })
    await userEvent.click(within(row).getByRole('button', { name: /Save/ }))
    fireEvent.change(select, { target: { value: 'completed' } })
    finish()
    expect(await screen.findByText('Saved: Digbeth canal towpath clean-up is now Cancelled')).toBeInTheDocument()
    expect(select).toHaveValue('completed')
    expect(within(row).getByText('Unsaved')).toBeInTheDocument()
  })

  it('keeps a just-saved row on screen when it no longer matches the filter', async () => {
    renderAt('/admin', makeApi())
    await screen.findByRole('list')
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'upcoming' } })
    const row = card('Digbeth canal towpath clean-up')
    fireEvent.change(within(row).getByLabelText(/Status/), { target: { value: 'cancelled' } })
    const save = within(row).getByRole('button', { name: /Save/ })
    await userEvent.click(save)
    expect(await within(row).findByText('Saved ✓')).toBeInTheDocument()
    expect(within(row).getByText('No longer matches this filter')).toBeInTheDocument()
    expect(save).toHaveFocus()
    // Changing the filter again tidies it away.
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'all' } })
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'upcoming' } })
    expect(screen.queryByRole('link', { name: /Digbeth canal towpath/ })).toBeNull()
  })

  it('does not add the "no longer matches" note to a saved row that still matches', async () => {
    renderAt('/admin', makeApi())
    await screen.findByRole('list')
    const row = card('Digbeth canal towpath clean-up')
    fireEvent.change(within(row).getByLabelText(/Status/), { target: { value: 'completed' } })
    await userEvent.click(within(row).getByRole('button', { name: /Save/ }))
    expect(await within(row).findByText('Saved ✓')).toBeInTheDocument()
    expect(within(row).queryByText('No longer matches this filter')).toBeNull()
  })

  it('announces the result when the Show filter changes', async () => {
    renderAt('/admin', makeApi())
    await screen.findByRole('list')
    const status = () => screen.getAllByRole('status').find((el) => el.classList.contains('visually-hidden'))!
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'upcoming' } })
    const shown = screen.getAllByRole('listitem').length
    expect(status()).toHaveTextContent(`Showing ${shown} clean-up`)
  })

  it('says "Nothing matches this filter" when the filter has no results', async () => {
    renderAt('/admin', makeApi([event()]))
    await screen.findByRole('list')
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'cancelled' } })
    expect(screen.getAllByRole('status').some((el) => el.textContent === 'Nothing matches this filter')).toBe(true)
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'all' } })
    expect(screen.getAllByRole('status').some((el) => el.textContent === 'Showing 1 clean-up')).toBe(true)
  })

  it('explains when the event was deleted by someone else', async () => {
    const api = makeApi()
    vi.spyOn(api, 'updateStatus').mockRejectedValue(new ApiError('Event not found', 404))
    renderAt('/admin', api)
    await screen.findByRole('list')
    const row = card('Digbeth canal towpath clean-up')
    fireEvent.change(within(row).getByLabelText(/Status/), { target: { value: 'completed' } })
    await userEvent.click(within(row).getByRole('button', { name: /Save/ }))
    expect(await within(row).findByRole('alert')).toHaveTextContent(/has been deleted\. Reload the page/)
  })

  it('shows a save failure on the row and keeps the chosen value', async () => {
    const api = makeApi()
    vi.spyOn(api, 'updateStatus').mockRejectedValue(new ApiError("Couldn't reach the server"))
    renderAt('/admin', api)
    await screen.findByRole('list')
    const row = card('Digbeth canal towpath clean-up')
    fireEvent.change(within(row).getByLabelText(/Status/), { target: { value: 'completed' } })
    await userEvent.click(within(row).getByRole('button', { name: /Save/ }))
    expect(await within(row).findByRole('alert')).toHaveTextContent("Couldn't save: Couldn't reach the server")
    expect(within(row).getByLabelText(/Status/)).toHaveValue('completed')
    expect(within(row).getByText('Unsaved')).toBeInTheDocument()
  })

  it('warns before leaving with unsaved changes', async () => {
    renderAt('/admin', makeApi())
    await screen.findByRole('list')
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(false)

    fireEvent.change(within(card('Digbeth canal towpath clean-up')).getByLabelText(/Status/), {
      target: { value: 'cancelled' },
    })
    const unloadAgain = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unloadAgain)
    expect(unloadAgain.defaultPrevented).toBe(true)
  })

  it('asks before following an in-app link with unsaved changes', async () => {
    renderAt('/admin', makeApi())
    await screen.findByRole('list')
    fireEvent.change(within(card('Digbeth canal towpath clean-up')).getByLabelText(/Status/), {
      target: { value: 'cancelled' },
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await userEvent.click(screen.getByRole('link', { name: 'Clean-ups' }))
    expect(confirm).toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Manage clean-ups' })).toBeInTheDocument()
  })

  it('is not linked from the public pages', async () => {
    renderAt('/')
    expect(screen.queryByRole('link', { name: /admin/i })).toBeNull()
  })
})

describe('admin loading, error and empty states', () => {
  it('shows a loading message while the list loads', async () => {
    const api = makeApi()
    vi.spyOn(api, 'list').mockImplementation(() => new Promise<never>(() => {}))
    renderAt('/admin', api)
    expect(await screen.findByText('Loading clean-ups…')).toBeInTheDocument()
  })

  it('shows an error with a working retry', async () => {
    const api = makeApi()
    const list = vi.spyOn(api, 'list').mockRejectedValueOnce(new ApiError("Couldn't reach the server."))
    renderAt('/admin', api)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach the server.")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('list')).toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('says so when no clean-ups have been posted', async () => {
    renderAt('/admin', makeApi([]))
    expect(await screen.findByText('No clean-ups have been posted yet.')).toBeInTheDocument()
  })
})

describe('admin delete', () => {
  async function openDialog() {
    await screen.findByRole('list')
    await userEvent.click(within(card('Digbeth canal towpath clean-up')).getByRole('button', { name: /Delete/ }))
    return screen.getByRole('alertdialog')
  }

  it('asks first, naming the event, with "Keep it" focused', async () => {
    renderAt('/admin', makeApi())
    const dialog = await openDialog()
    expect(dialog).toHaveAccessibleName('Delete this clean-up?')
    expect(within(dialog).getByText('Digbeth canal towpath clean-up')).toBeInTheDocument()
    expect(within(dialog).getByText('Sun 10 Jan, 11:00')).toBeInTheDocument()
    expect(within(dialog).getByText('Typhoo Wharf steps, Digbeth B9')).toBeInTheDocument()
    expect(within(dialog).getByText("This can't be undone.")).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Keep it' })).toHaveFocus()
  })

  it('does nothing when cancelled, by button or Escape', async () => {
    const api = makeApi()
    const remove = vi.spyOn(api, 'remove')
    renderAt('/admin', api)
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await openDialog()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(remove).not.toHaveBeenCalled()
    expect(await api.get('sample-2')).not.toBeNull()
    expect(within(card('Digbeth canal towpath clean-up')).getByRole('button', { name: /Delete/ })).toHaveFocus()
  })

  it('keeps focus inside the dialog', async () => {
    renderAt('/admin', makeApi())
    const dialog = await openDialog()
    await userEvent.tab()
    expect(within(dialog).getByRole('button', { name: 'Yes, delete' })).toHaveFocus()
    await userEvent.tab()
    expect(within(dialog).getByRole('button', { name: 'Keep it' })).toHaveFocus()
  })

  it('deletes on confirm and says what was deleted', async () => {
    const api = makeApi()
    renderAt('/admin', api)
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, delete' }))
    const notice = await screen.findByText('Deleted: Digbeth canal towpath clean-up (Sun 10 Jan)', { selector: '.notice' })
    await waitFor(() => expect(notice).toHaveFocus())
    expect(screen.queryByRole('link', { name: /Digbeth/ })).toBeNull()
    expect(await api.get('sample-2')).toBeNull()
  })

  it('shows a failure in the dialog and keeps the event', async () => {
    const api = makeApi()
    vi.spyOn(api, 'remove').mockRejectedValue(new ApiError('Server error', 500))
    renderAt('/admin', api)
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, delete' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't delete: Server error. Try again.")
    expect(await api.get('sample-2')).not.toBeNull()
    // Focus never left the dialog, so the Tab trap and Escape still work after the failure.
    expect(within(dialog).getByRole('button', { name: 'Yes, delete' })).toHaveFocus()
    await userEvent.tab()
    expect(within(dialog).getByRole('button', { name: 'Keep it' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('ignores clicks while the delete is running', async () => {
    const api = makeApi()
    let finish: () => void = () => {}
    const remove = vi.spyOn(api, 'remove').mockImplementation(() => new Promise((resolve) => (finish = () => resolve())))
    renderAt('/admin', api)
    const dialog = await openDialog()
    const confirm = within(dialog).getByRole('button', { name: 'Yes, delete' })
    await userEvent.click(confirm)
    expect(confirm).toHaveTextContent('Deleting…')
    expect(confirm).toHaveAttribute('aria-disabled', 'true')
    expect(confirm).toHaveFocus()
    await userEvent.click(confirm)
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(remove).toHaveBeenCalledTimes(1)
    finish()
    expect(await screen.findByText(/^Deleted: /, { selector: '.notice' })).toBeInTheDocument()
  })

  it('treats "already deleted" (404) as done', async () => {
    const api = makeApi()
    vi.spyOn(api, 'remove').mockRejectedValue(new ApiError('Event not found', 404))
    renderAt('/admin', api)
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, delete' }))
    expect(await screen.findByText('Deleted: Digbeth canal towpath clean-up (Sun 10 Jan)', { selector: '.notice' })).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.queryByRole('link', { name: /Digbeth canal/ })).toBeNull()
  })

  it('moves focus to the notice again when deleting an identical duplicate', async () => {
    const twin = { title: 'Twin clean-up', date_time: '2027-01-16T10:00' }
    const api = makeApi([event({ event_id: 'a', ...twin }), event({ event_id: 'b', ...twin })])
    renderAt('/admin', api)
    await screen.findByRole('list')
    for (let i = 0; i < 2; i++) {
      await userEvent.click(screen.getAllByRole('button', { name: /^Delete/ })[0]!)
      await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Yes, delete' }))
      const notice = await screen.findByText('Deleted: Twin clean-up (Sat 16 Jan)', { selector: '.notice' })
      await waitFor(() => expect(notice).toHaveFocus())
    }
    expect(await api.list()).toHaveLength(0)
  })

  it('makes the page behind the dialog unreachable while it is open', async () => {
    const app = document.createElement('div')
    app.id = 'app'
    document.body.append(app)
    renderAt('/admin', makeApi())
    await openDialog()
    expect(app).toHaveAttribute('inert')
    await userEvent.keyboard('{Escape}')
    expect(app).not.toHaveAttribute('inert')
    app.remove()
  })
})
