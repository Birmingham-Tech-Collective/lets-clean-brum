import { fireEvent, screen, waitFor, within } from '@testing-library/preact'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api/EventsApi'
import { HttpEventsApi } from '../src/api/HttpEventsApi'
import { badgeProgress, badgeSeenKey, BADGES } from '../src/domain/badges'
import { makeBackend, MO, OLIVIA, renderAs, renderAt } from './helpers'

const SEEN = badgeSeenKey(OLIVIA.user_id)

beforeEach(() => window.localStorage.clear())

describe('badgeProgress', () => {
  const at = (n: number) => badgeProgress(n)
  const names = (n: number) => at(n).earned.map((b) => b.name)

  it('has six badges, from 1 to 100', () => {
    expect(BADGES.map((b) => [b.at, b.name])).toEqual([
      [1, 'First pick'],
      [5, 'Bag filler'],
      [10, 'Good neighbour'],
      [25, 'Street star'],
      [50, 'Park champion'],
      [100, 'Brum royalty'],
    ])
  })

  it('at 0: nothing earned, one to go to the first', () => {
    expect(at(0)).toMatchObject({ count: 0, earned: [], current: null, toGo: 1, percent: 0 })
    expect(at(0).next?.name).toBe('First pick')
  })

  it('at 1: the first badge, measuring from it to the next', () => {
    expect(names(1)).toEqual(['First pick'])
    expect(at(1)).toMatchObject({ toGo: 4, percent: 0 })
    expect(at(1).current?.name).toBe('First pick')
    expect(at(1).next?.name).toBe('Bag filler')
  })

  it('at 4: three quarters of the way to Bag filler', () => {
    expect(at(4)).toMatchObject({ toGo: 1, percent: 75 })
    expect(at(4).current?.name).toBe('First pick')
  })

  it('at 5: Bag filler, starting again towards Good neighbour', () => {
    expect(names(5)).toEqual(['First pick', 'Bag filler'])
    expect(at(5)).toMatchObject({ toGo: 5, percent: 0 })
  })

  it('at 99: one short of the crown', () => {
    expect(at(99).current?.name).toBe('Park champion')
    expect(at(99).next?.name).toBe('Brum royalty')
    expect(at(99)).toMatchObject({ toGo: 1, percent: 98 })
  })

  it('at 100 and beyond: every badge, nothing next', () => {
    for (const n of [100, 150]) {
      expect(at(n).earned).toHaveLength(6)
      expect(at(n)).toMatchObject({ count: n, next: null, toGo: 0, percent: 100 })
      expect(at(n).current?.name).toBe('Brum royalty')
    }
  })

  it('treats nonsense as nothing done', () => {
    expect(at(-3)).toMatchObject({ count: 0, current: null })
  })
})

describe('the profile from the API', () => {
  it('reads GET /me/profile', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ cleanups: 3, joined: 1, organised: 1, spots_cleaned: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const api = new HttpEventsApi('/api', fetch)
    expect(await api.myProfile()).toEqual({ cleanups: 3, joined: 1, organised: 1, spots_cleaned: 1 })
    expect(fetch.mock.calls[0]![0]).toBe('/api/me/profile')
  })

  it('in the mock: adds up, needs a sign-in, and goes with the account', async () => {
    const profiles = { 'dev-olivia': { joined: 29, organised: 8, spots_cleaned: 4 } }
    const { api, auth } = makeBackend({ profiles, user: OLIVIA })
    expect(await api.myProfile()).toEqual({ cleanups: 41, joined: 29, organised: 8, spots_cleaned: 4 })
    await api.deleteAccount()
    expect(await api.myProfile()).toMatchObject({ cleanups: 0 })
    await auth.signOut()
    await expect(api.myProfile()).rejects.toMatchObject({ status: 401 })
  })
})

describe('the badge card on /my', () => {
  const show = async (joined: number, organised = 0, spots_cleaned = 0, seen?: number) => {
    window.localStorage.setItem(SEEN, String(seen ?? joined + organised + spots_cleaned))
    const result = renderAs(OLIVIA, '/my', { profiles: { 'dev-olivia': { joined, organised, spots_cleaned } } })
    const card = (await screen.findByRole('heading', { name: 'Your badges' })).closest('section')!
    return { ...result, card }
  }

  it('sits above the lists', async () => {
    const { card } = await show(1)
    const lists = await screen.findByRole('heading', { name: "Clean-ups you're organising" })
    expect(card.compareDocumentPosition(lists) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the count, the latest badge, progress and the breakdown', async () => {
    const { card } = await show(29, 8, 4)
    expect(within(card).getByText('41')).toBeInTheDocument()
    expect(within(card).getByText('clean-ups done')).toBeInTheDocument()
    expect(within(card).getByText(/Latest badge:/)).toHaveTextContent('Latest badge: Street star')
    expect(within(card).getByText(/more to/)).toHaveTextContent('9 more to Park champion')
    expect(within(card).getByText('41 / 50')).toBeInTheDocument()
    const bar = within(card).getByRole('progressbar', { name: 'Progress to Park champion' })
    expect(bar).toHaveAttribute('aria-valuemin', '25')
    expect(bar).toHaveAttribute('aria-valuemax', '50')
    expect(bar).toHaveAttribute('aria-valuenow', '41')
    expect(within(card).getByText(/you joined/)).toHaveTextContent('29 you joined · 8 you organised · 4 spots you cleaned')
  })

  it('lists all six, earned and not, with the name as text', async () => {
    const { card } = await show(29, 8, 4)
    const items = within(within(card).getByRole('list', { name: 'All six badges' })).getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual([
      'First pick (earned)',
      'Bag filler (earned)',
      'Good neighbour (earned)',
      'Street star (earned)',
      'Park championat 50',
      'Brum royaltyat 100',
    ])
    expect(card.querySelector('.badge-icon--locked')).toHaveAttribute('aria-hidden', 'true')
    expect(card.querySelectorAll('.badge-icon--locked')).toHaveLength(2)
  })

  it('speaks of one clean-up and one spot in the singular', async () => {
    const { card } = await show(0, 0, 1)
    expect(within(card).getByText('clean-up done')).toBeInTheDocument()
    expect(within(card).getByText(/you joined/)).toHaveTextContent('0 you joined · 0 you organised · 1 spot you cleaned')
  })

  it('at 0, says how to earn the first one', async () => {
    const { card } = await show(0)
    expect(within(card).getByText(/Your first clean-up earns your first badge/)).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'Find a clean-up' })).toHaveAttribute('href', '/events')
    expect(within(card).getByRole('progressbar', { name: 'Progress to First pick' })).toHaveAttribute('aria-valuenow', '0')
    expect(within(card).queryByText(/you joined/)).toBeNull()
    expect(card.querySelectorAll('.badge-icon--locked')).toHaveLength(6)
  })

  it('at 100 or more, has nothing left to reach', async () => {
    const { card } = await show(120, 20, 10)
    expect(within(card).getByText("You've earned every badge. Thank you.")).toBeInTheDocument()
    expect(within(card).queryByRole('progressbar')).toBeNull()
    expect(within(card).getByText(/Latest badge:/)).toHaveTextContent('Brum royalty')
  })

  it('loads on its own: a failure says so with a retry, and the rest of the page still works', async () => {
    const { api, auth } = makeBackend({ user: OLIVIA })
    const spy = vi.spyOn(api, 'myProfile').mockRejectedValueOnce(new ApiError('Server error', 500))
    renderAt('/my', api, auth)

    const alert = (await screen.findByText("Couldn't load your badges. Server error")).closest('[role="alert"]')!
    expect(await screen.findByRole('heading', { name: "Clean-ups you're organising" })).toBeInTheDocument()
    await userEvent.click(within(alert as HTMLElement).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Your badges' })).toBeInTheDocument()
    expect(spy).toHaveBeenCalledTimes(2)
  })
})

describe('the new-badge sheet', () => {
  const open = (joined: number, user = OLIVIA) =>
    renderAs(user, '/my', { profiles: { [user.user_id]: { joined, organised: 0, spots_cleaned: 0 } } })

  it('announces a newly earned badge once, in a dialog, and remembers it', async () => {
    window.localStorage.setItem(SEEN, '1')
    open(5)
    const dialog = await screen.findByRole('dialog', { name: 'New badge: Bag filler' })
    expect(within(dialog).getByText('Five done. That is a lot of bags.')).toBeInTheDocument()
    // A modal: the page behind is made inert. (Tests have no #app and jsdom ignores inert, so the
    // router's focus on load can land behind the dialog here; in a browser it can't.)
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(window.localStorage.getItem(SEEN)).toBe('5')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Nice one' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Your badges' })).toHaveFocus()
  })

  it("doesn't show again on the next visit", async () => {
    window.localStorage.setItem(SEEN, '1')
    open(7)
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    document.body.innerHTML = ''
    open(7)
    await screen.findByRole('heading', { name: 'Your badges' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows only the highest new badge, even when several were passed at once', async () => {
    open(41)
    expect(await screen.findByRole('dialog', { name: 'New badge: Street star' })).toBeInTheDocument()
    expect(screen.queryAllByRole('dialog')).toHaveLength(1)
  })

  it('says nothing before the first badge, or for a badge already seen', async () => {
    open(0)
    await screen.findByRole('heading', { name: 'Your badges' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.localStorage.getItem(SEEN)).toBeNull()

    document.body.innerHTML = ''
    window.localStorage.setItem(SEEN, '25')
    open(30)
    await screen.findByRole('heading', { name: 'Your badges' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('remembers per account on this device', async () => {
    window.localStorage.setItem(SEEN, '100')
    open(1, MO)
    expect(await screen.findByRole('dialog', { name: 'New badge: First pick' })).toBeInTheDocument()
    expect(window.localStorage.getItem(badgeSeenKey(MO.user_id))).toBe('1')
  })

  it('gives the crown its own words', async () => {
    window.localStorage.setItem(SEEN, '50')
    open(100)
    const dialog = await screen.findByRole('dialog', { name: 'New badge: Brum royalty' })
    expect(within(dialog).getByText(/Birmingham is cleaner because of you/)).toBeInTheDocument()
  })
})
