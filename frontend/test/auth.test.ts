import { describe, expect, it, vi } from 'vitest'
import { needsAccount, safeReturnTo } from '../src/auth/AuthClient'
import { CognitoAuthClient, PENDING_KEY, TOKENS_KEY } from '../src/auth/CognitoAuthClient'
import { DevAuthClient, devToken, devUserFor } from '../src/auth/DevAuthClient'
import { createAuthClient } from '../src/auth'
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

describe('CognitoAuthClient callback', () => {
  async function started(fetchFn: typeof fetch) {
    const s = setup(fetchFn)
    await s.client.signIn(undefined, '/my')
    const state = new URL(s.redirect.mock.calls[0]![0]).searchParams.get('state')!
    const verifier = JSON.parse(s.storage.getItem(PENDING_KEY)!).verifier as string
    return { ...s, state, verifier }
  }

  it('swaps the code for tokens (with the verifier), signs in and returns where to go', async () => {
    const id = idToken({ 'cognito:groups': ['moderators'] })
    const { client, fetchFn, state, verifier, storage } = await started(
      vi.fn().mockResolvedValue(tokenResponse({ id_token: id, access_token: 'access', refresh_token: 'refresh' })),
    )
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
  })

  it('uses the start of the email when there is no name, and is not a moderator without the group', async () => {
    const { client, state } = await started(
      vi.fn().mockResolvedValue(tokenResponse({ id_token: idToken({ name: undefined, 'cognito:groups': ['other'] }), access_token: 'a' })),
    )
    await client.handleCallback(`https://clean.test/auth/callback?code=abc&state=${state}`)
    expect(client.currentUser()).toMatchObject({ name: 'zoe', is_moderator: false })
  })

  it('only exchanges the code once when the page runs twice', async () => {
    const { client, fetchFn, state } = await started(
      vi.fn().mockResolvedValue(tokenResponse({ id_token: idToken(), access_token: 'a' })),
    )
    const url = `https://clean.test/auth/callback?code=abc&state=${state}`
    expect(await Promise.all([client.handleCallback(url), client.handleCallback(url)])).toEqual(['/my', '/my'])
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('refuses a state that is not the one it sent (someone else’s link)', async () => {
    const { client, fetchFn } = await started(vi.fn())
    await expect(client.handleCallback('https://clean.test/auth/callback?code=abc&state=wrong')).rejects.toThrow(/couldn't be completed/)
    expect(fetchFn).not.toHaveBeenCalled()
    expect(client.currentUser()).toBeNull()
  })

  it('refuses a callback when sign-in was never started here', async () => {
    const { client } = setup()
    await expect(client.handleCallback('https://clean.test/auth/callback?code=abc&state=x')).rejects.toThrow(/start again/)
  })

  it('says so when sign-in was cancelled', async () => {
    const { client, state } = await started(vi.fn())
    await expect(
      client.handleCallback(`https://clean.test/auth/callback?error=access_denied&state=${state}`),
    ).rejects.toThrow('Sign-in was cancelled')
  })

  it('shows Cognito’s own explanation for other errors', async () => {
    const { client, state } = await started(vi.fn())
    await expect(
      client.handleCallback(`https://clean.test/auth/callback?error=invalid_request&error_description=${encodeURIComponent('Email not verified')}&state=${state}`),
    ).rejects.toThrow('Email not verified')
  })

  it('fails kindly when the token request is refused or the network is down', async () => {
    const refused = await started(vi.fn().mockResolvedValue(tokenResponse({ error: 'invalid_grant' }, 400)))
    await expect(
      refused.client.handleCallback(`https://clean.test/auth/callback?code=abc&state=${refused.state}`),
    ).rejects.toThrow(/finish signing you in/)
    expect(refused.client.currentUser()).toBeNull()

    const offline = await started(vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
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

  it('ignores damaged stored tokens', () => {
    const { client, storage } = setup()
    storage.setItem(TOKENS_KEY, '{nope')
    expect(client.currentUser()).toBeNull()
    storage.setItem(TOKENS_KEY, JSON.stringify({ id_token: 'not-a-jwt', expires_at: NOW + 1e6 }))
    expect(client.currentUser()).toBeNull()
  })

  it('signs out locally and on the Hosted UI, returning to the site', async () => {
    const { client, storage, redirect } = await signedIn(vi.fn())
    await client.signOut()
    expect(storage.getItem(TOKENS_KEY)).toBeNull()
    expect(client.currentUser()).toBeNull()
    const url = new URL(redirect.mock.calls[0]![0])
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
    ['//evil.example', '/'],
    ['https://evil.example', '/'],
    ['/\\evil.example', '/'],
    ['', '/'],
    [null, '/'],
    [undefined, '/'],
  ])('safeReturnTo(%j) is %j', (input, expected) => {
    expect(safeReturnTo(input)).toBe(expected)
  })

  it('knows which pages a guest cannot go back to', () => {
    for (const path of ['/organise', '/my', '/admin', '/events/e1/edit']) expect(needsAccount(path)).toBe(true)
    for (const path of ['/', '/events', '/events/e1', '/organised']) expect(needsAccount(path)).toBe(false)
  })
})

describe('createAuthClient', () => {
  it('is the dev client unless a Cognito client id is set', () => {
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', '')
    expect(createAuthClient().kind).toBe('dev')
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'abc')
    vi.stubEnv('VITE_COGNITO_DOMAIN', CONFIG.domain)
    expect(createAuthClient().kind).toBe('cognito')
    vi.stubEnv('VITE_AUTH_MODE', 'dev')
    expect(createAuthClient().kind).toBe('dev')
    vi.unstubAllEnvs()
  })

  it('always uses dev sign-in in mock mode, so it works offline', () => {
    vi.stubEnv('VITE_API_MODE', 'mock')
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'abc')
    expect(createAuthClient().kind).toBe('dev')
    vi.unstubAllEnvs()
  })

  it('explains what is missing when Cognito is asked for without settings', () => {
    vi.stubEnv('VITE_AUTH_MODE', 'cognito')
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', '')
    expect(() => createAuthClient()).toThrow(/VITE_COGNITO_DOMAIN and VITE_COGNITO_CLIENT_ID/)
    vi.unstubAllEnvs()
  })
})
