import type { Report } from '../domain/report'
import { FORMER_MEMBER } from '../domain/report'
import { postedDate } from '../domain/dates'
import { safePhotos } from '../domain/safeUrl'
import { ReportStatusPill } from './ReportStatusPill'

/**
 * One report in a list. The thumbnail is decoration (the title next to it says the same), so it
 * has no alt text; the photos themselves have it on the report's own page.
 */
export function ReportCard({ report }: { report: Report }) {
  const photos = safePhotos(report.photos)
  const cover = photos[0]
  const count = photos.length
  return (
    <li>
      <a class="report-card" href={`/reports/${encodeURIComponent(report.report_id)}`}>
        {cover ? (
          <img class="report-card__thumb" src={cover.url} alt="" loading="lazy" />
        ) : (
          <span class="report-card__thumb report-card__thumb--empty" aria-hidden="true">
            No photo
          </span>
        )}
        <span class="report-card__body">
          <span class="report-card__tags">
            <ReportStatusPill status={report.status} />
            {report.hidden && <span class="flag">Hidden by a moderator</span>}
          </span>
          <span class="report-card__title">{report.title}</span>
          <span class="report-card__where">{report.location}</span>
          <span class="muted report-card__meta">
            Reported by {report.reporter_name ?? FORMER_MEMBER} · {postedDate(report.created_at)}
            {count > 0 && ` · ${count} ${count === 1 ? 'photo' : 'photos'}`}
          </span>
        </span>
      </a>
    </li>
  )
}

export function ReportList({ reports }: { reports: Report[] }) {
  return (
    <ul class="report-list">
      {reports.map((report) => (
        <ReportCard key={report.report_id} report={report} />
      ))}
    </ul>
  )
}
