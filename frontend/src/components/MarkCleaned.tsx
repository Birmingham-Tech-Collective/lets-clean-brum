import { useEffect, useRef, useState } from 'preact/hooks'
import { isUnauthorised, ValidationError } from '../api'
import { failure } from '../api/failure'
import { type Report, MAX_REPORT_PHOTOS, MAX_RESOLUTION_NOTE } from '../domain/report'
import { useEventsApi } from '../hooks/useEventsApi'
import { usePhotoUploads } from '../hooks/usePhotoUploads'
import { useResizer } from '../hooks/useResizer'
import { signInPath } from '../hooks/useRequireSignIn'
import { Field } from './Field'
import { Modal } from './Modal'
import { PhotoList } from './PhotoList'

interface Picked {
  files: File[]
  /** Changes each time, so choosing the same file again still counts. */
  n: number
}

/**
 * "Mark as cleaned": pressing the button goes straight to choosing a photo (the file picker opens
 * at once), then a sheet shows the photos as they upload, with an optional note. The photo is
 * required, because it is what goes on the Our work page.
 *
 * The first picker is opened from this button's own click, before the sheet exists: browsers only
 * open a file picker in answer to a tap or click.
 */
export function MarkCleaned({ report, onResolved }: { report: Report; onResolved: (report: Report) => void }) {
  const picker = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<Picked | null>(null)

  return (
    <>
      <input
        ref={picker}
        class="visually-hidden"
        type="file"
        accept="image/*"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          if (files.length > 0) setPicked((p) => ({ files, n: (p?.n ?? 0) + 1 }))
        }}
      />
      <button
        ref={button}
        type="button"
        class="button button--primary"
        onClick={() => {
          picker.current?.click()
          setPicked(null)
          setOpen(true)
        }}
      >
        Mark as cleaned
      </button>
      {open && (
        <ResolveSheet
          report={report}
          picked={picked}
          returnFocusTo={button.current}
          onClose={() => setOpen(false)}
          onResolved={(updated) => {
            setOpen(false)
            onResolved(updated)
          }}
        />
      )}
    </>
  )
}

function ResolveSheet({
  report,
  picked,
  returnFocusTo,
  onClose,
  onResolved,
}: {
  report: Report
  picked: Picked | null
  returnFocusTo: HTMLElement | null
  onClose: () => void
  onResolved: (report: Report) => void
}) {
  const api = useEventsApi()
  const resize = useResizer()
  const uploads = usePhotoUploads(api, resize)
  const more = useRef<HTMLInputElement>(null)
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const [problem, setProblem] = useState<{ message: string; signIn: boolean } | null>(null)
  const [fieldErrors, setFieldErrors] = useState<{ note?: string }>({})

  // Photos chosen in the picker the button opened arrive here.
  const lastAdded = useRef(0)
  useEffect(() => {
    if (picked && picked.n !== lastAdded.current) {
      lastAdded.current = picked.n
      uploads.add(picked.files)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked])

  async function submit(e?: Event) {
    e?.preventDefault()
    if (submittingRef.current) return
    setProblem(null)
    setFieldErrors({})
    if (uploads.busy) {
      setProblem({ message: 'Your photos are still uploading. One moment.', signIn: false })
      return
    }
    if (uploads.failed) {
      setProblem({ message: 'A photo has not uploaded. Retry it or remove it.', signIn: false })
      return
    }
    if (uploads.photoIds.length === 0) {
      setProblem({ message: 'Add a photo of the spot as it is now.', signIn: false })
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    try {
      const trimmed = note.trim()
      onResolved(await api.resolveReport(report.report_id, { photo_ids: uploads.photoIds, ...(trimmed ? { note: trimmed } : {}) }))
    } catch (error) {
      if (error instanceof ValidationError) {
        if (error.fields.note) setFieldErrors({ note: error.fields.note })
        const other = error.fields.photo_ids ?? error.fields.status
        if (other) setProblem({ message: other, signIn: false })
        else if (!error.fields.note) setProblem({ message: Object.values(error.fields)[0] ?? 'Some details need fixing.', signIn: false })
      } else {
        setProblem({ message: failure('mark it as cleaned', error), signIn: isUnauthorised(error) })
      }
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const waiting = uploads.busy

  return (
    <Modal title="Show us it's clean" onClose={onClose} returnFocusTo={returnFocusTo} busy={submitting} sheet>
      <form class="resolve" onSubmit={submit} noValidate>
        <p class="muted">
          Add a photo of the spot as it is now. It goes on our <a href="/our-work">Our work</a> page, next to your first
          photo.
        </p>

        <div class="resolve__photos">
          <input
            ref={more}
            class="visually-hidden"
            type="file"
            accept="image/*"
            multiple
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const files = [...(e.currentTarget.files ?? [])]
              e.currentTarget.value = ''
              if (files.length > 0) uploads.add(files)
            }}
          />
          <PhotoList uploads={uploads} altFor={(i) => `Photo ${i + 1} of the spot now`} signInTo={`/reports/${encodeURIComponent(report.report_id)}`} />
          {!uploads.full && (
            <button type="button" class="button button--secondary resolve__add" onClick={() => more.current?.click()}>
              {uploads.items.length === 0 ? 'Take or choose a photo' : 'Add another photo'}
            </button>
          )}
          {uploads.full && <p class="muted">That's {MAX_REPORT_PHOTOS} photos, the most you can add.</p>}
          <p class="visually-hidden" role="status">
            {uploads.announcement}
          </p>
          {uploads.notice && <p class="muted">{uploads.notice}</p>}
        </div>

        <Field id="resolve-note" label="Anything to add? (optional)" error={fieldErrors.note}>
          {(describedBy, invalid) => (
            <textarea
              id="resolve-note"
              class="input input--textarea"
              rows={2}
              value={note}
              maxLength={MAX_RESOLUTION_NOTE}
              placeholder="e.g. Two of us, about an hour"
              onInput={(e) => setNote(e.currentTarget.value)}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
            />
          )}
        </Field>

        <p class="muted resolve__hint">Photos are public. Please keep people's faces and number plates out of them.</p>

        {problem && (
          <p class="notice notice--error" role="alert">
            {problem.message} {problem.signIn && <a href={signInPath(`/reports/${encodeURIComponent(report.report_id)}`)}>Sign in again</a>}
          </p>
        )}

        <div class="dialog__actions">
          <button type="button" class="button button--secondary" aria-disabled={submitting} onClick={() => !submitting && onClose()}>
            Cancel
          </button>
          <button type="submit" class="button button--primary" aria-disabled={submitting || waiting}>
            {submitting ? 'Saving…' : waiting ? 'Waiting for photos…' : 'Mark as cleaned'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
