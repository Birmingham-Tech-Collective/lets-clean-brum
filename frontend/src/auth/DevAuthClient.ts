/**
 * Fake accounts for mock mode and local development: no password, no network. It issues the
 * `dev:<user_id>:<email>:<name>[:moderator]` tokens that the backend accepts when AUTH_MODE=dev.
 */
import type { AuthUser } from '../domain/account'
import { type AuthClient, Listeners } from './AuthClient'

export const DEV_USERS: readonly AuthUser[] = [
  { user_id: 'dev-olivia', name: 'Olivia Organiser', email: 'olivia@example.com', is_moderator: false },
  { user_id: 'dev-mo', name: 'Mo Moderator', email: 'mo@example.com', is_moderator: true },
]

export const DEV_USER_KEY = 'lets-clean-brum:auth:dev-user'

/** The token format has colons between parts, so none may appear inside one. */
const clean = (text: string) => text.replace(/:/g, ' ').replace(/\s+/g, ' ').trim()

export function devToken(user: AuthUser): string {
  const parts = ['dev', clean(user.user_id), clean(user.email), clean(user.name)]
  if (user.is_moderator) parts.push('moderator')
  return parts.join(':')
}

/** A stable made-up id for someone typing their own name and email. */
export function devUserFor(name: string, email: string): AuthUser {
  const address = clean(email).toLowerCase()
  return {
    user_id: `dev-${address.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
    name: clean(name),
    email: address,
    is_moderator: false,
  }
}

export class DevAuthClient implements AuthClient {
  readonly kind = 'dev'
  private readonly listeners = new Listeners()
  private user: AuthUser | null

  constructor(private readonly storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
    this.user = this.restore()
  }

  currentUser(): AuthUser | null {
    return this.user
  }

  /** Picks a fake user. This is what the dev sign-in page calls. */
  async signInAs(user: AuthUser): Promise<void> {
    this.user = { ...user }
    try {
      this.storage?.setItem(DEV_USER_KEY, JSON.stringify(this.user))
    } catch {
      // Storage blocked: signed in until the page reloads.
    }
    this.listeners.notify()
  }

  /** There's no Hosted UI here, so "sign in" means the first demo user. */
  signIn(): Promise<void> {
    return this.signInAs(DEV_USERS[0]!)
  }

  async signOut(): Promise<void> {
    this.user = null
    try {
      this.storage?.removeItem(DEV_USER_KEY)
    } catch {
      // Nothing to forget.
    }
    this.listeners.notify()
  }

  async handleCallback(): Promise<string> {
    return '/'
  }

  async getIdToken(): Promise<string | null> {
    return this.user ? devToken(this.user) : null
  }

  /** Dev tokens never expire, so if the API refuses one there's nothing to refresh: sign out. */
  async refreshIdToken(): Promise<string | null> {
    await this.signOut()
    return null
  }

  subscribe(listener: () => void): () => void {
    return this.listeners.add(listener)
  }

  private restore(): AuthUser | null {
    try {
      const saved = this.storage?.getItem(DEV_USER_KEY)
      const parsed = saved ? (JSON.parse(saved) as Partial<AuthUser>) : null
      if (parsed && typeof parsed.user_id === 'string' && typeof parsed.name === 'string' && typeof parsed.email === 'string') {
        return { user_id: parsed.user_id, name: parsed.name, email: parsed.email, is_moderator: parsed.is_moderator === true }
      }
    } catch {
      // Unreadable: start signed out.
    }
    return null
  }
}
