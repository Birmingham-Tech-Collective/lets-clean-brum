import { useEffect, useId, useRef, useState } from 'preact/hooks'
import { ApiError } from '../api'
import { MIN_SEARCH_LENGTH, type PlaceSuggestion } from '../domain/places'
import { useEventsApi } from '../hooks/useEventsApi'
import { Field } from './Field'

const DEBOUNCE_MS = 300

interface Props {
  id: string
  label: string
  hint?: string
  error?: string
  value: string
  maxLength: number
  /** Called with the text, and the picked place's id ('' when the text was typed). */
  onChange: (location: string, placeId: string) => void
}

/**
 * A text box for a location that suggests places as you type (a "combobox": arrow keys move
 * through the suggestions, Enter picks one, Escape closes them). Picking one fills in the text
 * and remembers the place so the page can link to it on Google Maps. It's always still just a
 * text box: if place search isn't set up, fails or is used up for the day, nothing is suggested
 * and typing works as normal.
 */
export function LocationField({ id, label, hint, error, value, maxLength, onChange }: Props) {
  const api = useEventsApi()
  const listId = useId()
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  // Set when the text changed because a place was picked, so that isn't searched for again.
  const skipSearch = useRef(false)
  // Switched on after "not set up" (or not signed in): stop asking for the rest of the visit.
  const off = useRef(false)
  const latest = useRef(0)

  useEffect(() => {
    if (skipSearch.current) {
      skipSearch.current = false
      return
    }
    const text = value.trim()
    if (off.current || text.length < MIN_SEARCH_LENGTH) {
      setSuggestions([])
      return
    }
    const request = ++latest.current
    const controller = new AbortController()
    const timer = setTimeout(() => {
      api.searchPlaces(text, controller.signal).then(
        (found) => {
          if (request !== latest.current) return
          setSuggestions(found)
          setActive(-1)
          setOpen(found.length > 0)
        },
        (error) => {
          if (request !== latest.current) return
          setSuggestions([])
          setOpen(false)
          // 503: not set up. 401/403: no account. 429: used up. Don't keep trying any of those.
          if (error instanceof ApiError && error.status && [401, 403, 429, 503].includes(error.status)) off.current = true
        },
      )
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [value, api])

  function pick(place: PlaceSuggestion) {
    skipSearch.current = true
    latest.current++ // forget any search still on its way
    setSuggestions([])
    setOpen(false)
    setActive(-1)
    onChange(place.text.slice(0, maxLength), place.place_id)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!open || suggestions.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((active + 1) % suggestions.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((active - 1 + suggestions.length) % suggestions.length)
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault() // pick the place, don't submit the form
      pick(suggestions[active]!)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
    }
  }

  const optionId = (index: number) => `${listId}-${index}`

  return (
    <Field id={id} label={label} hint={hint} error={error}>
      {(describedBy, invalid) => (
        <div class="location-field">
          <input
            id={id}
            class="input"
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
            value={value}
            onInput={(e) => onChange(e.currentTarget.value, '')}
            onKeyDown={onKeyDown}
            onBlur={() => setOpen(false)}
            onFocus={() => suggestions.length > 0 && setOpen(true)}
            maxLength={maxLength}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            autocomplete="off"
          />
          <div class="location-field__popup" hidden={!open}>
            <ul id={listId} class="location-field__list" role="listbox" aria-label="Suggested places">
              {suggestions.map((place, index) => (
                <li
                  key={place.place_id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  class={index === active ? 'location-field__option location-field__option--active' : 'location-field__option'}
                  // mousedown, not click: it fires before the input loses focus and closes the list.
                  onMouseDown={(e) => {
                    e.preventDefault()
                    pick(place)
                  }}
                >
                  <span class="location-field__main">{place.main_text}</span>
                  {place.secondary_text && <span class="location-field__secondary"> {place.secondary_text}</span>}
                </li>
              ))}
            </ul>
            <p class="location-field__attribution">Powered by Google</p>
          </div>
          <p class="visually-hidden" aria-live="polite">
            {open ? `${suggestions.length} suggested ${suggestions.length === 1 ? 'place' : 'places'}. Use the up and down arrow keys, then Enter.` : ''}
          </p>
        </div>
      )}
    </Field>
  )
}
