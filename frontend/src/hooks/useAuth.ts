import { createContext } from 'preact'
import { useContext, useEffect, useState } from 'preact/hooks'
import type { AuthClient } from '../auth/AuthClient'
import type { AuthUser } from '../domain/account'

export const AuthContext = createContext<AuthClient | null>(null)

export function useAuthClient(): AuthClient {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('useAuthClient needs an <AuthContext.Provider>')
  return auth
}

/** Who is signed in (null for a guest). Re-renders when they sign in or out. */
export function useUser(): AuthUser | null {
  const auth = useAuthClient()
  const [user, setUser] = useState(() => auth.currentUser())
  useEffect(() => {
    setUser(auth.currentUser())
    return auth.subscribe(() => setUser(auth.currentUser()))
  }, [auth])
  return user
}
