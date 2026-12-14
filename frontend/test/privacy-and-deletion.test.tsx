import { screen, waitFor, within } from '@testing-library/preact'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api/EventsApi'
import type { StoredEvent, StoredSignup } from '../src/api/InMemoryEventsApi'
import type { AuthClient } from '../src/auth/AuthClient'
import { event, makeBackend, OLIVIA, renderAs, renderAt, STRANGER } from './helpers'

const path = () => window.location.pathname + window.location.search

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

const mine = (overrides: Partial<StoredEvent> = {}) =>
  event({ organiser_id: 'dev-olivia', organiser_name: 'Olivia Organiser', ...overrides })

afterEach(() => {
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

describe('the privacy notice', () => {
  it('has headings, a last-updated date and the retention and visibility rules', async () => {
    renderAt('/privacy')
    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy notice' })).toBeInTheDocument()
    expect(screen.getByText('Last updated:').closest('p')).toHaveTextContent('Last updated: 10 December 2026')
    expect(document.title).toBe("Privacy notice · Let's Clean Brum")
    for (const name of [
      'Who is responsible',
      'What we collect',
      'Why we use it',
      'Who can see what',
      "Where it's kept",
      'How long we keep it',
      'Your rights',
      'How to delete your details',
    ]) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument()
    }
    expect(screen.getByText(/deleted automatically 30 days after the clean-up/)).toBeInTheDocument()
    expect(screen.getByText(/deleted after 7 days/)).toBeInTheDocument()
    expect(screen.getByText(/can't see email addresses/)).toBeInTheDocument()
    expect(screen.getByText(/Birmingham Tech Collective is responsible for this service/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'ico.org.uk/make-a-complaint' })).toHaveAttribute(
      'href',
      'https://ico.org.uk/make-a-complaint/',
    )
  })

  it('shows the contact address as a mailto when one is configured', async () => {
    vi.stubEnv('VITE_CONTACT_EMAIL', 'privacy@example.org')
    renderAt('/privacy')
    const links = await screen.findAllByRole('link', { name: 'privacy@example.org' })
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) expect(link).toHaveAttribute('href', 'mailto:privacy@example.org')
    expect(screen.queryByRole('link', { name: /on GitHub/ })).toBeNull()
  })

  it('points to GitHub when no contact address is configured', async () => {
    vi.stubEnv('VITE_CONTACT_EMAIL', '')
    renderAt('/privacy')
    const links = await screen.findAllByRole('link', { name: 'the Birmingham Tech Collective on GitHub' })
    expect(links[0]).toHaveAttribute('href', 'https://github.com/Birmingham-Tech-Collective')
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull()
  })

  it('is linked from the footer, the sign-up panel (guests and members) and the sign-in page', async () => {
    renderAt('/signin')
    expect(await screen.findAllByRole('link', { name: 'How we use your details' })).toHaveLength(1)
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy')
  })

  it('is linked from the sign-up panel', async () => {
    const seed = [mine()]
    const { unmount } = renderAt('/events/e1', makeBackend({ seed, signups: [] }).api)
    await userEvent.click(await screen.findByRole('button', { name: 'Sign up' }))
    expect(await screen.findByRole('link', { name: 'How we use your details' })).toHaveAttribute('href', '/privacy')
    unmount()
    renderAs(STRANGER, '/events/e1', { seed, signups: [] })
    expect(await screen.findByRole('link', { name: 'How we use your details' })).toHaveAttribute('href', '/privacy')
  })
})

describe('deleting your account', () => {
  const seed = [
    mine({ event_id: 'e1', title: 'Park pick', date_time: '2027-01-12T10:00' }),
    mine({ event_id: 'old', title: 'Old pick', date_time: '2026-12-01T10:00', status: 'completed' }),
    event({ event_id: 'e2', title: 'Canal pick', organiser_id: 'dev-sam', organiser_name: 'Sam Organiser' }),
  ]
  const attendee = signup({ signup_id: 'su-ann', name: 'Ann Other', email: 'ann@example.com', user_id: 'dev-ann' })

  async function openDialog() {
    const button = await screen.findByRole('button', { name: 'Delete my account' })
    await userEvent.click(button)
    return { button, dialog: await screen.findByRole('alertdialog', { name: 'Delete your account?' }) }
  }

  it('explains what happens and keeps the account when you change your mind, returning focus', async () => {
    renderAs(OLIVIA, '/my', { seed, signups: [] })
    const { button, dialog } = await openDialog()
    expect(within(dialog).getByText(/Clean-ups you organise that haven't happened yet are cancelled/)).toBeInTheDocument()
    expect(within(dialog).getByText(/a former organiser/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Keep my account' })).toHaveFocus()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep my account' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(button).toHaveFocus()
    expect(path()).toBe('/my')
  })

  it('needs DELETE typed: a wrong word gives an error on the labelled field and focuses it', async () => {
    const { api } = renderAs(OLIVIA, '/my', { seed, signups: [] })
    const spy = vi.spyOn(api, 'deleteAccount')
    const { dialog } = await openDialog()
    const input = within(dialog).getByLabelText('Type DELETE to confirm')

    await userEvent.type(input, 'delete')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete my account' }))

    expect(spy).not.toHaveBeenCalled()
    expect(within(dialog).getByText('Type DELETE in capital letters to confirm.')).toBeInTheDocument()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription(/Type DELETE in capital letters/)
    expect(input).toHaveFocus()
  })

  it('deletes with DELETE typed (Enter works too), signs out and lands on the home page with a notice', async () => {
    const { api, auth } = renderAs(OLIVIA, '/my', { seed, signups: [attendee] })
    const { dialog } = await openDialog()
    await userEvent.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE{Enter}')

    const notice = await screen.findByText(/Your account and the details we held about you have been deleted/)
    expect(notice.closest('[role="status"]')).not.toBeNull()
    expect(path()).toBe('/') // ?account=deleted is removed once the notice is shown, so a reload doesn't repeat it
    expect(auth.currentUser()).toBeNull()
    expect(screen.queryByRole('button', { name: /Account menu/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).toBeNull()

    // The mock did what the backend does.
    expect((await api.get('e1'))!.status).toBe('cancelled')
    expect((await api.get('e1'))!.organiser_name).toBeNull()
    expect((await api.get('old'))!.status).toBe('completed')
    expect((await api.get('old'))!.organiser_name).toBeNull()
    expect((await api.get('e2'))!.organiser_name).toBe('Sam Organiser')
  })

  it('emails the attendees of upcoming clean-ups, and removes the user\'s own sign-ups', async () => {
    const own = signup({ signup_id: 'su-own', event_id: 'e2', name: 'Olivia Organiser', email: 'olivia@example.com', user_id: 'dev-olivia' })
    const going = signup({ signup_id: 'su-ann', event_id: 'e1', name: 'Ann Other', email: 'ann@example.com', user_id: 'dev-ann' })
    const { api } = renderAs(OLIVIA, '/my', { seed, signups: [going, own] })
    const { dialog } = await openDialog()
    await userEvent.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete my account' }))
    await screen.findByText(/have been deleted/)

    const outbox = api.outbox()
    expect(outbox).toHaveLength(1)
    expect(outbox[0]).toMatchObject({ to: 'ann@example.com', subject: 'Cancelled: Park pick' })
    expect(outbox[0]!.text).toContain('the organiser closed their account')
    expect(await api.signupCount('e2')).toBe(0)
  })

  it('stays open with the problem when deleting fails, and can be retried', async () => {
    const { api, auth } = makeBackend({ seed, signups: [], user: OLIVIA })
    const spy = vi.spyOn(api, 'deleteAccount').mockRejectedValueOnce(new ApiError("Couldn't reach the server."))
    renderAt('/my', api, auth)
    const { dialog } = await openDialog()
    await userEvent.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete my account' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't delete your account: Couldn't reach the server.")
    expect(auth.currentUser()).not.toBeNull()
    expect(path()).toBe('/my')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete my account' }))
    await screen.findByText(/have been deleted/)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('says so when the sign-in has run out', async () => {
    const { api, auth } = makeBackend({ seed, signups: [], user: OLIVIA })
    vi.spyOn(api, 'deleteAccount').mockRejectedValueOnce(new ApiError('Sign in to do this', 401))
    renderAt('/my', api, auth)
    const { dialog } = await openDialog()
    await userEvent.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete my account' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Your sign-in has run out')
  })

  it('with Cognito, signs out through its logout page and shows the notice when back on the home page', async () => {
    const { api, auth: dev } = makeBackend({ seed, signups: [], user: OLIVIA })
    const cognito: AuthClient = {
      kind: 'cognito',
      currentUser: () => dev.currentUser(),
      signIn: vi.fn(),
      signOut: vi.fn().mockResolvedValue(undefined),
      handleCallback: vi.fn(),
      getIdToken: vi.fn(),
      refreshIdToken: vi.fn(),
      subscribe: (l) => dev.subscribe(l),
    }
    const { unmount } = renderAt('/my', api, cognito)
    const { dialog } = await openDialog()
    await userEvent.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete my account' }))
    await waitFor(() => expect(cognito.signOut).toHaveBeenCalledTimes(1))
    expect(sessionStorage.getItem('lets-clean-brum:account-deleted')).toBe('1')
    unmount()

    // Cognito sends the browser back to the plain home address.
    renderAt('/', makeBackend({ seed, signups: [] }).api)
    expect(await screen.findByText(/have been deleted/)).toBeInTheDocument()
    expect(sessionStorage.getItem('lets-clean-brum:account-deleted')).toBeNull()
  })

  it('shows the notice for ?account=deleted, from an always-present status region, then strips the query', async () => {
    renderAt('/?account=deleted')
    expect(await screen.findByText(/have been deleted/)).toBeInTheDocument()
    expect(path()).toBe('/')
  })

  it('shows an anonymised clean-up as organised by "a former organiser"', async () => {
    renderAt('/events/e1', makeBackend({ seed: [event({ organiser_id: null, organiser_name: null })] }).api)
    expect(await screen.findByText(/Organised by a former organiser/)).toBeInTheDocument()
  })

  it('describes the field before any mistake is made', async () => {
    renderAs(OLIVIA, '/my', { seed, signups: [] })
    const { dialog } = await openDialog()
    expect(within(dialog).getByLabelText('Type DELETE to confirm')).toHaveAccessibleDescription(/Type DELETE in capital letters/)
  })

  it('shows no notice on the home page normally', async () => {
    renderAt('/')
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByText(/have been deleted/)).toBeNull()
  })

  it('needs a sign-in', async () => {
    const { api } = makeBackend({ seed, signups: [] })
    await expect(api.deleteAccount()).rejects.toMatchObject({ status: 401 })
  })
})
