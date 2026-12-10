import type { AuthUser } from '../domain/account'

export type SignInProvider = 'google'

/**
 * The port the UI depends on for accounts. CognitoAuthClient does the real thing (Hosted UI,
 * PKCE); DevAuthClient fakes it for mock mode and local development.
 */
export interface AuthClient {
  /** `none`: sign-in isn't configured on this site (guests can still browse and sign up). */
  readonly kind: 'cognito' | 'dev' | 'none'
  /** Who is signed in right now, or null for a guest. Synchronous: it reads stored tokens. */
  currentUser(): AuthUser | null
  /**
   * Starts signing in. For Cognito this leaves the site for the Hosted UI (Google if asked,
   * else the email and password page) and comes back to /auth/callback, then to `returnTo`.
   */
  signIn(provider?: SignInProvider, returnTo?: string): Promise<void>
  /** Forgets the session (and, for Cognito, ends it on the Hosted UI too). */
  signOut(): Promise<void>
  /** Finishes signing in from the /auth/callback URL. Resolves to the path to go back to. */
  handleCallback(url: string): Promise<string>
  /** An ID token for the API, refreshed first if it's about to expire. Null for a guest. */
  getIdToken(): Promise<string | null>
  /** Forces a refresh (the API said no to the token). Null if signed out as a result. */
  refreshIdToken(): Promise<string | null>
  /** Calls `listener` when someone signs in or out. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void
}

/** Signing in went wrong in a way worth telling the person about. */
export class AuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

/** The part of an AuthClient the HTTP API needs. */
export type TokenSource = Pick<AuthClient, 'getIdToken' | 'refreshIdToken'>

export class Listeners {
  private readonly set = new Set<() => void>()

  add(listener: () => void): () => void {
    this.set.add(listener)
    return () => void this.set.delete(listener)
  }

  notify() {
    for (const listener of [...this.set]) listener()
  }
}

/**
 * Only same-site paths: stops "?next=https://evil.example" turning sign-in into an open redirect.
 * Browsers strip tabs and newlines from URLs, so "/\t/evil.example" would become "//evil.example";
 * control characters and backslashes are refused outright, and what's left is resolved against
 * this site and must stay on it.
 */
export function safeReturnTo(value: string | null | undefined, fallback = '/'): string {
  // eslint-disable-next-line no-control-regex
  if (!value || !value.startsWith('/') || /[\u0000-\u001f\u007f\\]/.test(value)) return fallback
  try {
    const origin = window.location.origin
    const url = new URL(value, origin)
    if (url.origin !== origin || !url.pathname.startsWith('/') || url.pathname.startsWith('//')) return fallback
    return url.pathname + url.search + url.hash
  } catch {
    return fallback
  }
}

/** Pages that need an account: a guest "going back" to one of these would just bounce again. */
export function needsAccount(path: string): boolean {
  return /^\/(organise|my|admin)(\/|\?|$)/.test(path) || /^\/reports\/new(\?|$)/.test(path) || /^\/events\/[^/?]+\/edit(\?|$)/.test(path)
}
