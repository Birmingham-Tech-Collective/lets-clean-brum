import { useEffect } from 'preact/hooks'

const SITE = "Let's Clean Brum"

/** Sets document.title to "<title> · Let's Clean Brum", or exactly `title` when `standalone`. */
export function useDocumentTitle(title: string | null, standalone = false) {
  useEffect(() => {
    document.title = title ? (standalone ? title : `${title} · ${SITE}`) : SITE
  }, [title, standalone])
}
