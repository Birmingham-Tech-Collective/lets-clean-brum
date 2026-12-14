/**
 * Badges for the clean-ups someone has done (Docs/spec.md, Flow G). One number counts: each
 * completed clean-up joined or organised, and each spot marked cleaned with a photo. Six badges
 * unlock along the way, the last a gold crown at 100.
 */

/** What GET /me/profile says: the signed-in person's own counts. */
export interface Profile {
  /** The other three added up: what badges are earned by. */
  cleanups: number
  joined: number
  organised: number
  spots_cleaned: number
}

/** How a badge's circle is coloured (see `.badge-icon--*` in styles.css). */
export type BadgeTone = 'light' | 'green' | 'star' | 'champion' | 'royal'

export interface Badge {
  /** How many clean-ups earn it. */
  at: number
  name: string
  /** A line to go with it when it's earned. */
  line: string
  /** A 24×24 stroke path for its icon. */
  path: string
  tone: BadgeTone
}

export const BADGES: readonly Badge[] = [
  {
    at: 1,
    name: 'First pick',
    line: 'Your first clean-up. Welcome aboard.',
    path: 'M12 21v-9M12 12C12 8 9 5 5 5c0 4 3 7 7 7zM12 10c0-3 2.5-6 7-6 0 4-3 6-7 6z',
    tone: 'light',
  },
  {
    at: 5,
    name: 'Bag filler',
    line: 'Five done. That is a lot of bags.',
    path: 'M7 8h10l1.5 12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1zM9 8c0-2 1-4 3-4s3 2 3 4',
    tone: 'light',
  },
  {
    at: 10,
    name: 'Good neighbour',
    line: 'Ten. Your streets notice.',
    path: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z',
    tone: 'green',
  },
  {
    at: 25,
    name: 'Street star',
    line: 'Twenty-five. A regular face.',
    path: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
    tone: 'star',
  },
  {
    at: 50,
    name: 'Park champion',
    line: 'Fifty. Parks are better for it.',
    path: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v7M8 20h8',
    tone: 'champion',
  },
  {
    at: 100,
    name: 'Brum royalty',
    line: "That's 100 clean-ups. Birmingham is cleaner because of you. Thank you.",
    path: 'M4 18h16M4 18L3 7l5 4 4-6 4 6 5-4-1 11z',
    tone: 'royal',
  },
]

export interface BadgeProgress {
  count: number
  /** Every badge earned so far, lowest first. */
  earned: Badge[]
  /** The highest badge earned, or null before the first clean-up. */
  current: Badge | null
  /** The next one to earn, or null once every badge is earned. */
  next: Badge | null
  /** Clean-ups still needed for `next` (0 when there is none). */
  toGo: number
  /** How far from `current` (or 0) to `next`, 0 to 100, rounded down. 100 when all are earned. */
  percent: number
}

export function badgeProgress(count: number): BadgeProgress {
  const n = Math.max(0, Math.floor(count))
  const earned = BADGES.filter((b) => n >= b.at)
  const current = earned[earned.length - 1] ?? null
  const next = BADGES.find((b) => n < b.at) ?? null
  if (!next) return { count: n, earned, current, next, toGo: 0, percent: 100 }
  const from = current?.at ?? 0
  return {
    count: n,
    earned,
    current,
    next,
    toGo: next.at - n,
    percent: Math.floor(((n - from) / (next.at - from)) * 100),
  }
}

/** Remembers, per account on this device, the highest badge it has been told about. */
export const badgeSeenKey = (userId: string) => `lcb.badge-seen.${userId}`
