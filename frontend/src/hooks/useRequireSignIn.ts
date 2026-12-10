import { useEffect } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import type { AuthUser } from '../domain/account'
import { useUser } from './useAuth'

export function signInPath(next: string): string {
  return `/signin?next=${encodeURIComponent(next)}`
}

/**
 * For pages that need an account: sends a guest to /signin and back again afterwards.
 * Returns the user, or null while the redirect happens.
 */
export function useRequireSignIn(): AuthUser | null {
  const user = useUser()
  const { url, route } = useLocation()
  useEffect(() => {
    if (!user) route(signInPath(url), true)
  }, [user, url, route])
  return user
}
