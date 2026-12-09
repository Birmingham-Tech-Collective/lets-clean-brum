import { useState } from 'react'
import EventsPage from './EventsPage'
import EventDetailPage from './EventDetailPage'
import { API_BASE_URL } from './config'
import './App.css'

function App() {
  const [eventId, setEventId] = useState(null)
  const [error, setError] = useState(null)

  const path = window.location.pathname

  if (path === '/events') {
    return <EventsPage />
  }

  if (path.startsWith('/events/')) {
    const eventIdFromPath = path.split('/events/')[1]

    return <EventDetailPage eventId={eventIdFromPath} />
  }
  
  async function handleSubmit(event) {
    event.preventDefault()

    const form = event.currentTarget
    const formData = new FormData(form)

    const payload = {
      title: formData.get('title'),
      description: formData.get('description'),
      location: formData.get('location'),
      date_time: formData.get('dateTime')
    }

    const response = await fetch(`${API_BASE_URL}/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    })

    const data = await response.json()

    if (!response.ok) {
      // Keep what the organiser typed and say what to fix.
      const problems = Array.isArray(data.detail)
        ? data.detail.map((d) => `${d.loc[d.loc.length - 1]}: ${d.msg}`).join(', ')
        : 'Something went wrong, please try again.'
      setError(problems)
      return
    }

    setError(null)
    setEventId(data.event_id)

    form.reset()
  }

  if (eventId) {
    return (
      <div>
        <h1>Event created successfully!</h1>
        <p>Your reference number is:</p>
        <strong>{eventId}</strong>
      </div>
    )
  }

  return (
    <div>
      <h1>Create a Clean-up Event</h1>
      <p>Fill in the details below to create an event.</p>

      {error && <p role="alert">Please fix: {error}</p>}

      <form onSubmit={handleSubmit}>
        <div className="form-field">
          <label htmlFor="title">Title</label>
          <input
            type="text"
            id="title"
            name="title"
            maxLength={120}
            placeholder="e.g. Cannon Hill Park litter pick"
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="description">Description</label>
          <textarea
            id="description"
            name="description"
            maxLength={2000}
            placeholder="Describe the clean-up event"
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="location">Location</label>
          <input
            type="text"
            id="location"
            name="location"
            maxLength={200}
            placeholder="e.g. Cannon Hill Park, main gate"
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="dateTime">Date & time</label>
          <input
            type="datetime-local"
            id="dateTime"
            name="dateTime"
            required
          />
        </div>

        <button type="submit">Create Event</button>
      </form>
    </div>
  )
}

export default App