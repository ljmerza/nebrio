/**
 * The codes (PROTOCOL §2.2, SAFETY CS-11 to CS-15). What it remembers it remembers in memory: the code being shown and
 * those used up, which key used the last one, who guessed wrongly while it was shown, and when a refusal was last written
 * down. No disk and no log has any of it.
 *
 * A code is found right and used up in one go, without anything in between. Two devices may bring it in the same
 * instant: one is let in, the other told `code_spent`. Only if the first can't be written down is the code good again.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import type { Refusal } from "../../codec/src/index.ts"
import { Listeners } from "./listeners.ts"
import type { WayInNotice } from "./notices.ts"
import { REFUSED, type CodeOverWhy } from "./says.ts"
import {
  CODE_GROUP, CODE_LETTERS, CODE_LIFE_MS, REFUSAL_NOTE_EVERY_MS, REFUSAL_NOTES_KEPT_MS, SOURCES_REMEMBERED_MAX, SPENT_CODE_KEPT_MS, WRONG_CODES_MAX,
} from "./values.ts"

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

/** A fresh code. Each letter takes five bits of a byte of its own, so all 32 are equally likely. */
export function newCode(): string {
  let code = ""
  randomBytes(CODE_LETTERS).forEach((byte, at) => {
    code += (at > 0 && at % CODE_GROUP === 0 ? "-" : "") + BASE32[byte & 31]
  })
  return code
}

/** What a presented code is compared as: upper case, without dashes and spaces. */
export function codeHash(code: string): Buffer {
  const norm = code.toUpperCase().replace(/[\s-]/g, "")
  return createHash("sha256").update(norm, "utf8").digest()
}

function same(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Compares against every entry, without stopping at a match, so the time doesn't say which or whether. */
function anyMatch(h: Buffer, list: Iterable<Buffer>): boolean {
  let found = false
  for (const x of list) if (same(h, x)) found = true
  return found
}

export type Attempt =
  /** The code is this device's from here on. Exactly one of the two is called next: it is in the list, or it couldn't be written down, and then the code is good again. */
  | { kind: "right"; done(deviceId: string, replaced?: string, replacedName?: string): void; takeBack(): void }
  /** The key that used this code asks again: its yes didn't arrive. `replaced` as it was told then. */
  | { kind: "again"; replaced?: string }
  | { kind: "refused"; refusal: Refusal }

interface Display {
  /** Which showing this is, so a display can close its own code and no later one. */
  id: number
  codeSha256: Buffer
  expiresAt: number
  /** `live` until a device brings the code; `taken` while that one is written down; then `used`. `over`: it ran out, was stopped or taken over, which its display is told once. */
  state: "live" | "over" | "taken" | "used"
  /** Why it is over, if that happened while it was taken. Told only when the device couldn't be written down. */
  overSince?: CodeOverWhy
}

/** What the owner's display follows, each of its own showing: the code is over before any device used it, or a device is paired. */
export type DisplayEvent =
  | { kind: "over"; id: number; because: CodeOverWhy }
  | { kind: "paired"; id: number; deviceId: string; replaced?: string; /** The replaced one is on no list any more: what the owner knew it by. */ replacedName?: string }

export class Pairing {
  readonly #now: () => number
  readonly #tell: (n: WayInNotice) => void
  #display: Display | null = null
  #shown = 0
  readonly #spent = new Map<string, { hash: Buffer; at: number }>()
  /** Wrong codes of each source since the live code was shown; empty while none is. */
  readonly #wrong = new Map<string, number>()
  readonly #noted = new Map<string, { at: number; suppressed: number }>()
  /** The code used last, by which key, and until when that one may ask again: as long as the code would have been good. */
  #lastUse: { codeSha256: Buffer; keySha256: string; until: number; replaced?: string } | null = null
  readonly #displays = new Listeners<DisplayEvent>()

  constructor({ now, tell }: { now: () => number; tell: (n: WayInNotice) => void }) {
    this.#now = now
    this.#tell = tell
  }

  /** Told what the owner's display must hear. */
  onDisplay(fn: (e: DisplayEvent) => void): () => void {
    return this.#displays.add(fn)
  }

  /** The code on display is over, for this reason, if no device used it: said once. */
  #over(d: Display, because: CodeOverWhy): void {
    if (d.state === "taken") d.overSince ??= because
    if (d.state !== "live") return
    d.state = "over"
    this.#displays.tell({ kind: "over", id: d.id, because })
  }

  #spend(hash: Buffer, at: number): void {
    this.#spent.set(hash.toString("hex"), { hash, at })
  }

  #prune(now: number): void {
    for (const [k, v] of this.#spent) if (now - v.at >= SPENT_CODE_KEPT_MS) this.#spent.delete(k)
    if (this.#display?.state !== "taken" && !this.live()) this.#wrong.clear()
    for (const [k, v] of this.#noted) if (now - v.at > REFUSAL_NOTES_KEPT_MS) this.#noted.delete(k)
    if (this.#lastUse && now >= this.#lastUse.until) this.#lastUse = null
    const d = this.#display
    if (d?.state !== "live" || now < d.expiresAt) return
    this.#spend(d.codeSha256, d.expiresAt)
    this.#over(d, "ran_out")
  }

  /**
   * Puts a new code on display, replacing any before (whose code is then spent). Returns the code: the only time it
   * exists outside the display, and nothing keeps it.
   */
  show(): { code: string; expiresAt: number } {
    const now = this.#now()
    this.#prune(now)
    if (this.#display) {
      this.#spend(this.#display.codeSha256, now)
      this.#over(this.#display, "another_display")
    }
    const code = newCode()
    const expiresAt = now + CODE_LIFE_MS
    this.#display = { id: ++this.#shown, codeSha256: codeHash(code), expiresAt, state: "live" }
    this.#wrong.clear()
    return { code, expiresAt }
  }

  /**
   * The code on display dies at once: its display closed (`display_closed`, nobody left to tell), or the owner stopped
   * pairing or turned the way in off (`stopped`, told to the display if its code wasn't used). With `only`, nothing
   * happens unless that showing is still the one on display.
   */
  close(why: "display_closed" | "stopped" = "stopped", only?: number): void {
    if (!this.#display || (only !== undefined && this.#display.id !== only)) return
    this.#spend(this.#display.codeSha256, this.#now())
    if (why === "stopped") this.#over(this.#display, "stopped")
    this.#display = null
    this.#wrong.clear()
  }

  /** Whether a code is on display and can still be used (`HelloAnswer.pairing`, the pairing page). */
  live(): boolean {
    const d = this.#display
    return d?.state === "live" && this.#now() < d.expiresAt
  }

  /** Which showing is on display now (`close`'s `only`), if any. */
  current(): number | null {
    return this.#display?.id ?? null
  }

  /** How many sources are blocked now by wrong codes (shown to the owner on the server's page). */
  blockedSources(): number {
    return this.live() ? [...this.#wrong.values()].filter((n) => n >= WRONG_CODES_MAX).length : 0
  }

  #note(source: string, cause: string): void {
    const now = this.#now()
    const n = this.#noted.get(source)
    if (n && now - n.at < REFUSAL_NOTE_EVERY_MS) {
      n.suppressed++
      return
    }
    this.#remember(this.#noted, source, { at: now, suppressed: 0 }, (x) => x.suppressed)
    this.#tell({ kind: "pairing_refused", source, cause, notNotedBefore: n?.suppressed ?? 0 })
  }

  /**
   * Says what a code is worth that this key brought from a source. A key that has used it already is answered first. Then come, in this order (PROTOCOL
   * §2.2): has the source guessed too often, is a code shown at all, is this one used up, is it wrong. A right one is used up on the spot. Just before
   * that `canUse` may object that no device can be added now, because the list can't be read; its objection is the answer and the code lives.
   */
  attempt(source: string, presented: string, keySha256: string, canUse: () => Refusal | null = () => null): Attempt {
    const now = this.#now()
    this.#prune(now)
    const refused = (refusal: Refusal): Attempt => {
      this.#note(source, refusal.cause)
      return { kind: "refused", refusal }
    }
    const h = codeHash(presented)
    const last = this.#lastUse
    if (last?.keySha256 === keySha256 && same(h, last.codeSha256)) return { kind: "again", ...(last.replaced === undefined ? {} : { replaced: last.replaced }) }
    const d = this.#display
    const wrong = this.#wrong.get(source) ?? 0
    if (d && wrong >= WRONG_CODES_MAX) {
      this.#remember(this.#wrong, source, wrong, (n) => n)
      return refused(REFUSED.tooManyCodes(d.expiresAt - now))
    }
    if (!d) return refused(REFUSED.noCode())
    if (anyMatch(h, [...this.#spent.values()].map((v) => v.hash))) return refused(REFUSED.codeSpent())
    const live = this.live()
    if (!live || !same(h, d.codeSha256)) {
      if (live) this.#remember(this.#wrong, source, wrong + 1, (n) => n)
      return refused(REFUSED.codeWrong())
    }
    const blocked = canUse()
    if (blocked) return { kind: "refused", refusal: blocked }
    d.state = "taken"
    this.#spend(d.codeSha256, now)
    return {
      kind: "right",
      done: (deviceId, replaced, replacedName) => {
        const and = replaced === undefined ? {} : { replaced }
        d.state = "used"
        this.#wrong.clear()
        this.#lastUse = { codeSha256: d.codeSha256, keySha256, until: d.expiresAt, ...and }
        this.#displays.tell({ kind: "paired", id: d.id, deviceId, ...and, ...(replacedName === undefined ? {} : { replacedName }) })
      },
      takeBack: () => {
        d.state = "live"
        if (d.overSince || this.#display !== d) return this.#over(d, d.overSince ?? "stopped")
        this.#spent.delete(d.codeSha256.toString("hex"))
        this.#prune(this.#now())
      },
    }
  }

  /**
   * Keeps something for a source, as the one heard last. Over the limit the one goes about which there is least to forget, the longest silent of
   * those: so whoever is kept out can't be let in again by a crowd of others that each try once.
   */
  #remember<T>(where: Map<string, T>, source: string, what: T, weighs: (what: T) => number): void {
    where.delete(source)
    where.set(source, what)
    if (where.size <= SOURCES_REMEMBERED_MAX) return
    let least: [string, number] | undefined
    for (const [other, its] of where) if (other !== source && (least === undefined || weighs(its) < least[1])) least = [other, weighs(its)]
    where.delete(least![0])
  }

  /** Drops whatever has lapsed (called by a timer; every use prunes too). */
  sweep(): void {
    this.#prune(this.#now())
  }
}
