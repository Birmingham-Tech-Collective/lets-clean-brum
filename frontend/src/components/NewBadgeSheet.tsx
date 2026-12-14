import type { Badge } from '../domain/badges'
import { BadgeIcon } from './BadgeIcon'
import { Modal } from './Modal'

/**
 * Says, once, that a new badge has been earned. A bottom sheet on phones (the same dialog as
 * "Mark as cleaned"); it never moves or flashes, so it suits reduced motion as it is.
 */
export function NewBadgeSheet({
  badge,
  returnFocusTo,
  onClose,
}: {
  badge: Badge
  returnFocusTo?: HTMLElement | null
  onClose: () => void
}) {
  return (
    <Modal title={`New badge: ${badge.name}`} sheet returnFocusTo={returnFocusTo} onClose={onClose}>
      <div class="new-badge">
        <BadgeIcon badge={badge} size="huge" />
        <p class="new-badge__line">{badge.line}</p>
        <button type="button" class="button button--primary new-badge__done" onClick={onClose}>
          Nice one
        </button>
      </div>
    </Modal>
  )
}
