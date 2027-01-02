/**
 * May a device see this file of the folder (NS-4)? The judge of files answers as it would for opening it, before a byte
 * is read. For a link the place it points at has to pass too, and the link stays unfollowed.
 */
import * as path from "node:path"
import type { ClosedWhy, Judge } from "../judge.ts"
import { HOME_CLOSED, secretName } from "../names.ts"
import { realOf, toWords, type Place } from "./disk.ts"
import { LINK } from "./objects.ts"
import { FILES } from "../values.ts"

export type { ClosedWhy }

export class Access {
  readonly #judge: Judge
  readonly root: Place
  #known = new Map<string, ClosedWhy | null>()
  /** Whether a folder is open itself. */
  #folders = new Map<string, boolean>()
  /** Last names of the closed places, in small letters: anything else in an open folder can only be closed by a secret's name. */
  readonly #names: ReadonlySet<string>

  constructor(judge: Judge, root: Place) {
    this.#judge = judge
    this.root = root
    const f = judge.facts()
    this.#names = new Set([...HOME_CLOSED, ...judge.closedPlaces(), ...(f.attachmentsDir !== undefined ? [f.attachmentsDir] : [])].map((p) => path.basename(p).toLowerCase()))
  }

  /** The judge's answer for most files without asking it for each (a look asks for a hundred thousand). */
  #plainlyOpen(rel: string): boolean {
    const cut = rel.lastIndexOf("/")
    const dir = cut < 0 ? "" : rel.slice(0, cut)
    let open = this.#folders.get(dir)
    if (open === undefined) {
      open = this.#real(this.root.at(dir)) === null
      this.#folders.set(dir, open)
    }
    if (!open) return false
    const name = toWords(rel.slice(cut + 1))
    return !this.#names.has(name.toLowerCase()) && !secretName(name)
  }

  #real(raw: string): ClosedWhy | null {
    const j = this.#judge.judgeReal(toWords(raw), "view")
    return j.open ? null : j.why
  }

  /** Why the file at `rel` (raw, below the root) is closed, or null. */
  why(rel: string): ClosedWhy | null {
    if (rel !== "" && this.#plainlyOpen(rel)) return null
    const had = this.#known.get(rel)
    if (had !== undefined) return had
    const w = this.#real(this.root.at(rel))
    this.#known.set(rel, w)
    return w
  }

  /** Why what a link at `rel` leads to is closed, or null. `said` is the link's own text, raw. */
  link(rel: string, said: string): ClosedWhy | null {
    const own = this.why(rel)
    if (own) return own
    if (said.includes("\0") || said.length > FILES.path) return "out_of_reach"
    const asked = path.resolve(path.dirname(this.root.at(rel)), said)
    const lexical = this.#real(asked)
    if (lexical) return lexical
    const real = realOf(asked)
    return real === undefined || real === asked ? null : this.#real(real)
  }

  /** For a side of a change, whichever it is. */
  side(rel: string, mode: number, text: () => string | undefined): ClosedWhy | null {
    return mode === LINK ? this.link(rel, text() ?? "\0") : this.why(rel)
  }
}
