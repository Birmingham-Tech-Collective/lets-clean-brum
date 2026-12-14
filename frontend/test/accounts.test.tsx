import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/preact'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api/EventsApi'
import type { StoredEvent, StoredSignup } from '../src/api/InMemoryEventsApi'
import type { AuthClient } from '../src/auth/AuthClient'
import { CognitoAuthClient } from '../src/auth/CognitoAuthClient'
import { NotConfiguredAuthClient } from '../src/auth/NotConfiguredAuthClient'
import { DRAFT_KEY } from '../src/domain/draft'
import { event, jwt, makeBackend, memoryStorage, MO, OLIVIA, renderAs, renderAt, STRANGER } from './helpers'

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

/** Olivia organised e1. */
const mine = (overrides: Partial<StoredEvent> = {}) =>
  event({ organiser_id: 'dev-olivia', organiser_name: 'Olivia Organiser', ...overrides })

const path = () => window.location.pathname + window.location.search

describe('the account link in the header', () => {
  it('offers "Sign in" to guests, remembering where they were', async () => {
    renderAt('/events')
    const link = screen.getByRole('link', { name: 'Sign in' })
    expect(link).toHaveAttribute('href', '/signin?next=%2Fevents')
    expect(screen.queryByRole('button', { name: /Account menu/ })).toBeNull()
  })

  it('is a plain link to /my with the name, not a dropdown', async () => {
    renderAs(OLIVIA, '/')
    const nav = screen.getByRole('navigation', { name: 'Main' })
    const link = within(nav).getByRole('link', { name: 'My account (Olivia Organiser)' })
    expect(link).toHaveAttribute('href', '/my')
    expect(link).toHaveTextContent('Olivia Organiser')
    expect(screen.queryByRole('button', { name: /Account menu/ })).toBeNull()
    expect(within(nav).queryByRole('button', { name: 'Sign out' })).toBeNull()
    expect(within(nav).queryByRole('link', { name: 'Sign in' })).toBeNull()
    expect(within(nav).queryByRole('link', { name: 'Admin' })).toBeNull()
  })

  it('marks it as the current page on /my', async () => {
    renderAs(OLIVIA, '/my')
    await screen.findByRole('heading', { name: 'My clean-ups' })
    expect(screen.getByRole('link', { name: /My account/ })).toHaveAttribute('aria-current', 'page')
  })

  it('has Admin for moderators on /my and in the footer, and not for others', async () => {
    renderAs(MO, '/my')
    await screen.findByRole('heading', { name: 'My clean-ups' })
    expect(screen.getAllByRole('link', { name: 'Admin' }).map((l) => l.getAttribute('href'))).toEqual(['/admin', '/admin'])
    cleanup()
    renderAs(OLIVIA, '/my')
    await screen.findByRole('heading', { name: 'My clean-ups' })
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull()
  })

  it('puts an Admin link in the footer for moderators on any page', async () => {
    renderAs(MO, '/events')
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin')
    cleanup()
    renderAs(OLIVIA, '/events')
    expect(within(screen.getByRole('contentinfo')).queryByRole('link', { name: 'Admin' })).toBeNull()
  })

  it('signs out from /my, leaving without bouncing to sign-in', async () => {
    const { auth } = renderAs(OLIVIA, '/my')
    await screen.findByRole('heading', { name: 'My clean-ups' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(auth.currentUser()).toBeNull())
    expect(await screen.findByRole('link', { name: 'Sign in' })).toBeInTheDocument()
    expect(path()).toBe('/')
    expect(document.getElementById('main')).toHaveFocus()
  })
})

// jsdom doesn't load the stylesheet, so these check the state (aria-expanded and the open class);
// the closed menu being display:none is checked in a real browser (see the PR).
describe('the menu on small screens', () => {
  const menuButton = () => screen.getByRole('button', { name: 'Menu' })

  it('is a disclosure button that controls the main navigation', async () => {
    renderAt('/')
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(menuButton()).toHaveAttribute('aria-controls', nav.id)
    expect(nav).not.toHaveClass('site-nav--open')
    await userEvent.click(menuButton())
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true')
    expect(nav).toHaveClass('site-nav--open')
    await userEvent.click(menuButton())
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes with Escape and gives focus back to the button', async () => {
    renderAt('/')
    await userEvent.click(menuButton())
    await userEvent.keyboard('{Escape}')
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(menuButton()).toHaveFocus()
  })

  it('closes when you click elsewhere', async () => {
    renderAt('/')
    await userEvent.click(menuButton())
    await userEvent.click(document.body)
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes after following a link, and the page gets the focus', async () => {
    renderAt('/')
    await userEvent.click(menuButton())
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Reports' }))
    expect(await screen.findByRole('heading', { name: 'Reported litter' })).toBeInTheDocument()
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById('main')).toHaveFocus()
  })

  it('closes when you tap the link for the page you are already on', async () => {
    renderAt('/events')
    await userEvent.click(menuButton())
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Clean-ups' }))
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('leaves focus alone on Escape when it is not in the menu', async () => {
    renderAt('/')
    await userEvent.click(menuButton())
    const main = document.getElementById('main')!
    main.focus()
    await userEvent.keyboard('{Escape}')
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(menuButton()).not.toHaveFocus()
  })

  it('shows the full name as a tooltip on the account link', async () => {
    renderAs(OLIVIA, '/')
    expect(screen.getByRole('link', { name: /My account/ })).toHaveAttribute('title', 'Olivia Organiser')
  })

  it('has the links, one button and the account, and no Report litter button', async () => {
    renderAt('/')
    const nav = within(screen.getByRole('navigation', { name: 'Main' }))
    expect(nav.getAllByRole('link').map((l) => l.textContent)).toEqual(['Clean-ups', 'Reports', 'Our work', 'Organise a clean-up', 'Sign in'])
    expect(nav.queryByRole('link', { name: 'Report litter' })).toBeNull()
  })
})

describe('sign-in page (dev)', () => {
  it('lets you pick a demo user, then goes back where you were', async () => {
    renderAt('/signin?next=%2Fevents%2Fsample-1')
    await userEvent.click(screen.getByRole('button', { name: /Sign in as Olivia Organiser/ }))
    expect(await screen.findByRole('link', { name: 'My account (Olivia Organiser)' })).toBeInTheDocument()
    expect(path()).toBe('/events/sample-1')
  })

  it('can sign in as the moderator', async () => {
    renderAt('/signin')
    await userEvent.click(screen.getByRole('button', { name: /Sign in as Mo Moderator/ }))
    expect(await screen.findByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin')
  })

  it('lets you make someone up, checking the name and email first', async () => {
    renderAt('/signin')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByLabelText('Name')).toHaveFocus()
    expect(screen.getByText('Enter a name')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Name'), 'Ann Other')
    await userEvent.type(screen.getByLabelText('Email address'), 'nope')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByLabelText('Email address')).toHaveFocus()
    expect(screen.getByText('Enter an email address like name@example.com')).toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText('Email address'))
    await userEvent.type(screen.getByLabelText('Email address'), 'ann@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('link', { name: 'My account (Ann Other)' })).toBeInTheDocument()
  })

  it('explains why, when you were sent from /organise, and offers the clean-ups to a guest', async () => {
    renderAt('/signin?next=%2Forganise')
    expect(screen.getByText(/Posting a clean-up needs an account/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Continue as a guest' })).toHaveAttribute('href', '/events')
  })

  it('takes a guest back to a public page they came from', async () => {
    renderAt('/signin?next=%2Fevents%2Fsample-2')
    expect(screen.getByRole('link', { name: 'Continue as a guest' })).toHaveAttribute('href', '/events/sample-2')
  })

  it.each(['%2F%09%2Fevil.com', '%2F%0A%2Fevil.com', '%2F%0D%2Fevil.com', '%2F%5Cevil.com', '%2F%2Fevil.com', 'javascript%3Aalert(1)'])(
    'will not follow next=%s to another site',
    async (next) => {
      renderAt(`/signin?next=${next}`)
      expect(screen.getByRole('link', { name: 'Continue as a guest' })).toHaveAttribute('href', '/')
      await userEvent.click(screen.getByRole('button', { name: /Sign in as Olivia/ }))
      await screen.findByRole('link', { name: /My account/ })
      expect(path()).toBe('/')
    },
  )

  it('will not be used as an open redirect', async () => {
    renderAt('/signin?next=https%3A%2F%2Fevil.example')
    expect(screen.getByRole('link', { name: 'Continue as a guest' })).toHaveAttribute('href', '/')
    await userEvent.click(screen.getByRole('button', { name: /Sign in as Olivia/ }))
    await screen.findByRole('link', { name: /My account/ })
    expect(path()).toBe('/')
  })

  it('sends someone who is already signed in on to the page they were heading for', async () => {
    renderAs(OLIVIA, '/signin?next=%2Fmy')
    await waitFor(() => expect(path()).toBe('/my'))
  })

  it('sends someone who is already signed in to the home page when nothing else was asked', async () => {
    renderAs(OLIVIA, '/signin')
    await waitFor(() => expect(path()).toBe('/'))
  })

  it('never sends a signed-in person back to the sign-in page', async () => {
    renderAs(OLIVIA, '/signin?next=%2Fsignin%3Fnext%3D%2Fmy')
    await waitFor(() => expect(path()).toBe('/'))
  })
})

describe('sign-in page (Cognito)', () => {
  function fakeCognito() {
    const auth: AuthClient = {
      kind: 'cognito',
      currentUser: () => null,
      signIn: vi.fn().mockResolvedValue(undefined),
      signOut: vi.fn(),
      handleCallback: vi.fn(),
      getIdToken: vi.fn(),
      refreshIdToken: vi.fn(),
      subscribe: () => () => {},
    }
    return auth
  }

  it('has Continue with Google, email sign-in and Continue as a guest', async () => {
    const auth = fakeCognito()
    renderAt('/signin?next=%2Fevents%2Fsample-1', undefined, auth)
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))
    expect(auth.signIn).toHaveBeenCalledWith('google', '/events/sample-1')
    expect(await screen.findByText('Taking you to sign in…')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Continue as a guest' })).toHaveAttribute('href', '/events/sample-1')
    expect(screen.queryByText(/stand-in for real sign-in/)).toBeNull()
  })

  it('starts only one sign-in on a double click, or Google then email', async () => {
    const auth = fakeCognito()
    renderAt('/signin', undefined, auth)
    const google = screen.getByRole('button', { name: 'Continue with Google' })
    await userEvent.dblClick(google)
    await userEvent.click(screen.getByRole('button', { name: 'Sign in or create an account with email' }))
    expect(auth.signIn).toHaveBeenCalledTimes(1)
  })

  it('opens the Hosted UI page for email sign-in, sign-up and forgotten passwords', async () => {
    const auth = fakeCognito()
    renderAt('/signin', undefined, auth)
    await userEvent.click(screen.getByRole('button', { name: 'Sign in or create an account with email' }))
    expect(auth.signIn).toHaveBeenCalledWith(undefined, '/')
  })

  it('shows a message and lets you try again if it cannot start', async () => {
    const auth = fakeCognito()
    vi.mocked(auth.signIn).mockRejectedValueOnce(new Error('no crypto'))
    renderAt('/signin', undefined, auth)
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("couldn't start signing you in")
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))
    expect(auth.signIn).toHaveBeenCalledTimes(2)
  })
})

describe('sign-in when it is not set up', () => {
  const none = () => new NotConfiguredAuthClient()

  it('says so on /signin, and still lets guests carry on', async () => {
    renderAt('/signin', undefined, none())
    expect(screen.getByText(/Sign-in isn't set up on this site yet/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Sign in as/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Continue with Google/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'Continue as a guest' })).toBeInTheDocument()
  })

  it('shows no Sign in link in the header', async () => {
    renderAt('/events', undefined, none())
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull()
  })

  it('shows the same message when someone tries to post, edit or open /my', async () => {
    for (const target of ['/organise', '/my', '/events/sample-1/edit']) {
      renderAt(target, undefined, none())
      expect(await screen.findByText(/Sign-in isn't set up on this site yet/)).toBeInTheDocument()
      cleanup()
    }
  })

  it('keeps browsing and guest sign-up working', async () => {
    renderAt('/events/sample-1', makeBackend({ seed: [mine({ event_id: 'sample-1' })], signups: [] }).api, none())
    await userEvent.click(await screen.findByRole('button', { name: 'Sign up' }))
    const dialog = await screen.findByRole('dialog', { name: /Sign up to/ })
    await userEvent.type(within(dialog).getByLabelText('Your name'), 'Gus')
    await userEvent.type(within(dialog).getByLabelText('Your email address'), 'gus@example.com')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign up' }))
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument()
  })

  it('says it too on the callback page', async () => {
    renderAt('/auth/callback?code=x', undefined, none())
    expect(await screen.findByRole('alert')).toHaveTextContent("Sign-in isn't set up")
  })
})

describe('the callback page', () => {
  const config = { domain: 'x.auth.test', clientId: 'c', redirectUri: `${window.location.origin}/auth/callback` }

  async function startSignIn(claims: Record<string, unknown> = {}) {
    const storage = memoryStorage()
    const redirect = vi.fn()
    const holder = { nonce: '' }
    const fetchFn = vi.fn(async () => {
      const id = jwt({ sub: 'u1', name: 'Zoë', email: 'z@example.com', exp: Date.now() / 1000 + 3600, nonce: holder.nonce, ...claims })
      return new Response(JSON.stringify({ id_token: id, access_token: 'a', refresh_token: 'r' }), { status: 200 })
    })
    const auth = new CognitoAuthClient(config, { storage, fetchFn: fetchFn as unknown as typeof fetch, redirect })
    await auth.signIn(undefined, '/my')
    const params = new URL(redirect.mock.calls[0]![0]).searchParams
    holder.nonce = params.get('nonce')!
    return { auth, state: params.get('state')! }
  }

  it('finishes signing in and goes back to where the person was', async () => {
    const { auth, state } = await startSignIn()
    renderAt(`/auth/callback?code=abc&state=${state}`, undefined, auth)
    expect(await screen.findByRole('heading', { name: 'My clean-ups' })).toBeInTheDocument()
    expect(path()).toBe('/my')
    expect(screen.getByRole('link', { name: 'My account (Zoë)' })).toBeInTheDocument()
  })

  it('explains what went wrong, with a way to try again or carry on as a guest', async () => {
    const { auth } = await startSignIn()
    renderAt('/auth/callback?error=access_denied', undefined, auth)
    const heading = await screen.findByRole('heading', { name: "We couldn't sign you in" })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByRole('alert')).toHaveTextContent('Sign-in was cancelled')
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', '/signin')
    expect(screen.getByRole('link', { name: 'Carry on as a guest' })).toBeInTheDocument()
  })
})

describe('signing up to a clean-up', () => {
  const seed = [mine()]

  /** A guest presses Sign up, which opens a dialog with the form. */
  async function openForm() {
    await userEvent.click(await screen.findByRole('button', { name: 'Sign up' }))
    return screen.findByRole('dialog', { name: /Sign up to/ })
  }
  const submit = (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole('button', { name: 'Sign up' }))

  it('shows how many people are going', async () => {
    renderAs(null, '/events/e1', { seed, signups: [signup(), signup({ signup_id: 's2', email: 'b@example.com' }), signup({ signup_id: 's3', email: 'c@example.com', confirmed: false })] })
    expect(await screen.findByText('2 people going')).toBeInTheDocument()
  })

  it.each([
    [0, 'Nobody has signed up yet. Be the first!'],
    [1, '1 person going'],
  ])('says it nicely with %i people', async (n, text) => {
    renderAs(null, '/events/e1', { seed, signups: Array.from({ length: n }, (_, i) => signup({ signup_id: `s${i}`, email: `p${i}@example.com` })) })
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('asks a guest for their name and email, and sends them to check their email', async () => {
    const { api } = renderAs(null, '/events/e1', { seed })
    expect(await screen.findByRole('heading', { name: 'Sign up' })).toBeInTheDocument()
    // The form isn't on the page until someone asks to sign up.
    expect(screen.queryByLabelText('Your name')).toBeNull()
    const dialog = await openForm()
    expect(within(dialog).getByLabelText('Your name')).toHaveFocus()
    await userEvent.type(within(dialog).getByLabelText('Your name'), 'Gus Guest')
    await userEvent.type(within(dialog).getByLabelText('Your email address'), 'gus@example.com')
    await submit(dialog)

    const heading = await screen.findByRole('heading', { name: 'Check your email' })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByText('gus@example.com', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Your name')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull() // the dialog closes once they've signed up
    expect(screen.queryByText("You're signed up")).toBeNull()
    expect(screen.getByText('Nobody has signed up yet. Be the first!')).toBeInTheDocument() // not counted until they confirm
    expect(api.outbox()[0]).toMatchObject({ to: 'gus@example.com', subject: expect.stringContaining('Confirm') })
  })

  it('lets a guest go back and use a different address', async () => {
    renderAs(null, '/events/e1', { seed })
    const dialog = await openForm()
    await userEvent.type(within(dialog).getByLabelText('Your name'), 'Gus')
    await userEvent.type(within(dialog).getByLabelText('Your email address'), 'gus@example.com')
    await submit(dialog)
    await userEvent.click(await screen.findByRole('button', { name: 'Use a different email' }))
    const again = await openForm()
    expect(within(again).getByLabelText('Your email address')).toHaveValue('gus@example.com')
  })

  it('tells a guest they are signed up when the site does not ask guests to confirm', async () => {
    const { api } = renderAs(null, '/events/e1', { seed })
    vi.spyOn(api, 'signUp').mockResolvedValue({ kind: 'guest_signed_up' })
    const dialog = await openForm()
    await userEvent.type(within(dialog).getByLabelText('Your name'), 'Gus')
    await userEvent.type(within(dialog).getByLabelText('Your email address'), 'gus@example.com')
    await submit(dialog)
    expect(await screen.findByRole('heading', { name: "You're signed up" })).toBeInTheDocument()
    expect(screen.queryByText('Check your email')).toBeNull()
  })

  it('checks the guest form, focusing the first problem', async () => {
    const { api } = renderAs(null, '/events/e1', { seed })
    const send = vi.spyOn(api, 'signUp')
    const dialog = await openForm()
    await submit(dialog)
    expect(within(dialog).getByLabelText('Your name')).toHaveFocus()
    expect(within(dialog).getByLabelText('Your name')).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByText('Enter your name')).toBeInTheDocument()
    expect(within(dialog).getByText('Enter your email address')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Your name'), 'Gus')
    await userEvent.type(within(dialog).getByLabelText('Your email address'), 'gus@')
    await submit(dialog)
    expect(within(dialog).getByLabelText('Your email address')).toHaveFocus()
    expect(within(dialog).getByText('Enter an email address like name@example.com')).toBeInTheDocument()
    expect(send).not.toHaveBeenCalled()
  })

  it('shows what the server objects to against the field', async () => {
    const { api } = renderAs(null, '/events/e1', { seed })
    const { ValidationError } = await import('../src/api/EventsApi')
    vi.spyOn(api, 'signUp').mockRejectedValue(new ValidationError({ email: 'Must be a valid email address' }))
    const dialog = await openForm()
    await userEvent.type(within(dialog).getByLabelText('Your name'), 'Gus')
    await userEvent.type(within(dialog).getByLabelText('Your email address'), 'gus@example.com')
    await submit(dialog)
    expect(await within(dialog).findByText('Must be a valid email address')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Your name')).toHaveValue('Gus')
  })

  it('shows other failures in an alert and keeps the form', async () => {
    const { api } = renderAs(null, '/events/e1', { seed })
    vi.spyOn(api, 'signUp').mockRejectedValue(new ApiError("Couldn't reach the server."))
    const dialog = await openForm()
    await userEvent.type(within(dialog).getByLabelText('Your name'), 'Gus')
    await userEvent.type(within(dialog).getByLabelText('Your email address'), 'gus@example.com')
    await submit(dialog)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't reach the server.")
    expect(within(dialog).getByLabelText('Your name')).toHaveValue('Gus')
  })

  it('gives signed-in people one button, then says they are signed up and updates the count', async () => {
    const { api } = renderAs(STRANGER, '/events/e1', { seed, signups: [signup()] })
    expect(await screen.findByText('1 person going')).toBeInTheDocument()
    expect(screen.queryByLabelText('Your name')).toBeNull()
    expect(screen.getByText('Ann Other', { selector: 'strong' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sign up' }))

    const heading = await screen.findByRole('heading', { name: "You're signed up" })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByText(/on the morning of the clean-up/)).toBeInTheDocument()
    expect(screen.getByText(/unsubscribe link/)).toBeInTheDocument()
    expect(await screen.findByText('2 people going')).toBeInTheDocument()
    expect(screen.queryByText('Check your email')).toBeNull()
    expect(api.outbox()).toEqual([]) // signed in: no confirmation email needed
  })

  it('closes the dialog with Cancel, the close button or Escape, and nothing is sent', async () => {
    const { api } = renderAs(null, '/events/e1', { seed })
    const send = vi.spyOn(api, 'signUp')
    let dialog = await openForm()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    dialog = await openForm()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await openForm()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })

  it('does not open a dialog for someone signed in: one press signs them up', async () => {
    renderAs(STRANGER, '/events/e1', { seed, signups: [] })
    await userEvent.click(await screen.findByRole('button', { name: 'Sign up' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByRole('heading', { name: "You're signed up" })).toBeInTheDocument()
  })

  it('remembers a signed-in person is already going', async () => {
    renderAs(STRANGER, '/events/e1', { seed, signups: [signup({ name: 'Ann Other', email: 'ann@example.com' })] })
    expect(await screen.findByRole('heading', { name: "You're signed up" })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign up' })).toBeNull()
  })

  it('invites guests to sign in for one-click sign-up', async () => {
    renderAs(null, '/events/e1', { seed })
    const dialog = await openForm()
    expect(within(dialog).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/signin?next=%2Fevents%2Fe1')
  })

  it('offers a signed-in person to sign in again if their session ran out', async () => {
    const { api } = renderAs(STRANGER, '/events/e1', { seed })
    vi.spyOn(api, 'signUp').mockRejectedValue(new ApiError('Sign in to do this', 401))
    await userEvent.click(await screen.findByRole('button', { name: 'Sign up' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Your sign-in has run out.')
    expect(within(alert).getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/signin?next=%2Fevents%2Fe1')
  })

  it('is not offered for clean-ups that are cancelled or finished', async () => {
    renderAs(null, '/events/e1', { seed: [mine({ status: 'cancelled' })] })
    await screen.findByRole('heading', { level: 1, name: 'Cannon Hill Park litter pick' })
    expect(screen.queryByRole('heading', { name: 'Sign up' })).toBeNull()
  })

  it('still shows the page when the count cannot be loaded', async () => {
    const { api } = renderAs(null, '/events/e1', { seed })
    vi.spyOn(api, 'signupCount').mockRejectedValue(new ApiError('down'))
    expect(await screen.findByRole('heading', { name: 'Sign up' })).toBeInTheDocument()
    expect(screen.queryByText(/people going|Nobody/)).toBeNull()
  })
})

describe('the confirm page', () => {
  const backend = async () => {
    const b = makeBackend({ seed: [mine()], signups: [] })
    await b.api.signUp('e1', { name: 'Gus Guest', email: 'gus@example.com' })
    return b
  }
  const press = () => userEvent.click(screen.getByRole('button', { name: "Confirm I'm coming" }))

  it('waits for a button press, so a mail scanner opening the link confirms nobody', async () => {
    const { api, auth } = await backend()
    const confirm = vi.spyOn(api, 'confirmSignup')
    renderAt('/confirm?token=token-1', api, auth)
    expect(await screen.findByRole('heading', { name: "Confirm you're coming" })).toBeInTheDocument()
    expect(confirm).not.toHaveBeenCalled()
    expect(await api.signupCount('e1')).toBe(0)
  })

  it('confirms the sign-up when the button is pressed and says so', async () => {
    const { api, auth } = await backend()
    renderAt('/confirm?token=token-1', api, auth)
    await press()
    const heading = await screen.findByRole('heading', { name: "You're going!" })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByText('Cannon Hill Park litter pick', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'See the clean-up' })).toHaveAttribute('href', '/events/e1')
    expect(await api.signupCount('e1')).toBe(1)
    expect(document.title).toContain("You're going")
  })

  it('takes the token out of the address bar, but keeps using it', async () => {
    const { api, auth } = await backend()
    renderAt('/confirm?token=token-1', api, auth)
    await screen.findByRole('button', { name: "Confirm I'm coming" })
    await waitFor(() => expect(window.location.search).toBe(''))
    expect(window.location.pathname).toBe('/confirm')
    await press()
    expect(await screen.findByRole('heading', { name: "You're going!" })).toBeInTheDocument()
  })

  it('shows the button as busy while it works, and only sends once', async () => {
    const { api, auth } = await backend()
    let finish: () => void = () => {}
    const confirm = vi.spyOn(api, 'confirmSignup').mockImplementation(() => new Promise((r) => (finish = () => r({ event_id: 'e1', event_title: 'X' }))))
    renderAt('/confirm?token=token-1', api, auth)
    await press()
    const busy = screen.getByRole('button', { name: 'Just a moment…' })
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(busy)
    expect(confirm).toHaveBeenCalledTimes(1)
    finish()
    expect(await screen.findByRole('heading', { name: "You're going!" })).toBeInTheDocument()
  })

  it('explains a link that has expired or been used', async () => {
    const { api, auth } = await backend()
    renderAt('/confirm?token=wrong', api, auth)
    await press()
    expect(await screen.findByRole('heading', { name: "This link doesn't work" })).toBeInTheDocument()
    expect(screen.getByText(/confirmation links last a week/)).toBeInTheDocument()
    expect(await api.signupCount('e1')).toBe(0)
  })

  it('does not call the API with no token', async () => {
    const { api, auth } = await backend()
    const confirm = vi.spyOn(api, 'confirmSignup')
    renderAt('/confirm', api, auth)
    expect(await screen.findByRole('heading', { name: "This link doesn't work" })).toBeInTheDocument()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('shows an error with a retry when the server is unreachable', async () => {
    const { api, auth } = await backend()
    vi.spyOn(api, 'confirmSignup').mockRejectedValueOnce(new ApiError("Couldn't reach the server."))
    renderAt('/confirm?token=token-1', api, auth)
    await press()
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach the server.")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: "You're going!" })).toBeInTheDocument()
  })

  it('works end to end: sign up, open the emailed link, confirm, see the count go up', async () => {
    const { api, auth } = await backend()
    renderAt('/events/e1', api, auth)
    expect(await screen.findByText('Nobody has signed up yet. Be the first!')).toBeInTheDocument()
    const link = api.outbox()[0]!.links.find((l) => l.label.startsWith('Confirm'))!
    window.history.pushState(null, '', new URL(link.href).pathname + new URL(link.href).search)
    cleanupAndRender(api, auth)
    await press()
    expect(await screen.findByRole('heading', { name: "You're going!" })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'See the clean-up' }))
    expect(await screen.findByText('1 person going')).toBeInTheDocument()
  })
})

function cleanupAndRender(api: ReturnType<typeof makeBackend>['api'], auth: ReturnType<typeof makeBackend>['auth']) {
  document.body.innerHTML = ''
  renderAt(path(), api, auth)
}

describe('the unsubscribe page', () => {
  const backend = () => makeBackend({ seed: [mine()], signups: [signup()] })
  const press = () => userEvent.click(screen.getByRole('button', { name: 'Stop emails about this clean-up' }))

  it('waits for a button press, so a mail scanner opening the link unsubscribes nobody', async () => {
    const { api, auth } = backend()
    const unsubscribe = vi.spyOn(api, 'unsubscribe')
    renderAt('/unsubscribe?token=tok-gus', api, auth)
    expect(await screen.findByRole('button', { name: 'Stop emails about this clean-up' })).toBeInTheDocument()
    expect(unsubscribe).not.toHaveBeenCalled()
    expect(await api.signupCount('e1')).toBe(1)
    await waitFor(() => expect(window.location.search).toBe('')) // token removed from the address bar
  })

  it("confirms You won't get emails about the clean-up", async () => {
    const { api, auth } = backend()
    renderAt('/unsubscribe?token=tok-gus', api, auth)
    await press()
    const heading = await screen.findByRole('heading', { name: "You're unsubscribed" })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByText(/You won't get emails about/)).toHaveTextContent("You won't get emails about Cannon Hill Park litter pick.")
    expect(screen.getByRole('link', { name: 'Back to the clean-up' })).toHaveAttribute('href', '/events/e1')
    expect(await api.signupCount('e1')).toBe(0)
  })

  it('says what happened when the link has already been used', async () => {
    const { api, auth } = backend()
    renderAt('/unsubscribe?token=tok-gus', api, auth)
    await press()
    await screen.findByRole('heading', { name: "You're unsubscribed" })
    document.body.innerHTML = ''
    renderAt('/unsubscribe?token=tok-gus', api, auth)
    await press()
    expect(await screen.findByRole('heading', { name: 'Nothing to unsubscribe from' })).toBeInTheDocument()
    expect(screen.getByText(/already been used/)).toBeInTheDocument()
  })

  it('handles a missing token', async () => {
    renderAt('/unsubscribe')
    expect(await screen.findByRole('heading', { name: 'Nothing to unsubscribe from' })).toBeInTheDocument()
  })

  it('copes with a clean-up that no longer exists', async () => {
    const { api, auth } = backend()
    vi.spyOn(api, 'unsubscribe').mockResolvedValue({ event_id: 'e1', event_title: null })
    renderAt('/unsubscribe?token=tok-gus', api, auth)
    await press()
    expect(await screen.findByText("You won't get any more emails about that clean-up.")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Browse clean-ups' })).toBeInTheDocument()
  })
})

describe('edit and cancel buttons', () => {
  const seed = [mine(), mine({ event_id: 'legacy', title: 'Old one', organiser_id: null, organiser_name: null }), mine({ event_id: 'done', title: 'Done one', status: 'completed' })]
  const shown = async (user: typeof OLIVIA | null, id: string) => {
    renderAs(user, `/events/${id}`, { seed })
    await screen.findByRole('heading', { level: 1 })
    return {
      edit: screen.queryByRole('link', { name: 'Edit details' }),
      cancel: screen.queryByRole('button', { name: 'Cancel this clean-up' }),
    }
  }

  it('shows neither to guests or strangers', async () => {
    expect(await shown(null, 'e1')).toEqual({ edit: null, cancel: null })
  })

  it('shows neither to someone who did not organise it', async () => {
    expect(await shown(STRANGER, 'e1')).toEqual({ edit: null, cancel: null })
  })

  it('shows both to the organiser, with their name on the page', async () => {
    const { edit, cancel } = await shown(OLIVIA, 'e1')
    expect(edit).toHaveAttribute('href', '/events/e1/edit')
    expect(cancel).toBeInTheDocument()
    expect(screen.getByText(/Organised by Olivia Organiser/)).toBeInTheDocument()
  })

  it('shows both to a moderator, including on clean-ups from before accounts', async () => {
    const { edit, cancel } = await shown(MO, 'legacy')
    expect(edit).toBeInTheDocument()
    expect(cancel).toBeInTheDocument()
    expect(screen.getByText(/Organised by a former organiser/)).toBeInTheDocument()
  })

  it('shows nothing to the organiser of a legacy-free clean-up that has finished', async () => {
    expect(await shown(OLIVIA, 'done')).toEqual({ edit: null, cancel: null })
  })

  it('offers a moderator Edit but not Cancel on one that has finished', async () => {
    const { edit, cancel } = await shown(MO, 'done')
    expect(edit).toBeInTheDocument()
    expect(cancel).toBeNull()
  })

  it('follows what the server says, not who the page thinks you are', async () => {
    const { api } = renderAs(OLIVIA, '/events/e1', { seed })
    vi.spyOn(api, 'get').mockResolvedValue({ ...event(), can_edit: false })
    cleanupAndRender(api, makeBackend().auth)
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('link', { name: 'Edit details' })).toBeNull()
  })

  it('updates when the person signs in', async () => {
    const { auth } = renderAs(null, '/events/e1', { seed })
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('link', { name: 'Edit details' })).toBeNull()
    await auth.signInAs(OLIVIA)
    expect(await screen.findByRole('link', { name: 'Edit details' })).toBeInTheDocument()
  })
})

describe('cancelling a clean-up', () => {
  const going = signup({ name: 'Gus Guest', email: 'gus@example.com' })

  async function open() {
    const result = renderAs(OLIVIA, '/events/e1', { seed: [mine()], signups: [going] })
    const button = await screen.findByRole('button', { name: 'Cancel this clean-up' })
    await userEvent.click(button)
    return { ...result, button, dialog: screen.getByRole('alertdialog') }
  }

  it('asks first, naming the clean-up and warning that attendees are emailed, with "Keep it on" focused', async () => {
    const { dialog } = await open()
    expect(dialog).toHaveAccessibleName('Cancel this clean-up?')
    expect(within(dialog).getByText(/everyone who has signed up will be emailed/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Keep it on' })).toHaveFocus()
  })

  it('does nothing if you keep it on, and returns focus to the button', async () => {
    const { api, dialog, button } = await open()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep it on' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect((await api.get('e1'))?.status).toBe('upcoming')
    expect(button).toHaveFocus()
  })

  it('cancels, emails the attendees, and shows it', async () => {
    const { api, dialog } = await open()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, cancel it' }))
    const notice = await screen.findByText(/has been cancelled\. Everyone who signed up has been emailed/)
    await waitFor(() => expect(notice).toHaveFocus())
    expect(screen.getByText('Cancelled', { selector: '.pill' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel this clean-up' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Sign up' })).toBeNull()
    expect((await api.get('e1'))?.status).toBe('cancelled')
    expect(api.outbox()).toHaveLength(1)
    expect(api.outbox()[0]).toMatchObject({ to: 'gus@example.com', subject: 'Cancelled: Cannon Hill Park litter pick' })
  })

  it('shows a failure in the dialog and keeps the clean-up', async () => {
    const { api, dialog } = await open()
    vi.spyOn(api, 'updateStatus').mockRejectedValue(new ApiError("You can't change this clean-up's status", 403))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, cancel it' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't cancel: You can't change this clean-up's status")
    expect(screen.queryByText(/has been cancelled/)).toBeNull()
  })

  it('offers to sign in again if the session ran out', async () => {
    const { api, dialog } = await open()
    vi.spyOn(api, 'updateStatus').mockRejectedValue(new ApiError('Sign in to do this', 401))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, cancel it' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Your sign-in has run out')
    expect(within(dialog).getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/signin?next=%2Fevents%2Fe1')
  })
})

describe('marking a clean-up as done', () => {
  // NOW is 09:00 on Monday 4 January 2027.
  const started = mine({ date_time: '2027-01-04T08:00' })
  const button = () => screen.queryByRole('button', { name: 'Mark as done' })

  async function open(seed = [started]) {
    const result = renderAs(OLIVIA, '/events/e1', { seed })
    const opener = await screen.findByRole('button', { name: 'Mark as done' })
    await userEvent.click(opener)
    return { ...result, opener, dialog: screen.getByRole('alertdialog') }
  }

  it('is offered to the organiser once the clean-up has started, and not before', async () => {
    renderAs(OLIVIA, '/events/e1', { seed: [mine({ date_time: '2027-01-04T09:01' })] })
    await screen.findByRole('heading', { level: 1 })
    expect(button()).toBeNull()
    cleanup()
    renderAs(OLIVIA, '/events/e1', { seed: [mine({ date_time: '2027-01-04T09:00' })] })
    expect(await screen.findByRole('button', { name: 'Mark as done' })).toBeInTheDocument()
  })

  it('is still offered days later, when the clean-up is overdue', async () => {
    renderAs(OLIVIA, '/events/e1', { seed: [mine({ date_time: '2027-01-01T10:00' })] })
    expect(await screen.findByRole('button', { name: 'Mark as done' })).toBeInTheDocument()
  })

  it('is not offered to anyone else, or on a clean-up that is cancelled or done', async () => {
    renderAs(STRANGER, '/events/e1', { seed: [started] })
    await screen.findByRole('heading', { level: 1 })
    expect(button()).toBeNull()
    cleanup()
    renderAs(OLIVIA, '/events/e1', { seed: [mine({ ...started, status: 'cancelled' })] })
    await screen.findByRole('heading', { level: 1 })
    expect(button()).toBeNull()
  })

  it('asks first, with "Not yet" focused, and does nothing if you back out', async () => {
    const { api, dialog, opener } = await open()
    expect(dialog).toHaveAccessibleName('Mark this clean-up as done?')
    expect(within(dialog).getByText(/Only a moderator can undo this/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Not yet' })).toHaveFocus()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Not yet' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(opener).toHaveFocus()
    expect((await api.get('e1'))?.status).toBe('upcoming')
  })

  it('says the litter report will show as cleaned when there is one', async () => {
    const { dialog } = await open([{ ...started, report_id: 'r1' }])
    expect(within(dialog).getByText(/The litter report it was organised for will show as cleaned/)).toBeInTheDocument()
  })

  it('marks it done, without emailing anyone, and shows it', async () => {
    const { api, dialog } = await open()
    await userEvent.click(within(dialog).getByRole('button', { name: "Yes, it's done" }))
    const notice = await screen.findByText(/is marked as done\. Thank you for organising it!/)
    await waitFor(() => expect(notice).toHaveFocus())
    expect(screen.getByText('Completed', { selector: '.pill' })).toBeInTheDocument()
    expect(button()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancel this clean-up' })).toBeNull()
    expect((await api.get('e1'))?.status).toBe('completed')
    expect(api.outbox()).toHaveLength(0)
  })

  it('shows a failure in the dialog', async () => {
    const { api, dialog } = await open()
    vi.spyOn(api, 'updateStatus').mockRejectedValue(new ApiError("You can't change this clean-up's status", 403))
    await userEvent.click(within(dialog).getByRole('button', { name: "Yes, it's done" }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "Couldn't mark it as done: You can't change this clean-up's status",
    )
  })

  it('is refused by the mock API before the start, like the server', async () => {
    const { api } = makeBackend({ seed: [mine({ date_time: '2027-01-04T09:01' })], user: OLIVIA })
    await expect(api.updateStatus('e1', 'completed')).rejects.toMatchObject({ status: 403 })
    const later = makeBackend({ seed: [started], user: OLIVIA }).api
    await expect(later.updateStatus('e1', 'completed')).resolves.toMatchObject({ status: 'completed' })
    await expect(later.updateStatus('e1', 'upcoming')).rejects.toMatchObject({ status: 403 })
  })
})

describe('the edit page', () => {
  const seed = [mine()]

  it('is pre-filled, and saves only what changed, telling attendees', async () => {
    const { api } = renderAs(OLIVIA, '/events/e1/edit', { seed, signups: [signup()] })
    expect(await screen.findByRole('heading', { name: 'Edit your clean-up' })).toBeInTheDocument()
    expect(screen.getByLabelText('Name of your clean-up')).toHaveValue('Cannon Hill Park litter pick')
    expect(screen.getByLabelText('Meeting point')).toHaveValue('Cannon Hill Park, main gate')
    expect(screen.getByLabelText('Date')).toHaveValue('2027-01-09')
    expect(screen.getByLabelText('Start time')).toHaveValue('10:00')
    const update = vi.spyOn(api, 'update')

    fireEvent.input(screen.getByLabelText('Meeting point'), { target: { value: 'The boating lake' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    const heading = await screen.findByRole('heading', { name: 'Changes saved' })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(update).toHaveBeenCalledWith('e1', { location: 'The boating lake' })
    expect(screen.getByText(/Anyone who has signed up will get an email/)).toBeInTheDocument()
    expect((await api.get('e1'))?.location).toBe('The boating lake')
    expect(api.outbox()[0]).toMatchObject({ to: 'gus@example.com', subject: 'Changed: Cannon Hill Park litter pick' })
    expect(screen.getByRole('link', { name: 'View your clean-up' })).toHaveAttribute('href', '/events/e1')
  })

  it('adds, changes and removes the WhatsApp link, telling attendees', async () => {
    const { api } = renderAs(OLIVIA, '/events/e1/edit', { seed, signups: [signup()] })
    const field = await screen.findByLabelText('WhatsApp group link (optional)')
    expect(field).toHaveValue('')
    const update = vi.spyOn(api, 'update')

    fireEvent.input(field, { target: { value: 'https://chat.whatsapp.com/AbCdEfGh12345' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByRole('heading', { name: 'Changes saved' })
    expect(update).toHaveBeenLastCalledWith('e1', { whatsapp_url: 'https://chat.whatsapp.com/AbCdEfGh12345' })
    expect((await api.get('e1'))?.whatsapp_url).toBe('https://chat.whatsapp.com/AbCdEfGh12345')
    expect(api.outbox()[0]!.text).toContain('WhatsApp group')

    cleanup()
    renderAs(OLIVIA, '/events/e1/edit', { seed: [mine({ whatsapp_url: 'https://chat.whatsapp.com/AbCdEfGh12345' })] })
    const again = await screen.findByLabelText('WhatsApp group link (optional)')
    expect(again).toHaveValue('https://chat.whatsapp.com/AbCdEfGh12345')
  })

  it('takes the WhatsApp link off when the box is emptied', async () => {
    const { api } = renderAs(OLIVIA, '/events/e1/edit', {
      seed: [mine({ whatsapp_url: 'https://chat.whatsapp.com/AbCdEfGh12345' })],
    })
    const update = vi.spyOn(api, 'update')
    fireEvent.input(await screen.findByLabelText('WhatsApp group link (optional)'), { target: { value: '' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByRole('heading', { name: 'Changes saved' })
    expect(update).toHaveBeenCalledWith('e1', { whatsapp_url: '' })
    expect((await api.get('e1'))?.whatsapp_url ?? null).toBeNull()
  })

  it('keeps the place when only other details change, and swaps it when a new one is picked', async () => {
    const withPlace = mine({ place_id: 'mock-place-sutton-park', location: 'Sutton Park, Sutton Coldfield, UK' })
    const { api } = renderAs(OLIVIA, '/events/e1/edit', { seed: [withPlace] })
    const update = vi.spyOn(api, 'update')
    fireEvent.input(await screen.findByLabelText('Name of your clean-up'), { target: { value: 'Renamed' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByRole('heading', { name: 'Changes saved' })
    expect(update).toHaveBeenLastCalledWith('e1', { title: 'Renamed' })
    expect((await api.get('e1'))?.place_id).toBe('mock-place-sutton-park')

    cleanup()
    const second = renderAs(OLIVIA, '/events/e1/edit', { seed: [withPlace] })
    const updateAgain = vi.spyOn(second.api, 'update')
    const box = await screen.findByRole('combobox', { name: 'Meeting point' })
    await userEvent.clear(box)
    await userEvent.type(box, 'selly')
    await userEvent.click(await screen.findByRole('option', { name: /Selly Oak Park/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByRole('heading', { name: 'Changes saved' })
    expect(updateAgain).toHaveBeenLastCalledWith('e1', {
      location: 'Selly Oak Park, Gibbins Rd, Birmingham, UK',
      place_id: 'mock-place-selly-oak-park',
    })
  })

  it('forgets the place when the meeting point is typed over', async () => {
    const withPlace = mine({ place_id: 'mock-place-sutton-park', location: 'Sutton Park, Sutton Coldfield, UK' })
    const { api } = renderAs(OLIVIA, '/events/e1/edit', { seed: [withPlace] })
    fireEvent.input(await screen.findByRole('combobox', { name: 'Meeting point' }), { target: { value: 'The boating lake' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByRole('heading', { name: 'Changes saved' })
    expect((await api.get('e1'))?.place_id ?? null).toBeNull()
  })

  it('says so when nothing has changed, and sends nothing', async () => {
    const { api } = renderAs(OLIVIA, '/events/e1/edit', { seed })
    const update = vi.spyOn(api, 'update')
    await userEvent.click(await screen.findByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText("You haven't changed anything yet.")).toBeInTheDocument()
    expect(update).not.toHaveBeenCalled()
  })

  it('checks the form like organising does', async () => {
    renderAs(OLIVIA, '/events/e1/edit', { seed })
    fireEvent.input(await screen.findByLabelText('Name of your clean-up'), { target: { value: '' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(screen.getByRole('heading', { name: "There's 1 thing to fix" })).toBeInTheDocument()
    expect(screen.getByLabelText('Name of your clean-up')).toHaveAttribute('aria-invalid', 'true')
  })

  it('lets you fix other details of a clean-up whose date has passed, but not move it into the past', async () => {
    const { api } = renderAs(MO, '/events/e1/edit', { seed: [mine({ date_time: '2027-01-02T10:00' })] })
    fireEvent.input(await screen.findByLabelText('Name of your clean-up'), { target: { value: 'Renamed' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('heading', { name: 'Changes saved' })).toBeInTheDocument()
    expect((await api.get('e1'))?.title).toBe('Renamed')
  })

  it('has a way back without saving', async () => {
    renderAs(OLIVIA, '/events/e1/edit', { seed })
    expect(await screen.findByRole('link', { name: 'Discard changes' })).toHaveAttribute('href', '/events/e1')
  })

  it('tells someone who cannot edit, rather than showing the form', async () => {
    renderAs(STRANGER, '/events/e1/edit', { seed })
    expect(await screen.findByRole('heading', { name: "You can't edit this clean-up" })).toBeInTheDocument()
    expect(screen.queryByLabelText('Name of your clean-up')).toBeNull()
  })

  it('sends a guest to sign in, and back', async () => {
    renderAs(null, '/events/e1/edit', { seed })
    await screen.findByRole('heading', { name: 'Sign in' })
    expect(path()).toBe('/signin?next=%2Fevents%2Fe1%2Fedit')
    expect(screen.getByText('Sign in to edit your clean-up.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Sign in as Olivia/ }))
    expect(await screen.findByRole('heading', { name: 'Edit your clean-up' })).toBeInTheDocument()
  })

  it('has a not-found state', async () => {
    renderAs(OLIVIA, '/events/nope/edit', { seed })
    expect(await screen.findByRole('heading', { name: 'Clean-up not found' })).toBeInTheDocument()
  })

  it('goes to sign-in if the session ran out while saving', async () => {
    const { api, auth } = renderAs(OLIVIA, '/events/e1/edit', { seed })
    // As in real life: the API says 401 after the token could not be refreshed, which also signs the
    // person out here (someone still signed in is sent straight back from the sign-in page).
    vi.spyOn(api, 'update').mockImplementation(async () => {
      await auth.signOut()
      throw new ApiError('Sign in to do this', 401)
    })
    fireEvent.input(await screen.findByLabelText('Meeting point'), { target: { value: 'Elsewhere' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByRole('heading', { name: 'Sign in' })
    expect(path()).toBe('/signin?next=%2Fevents%2Fe1%2Fedit')
  })
})

describe('organising needs an account', () => {
  const fill = (values: Record<string, string>) => {
    for (const [label, value] of Object.entries(values)) fireEvent.input(screen.getByLabelText(label), { target: { value } })
  }
  const typed = {
    'Name of your clean-up': 'Canal pick',
    'Details & what to bring (optional)': 'About an hour.',
    'Meeting point': 'Typhoo Wharf',
  }

  it('sends a guest to sign in, explaining why, then back to the form', async () => {
    renderAt('/organise')
    await screen.findByRole('heading', { name: 'Sign in' })
    expect(path()).toBe('/signin?next=%2Forganise')
    expect(screen.getByText(/Posting a clean-up needs an account/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Sign in as Olivia/ }))
    expect(await screen.findByRole('heading', { name: 'Organise a clean-up' })).toBeInTheDocument()
    expect(path()).toBe('/organise')
  })

  it('keeps what was typed when the sign-in has run out, and restores it afterwards', async () => {
    const { api, auth } = renderAs(OLIVIA, '/organise')
    // What really happens: the API refuses the token, the refresh fails, so the person is signed out.
    vi.spyOn(api, 'create').mockImplementationOnce(async () => {
      await auth.signOut()
      throw new ApiError('Sign in to do this', 401)
    })
    fill({ ...typed, Date: '2027-01-16', 'Start time': '10:00' })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))

    await screen.findByRole('heading', { name: 'Sign in' })
    expect(path()).toBe('/signin?next=%2Forganise')
    expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({ title: 'Canal pick', location: 'Typhoo Wharf', date: '2027-01-16' })

    await userEvent.click(screen.getByRole('button', { name: /Sign in as Olivia/ }))
    expect(await screen.findByLabelText('Name of your clean-up')).toHaveValue('Canal pick')
    expect(screen.getByLabelText('Details & what to bring (optional)')).toHaveValue('About an hour.')
    expect(screen.getByLabelText('Meeting point')).toHaveValue('Typhoo Wharf')
    expect(screen.getByLabelText('Date')).toHaveValue('2027-01-16')
    expect(screen.getByLabelText('Start time')).toHaveValue('10:00')
    expect(screen.getByRole('status')).toHaveTextContent("we've kept what you'd typed")

    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    expect(await screen.findByRole('heading', { name: 'Your clean-up is live' })).toBeInTheDocument()
    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull() // posted: nothing left to restore
  })

  it('keeps the draft as you type, and clears it once posted', async () => {
    renderAs(OLIVIA, '/organise')
    fill(typed)
    expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({ title: 'Canal pick' })
    fill({ Date: '2027-01-16', 'Start time': '10:00' })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await screen.findByRole('heading', { name: 'Your clean-up is live' })
    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('starts empty for a signed-in person with no draft, and says who is posting', async () => {
    renderAs(OLIVIA, '/organise')
    expect(screen.getByLabelText('Name of your clean-up')).toHaveValue('')
    expect(screen.getByText(/Posting as Olivia Organiser/)).toBeInTheDocument()
  })

  it('makes the poster the organiser, so they can edit it', async () => {
    renderAs(OLIVIA, '/organise')
    fill({ ...typed, Date: '2027-01-16', 'Start time': '10:00' })
    await userEvent.click(screen.getByRole('button', { name: 'Post clean-up' }))
    await userEvent.click(await screen.findByRole('link', { name: 'View your clean-up' }))
    expect(await screen.findByText(/Organised by Olivia Organiser/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Edit details' })).toBeInTheDocument()
  })
})

describe('the admin page is for moderators', () => {
  it('tells a guest, with a way to sign in and come back', async () => {
    renderAt('/admin')
    expect(await screen.findByRole('heading', { name: 'Moderators only' })).toBeInTheDocument()
    const main = within(screen.getByRole('main'))
    expect(main.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/signin?next=%2Fadmin')
    expect(screen.queryByRole('heading', { name: 'Manage clean-ups' })).toBeNull()
  })

  it('tells a signed-in non-moderator, without offering to sign in', async () => {
    renderAs(OLIVIA, '/admin')
    expect(await screen.findByRole('heading', { name: 'Moderators only' })).toBeInTheDocument()
    expect(screen.getByText(/isn't a moderator account/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
    expect(document.title).toContain('Moderators only')
  })

  it('shows the moderation list to a moderator, and the page appears once they sign in', async () => {
    const { auth } = renderAt('/admin')
    await screen.findByRole('heading', { name: 'Moderators only' })
    await auth.signInAs(MO)
    expect(await screen.findByRole('heading', { name: 'Manage clean-ups' })).toBeInTheDocument()
  })
})

describe('/my', () => {
  const seed = [
    mine({ event_id: 'org1', title: 'My own pick', date_time: '2027-01-20T10:00' }),
    mine({ event_id: 'org2', title: 'My old pick', date_time: '2026-12-01T10:00', status: 'completed' }),
    event({ event_id: 'oth', title: 'Someone else’s pick', organiser_id: 'dev-sam', organiser_name: 'Sam Organiser', date_time: '2027-01-12T10:00' }),
    event({ event_id: 'nope', title: 'Not going to this', organiser_id: 'dev-sam', date_time: '2027-01-13T10:00' }),
  ]
  const going = signup({ signup_id: 's1', event_id: 'oth', name: 'Olivia Organiser', email: 'olivia@example.com' })

  it('lists the clean-ups you organise and the ones you are going to', async () => {
    renderAs(OLIVIA, '/my', { seed, signups: [going] })
    const organising = (await screen.findByRole('heading', { name: "Clean-ups you're organising" })).closest('section')!
    expect(within(organising).getByRole('link', { name: /My own pick/ })).toHaveAttribute('href', '/events/org1')
    expect(within(organising).getByRole('heading', { name: 'Finished or cancelled' })).toBeInTheDocument()
    expect(within(organising).getByRole('link', { name: /My old pick/ })).toBeInTheDocument()
    expect(within(organising).queryByText(/Someone else/)).toBeNull()

    const attending = screen.getByRole('heading', { name: "Clean-ups you're going to" }).closest('section')!
    expect(within(attending).getByRole('link', { name: /Someone else’s pick/ })).toBeInTheDocument()
    expect(within(attending).queryByText(/Not going to this/)).toBeNull()
    expect(screen.getByText('Signed in as Olivia Organiser (olivia@example.com).')).toBeInTheDocument()
  })

  it('has friendly empty states', async () => {
    renderAs(STRANGER, '/my', { seed, signups: [] })
    expect(await screen.findByText(/You haven't posted one yet/)).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Organise a clean-up' })).toHaveAttribute('href', '/organise')
    expect(screen.getByText(/You haven't signed up to any yet/)).toBeInTheDocument()
  })

  it('sends a guest to sign in and back', async () => {
    renderAt('/my')
    await screen.findByRole('heading', { name: 'Sign in' })
    expect(path()).toBe('/signin?next=%2Fmy')
    await userEvent.click(screen.getByRole('button', { name: /Sign in as Olivia/ }))
    expect(await screen.findByRole('heading', { name: 'My clean-ups' })).toBeInTheDocument()
  })

  it('shows an error with a retry', async () => {
    const { api, auth } = makeBackend({ seed, user: OLIVIA })
    vi.spyOn(api, 'mySignups').mockRejectedValueOnce(new ApiError("Couldn't reach the server."))
    renderAt('/my', api, auth)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach the server.")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: "Clean-ups you're organising" })).toBeInTheDocument()
  })
})

describe('the mock outbox on /admin', () => {
  it('starts empty, and explains that nothing really leaves the browser', async () => {
    renderAs(MO, '/admin', { seed: [mine()] })
    const panel = (await screen.findByRole('heading', { name: 'Emails sent (demo)' })).closest('section')!
    expect(within(panel).getByText(/No emails yet/)).toBeInTheDocument()
    expect(within(panel).getByText(/nothing leaves your browser/)).toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: 'Clear' })).toBeNull()
  })

  it('lists the confirmation email with its link', async () => {
    const { api, auth } = makeBackend({ seed: [mine()], signups: [signup()] })
    await api.signUp('e1', { name: 'Pat', email: 'pat@example.com' })
    await auth.signInAs(MO)
    renderAt('/admin', api, auth)
    const panel = (await screen.findByRole('heading', { name: 'Emails sent (demo)' })).closest('section')!
    expect(within(panel).getByText("Confirm you're coming to Cannon Hill Park litter pick", { selector: 'strong' })).toBeInTheDocument()
    expect(within(panel).getByText(/To pat@example.com/)).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: "Confirm I'm coming" })).toHaveAttribute('href', expect.stringMatching(/\/confirm\?token=/))
    expect(within(panel).getByRole('link', { name: 'Unsubscribe' })).toBeInTheDocument()
  })

  it('shows the emails sent when a moderator cancels from the admin list, live', async () => {
    renderAs(MO, '/admin', { seed: [mine()], signups: [signup()] })
    const row = (await screen.findByRole('link', { name: /Cannon Hill/ })).closest('li')!
    fireEvent.change(within(row).getByLabelText(/Status/), { target: { value: 'cancelled' } })
    await userEvent.click(within(row).getByRole('button', { name: /Save/ }))
    expect(await screen.findByText('Cancelled: Cannon Hill Park litter pick', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByText(/To gus@example.com/)).toBeInTheDocument()
  })

  it('can be cleared', async () => {
    renderAs(MO, '/admin', { seed: [mine()], signups: [signup()] })
    const row = (await screen.findByRole('link', { name: /Cannon Hill/ })).closest('li')!
    fireEvent.change(within(row).getByLabelText(/Status/), { target: { value: 'cancelled' } })
    await userEvent.click(within(row).getByRole('button', { name: /Save/ }))
    await screen.findByText('Cancelled: Cannon Hill Park litter pick', { selector: 'strong' })
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.queryByText('Cancelled: Cannon Hill Park litter pick', { selector: 'strong' })).toBeNull()
    expect(screen.getByText(/No emails yet/)).toBeInTheDocument()
  })

  it('is not shown with a real API', async () => {
    const { api } = renderAs(MO, '/admin', { seed: [mine()] })
    const real = Object.create(api, { outbox: { value: undefined } })
    cleanupAndRender(real, makeBackend({ user: MO }).auth)
    await screen.findByRole('heading', { name: 'Manage clean-ups' })
    expect(screen.queryByRole('heading', { name: 'Emails sent (demo)' })).toBeNull()
  })
})

describe('the home page', () => {
  it('no longer promises "no account needed"', async () => {
    renderAt('/')
    expect(screen.queryByText(/no account needed/)).toBeNull()
  })
})
