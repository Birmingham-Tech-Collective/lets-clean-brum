import type { Badge } from '../domain/badges'

interface Props {
  badge: Badge
  /** small: the grid of six; large: the card's current badge; huge: the new-badge sheet. */
  size?: 'small' | 'large' | 'huge'
  /** Not earned yet: a dashed grey outline. */
  locked?: boolean
}

/**
 * A badge's round icon. Decoration only: the badge's name is always written next to it, so the
 * icon is hidden from screen readers.
 */
export function BadgeIcon({ badge, size = 'small', locked = false }: Props) {
  const tone = locked ? 'badge-icon--locked' : `badge-icon--${badge.tone}`
  return (
    <span class={`badge-icon badge-icon--${size} ${tone}`} aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width={size === 'huge' ? 1.8 : 2}
        stroke-linecap="round"
        stroke-linejoin="round"
        focusable="false"
      >
        <path d={badge.path} />
      </svg>
    </span>
  )
}
