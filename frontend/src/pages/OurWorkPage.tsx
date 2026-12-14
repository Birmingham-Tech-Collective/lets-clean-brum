import { useState } from 'preact/hooks'
import { Empty, LoadError, Loading } from '../components/States'
import { postedDate } from '../domain/dates'
import { FORMER_MEMBER, photoAlt, type Report } from '../domain/report'
import { safePhotos } from '../domain/safeUrl'
import { useUser } from '../hooks/useAuth'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'

/** How many cards show at first, and how many more each "Show more" adds. */
const PAGE = 12

/** When it was cleaned, newest first. A report set to cleaned some other way has no time: it goes by its posting date. */
const cleanedOrder = (a: Report, b: Report) => (b.resolved_at ?? b.created_at).localeCompare(a.resolved_at ?? a.created_at)

function WorkCard({ report }: { report: Report }) {
  const before = safePhotos(report.photos)[0]
  const after = safePhotos(report.after_photos)[0]
  return (
    <li class="work-card">
      {(before || after) && (
        <div class="work-card__pair">
          {before && (
            <figure class="work-card__shot">
              <img src={before.url} alt={photoAlt(0, `${report.title}, before`)} loading="lazy" />
              <figcaption>Before</figcaption>
            </figure>
          )}
          {after && (
            <figure class="work-card__shot work-card__shot--after">
              <img src={after.url} alt={photoAlt(0, `${report.title}, after it was cleaned`)} loading="lazy" />
              <figcaption>After</figcaption>
            </figure>
          )}
        </div>
      )}
      <h3 class="work-card__title">
        <a href={`/reports/${encodeURIComponent(report.report_id)}`}>{report.title}</a>
      </h3>
      <p class="muted work-card__meta">
        {report.location} · {report.resolved_at ? `cleaned ${postedDate(report.resolved_at)}` : 'cleaned'} · reported by{' '}
        {report.reporter_name ?? FORMER_MEMBER}
      </p>
    </li>
  )
}

/** /our-work: the litter that was reported and has been cleaned up, with before and after photos. */
export function OurWorkPage() {
  const api = useEventsApi()
  const user = useUser()
  const [state, reload] = useLoad(() => Promise.all([api.listReports(), api.list()]), user?.user_id ?? '')
  const [shown, setShown] = useState(PAGE)
  useDocumentTitle('Our work')

  return (
    <div class="container">
      <div class="admin-head">
        <h1 class="page-title">Our work</h1>
        <p class="lead">Litter spots people reported, and what they look like now.</p>
      </div>
      {state.status === 'loading' && <Loading label="Loading our work…" />}
      {state.status === 'error' && <LoadError error={state.error} onRetry={reload} />}
      {state.status === 'ready' &&
        (() => {
          const [reports, events] = state.data
          const cleaned = reports.filter((r) => r.status === 'cleaned' && !r.hidden).sort(cleanedOrder)
          const held = events.filter((e) => e.status === 'completed').length
          return (
            <>
              <dl class="stats">
                <div class="stat">
                  <dd class="stat__number">{cleaned.length}</dd>
                  <dt class="stat__label">{cleaned.length === 1 ? 'spot cleaned' : 'spots cleaned'}</dt>
                </div>
                <div class="stat">
                  <dd class="stat__number">{held}</dd>
                  <dt class="stat__label">{held === 1 ? 'clean-up held' : 'clean-ups held'}</dt>
                </div>
              </dl>
              {cleaned.length === 0 ? (
                <Empty title="Nothing here yet">
                  <p>
                    When litter that was reported gets cleaned up, it shows up here. <a href="/reports">See what needs doing</a>.
                  </p>
                </Empty>
              ) : (
                <>
                  <ul class="work-list">
                    {cleaned.slice(0, shown).map((report) => (
                      <WorkCard key={report.report_id} report={report} />
                    ))}
                  </ul>
                  {cleaned.length > shown && (
                    <div>
                      <button type="button" class="button button--secondary" onClick={() => setShown(shown + PAGE)}>
                        Show earlier work
                      </button>
                    </div>
                  )}
                </>
              )}
              <p>
                Spotted some litter? <a href="/reports/new">Report it</a>. When it's cleaned up, it could be here.
              </p>
            </>
          )
        })()}
    </div>
  )
}
