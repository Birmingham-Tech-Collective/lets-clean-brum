import { useEffect, useRef, useState } from 'preact/hooks'

interface Props {
  /** Used as the share sheet's title. */
  title: string
  /** Absolute address of the clean-up. */
  url: string
}

/** The link to a clean-up, with Copy link and (where the browser supports it) Share… buttons. */
export function ShareLink({ title, url }: Props) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const field = useRef<HTMLTextAreaElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()

  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy() {
    clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(url)
      setCopied('copied')
      // Back to idle, so copying again is announced again.
      timer.current = setTimeout(() => setCopied('idle'), 3000)
    } catch {
      setCopied('failed')
      field.current?.focus()
      field.current?.select()
    }
  }

  async function share() {
    try {
      await navigator.share({ title, url })
    } catch {
      // The person closed the share sheet; nothing to do.
    }
  }

  return (
    <div class="share">
      <label class="field__label" for="event-link">
        Link to share
      </label>
      {/* A textarea, not an input, so a long link wraps and can be read in full at large text sizes. */}
      <textarea
        id="event-link"
        class="input share__url"
        ref={field}
        rows={3}
        readOnly
        value={url}
        onFocus={(e) => e.currentTarget.select()}
      />
      <div class="share__actions">
        <button type="button" class="button button--secondary" onClick={copy}>
          Copy link
        </button>
        {canShare && (
          <button type="button" class="button button--secondary" onClick={share}>
            Share…
          </button>
        )}
        <span role="status" class="share__status">
          {copied === 'copied' ? 'Link copied' : copied === 'failed' ? 'Couldn’t copy: select the link and copy it' : ''}
        </span>
      </div>
    </div>
  )
}
