import { screen, waitFor, within } from '@testing-library/preact'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api/EventsApi'
import type { StoredEvent, StoredSignup } from '../src/api/InMemoryEventsApi'
import { event, makeBackend, MO, OLIVIA, renderAs, renderAt, STRANGER } from './helpers'

const signup = (overrides: Partial<StoredSignup> = {}): StoredSignup => ({
  signup_id: 'su1',
  event_id: 'e1',
  name: 'Gus Guest',
  email: 'gus@example.com',
  user_id: null,
  created_at: '2027-01-02T10:00:00+00:00',
  unsubscribe_token: 'tok-gus',
  confirmed: true,
  expires_at: null,
  confirmation_sent_at: null,
  ...overrides,
})

const olivia = (overrides: Partial<StoredEvent> = {}) =>
  event({ organiser_id: 'dev-olivia', organiser_name: 'Olivia Organiser', ...overrides })
const ann = (overrides: Partial<StoredSignup> = {}) =>
  signup({ signup_id: 'su-ann', name: 'Ann Other', email: 'ann@example.com', user_id: 'dev-ann', ...overrides })

describe('leaving from /my', () => {
  const seed = [
    olivia({ event_id: 'e1', title: 'Park pick', date_time: '2027-01-12T10:00' }),
    olivia({ event_id: 'e2', title: 'Canal pick', date_time: '2027-01-13T10:00' }),
    olivia({ event_id: 'old', title: 'Old pick', date_time: '2026-12-01T10:00', status: 'completed' }),
  ]
  const going = [ann(), ann({ signup_id: 'su-ann2', event_id: 'e2' }), ann({ signup_id: 'su-ann3', event_id: 'old' })]

  it('offers Leave on upcoming clean-ups only, and keeps your place if you change your mind', async () => {
    renderAs(STRANGER, '/my', { seed, signups: going })
    const section = (await screen.findByRole('heading', { name: "Clean-ups you're going to" })).closest('section')!
    expect(within(section).getAllByRole('button', { name: /^Leave/ })).toHaveLength(2)

    await userEvent.click(within(section).getByRole('button', { name: 'Leave Park pick' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave this clean-up?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep my place' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(within(section).getByRole('link', { name: /Park pick/ })).toBeInTheDocument()
  })

  it('removes the clean-up from the list, announces it, and leaves the others', async () => {
    const { api } = renderAs(STRANGER, '/my', { seed, signups: going })
    await userEvent.click(await screen.findByRole('button', { name: 'Leave Park pick' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, leave' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    const section = screen.getByRole('heading', { name: "Clean-ups you're going to" }).closest('section')!
    expect(within(section).queryByRole('link', { name: /Park pick/ })).toBeNull()
    expect(within(section).getByRole('link', { name: /Canal pick/ })).toBeInTheDocument()
    expect(screen.getAllByRole('status').some((s) => s.textContent === "You've left Park pick.")).toBe(true)
    expect(await api.mySignups()).toHaveLength(2)
    await waitFor(() => expect(section.querySelector('h2')).toHaveFocus())
  })

  it('says so, and stays put, when leaving fails', async () => {
    const { api, auth } = makeBackend({ seed, signups: going, user: STRANGER })
    vi.spyOn(api, 'leave').mockRejectedValueOnce(new ApiError("Couldn't reach the server."))
    renderAt('/my', api, auth)
    await userEvent.click(await screen.findByRole('button', { name: 'Leave Park pick' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, leave' }))
    expect(await screen.findByText("Couldn't leave: Couldn't reach the server.")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Park pick/ })).toBeInTheDocument()
  })
})

describe('leaving from the clean-up page', () => {
  const seed = [olivia()]

  it('shows "You\'re signed up" with Leave, and signing up is offered again after leaving', async () => {
    renderAs(STRANGER, '/events/e1', { seed, signups: [ann(), signup()] })
    expect(await screen.findByText('2 people going')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, leave' }))

    expect(await screen.findByText('1 person going')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign up' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: "You're signed up" })).toBeNull()
    expect(screen.getAllByRole('status').some((s) => s.textContent === "You've left this clean-up.")).toBe(true)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign up' })).toHaveFocus())
  })

  it('does not offer Leave to a guest who has just signed up', async () => {
    renderAs(null, '/events/e1', { seed, signups: [] })
    await userEvent.click(await screen.findByRole('button', { name: 'Sign up' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Your name'), 'Gus')
    await userEvent.type(within(dialog).getByLabelText('Your email address'), 'gus@example.com')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign up' }))
    await screen.findByRole('heading', { name: 'Check your email' })
    expect(screen.queryByRole('button', { name: 'Leave' })).toBeNull()
  })
})

describe("who's coming", () => {
  const seed = [olivia()]
  const people = [
    signup({ signup_id: 'a', name: 'Gus Guest', created_at: '2027-01-02T10:00:00+00:00' }),
    ann({ created_at: '2027-01-01T10:00:00+00:00' }),
    signup({ signup_id: 'p', name: 'Pending Pat', email: 'pat@example.com', confirmed: false }),
  ]

  it('lists names in sign-up order for the organiser, with guests marked and no emails', async () => {
    renderAs(OLIVIA, '/events/e1', { seed, signups: people })
    const section = (await screen.findByRole('heading', { name: "Who's coming (2)" })).closest('section')!
    const items = within(section).getAllByRole('listitem').map((li) => li.textContent)
    expect(items).toEqual(['Ann Other', 'Gus Guest (guest)'])
    expect(section.textContent).not.toContain('@')
    expect(section.textContent).not.toContain('Pending Pat')
  })

  it('shows the organiser the list after the clean-up has been cancelled', async () => {
    renderAs(OLIVIA, '/events/e1', { seed: [olivia({ status: 'cancelled' })], signups: people })
    expect(await screen.findByRole('heading', { name: "Who's coming (2)" })).toBeInTheDocument()
  })

  it('shows a moderator who did not organise it only the number, not the names', async () => {
    renderAs(MO, '/events/e1', { seed, signups: people })
    expect(await screen.findByText('2 people going')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Who's coming/ })).toBeNull()
  })

  it('shows everyone else the number going, without names', async () => {
    renderAs(null, '/events/e1', { seed, signups: people })
    expect(await screen.findByText('2 people going')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Who's coming/ })).toBeNull()
  })

  it('has an empty state', async () => {
    renderAs(OLIVIA, '/events/e1', { seed, signups: [] })
    expect(await screen.findByRole('heading', { name: "Who's coming (0)" })).toBeInTheDocument()
    expect(screen.getByText('No one has signed up yet')).toBeInTheDocument()
  })

  it('is not shown to other signed-in people or guests', async () => {
    const { unmount } = renderAs(STRANGER, '/events/e1', { seed, signups: people })
    await screen.findByRole('heading', { name: 'Sign up' })
    expect(screen.queryByText(/Who's coming/)).toBeNull()
    unmount()
    renderAs(null, '/events/e1', { seed, signups: people })
    await screen.findByRole('heading', { name: 'Sign up' })
    expect(screen.queryByText(/Who's coming/)).toBeNull()
  })

  it('shows an error with a retry', async () => {
    const { api, auth } = makeBackend({ seed, signups: people, user: OLIVIA })
    vi.spyOn(api, 'attendees').mockRejectedValueOnce(new ApiError("Couldn't reach the server."))
    renderAt('/events/e1', api, auth)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach the server.")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: "Who's coming (2)" })).toBeInTheDocument()
  })
})

describe('the mock API', () => {
  const seed = [olivia({ event_id: 'e1' }), olivia({ event_id: 'e2', status: 'cancelled' })]

  it('follows the backend rules for leaving', async () => {
    const { api } = makeBackend({ seed, signups: [ann(), ann({ signup_id: 'x', event_id: 'e2' })], user: STRANGER })
    await expect(api.leave('nope')).rejects.toMatchObject({ status: 404 })
    await expect(api.leave('e2')).rejects.toMatchObject({ status: 409 })
    await api.leave('e1')
    await expect(api.leave('e1')).rejects.toMatchObject({ status: 404 })
    expect(await api.signupCount('e1')).toBe(0)
  })

  it('needs an account to leave or to see who is coming, and keeps the list to organisers', async () => {
    const anon = makeBackend({ seed, signups: [] }).api
    await expect(anon.leave('e1')).rejects.toMatchObject({ status: 401 })
    await expect(anon.attendees('e1')).rejects.toMatchObject({ status: 401 })
    const other = makeBackend({ seed, signups: [], user: STRANGER }).api
    await expect(other.attendees('e1')).rejects.toMatchObject({ status: 403 })
    expect((await other.get('e1'))?.can_view_attendees).toBe(false)
    expect((await makeBackend({ seed, signups: [], user: OLIVIA }).api.get('e2'))?.can_view_attendees).toBe(true)
    await expect(makeBackend({ seed, signups: [], user: MO }).api.attendees('nope')).rejects.toMatchObject({ status: 404 })
  })
})
