import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import { localNow, type LocalDateTime } from '../domain/dates'

/** The clock, injectable so tests can fix "now". */
export const ClockContext = createContext<() => Date>(() => new Date())

/** Birmingham wall-clock time when the component renders. */
export function useLocalNow(): LocalDateTime {
  return localNow(useContext(ClockContext)())
}
