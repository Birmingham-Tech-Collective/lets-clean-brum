import { useEffect, useRef, useState } from 'preact/hooks'

interface Props {
  /** Used as the share sheet's title. */
  title: string
  /** Absolute address of the clean-up. */
  url: string
  /** Show the words "Share" beside the icon (the page after posting), not just the icon. */
  labelled?: boolean
}

function ShareIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 15V3m0 0L8 7m4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  )
}

/**
 * One button to share a clean-up: it opens the phone's or browser's share sheet where there is one,
 * and otherwise copies the link and says so.
 */
export function ShareButton({ title, url, labelled = false }: Props) {
  const [status, setStatus] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])

  function tell(message: string) {
    clearTimeout(timer.current)
    setStatus(message)
    // Cleared again, so sharing twice announces it twice.
    timer.current = setTimeout(() => setStatus(''), 4000)
  }

  async function share() {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url })
        return
      } catch (error) {
        // Closing the share sheet isn't a failure. Anything else falls back to copying.
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      tell('Link copied')
    } catch {
      tell(`Couldn't copy. The link is ${url}`)
    }
  }

  return (
    <div class="share-button">
      <span class="share-button__status" role="status">
        {status}
      </span>
      <button
        type="button"
        class={labelled ? 'button button--secondary share-button__button' : 'icon-button'}
        aria-label={labelled ? undefined : 'Share this clean-up'}
        title={labelled ? undefined : 'Share this clean-up'}
        onClick={share}
      >
        <ShareIcon />
        {labelled && 'Share this clean-up'}
      </button>
    </div>
  )
}
