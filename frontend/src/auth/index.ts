import type { AuthClient } from './AuthClient'
import { CognitoAuthClient } from './CognitoAuthClient'
import { DevAuthClient } from './DevAuthClient'

export type { AuthClient } from './AuthClient'

/**
 * Picks the adapter from build-time settings. Mock mode always gets the dev client (it must work
 * offline). Otherwise VITE_AUTH_MODE decides, and it's "cognito" by default once a client id is set.
 */
export function createAuthClient(): AuthClient {
  const env = import.meta.env
  const mode = env.VITE_API_MODE === 'mock' ? 'dev' : (env.VITE_AUTH_MODE ?? (env.VITE_COGNITO_CLIENT_ID ? 'cognito' : 'dev'))
  if (mode === 'cognito') {
    const domain = env.VITE_COGNITO_DOMAIN
    const clientId = env.VITE_COGNITO_CLIENT_ID
    if (!domain || !clientId) {
      throw new Error('VITE_AUTH_MODE=cognito needs VITE_COGNITO_DOMAIN and VITE_COGNITO_CLIENT_ID')
    }
    return new CognitoAuthClient({
      domain,
      clientId,
      redirectUri: env.VITE_COGNITO_REDIRECT_URI || `${window.location.origin}/auth/callback`,
    })
  }
  return new DevAuthClient(window.sessionStorage)
}
