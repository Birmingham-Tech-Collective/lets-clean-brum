import type { AuthUser } from '../domain/account'
import { type AuthClient, AuthError } from './AuthClient'

export const NOT_CONFIGURED_MESSAGE = "Sign-in isn't set up on this site yet."

/**
 * Used when a deployed site has no Cognito settings (or they're broken), instead of the fake dev
 * sign-in. Nobody can sign in, but guests can still browse and sign up to clean-ups.
 */
export class NotConfiguredAuthClient implements AuthClient {
  readonly kind = 'none'

  currentUser(): AuthUser | null {
    return null
  }

  async signIn(): Promise<void> {
    throw new AuthError(NOT_CONFIGURED_MESSAGE)
  }

  async signOut(): Promise<void> {}

  async handleCallback(): Promise<string> {
    throw new AuthError(NOT_CONFIGURED_MESSAGE)
  }

  async getIdToken(): Promise<string | null> {
    return null
  }

  async refreshIdToken(): Promise<string | null> {
    return null
  }

  subscribe(): () => void {
    return () => {}
  }
}
