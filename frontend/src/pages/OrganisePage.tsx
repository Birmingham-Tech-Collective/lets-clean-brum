import { useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { isUnauthorised } from '../api'
import { Loading } from '../components/States'
import { EventForm } from '../components/EventForm'
import type { CleanUpEvent } from '../domain/event'
import { clearDraft, loadDraft, saveDraft } from '../domain/draft'
import { combineDateTime, EMPTY_VALUES, type OrganiseValues } from '../domain/validation'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { signInPath, useRequireSignIn } from '../hooks/useRequireSignIn'
import { Confirmation } from './Confirmation'

/**
 * Posting a clean-up needs an account (it keeps spam out). A guest is sent to sign in and comes
 * back here; whatever has been typed is kept in sessionStorage the whole time, so a sign-in that
 * lapses mid-way doesn't lose the form either.
 */
export function OrganisePage() {
  const api = useEventsApi()
  const user = useRequireSignIn()
  const { route } = useLocation()
  const [draft] = useState(loadDraft)
  const [restored, setRestored] = useState(draft !== null)
  const [values, setValues] = useState<OrganiseValues>(draft ?? EMPTY_VALUES)
  const [created, setCreated] = useState<CleanUpEvent | null>(null)
  useDocumentTitle(created ? 'Your clean-up is live' : 'Organise a clean-up')

  if (!user) return <Loading label="Taking you to sign in…" />

  if (created) {
    return (
      <Confirmation
        event={created}
        onPostAnother={() => {
          setValues(EMPTY_VALUES)
          setRestored(false)
          setCreated(null)
          window.scrollTo?.(0, 0)
        }}
      />
    )
  }

  async function post(v: OrganiseValues) {
    try {
      const event = await api.create({
        title: v.title,
        description: v.description,
        location: v.location,
        date_time: combineDateTime(v),
      })
      clearDraft()
      setCreated(event)
      window.scrollTo?.(0, 0)
    } catch (error) {
      // The sign-in has run out. The draft is already saved, so it'll be here when they're back.
      if (isUnauthorised(error)) route(signInPath('/organise'), true)
      else throw error
    }
  }

  return (
    <div class="container container--form">
      <h1 class="page-title">Organise a clean-up</h1>
      <p class="lead">Tell people where to meet and when. It goes live straight away.</p>

      <EventForm
        values={values}
        onValues={(next) => {
          setValues(next)
          saveDraft(next)
        }}
        submitLabel="Post clean-up"
        busyLabel="Posting…"
        onSubmit={post}
        intro={
          restored ? (
            <p class="notice" role="status">
              Welcome back, we've kept what you'd typed.
            </p>
          ) : (
            <p class="muted">Posting as {user.name}. You'll be able to edit or cancel it afterwards.</p>
          )
        }
      />
    </div>
  )
}
