/**
 * "Your account has been deleted", shown once on the home page after the person is sent back from
 * deleting it. Where the sign-out stays on this site it's the `?account=deleted` address; where
 * it goes via Cognito's logout page first (which only accepts the plain home address) a flag in
 * sessionStorage carries the news instead.
 */
const FLAG_KEY = 'lets-clean-brum:account-deleted'

export const ACCOUNT_DELETED_PATH = '/?account=deleted'

export const ACCOUNT_DELETED_MESSAGE =
  "Your account and the details we held about you have been deleted. Thanks for helping to keep Birmingham clean."

export function flagAccountDeleted(storage: Pick<Storage, 'setItem'> = window.sessionStorage) {
  try {
    storage.setItem(FLAG_KEY, '1')
  } catch {
    // Storage blocked: they just won't see the notice.
  }
}

/** True once if the flag was set; clears it so a reload doesn't show the notice again. */
export function takeAccountDeletedFlag(storage: Pick<Storage, 'getItem' | 'removeItem'> = window.sessionStorage): boolean {
  try {
    const set = storage.getItem(FLAG_KEY) === '1'
    storage.removeItem(FLAG_KEY)
    return set
  } catch {
    return false
  }
}
