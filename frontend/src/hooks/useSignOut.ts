import { useLocation } from 'preact-iso'
import { needsAccount } from '../auth/AuthClient'
import { clearDraft } from '../domain/draft'
import { clearReportDraft } from '../domain/reportDraft'
import { useAuthClient } from './useAuth'

/** Signs the person out, clearing whatever they were half way through typing. */
export function useSignOut(): () => Promise<void> {
  const auth = useAuthClient()
  const { url, route } = useLocation()
  return async function signOut() {
    // Whatever was half-typed must not greet the next person on a shared computer.
    clearDraft()
    clearReportDraft()
    // Leave a page that needs an account first, or it would bounce the person to the sign-in page.
    if (needsAccount(url)) route('/', true)
    await auth.signOut()
    document.getElementById('main')?.focus()
  }
}
