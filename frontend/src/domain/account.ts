/** People, sign-ups and emails, as the API describes them. Field names match the JSON (snake_case). */
import type { CleanUpEvent } from './event'

/** Someone signed in. `user_id` is the Cognito `sub` (or a made-up id in dev mode). */
export interface AuthUser {
  user_id: string
  name: string
  email: string
  is_moderator: boolean
}

export interface Signup {
  signup_id: string
  event_id: string
  name: string
  email: string
  created_at: string
}

/** One person who's coming, as the organiser sees them: a name, never an email address. */
export interface Attendee {
  name: string
  signed_up_at: string
  guest: boolean
}

export interface MySignup extends Signup {
  event: CleanUpEvent
}

/** What a guest types into the sign-up form. */
export interface GuestDetails {
  name: string
  email: string
}

/**
 * Guests always get `check_your_email` (whether or not that address had signed up before, so
 * nobody can find out who is going). Signed-in people are confirmed straight away.
 * While the site has guest confirmation switched off (`REQUIRE_GUEST_CONFIRMATION=false`) guests
 * get `guest_signed_up` instead, again whether or not they'd signed up before.
 */
export type SignUpResult =
  | { kind: 'check_your_email' }
  | { kind: 'guest_signed_up' }
  | { kind: 'signed_up'; signup: Signup }

/** The answer to confirming or unsubscribing. `event_title` is null if the clean-up has gone. */
export interface SignupNotice {
  event_id: string
  event_title: string | null
}

/** A link in a mock email: where it goes, and what it does. */
export interface MockEmailLink {
  label: string
  href: string
}

/** An email the mock API "sent": the demo outbox on /admin shows these. */
export interface MockEmail {
  id: string
  to: string
  subject: string
  text: string
  links: MockEmailLink[]
  sent_at: string
}

/** Fields an organiser can change on an existing clean-up. */
/** `whatsapp_url: ''` takes the link off; `place_id: ''` forgets the place. */
export type EventChanges = Partial<{
  title: string
  description: string
  location: string
  date_time: string
  whatsapp_url: string
  place_id: string
}>
