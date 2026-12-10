/** Keeps a half-filled organise form across the trip to the sign-in page and back. */
import { EMPTY_VALUES, type OrganiseValues } from './validation'

export const DRAFT_KEY = 'lets-clean-brum:organise-draft'

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const storage = (): DraftStorage | null => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

export function loadDraft(): OrganiseValues | null {
  try {
    const parsed: unknown = JSON.parse(storage()?.getItem(DRAFT_KEY) ?? 'null')
    if (typeof parsed !== 'object' || parsed === null) return null
    const record = parsed as Record<string, unknown>
    const values = { ...EMPTY_VALUES }
    for (const field of Object.keys(EMPTY_VALUES) as (keyof OrganiseValues)[]) {
      if (typeof record[field] === 'string') values[field] = record[field]
    }
    return Object.values(values).some(Boolean) ? values : null
  } catch {
    return null
  }
}

export function saveDraft(values: OrganiseValues) {
  try {
    if (Object.values(values).some(Boolean)) storage()?.setItem(DRAFT_KEY, JSON.stringify(values))
    else storage()?.removeItem(DRAFT_KEY)
  } catch {
    // Storage full or blocked: the draft just won't survive leaving the page.
  }
}

export function clearDraft() {
  try {
    storage()?.removeItem(DRAFT_KEY)
  } catch {
    // Nothing to clear.
  }
}
