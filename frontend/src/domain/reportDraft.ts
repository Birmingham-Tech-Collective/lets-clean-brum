/** Keeps a half-filled report form across the trip to the sign-in page and back. */
import { EMPTY_REPORT, type ReportValues } from './report'

export const REPORT_DRAFT_KEY = 'lets-clean-brum:report-draft'

const storage = (): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

export function loadReportDraft(): ReportValues | null {
  try {
    const parsed: unknown = JSON.parse(storage()?.getItem(REPORT_DRAFT_KEY) ?? 'null')
    if (typeof parsed !== 'object' || parsed === null) return null
    const record = parsed as Record<string, unknown>
    const values = { ...EMPTY_REPORT }
    for (const field of Object.keys(EMPTY_REPORT) as (keyof ReportValues)[]) {
      if (typeof record[field] === 'string') values[field] = record[field]
    }
    return Object.values(values).some(Boolean) ? values : null
  } catch {
    return null
  }
}

export function saveReportDraft(values: ReportValues) {
  try {
    if (Object.values(values).some(Boolean)) storage()?.setItem(REPORT_DRAFT_KEY, JSON.stringify(values))
    else storage()?.removeItem(REPORT_DRAFT_KEY)
  } catch {
    // Storage full or blocked: the draft just won't survive leaving the page.
  }
}

export function clearReportDraft() {
  try {
    storage()?.removeItem(REPORT_DRAFT_KEY)
  } catch {
    // Nothing to clear.
  }
}
