import { fireEvent, screen, waitFor, within } from '@testing-library/preact'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api/EventsApi'
import { event, makeApi, renderAt } from './helpers'

function card(title: string) {
  return screen.getByRole('link', { name: new RegExp(title) }).closest('li')!
}

describe('admin', () => {
  it('lists every event by date with the details moderators need', async () => {
    renderAt('/admin')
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
    renderAt('/admin')
    await screen.findByRole('list')
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'upcoming' } })
    const row = card('Digbeth canal towpath clean-up')
    fireEvent.change(within(row).getByLabelText(/Status/), { target: { value: 'cancelled' } })
    const save = within(row).getByRole('button', { name: /Save/ })
    await userEvent.click(save)
    expect(await within(row).findByText('Saved ✓')).toBeInTheDocument()
    expect(save).toHaveFocus()
    // Changing the filter again tidies it away.
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'all' } })
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'upcoming' } })
    expect(screen.queryByRole('link', { name: /Digbeth canal towpath/ })).toBeNull()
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
    renderAt('/admin')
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
    renderAt('/admin')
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

describe('admin delete', () => {
  async function openDialog() {
    await screen.findByRole('list')
    await userEvent.click(within(card('Digbeth canal towpath clean-up')).getByRole('button', { name: /Delete/ }))
    return screen.getByRole('alertdialog')
  }

  it('asks first, naming the event, with "Keep it" focused', async () => {
    renderAt('/admin')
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
    renderAt('/admin')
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
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't delete: Server error")
    expect(await api.get('sample-2')).not.toBeNull()
  })
})
