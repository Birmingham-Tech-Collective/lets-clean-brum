import { STATUS_LABELS, type EventStatus } from '../domain/event'

/** Always shows the word, never colour alone. `overdue` marks an upcoming event whose date has passed. */
export function StatusPill({ status, overdue = false }: { status: EventStatus; overdue?: boolean }) {
  if (overdue) return <span class="pill pill--overdue">Date passed</span>
  return <span class={`pill pill--${status}`}>{STATUS_LABELS[status]}</span>
}
