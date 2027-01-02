/**
 * When what is left of an allowance is read without anybody asking for it.
 *
 * A figure doesn't go stale by getting older. It does when an agent works on that account, when the window it is about ends, and when
 * somebody uses the same account on another computer, which can't be seen from here and matters only while somebody looks. So each of
 * these says when it wants a new figure, the earliest counts, and where none of them holds nothing is read: a reading opens the agent's
 * own page, about 10 s of a processor.
 *
 * A reading that brought nothing is tried once more, for a hiccup. After that the page itself has changed or can't be reached, which another
 * try wouldn't mend: only a change of what the reading depends on (account, sign-in, version), or a day gone by, brings the next.
 */
import { DAY, FIGURE_COUNTS_AFTER, MINUTE, SECOND } from "./limits.ts"

/** An evenly used window of five hours moves by one of the hundred parts the bar shows in 3 minutes of one agent's work. */
export const ONE_PART = 3 * MINUTE
/** While they work on: three parts and a bit, less than between the two warning points of the bar and enough to see it move. */
export const WORKED = 10 * MINUTE
/** Somebody looks and nothing works here: the figure may lag by a tenth of a window that is used elsewhere. */
export const LOOKED_AT = 30 * MINUTE
/** A hiccup of the network or of a computer that just woke is over by then. */
export const ONCE_MORE = 10 * MINUTE

/** The first figure waits for what comes together at a start. */
const FIRST = 2 * SECOND

export interface AccountNow {
  now: number
  /** Agents under way on this account. */
  working: number
  /** Somebody's app is connected. */
  looked: boolean
  /** The figure there is: when it was read, and when its windows end. */
  figure?: { readAt: number; ends: number[] }
  /** What a reading depends on, as one text: when it changes, a try that brought nothing counts no longer. */
  dependsOn: string
}

export class ReadingDue {
  #worked = 0
  #countedTo = 0
  #working = 0
  #readAt: number | undefined
  #misses = 0
  #triedAt = 0
  /** It was answered: there is a figure, or nothing to measure as things are. */
  #answered = false
  #dependedOn = ""

  /** A try is over, whoever asked for it. */
  tried(now: number, brought: boolean): void {
    this.#triedAt = now
    this.#answered = brought
    this.#misses = brought ? 0 : this.#misses + 1
  }

  /** In how many ms the next reading is due; undefined: nothing makes it stale as things are. Called at each change of what it goes by. */
  in(s: AccountNow): number | undefined {
    this.#worked += this.#working * Math.max(0, s.now - this.#countedTo)
    this.#countedTo = s.now
    this.#working = s.working
    if (s.figure?.readAt !== this.#readAt) {
      this.#readAt = s.figure?.readAt
      this.#worked = 0
    }
    if (s.dependsOn !== this.#dependedOn) {
      this.#dependedOn = s.dependsOn
      this.#misses = 0
      this.#answered = false
    }
    if (this.#misses > 0) return Math.max(0, this.#triedAt + (this.#misses === 1 ? ONCE_MORE : DAY) - s.now)
    if (!s.figure) return this.#answered ? undefined : FIRST
    const { readAt, ends } = s.figure
    const at: number[] = ends.filter((end) => end > readAt).map((end) => end + FIGURE_COUNTS_AFTER)
    if (s.working > 0) at.push(Math.max(readAt + ONE_PART, s.now + (WORKED - this.#worked) / s.working))
    else if (this.#worked >= ONE_PART) at.push(s.now + FIGURE_COUNTS_AFTER)
    if (s.looked) at.push(readAt + LOOKED_AT)
    return at.length === 0 ? undefined : Math.max(SECOND, Math.min(...at) - s.now)
  }
}
