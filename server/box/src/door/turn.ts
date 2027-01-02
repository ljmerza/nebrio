/**
 * Whose turn it is to go to the maker's sign-in (SAFETY TS-90, TS-108). All isolated sessions of this server share one
 * file with the sign-in, and nothing else: the agent's own lock lies in each one's own folder and holds nobody else back. The maker
 * takes a renewing word once; two that come with the same one at the same moment are both signed out, and everybody with them. So the
 * door lets one session at a time through to those names. It is told apart by the name asked for and nothing else: what is said there
 * is neither opened nor changed, and what comes of it isn't known here.
 */
import { SIGN_IN_AFTER_MS, SIGN_IN_SILENCE_MS, SIGN_IN_TURN_MS } from "../values.ts"

/**
 * One that was refused comes before the one that had the way last, for so long after the way was free, or after it asked again. An
 * agent asks again within some ten seconds; one that found another way, or needs nothing any more, holds nobody up for good.
 */
export const TURN_FIRST_MS = 30_000

interface Way {
  owner: object
  /** When it was given, and when something last went over it, or when it closed. */
  began: number
  at: number
  open: boolean
  /** It was silent for so long that another session came in. */
  lost: boolean
  pass: Pass
}
/** One connection's part in the turn. */
export interface Pass {
  /** Something went over it; `out`: from the session. False: its time or its turn is over, and it is to be cut. */
  said(out?: boolean): boolean
  /** It is closed. `there`: it got to the maker, so there may be something to write. */
  over(there: boolean): void
  /** Called once when it has to go now, as others wait. Set by whoever holds the connection. */
  cut?: () => void
}

export class SignInTurn {
  readonly #now: () => number
  #ways = new Set<Way>()
  /** Who had the way last, or has it: since when, and until when its last connection counted. */
  #last: { owner: object; since: number; until: number } | null = null
  /** Who was refused and hasn't been let in since, and when it asked last. */
  #waits = new Map<object, number>()

  /** `now`: a clock that only goes forward. */
  constructor(now: () => number = () => performance.now()) {
    this.#now = now
  }

  /** Until when a way holds others back. */
  #until(w: Way): number {
    return w.lost ? -Infinity : w.at + (w.open ? SIGN_IN_SILENCE_MS : SIGN_IN_AFTER_MS)
  }

  /** A way there for `owner`, a session's door; null: another one has the turn, or comes first. Looked for and taken in one step. */
  take(owner: object): Pass | null {
    const now = this.#now()
    let last = this.#last
    if (last && last.owner !== owner && now - last.since >= SIGN_IN_TURN_MS) this.#end(last.owner, now)
    let held = false
    let mine = false
    let until = -Infinity
    for (const w of this.#ways) {
      if (last?.owner === w.owner) until = Math.max(until, this.#until(w))
      if (!w.open && now >= this.#until(w)) this.#ways.delete(w)
      else if (now < this.#until(w)) w.owner === owner ? (mine = true) : (held = true)
    }
    if (last && until > -Infinity) last.until = until
    if (held || (last?.owner === owner && this.#othersWait(owner, Math.min(now, last.until), now))) {
      this.#waits.set(owner, now)
      return null
    }
    this.#waits.delete(owner)
    if (last?.owner !== owner) {
      for (const w of this.#ways) if (w.owner !== owner) w.lost = true
      last = this.#last = { owner, since: now, until: now }
    } else if (!mine) last.since = now
    return this.#give(owner, now)
  }

  #give(owner: object, now: number): Pass {
    const way: Way = {
      owner, began: now, at: now, open: true, lost: false,
      pass: {
        said: (out = true) => {
          const at = this.#now()
          if (!way.open || at - way.began >= SIGN_IN_TURN_MS || (way.lost && out)) return false
          // A late answer may still come in; it doesn't bring the turn back.
          if (!way.lost) way.at = at
          return true
        },
        over: (there) => {
          if (!way.open) return
          way.open = false
          way.at = this.#now()
          if (there) return
          this.#ways.delete(way)
          if (this.#last?.owner === owner) this.#last.until = way.at
        },
      },
    }
    this.#ways.add(way)
    return way.pass
  }

  /** Its time is over while another asks: its connections go. What came last over them may still be on its way to the file. */
  #end(owner: object, now: number): void {
    for (const w of [...this.#ways]) {
      if (w.owner !== owner || !w.open || w.lost) continue
      w.open = false
      w.at = now
      w.pass.cut?.()
    }
  }

  /** Whether one that was refused comes before `owner`. `free`: since when the way has been free. */
  #othersWait(owner: object, free: number, now: number): boolean {
    let any = false
    for (const [o, asked] of this.#waits) {
      if (now - Math.max(asked, free) >= TURN_FIRST_MS) this.#waits.delete(o)
      else if (o !== owner) any = true
    }
    return any
  }

  /** The session ended, was stopped, or its container died: nothing of it writes any more, so nobody waits for it. */
  dropHold(owner: object): void {
    for (const w of this.#ways) if (w.owner === owner) this.#ways.delete(w)
    this.#waits.delete(owner)
    if (this.#last?.owner === owner) this.#last = null
  }
}
