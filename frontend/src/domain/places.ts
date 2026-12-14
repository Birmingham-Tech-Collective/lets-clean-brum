/** Searching for a place while typing a location, and linking to it on Google Maps. */

export interface PlaceSuggestion {
  place_id: string
  /** The whole place on one line: what goes into the location box when it's picked. */
  text: string
  main_text: string
  secondary_text: string
}

/** Fewest characters worth searching for (the API answers nothing below this). */
export const MIN_SEARCH_LENGTH = 3

/**
 * A link that opens the place in Google Maps (the official "Maps URLs" form): the exact place if
 * it was picked from the search, otherwise a search for the text that was typed.
 */
export function mapsUrl(location: string, placeId?: string | null): string {
  const params = new URLSearchParams({ api: '1', query: location })
  if (placeId) params.set('query_place_id', placeId)
  return `https://www.google.com/maps/search/?${params}`
}
