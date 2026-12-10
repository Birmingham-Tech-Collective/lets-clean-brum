import { REPORT_STATUS_LABELS, type ReportStatus } from '../domain/report'

/** Always shows the words, never colour alone. */
export function ReportStatusPill({ status }: { status: ReportStatus }) {
  return <span class={`pill pill--report-${status}`}>{REPORT_STATUS_LABELS[status]}</span>
}
