/**
 * Accounts through Amazon Cognito's Hosted UI: the OAuth2 authorization code flow with PKCE, so
 * the browser never sees a client secret and the password page is Cognito's, not ours.
 *
 * Tokens live in localStorage, so a visitor stays signed in across tabs, closing the browser and
 * phones discarding a background tab, until the refresh token runs out (30 days: see
 * refresh_token_validity in infra/envs/dev/cognito.tf) or they sign out. The price: script
 * injected into the page could read them (sessionStorage has the same weakness, it just lasts
 * less long). The site loads no third-party scripts; a Content-Security-Policy would harden it
 * further. The ID token is what the API checks.
 */
import type { AuthUser } from '../domain/account'
import { type AuthClient, AuthError, Listeners, safeReturnTo, type SignInProvider } from './AuthClient'
import { createPkce, decodeJwt, randomString } from './pkce'

export interface CognitoConfig {
  /** The Hosted UI domain, with or without https://, e.g. lets-clean-brum.auth.eu-west-2.amazoncognito.com */
  domain: string
  clientId: string
  /** Where Cognito sends people back to: https://<site>/auth/callback */
  redirectUri: string
}

export interface CognitoDeps {
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  fetchFn?: typeof fetch
  /** Leaves the site. Injected so tests can see where it would go. */
  redirect?: (url: string) => void
  now?: () => number
}

interface Tokens {
  id_token: string
  refresh_token?: string
  /** Milliseconds since the epoch: the ID token's own `exp`. */
  expires_at: number
}

interface Pending {
  verifier: string
  state: string
  nonce: string
  returnTo: string
}

interface TokenResponse {
  id_token?: string
  access_token?: string
  refresh_token?: string
  error?: string
}

export const TOKENS_KEY = 'lets-clean-brum:auth:tokens'
export const PENDING_KEY = 'lets-clean-brum:auth:pending'
const SCOPES = 'openid email profile'
const MODERATORS_GROUP = 'moderators'
/** Refresh this long before expiry, so a request doesn't leave with a token about to lapse. */
const EXPIRY_MARGIN_MS = 60_000

export class CognitoAuthClient implements AuthClient {
  readonly kind = 'cognito'
  private readonly base: string
  private readonly storage: NonNullable<CognitoDeps['storage']>
  private readonly fetchFn: typeof fetch
  private readonly redirect: (url: string) => void
  private readonly now: () => number
  private readonly listeners = new Listeners()
  private refreshing: Promise<string | null> | null = null
  private readonly callbacks = new Map<string, Promise<string>>()

  constructor(
    private readonly config: CognitoConfig,
    deps: CognitoDeps = {},
  ) {
    this.base = /^https?:\/\//.test(config.domain) ? config.domain.replace(/\/+$/, '') : `https://${config.domain}`
    this.storage = deps.storage ?? window.localStorage
    this.fetchFn = deps.fetchFn ?? ((...args) => fetch(...args))
    this.redirect = deps.redirect ?? ((url) => window.location.assign(url))
    this.now = deps.now ?? (() => Date.now())
    // Another tab signed in or out: tell this one, so its header doesn't show a stale account.
    if (!deps.storage && typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === TOKENS_KEY || e.key === null) this.listeners.notify()
      })
    }
  }

  currentUser(): AuthUser | null {
    const tokens = this.readTokens()
    if (!tokens) return null
    // Expired but refreshable still counts as signed in: the next API call refreshes it.
    if (tokens.expires_at <= this.now() && !tokens.refresh_token) return null
    return userFromIdToken(tokens.id_token)
  }

  async signIn(provider?: SignInProvider, returnTo = '/'): Promise<void> {
    const { verifier, challenge } = await createPkce()
    const state = randomString(16)
    const nonce = randomString(16)
    const pending: Pending = { verifier, state, nonce, returnTo: safeReturnTo(returnTo) }
    this.storage.setItem(PENDING_KEY, JSON.stringify(pending))
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      scope: SCOPES,
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    })
    // Without identity_provider the Hosted UI shows its own page: email and password sign-in,
    // creating an account and forgotten passwords. With it, the visitor goes straight to Google.
    if (provider === 'google') params.set('identity_provider', 'Google')
    this.redirect(`${this.base}/oauth2/authorize?${params}`)
  }

  handleCallback(url: string): Promise<string> {
    // The code works once, and a page can run its effects twice: share one exchange per URL.
    let exchange = this.callbacks.get(url)
    if (!exchange) {
      exchange = this.exchangeCode(url)
      this.callbacks.set(url, exchange)
    }
    return exchange
  }

  private async exchangeCode(url: string): Promise<string> {
    const params = new URL(url, window.location.origin).searchParams
    const pending = this.readPending()
    this.storage.removeItem(PENDING_KEY)

    const error = params.get('error')
    if (error) {
      throw new AuthError(
        error === 'access_denied'
          ? 'Sign-in was cancelled, so nothing has changed.'
          : params.get('error_description') || "Sign-in didn't work this time.",
      )
    }
    const code = params.get('code')
    if (!code || !pending || params.get('state') !== pending.state) {
      throw new AuthError("That sign-in couldn't be completed. It may have timed out, so please start again.")
    }

    const tokens = await this.requestTokens({
      grant_type: 'authorization_code',
      client_id: this.config.clientId,
      code,
      redirect_uri: this.config.redirectUri,
      code_verifier: pending.verifier,
    })
    if (!tokens.ok) throw new AuthError("We couldn't finish signing you in. Please try again.")
    // The nonce ties this ID token to the sign-in we started (the server checks the signature).
    if (decodeJwt(tokens.value.id_token)?.nonce !== pending.nonce) {
      throw new AuthError("That sign-in couldn't be verified. Please try again.")
    }
    this.saveTokens(tokens.value)
    this.listeners.notify()
    return pending.returnTo
  }

  async signOut(): Promise<void> {
    this.clear()
    this.storage.removeItem(PENDING_KEY)
    // No listeners are told: the page is about to be replaced by Cognito's logout page, and
    // telling them first would let a page that needs an account bounce to /signin on the way out.
    // Also end the Hosted UI's own session, or "Continue with Google" would sign straight back in.
    const params = new URLSearchParams({
      client_id: this.config.clientId,
      logout_uri: `${new URL(this.config.redirectUri).origin}/`,
    })
    this.redirect(`${this.base}/logout?${params}`)
  }

  async getIdToken(): Promise<string | null> {
    const tokens = this.readTokens()
    if (!tokens) return null
    if (tokens.expires_at - this.now() > EXPIRY_MARGIN_MS) return tokens.id_token
    const fresh = await this.refreshIdToken()
    if (fresh) return fresh
    // The refresh failed (offline, throttled): a token that hasn't actually expired still works,
    // so keep using it rather than quietly turning a signed-in person into a guest.
    const still = this.readTokens()
    return still && still.expires_at > this.now() ? still.id_token : null
  }

  refreshIdToken(): Promise<string | null> {
    this.refreshing ??= this.refresh().finally(() => (this.refreshing = null))
    return this.refreshing
  }

  private async refresh(): Promise<string | null> {
    const current = this.readTokens()
    if (!current?.refresh_token) {
      this.signedOut()
      return null
    }
    const result = await this.requestTokens({
      grant_type: 'refresh_token',
      client_id: this.config.clientId,
      refresh_token: current.refresh_token,
    })
    if (result.ok) {
      // A refresh doesn't hand back a new refresh token: keep the one we have.
      this.saveTokens({ ...result.value, refresh_token: result.value.refresh_token ?? current.refresh_token })
      this.listeners.notify()
      return result.value.id_token ?? null
    }
    // Only "invalid_grant" means the refresh token is dead (expired or revoked): that's signing
    // out. A network failure, throttling or a server error isn't: stay signed in, try again later.
    if (result.rejected) this.signedOut()
    return null
  }

  subscribe(listener: () => void): () => void {
    return this.listeners.add(listener)
  }

  private signedOut() {
    this.clear()
    this.listeners.notify()
  }

  private async requestTokens(
    form: Record<string, string>,
  ): Promise<{ ok: true; value: TokenResponse & { id_token: string } } | { ok: false; rejected: boolean }> {
    let response: Response
    try {
      response = await this.fetchFn(`${this.base}/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form),
      })
    } catch {
      return { ok: false, rejected: false }
    }
    const body = (await response.json().catch(() => ({}))) as TokenResponse
    if (response.ok && body.id_token) return { ok: true, value: { ...body, id_token: body.id_token } }
    return { ok: false, rejected: (response.status === 400 || response.status === 401) && body.error === 'invalid_grant' }
  }

  private saveTokens(response: { id_token: string; refresh_token?: string }) {
    const exp = Number(decodeJwt(response.id_token)?.exp)
    const tokens: Tokens = {
      id_token: response.id_token,
      refresh_token: response.refresh_token,
      // No readable expiry: treat it as short-lived so it gets refreshed.
      expires_at: Number.isFinite(exp) ? exp * 1000 : this.now() + 5 * 60_000,
    }
    try {
      this.storage.setItem(TOKENS_KEY, JSON.stringify(tokens))
    } catch {
      // Storage blocked: signed in for this page load only.
    }
  }

  private readTokens(): Tokens | null {
    try {
      const saved = this.storage.getItem(TOKENS_KEY)
      const parsed = saved ? (JSON.parse(saved) as Partial<Tokens>) : null
      return parsed && typeof parsed.id_token === 'string' && typeof parsed.expires_at === 'number'
        ? (parsed as Tokens)
        : null
    } catch {
      return null
    }
  }

  private readPending(): Pending | null {
    try {
      const saved = this.storage.getItem(PENDING_KEY)
      const parsed = saved ? (JSON.parse(saved) as Partial<Pending>) : null
      return parsed?.verifier && parsed.state && parsed.nonce ? { verifier: parsed.verifier, state: parsed.state, nonce: parsed.nonce, returnTo: safeReturnTo(parsed.returnTo) } : null
    } catch {
      return null
    }
  }

  private clear() {
    this.storage.removeItem(TOKENS_KEY)
  }
}

/** Names and the moderator flag are read from the (unverified) ID token as a hint for the UI only: the API checks the signature and enforces every permission. */
function userFromIdToken(idToken: string): AuthUser | null {
  const claims = decodeJwt(idToken)
  if (!claims || typeof claims.sub !== 'string') return null
  const email = typeof claims.email === 'string' ? claims.email : ''
  const name = typeof claims.name === 'string' && claims.name.trim() ? claims.name : email.split('@')[0] || 'Someone'
  const groups = Array.isArray(claims['cognito:groups']) ? claims['cognito:groups'] : []
  return { user_id: claims.sub, name, email, is_moderator: groups.includes(MODERATORS_GROUP) }
}
