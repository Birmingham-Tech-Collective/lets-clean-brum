import type { AuthClient } from './AuthClient'
import { CognitoAuthClient } from './CognitoAuthClient'
import { DevAuthClient } from './DevAuthClient'
import { NotConfiguredAuthClient } from './NotConfiguredAuthClient'

export type { AuthClient } from './AuthClient'

/**
 * Picks the adapter from build-time settings. The fake dev sign-in is only for `vite` dev and mock
 * mode (which must work offline); a deployed build without Cognito settings gets a client that
 * says sign-in isn't set up, rather than a sign-in page that can't work. It never throws, so a
 * bad setting can't blank the page.
 */
export function createAuthClient(): AuthClient {
  const env = import.meta.env
  const devAllowed = env.DEV || env.VITE_API_MODE === 'mock'
  const mode = env.VITE_API_MODE === 'mock' ? 'dev' : (env.VITE_AUTH_MODE ?? (env.VITE_COGNITO_CLIENT_ID ? 'cognito' : 'dev'))
  if (mode === 'cognito') {
    const domain = env.VITE_COGNITO_DOMAIN
    const clientId = env.VITE_COGNITO_CLIENT_ID
    if (!domain || !clientId) {
      console.error('VITE_AUTH_MODE=cognito needs VITE_COGNITO_DOMAIN and VITE_COGNITO_CLIENT_ID')
      return new NotConfiguredAuthClient()
    }
    try {
      return new CognitoAuthClient({
        domain,
        clientId,
        redirectUri: env.VITE_COGNITO_REDIRECT_URI || `${window.location.origin}/auth/callback`,
      })
    } catch (error) {
      console.error('Sign-in settings are invalid', error)
      return new NotConfiguredAuthClient()
    }
  }
  return devAllowed ? new DevAuthClient(window.sessionStorage) : new NotConfiguredAuthClient()
}
