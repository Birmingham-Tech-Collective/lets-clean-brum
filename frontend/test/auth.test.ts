import { afterEach, describe, expect, it, vi } from 'vitest'
import { needsAccount, safeReturnTo } from '../src/auth/AuthClient'
import { CognitoAuthClient, PENDING_KEY, TOKENS_KEY } from '../src/auth/CognitoAuthClient'
import { DevAuthClient, devToken, devUserFor } from '../src/auth/DevAuthClient'
import { createAuthClient } from '../src/auth'
import { NotConfiguredAuthClient } from '../src/auth/NotConfiguredAuthClient'
import { base64Url, challengeFor, createPkce, decodeJwt, randomString } from '../src/auth/pkce'
import { jwt, memoryStorage, MO, OLIVIA } from './helpers'

describe('PKCE', () => {
  it('matches the worked example in RFC 7636 appendix B', async () => {
    expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    )
  })

  it('makes a verifier of 43 to 128 URL-safe characters, and a challenge that is its SHA-256', async () => {
    const { verifier, challenge } = await createPkce()
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/) // 32 bytes, unpadded
    expect(challenge).toBe(await challengeFor(verifier))
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
    expect(challenge).toBe(base64Url(new Uint8Array(digest)))
  })

  it('never repeats a verifier', async () => {
    const seen = new Set(await Promise.all(Array.from({ length: 20 }, async () => (await createPkce()).verifier)))
    expect(seen.size).toBe(20)
  })

  it('encodes base64url without padding or + and /', () => {
    expect(base64Url(new Uint8Array([251, 255, 254]))).toBe('-__-')
    expect(base64Url(new Uint8Array([1]))).toBe('AQ')
    expect(randomString(16)).toMatch(/^[A-Za-z0-9_-]{22}$/)
  })
})

describe('decodeJwt', () => {
  it('reads claims, including accented names', () => {
    expect(decodeJwt(jwt({ sub: 'u1', name: 'Zoë Müller' }))).toEqual({ sub: 'u1', name: 'Zoë Müller' })
  })

  it.each(['', 'a.b', 'a.!!!.c', `x.${base64Url(new TextEncoder().encode('[1]'))}.z`])('returns null for %j', (token) => {
    expect(decodeJwt(token)).toBeNull()
  })
})

const CONFIG = {
  domain: 'lets-clean-brum.auth.eu-west-2.amazoncognito.com',
  clientId: 'client123',
  redirectUri: 'https://clean.test/auth/callback',
}
const NOW = 1_800_000_000_000 // ms

function idToken(overrides: Record<string, unknown> = {}, expiresInSeconds = 3600) {
  return jwt({
    sub: 'user-1',
    email: 'zoe@example.com',
    name: 'Zoë',
    exp: NOW / 1000 + expiresInSeconds,
    ...overrides,
  })
}

function tokenResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function setup(fetchFn: typeof fetch = vi.fn()) {
  const storage = memoryStorage()
  const redirect = vi.fn()
  let now = NOW
  const client = new CognitoAuthClient(CONFIG, { storage, fetchFn, redirect, now: () => now })
  return { client, storage, redirect, fetchFn: fetchFn as ReturnType<typeof vi.fn>, advance: (ms: number) => (now += ms) }
}

describe('CognitoAuthClient sign-in', () => {
  it('sends people to the Hosted UI with PKCE, the right scopes and a state to check later', async () => {
    const { client, redirect, storage } = setup()
    await client.signIn(undefined, '/events/e1')
    const url = new URL(redirect.mock.calls[0]![0])
    expect(url.origin + url.pathname).toBe(`https://${CONFIG.domain}/oauth2/authorize`)
    const p = url.searchParams
    expect(p.get('response_type')).toBe('code')
    expect(p.get('client_id')).toBe('client123')
    expect(p.get('redirect_uri')).toBe(CONFIG.redirectUri)
    expect(p.get('scope')).toBe('openid email profile')
    expect(p.get('code_challenge_method')).toBe('S256')
    expect(p.get('identity_provider')).toBeNull()

    const pending = JSON.parse(storage.getItem(PENDING_KEY)!)
    expect(p.get('state')).toBe(pending.state)
    expect(p.get('code_challenge')).toBe(await challengeFor(pending.verifier))
    expect(pending.returnTo).toBe('/events/e1')
  })

  it('goes straight to Google with identity_provider=Google', async () => {
    const { client, redirect } = setup()
    await client.signIn('google')
    expect(new URL(redirect.mock.calls[0]![0]).searchParams.get('identity_provider')).toBe('Google')
  })

  it('accepts a domain written with https:// and refuses to return to another site', async () => {
    const storage = memoryStorage()
    const redirect = vi.fn()
    const client = new CognitoAuthClient({ ...CONFIG, domain: `https://${CONFIG.domain}/` }, { storage, redirect })
    await client.signIn(undefined, 'https://evil.example/')
    expect(redirect.mock.calls[0]![0]).toMatch(new RegExp(`^https://${CONFIG.domain.replace(/\./g, '\\.')}/oauth2/authorize\\?`))
    expect(JSON.parse(storage.getItem(PENDING_KEY)!).returnTo).toBe('/')
  })
})

/** Answers token requests with a response built from the nonce the sign-in sent. */
type Answer = (nonce: string) => Response | Promise<Response>

describe('CognitoAuthClient callback', () => {
  async function started(answer: Answer = () => tokenResponse({})) {
    const holder = { nonce: '' }
    const fetchFn: ReturnType<typeof vi.fn> = vi.fn(async () => answer(holder.nonce))
    const s = setup(fetchFn as unknown as typeof fetch)
    await s.client.signIn(undefined, '/my')
    const params = new URL(s.redirect.mock.calls[0]![0]).searchParams
    holder.nonce = params.get('nonce')!
    const state = params.get('state')!
    const verifier = JSON.parse(s.storage.getItem(PENDING_KEY)!).verifier as string
    return { ...s, fetchFn, state, verifier, nonce: holder.nonce }
  }

  it('swaps the code for tokens (with the verifier), signs in and returns where to go', async () => {
    let id = ''
    const { client, fetchFn, state, verifier, storage } = await started((nonce) => {
      id = idToken({ 'cognito:groups': ['moderators'], nonce })
      return tokenResponse({ id_token: id, access_token: 'access', refresh_token: 'refresh' })
    })
    const listener = vi.fn()
    client.subscribe(listener)
    expect(client.currentUser()).toBeNull()

    const back = await client.handleCallback(`https://clean.test/auth/callback?code=abc&state=${state}`)

    expect(back).toBe('/my')
    const [url, init] = fetchFn.mock.calls[0]!
    expect(url).toBe(`https://${CONFIG.domain}/oauth2/token`)
    expect(init.method).toBe('POST')
    expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded')
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      grant_type: 'authorization_code',
      client_id: 'client123',
      code: 'abc',
      redirect_uri: CONFIG.redirectUri,
      code_verifier: verifier,
    })
    expect(client.currentUser()).toEqual({ user_id: 'user-1', name: 'Zoë', email: 'zoe@example.com', is_moderator: true })
    expect(listener).toHaveBeenCalled()
    expect(storage.getItem(PENDING_KEY)).toBeNull() // single use
    expect(await client.getIdToken()).toBe(id)
    expect(storage.getItem(TOKENS_KEY)).not.toContain('access') // only what's needed is kept
  })

  it('uses the start of the email when there is no name, and is not a moderator without the group', async () => {
    const { client, state } = await started((nonce) =>
      tokenResponse({ id_token: idToken({ name: undefined, 'cognito:groups': ['other'], nonce }), access_token: 'a' }),
    )
    await client.handleCallback(`https://clean.test/auth/callback?code=abc&state=${state}`)
    expect(client.currentUser()).toMatchObject({ name: 'zoe', is_moderator: false })
  })

  it('only exchanges the code once when the page runs twice', async () => {
    const { client, fetchFn, state } = await started((nonce) => tokenResponse({ id_token: idToken({ nonce }), access_token: 'a' }))
    const url = `https://clean.test/auth/callback?code=abc&state=${state}`
    expect(await Promise.all([client.handleCallback(url), client.handleCallback(url)])).toEqual(['/my', '/my'])
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('refuses a state that is not the one it sent (someone else’s link)', async () => {
    const { client, fetchFn } = await started()
    await expect(client.handleCallback('https://clean.test/auth/callback?code=abc&state=wrong')).rejects.toThrow(/couldn't be completed/)
    expect(fetchFn).not.toHaveBeenCalled()
    expect(client.currentUser()).toBeNull()
  })

  it('refuses a callback when sign-in was never started here', async () => {
    const { client } = setup()
    await expect(client.handleCallback('https://clean.test/auth/callback?code=abc&state=x')).rejects.toThrow(/start again/)
  })

  it('asks for a nonce, and refuses an ID token that does not carry it', async () => {
    const { client, state, nonce, redirect } = await started(() => tokenResponse({ id_token: idToken({ nonce: 'someone-elses' }), access_token: 'a' }))
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(new URL(redirect.mock.calls[0]![0]).searchParams.get('nonce')).toBe(nonce)
    await expect(client.handleCallback(`https://clean.test/auth/callback?code=abc&state=${state}`)).rejects.toThrow(/couldn't be verified/)
    expect(client.currentUser()).toBeNull()
  })

  it('refuses an ID token with no nonce at all', async () => {
    const { client, state } = await started(() => tokenResponse({ id_token: idToken(), access_token: 'a' }))
    await expect(client.handleCallback(`https://clean.test/auth/callback?code=abc&state=${state}`)).rejects.toThrow(/couldn't be verified/)
  })

  it('says so when sign-in was cancelled', async () => {
    const { client, state } = await started()
    await expect(
      client.handleCallback(`https://clean.test/auth/callback?error=access_denied&state=${state}`),
    ).rejects.toThrow('Sign-in was cancelled')
  })

  it('shows Cognito’s own explanation for other errors', async () => {
    const { client, state } = await started()
    await expect(
      client.handleCallback(`https://clean.test/auth/callback?error=invalid_request&error_description=${encodeURIComponent('Email not verified')}&state=${state}`),
    ).rejects.toThrow('Email not verified')
  })

  it('fails kindly when the token request is refused or the network is down', async () => {
    const refused = await started(() => tokenResponse({ error: 'invalid_grant' }, 400))
    await expect(
      refused.client.handleCallback(`https://clean.test/auth/callback?code=abc&state=${refused.state}`),
    ).rejects.toThrow(/finish signing you in/)
    expect(refused.client.currentUser()).toBeNull()

    const offline = await started(() => {
      throw new TypeError('Failed to fetch')
    })
    await expect(
      offline.client.handleCallback(`https://clean.test/auth/callback?code=abc&state=${offline.state}`),
    ).rejects.toThrow(/finish signing you in/)
  })
})

describe('CognitoAuthClient tokens', () => {
  async function signedIn(fetchFn: typeof fetch, expiresInSeconds = 3600) {
    const s = setup(fetchFn)
    s.storage.setItem(
      TOKENS_KEY,
      JSON.stringify({
        id_token: idToken({}, expiresInSeconds),
        access_token: 'access',
        refresh_token: 'refresh',
        expires_at: NOW + expiresInSeconds * 1000,
      }),
    )
    return s
  }

  it('hands out the stored ID token without a network call while it is fresh', async () => {
    const { client, fetchFn } = await signedIn(vi.fn())
    expect(await client.getIdToken()).toBe(idToken())
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('returns null, with no calls, for a guest', async () => {
    const { client, fetchFn } = setup()
    expect(await client.getIdToken()).toBeNull()
    expect(await client.refreshIdToken()).toBeNull()
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('refreshes with the refresh token when the ID token is about to expire, and keeps the refresh token', async () => {
    const fresh = idToken({ name: 'Zoë Renewed' }, 7200)
    const { client, fetchFn, advance, storage } = await signedIn(
      vi.fn().mockResolvedValue(tokenResponse({ id_token: fresh, access_token: 'access2' })),
    )
    advance(3600 * 1000 - 30_000) // 30 seconds left: inside the safety margin
    expect(await client.getIdToken()).toBe(fresh)
    expect(Object.fromEntries(fetchFn.mock.calls[0]![1].body as URLSearchParams)).toEqual({
      grant_type: 'refresh_token',
      client_id: 'client123',
      refresh_token: 'refresh',
    })
    expect(JSON.parse(storage.getItem(TOKENS_KEY)!).refresh_token).toBe('refresh')
    expect(client.currentUser()?.name).toBe('Zoë Renewed')
  })

  it('shares one refresh between simultaneous requests', async () => {
    const { client, fetchFn, advance } = await signedIn(
      vi.fn().mockResolvedValue(tokenResponse({ id_token: idToken({}, 7200), access_token: 'a' })),
    )
    advance(3600 * 1000)
    await Promise.all([client.getIdToken(), client.getIdToken(), client.refreshIdToken()])
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('stays signed in when the refresh is throttled or fails on the server', async () => {
    for (const status of [408, 429, 500, 503]) {
      const { client, advance } = await signedIn(vi.fn().mockResolvedValue(tokenResponse({ error: 'slow_down' }, status)))
      advance(3600 * 1000)
      expect(await client.getIdToken()).toBeNull()
      expect(client.currentUser()).not.toBeNull()
    }
    // ... and a 400 that isn't invalid_grant isn't a sign-out either.
    const { client, advance } = await signedIn(vi.fn().mockResolvedValue(tokenResponse({ error: 'invalid_request' }, 400)))
    advance(3600 * 1000)
    await client.getIdToken()
    expect(client.currentUser()).not.toBeNull()
  })

  it('keeps sending a token that has not yet expired when the refresh fails', async () => {
    const { client, advance } = await signedIn(vi.fn().mockRejectedValue(new TypeError('offline')))
    advance(3600 * 1000 - 30_000) // inside the refresh margin, but still valid for 30 seconds
    expect(await client.getIdToken()).toBe(idToken())
    expect(client.currentUser()).not.toBeNull()
  })

  it('signs out when the refresh token is refused', async () => {
    const { client, advance } = await signedIn(vi.fn().mockResolvedValue(tokenResponse({ error: 'invalid_grant' }, 400)))
    const listener = vi.fn()
    client.subscribe(listener)
    advance(3600 * 1000)
    expect(await client.getIdToken()).toBeNull()
    expect(client.currentUser()).toBeNull()
    expect(listener).toHaveBeenCalled()
  })

  it('stays signed in when a refresh fails only because the network is down', async () => {
    const { client, advance } = await signedIn(vi.fn().mockRejectedValue(new TypeError('offline')))
    advance(3600 * 1000)
    expect(await client.getIdToken()).toBeNull()
    expect(client.currentUser()).not.toBeNull() // still has a refresh token: try again later
  })

  it('treats an expired token with no refresh token as signed out', () => {
    const { client, storage, advance } = setup()
    storage.setItem(TOKENS_KEY, JSON.stringify({ id_token: idToken(), access_token: 'a', expires_at: NOW + 1000 }))
    expect(client.currentUser()).not.toBeNull()
    advance(5000)
    expect(client.currentUser()).toBeNull()
  })

  it('keeps the sign-in in localStorage, so it survives closing the tab or the browser', () => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    const first = new CognitoAuthClient(CONFIG, { now: () => NOW })
    window.localStorage.setItem(TOKENS_KEY, JSON.stringify({ id_token: idToken(), refresh_token: 'r', expires_at: NOW + 3_600_000 }))
    expect(first.currentUser()).not.toBeNull()
    // A new page load (or a new tab) is a new client reading the same store.
    expect(new CognitoAuthClient(CONFIG, { now: () => NOW }).currentUser()?.email).toBe(first.currentUser()?.email)
    expect(window.sessionStorage.getItem(TOKENS_KEY)).toBeNull()
    window.localStorage.clear()
  })

  it('tells this tab when another tab signs in or out', () => {
    const client = new CognitoAuthClient(CONFIG, { now: () => NOW })
    const listener = vi.fn()
    client.subscribe(listener)
    window.dispatchEvent(new StorageEvent('storage', { key: TOKENS_KEY }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'something-else' }))
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('ignores damaged stored tokens', () => {
    const { client, storage } = setup()
    storage.setItem(TOKENS_KEY, '{nope')
    expect(client.currentUser()).toBeNull()
    storage.setItem(TOKENS_KEY, JSON.stringify({ id_token: 'not-a-jwt', expires_at: NOW + 1e6 }))
    expect(client.currentUser()).toBeNull()
  })

  it('forgets a half-finished sign-in when signing out', async () => {
    const { client, storage } = setup()
    await client.signIn()
    expect(storage.getItem(PENDING_KEY)).not.toBeNull()
    await client.signOut()
    expect(storage.getItem(PENDING_KEY)).toBeNull()
  })

  it('signs out locally and on the Hosted UI, returning to the site', async () => {
    const { client, storage, redirect } = await signedIn(vi.fn())
    await client.signOut()
    expect(storage.getItem(TOKENS_KEY)).toBeNull()
    expect(client.currentUser()).toBeNull()
    const url = new URL(redirect.mock.calls[0]![0])
    expect(storage.getItem(PENDING_KEY)).toBeNull()
    expect(url.origin + url.pathname).toBe(`https://${CONFIG.domain}/logout`)
    expect(url.searchParams.get('client_id')).toBe('client123')
    expect(url.searchParams.get('logout_uri')).toBe('https://clean.test/')
  })
})

describe('DevAuthClient', () => {
  it('issues the tokens the backend’s dev mode accepts', () => {
    expect(devToken(OLIVIA)).toBe('dev:dev-olivia:olivia@example.com:Olivia Organiser')
    expect(devToken(MO)).toBe('dev:dev-mo:mo@example.com:Mo Moderator:moderator')
  })

  it('keeps colons out of the parts, since colons separate them', () => {
    expect(devToken({ user_id: 'a:b', name: 'Dr: Who', email: 'x@y.z', is_moderator: false })).toBe('dev:a b:x@y.z:Dr Who')
    expect(devUserFor(' Ann  Other ', 'ANN@Example.com')).toEqual({
      user_id: 'dev-ann-example-com',
      name: 'Ann Other',
      email: 'ann@example.com',
      is_moderator: false,
    })
  })

  it('signs in and out, remembers the user for the tab, and tells listeners', async () => {
    const storage = memoryStorage()
    const client = new DevAuthClient(storage)
    const listener = vi.fn()
    client.subscribe(listener)
    expect(await client.getIdToken()).toBeNull()
    await client.signInAs(MO)
    expect(await client.getIdToken()).toBe(devToken(MO))
    expect(new DevAuthClient(storage).currentUser()).toEqual(MO)
    await client.signOut()
    expect(client.currentUser()).toBeNull()
    expect(new DevAuthClient(storage).currentUser()).toBeNull()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('signs out when asked to refresh, since dev tokens cannot be renewed', async () => {
    const client = new DevAuthClient()
    await client.signInAs(OLIVIA)
    expect(await client.refreshIdToken()).toBeNull()
    expect(client.currentUser()).toBeNull()
  })
})

describe('return paths', () => {
  it.each([
    ['/events/e1', '/events/e1'],
    ['/organise?x=1', '/organise?x=1'],
    ['/events/e1?a=b#c', '/events/e1?a=b#c'],
    ['/events/a%20b', '/events/a%20b'],
    ['//evil.com', '/'],
    ['///evil.com', '/'],
    ['/\\evil.com', '/'],
    ['/\\/evil.com', '/'],
    ['/\tevil.com', '/'],
    ['/\t/evil.com', '/'],
    ['/\n/evil.com', '/'],
    ['/\r/evil.com', '/'],
    ['/\u0000/evil.com', '/'],
    ['https://evil.com', '/'],
    ['http://localhost:3000/', '/'],
    ['javascript:alert(1)', '/'],
    ['/javascript:alert(1)', '/javascript:alert(1)'], // a path on this site, not a scheme
    ['%2F%2Fevil.com', '/'],
    ['/%09/evil.com', '/%09/evil.com'], // encoded: stays a path on this site (it is not decoded)
    ['/%5Cevil.com', '/%5Cevil.com'],
    ['', '/'],
    [null, '/'],
    [undefined, '/'],
  ])('safeReturnTo(%j) is %j', (input, expected) => {
    expect(safeReturnTo(input)).toBe(expected)
  })

  it('never resolves to another origin, whatever is thrown at it', () => {
    const nasty = ['/\t/evil.com', '/%09/evil.com', '/%0a/evil.com', '//evil.com', '/\\evil.com', '/%2f/evil.com', '/%2F%2Fevil.com', '/.//evil.com', '/..//evil.com']
    for (const input of nasty) {
      const result = safeReturnTo(input)
      expect(new URL(result, window.location.origin).origin).toBe(window.location.origin)
    }
  })

  it('knows which pages a guest cannot go back to', () => {
    for (const path of ['/organise', '/my', '/admin', '/events/e1/edit']) expect(needsAccount(path)).toBe(true)
    for (const path of ['/', '/events', '/events/e1', '/organised']) expect(needsAccount(path)).toBe(false)
  })
})

describe('createAuthClient', () => {
  const dev = (value: boolean) => vi.stubEnv('DEV', value)
  afterEach(() => vi.unstubAllEnvs())

  it('is the dev client in `vite` dev unless a Cognito client id is set', () => {
    dev(true)
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', '')
    expect(createAuthClient().kind).toBe('dev')
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'abc')
    vi.stubEnv('VITE_COGNITO_DOMAIN', CONFIG.domain)
    expect(createAuthClient().kind).toBe('cognito')
    vi.stubEnv('VITE_AUTH_MODE', 'dev')
    expect(createAuthClient().kind).toBe('dev')
  })

  it('never offers the fake sign-in on a deployed build: with no Cognito settings it is "not configured"', () => {
    dev(false)
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', '')
    expect(createAuthClient().kind).toBe('none')
    vi.stubEnv('VITE_AUTH_MODE', 'dev')
    expect(createAuthClient().kind).toBe('none')
  })

  it('uses Cognito on a deployed build once it is set up', () => {
    dev(false)
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'abc')
    vi.stubEnv('VITE_COGNITO_DOMAIN', CONFIG.domain)
    expect(createAuthClient().kind).toBe('cognito')
  })

  it('always uses dev sign-in in mock mode, so it works offline, even in a production build', () => {
    dev(false)
    vi.stubEnv('VITE_API_MODE', 'mock')
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'abc')
    expect(createAuthClient().kind).toBe('dev')
  })

  it('degrades to "not configured" instead of throwing when Cognito is half set up', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('VITE_AUTH_MODE', 'cognito')
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', '')
    expect(createAuthClient().kind).toBe('none')
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/VITE_COGNITO_DOMAIN and VITE_COGNITO_CLIENT_ID/))
    // A domain that can't be turned into a URL doesn't crash it either.
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'abc')
    vi.stubEnv('VITE_COGNITO_DOMAIN', 'x')
    vi.stubEnv('VITE_COGNITO_REDIRECT_URI', 'not a url')
    expect(() => createAuthClient()).not.toThrow()
  })
})

describe('NotConfiguredAuthClient', () => {
  it('is signed out for good, and signing in explains why', async () => {
    const client = new NotConfiguredAuthClient()
    expect(client.currentUser()).toBeNull()
    expect(await client.getIdToken()).toBeNull()
    expect(await client.refreshIdToken()).toBeNull()
    await expect(client.signIn()).rejects.toThrow("Sign-in isn't set up on this site yet.")
    await expect(client.handleCallback()).rejects.toThrow("Sign-in isn't set up")
  })
})
