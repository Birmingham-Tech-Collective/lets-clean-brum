import { isUnauthorised } from './EventsApi'

/**
 * The sentence shown when an action failed: "Couldn't <action>: <reason>. Try again." (or a
 * nudge to sign in again, if the session has run out). Shared so the wording can't drift.
 */
export function failure(action: string, error: unknown): string {
  if (isUnauthorised(error)) return `Your sign-in has run out. Sign in again to ${action}.`
  const reason = (error instanceof Error && error.message.trim()) || 'Something went wrong.'
  const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`
  return `Couldn't ${action}: ${sentence}${/try again/i.test(sentence) ? '' : ' Try again.'}`
}
