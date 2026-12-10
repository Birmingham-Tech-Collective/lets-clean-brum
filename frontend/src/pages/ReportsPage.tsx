import { ReportList } from '../components/ReportCard'
import { Empty, LoadError, Loading } from '../components/States'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useEventsApi } from '../hooks/useEventsApi'
import { useLoad } from '../hooks/useLoad'
import { useUser } from '../hooks/useAuth'

/** /reports: everyone's reports of littered areas, newest first. Anyone can browse. */
export function ReportsPage() {
  const api = useEventsApi()
  const user = useUser()
  const [state, reload] = useLoad(() => api.listReports(), user?.user_id ?? '')
  useDocumentTitle('Reported litter')

  return (
    <div class="container">
      <div class="admin-head">
        <h1 class="page-title">Reported litter</h1>
        <p class="muted">
          Places people have spotted litter, newest first. Pick one to see the photos, or to organise a clean-up there.
        </p>
        <div>
          <a class="button button--primary" href="/reports/new">
            Report litter
          </a>
        </div>
      </div>
      {state.status === 'loading' && <Loading label="Loading reports…" />}
      {state.status === 'error' && <LoadError error={state.error} onRetry={reload} />}
      {state.status === 'ready' &&
        (state.data.length === 0 ? (
          <Empty title="No reports yet">
            <p>
              Spotted litter? <a href="/reports/new">Report it</a> and someone can organise a clean-up.
            </p>
          </Empty>
        ) : (
          <ReportList reports={state.data} />
        ))}
    </div>
  )
}
