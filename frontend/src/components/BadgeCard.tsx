import type { Ref } from 'preact'
import { BADGES, badgeProgress, type Profile } from '../domain/badges'
import { BadgeIcon } from './BadgeIcon'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The top of /my: how many clean-ups you've done, your badges, and how far to the next. */
export function BadgeCard({ profile, headingRef }: { profile: Profile; headingRef?: Ref<HTMLHeadingElement> }) {
  const { count, current, next, toGo, percent } = badgeProgress(profile.cleanups)
  return (
    <section class="badge-card" aria-labelledby="badges-heading">
      {/* tabIndex -1: the new-badge sheet hands focus back here when it closes. */}
      <h2 id="badges-heading" class="visually-hidden" ref={headingRef} tabIndex={-1}>
        Your badges
      </h2>

      {current ? (
        <div class="badge-card__hero">
          <BadgeIcon badge={current} size="large" />
          <div class="badge-card__count">
            <p class="badge-card__number">{count}</p>
            <p class="badge-card__label">{count === 1 ? 'clean-up done' : 'clean-ups done'}</p>
            <p class="badge-card__latest">
              Latest badge: <strong>{current.name}</strong>
            </p>
          </div>
        </div>
      ) : (
        <p class="badge-card__start">
          Your first clean-up earns your first badge. <a href="/events">Find a clean-up</a>.
        </p>
      )}

      {next ? (
        <div class="badge-card__progress">
          <div class="badge-card__progress-text">
            <span>
              {toGo} more to <strong>{next.name}</strong>
            </span>
            <span>
              {count} / {next.at}
            </span>
          </div>
          <div
            class="progress"
            role="progressbar"
            aria-label={`Progress to ${next.name}`}
            aria-valuemin={current?.at ?? 0}
            aria-valuemax={next.at}
            aria-valuenow={count}
            aria-valuetext={`${count} of ${next.at} clean-ups`}
          >
            <div class="progress__bar" style={{ width: `${percent}%` }} />
          </div>
        </div>
      ) : (
        <p class="badge-card__all">You've earned every badge. Thank you.</p>
      )}

      {count > 0 && (
        <p class="badge-card__breakdown">
          {profile.joined} you joined · {profile.organised} you organised ·{' '}
          {plural(profile.spots_cleaned, 'spot', 'spots')} you cleaned
        </p>
      )}

      <ul class="badge-grid" aria-label="All six badges">
        {BADGES.map((badge) => {
          const earned = count >= badge.at
          return (
            <li key={badge.at} class="badge-grid__item">
              <BadgeIcon badge={badge} locked={!earned} />
              <span class="badge-grid__name">
                {badge.name}
                {earned ? (
                  <span class="visually-hidden"> (earned)</span>
                ) : (
                  <span class="badge-grid__at">at {badge.at}</span>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
