/**
 * What the end check couldn't deal with (DESIGN §9.4, SAFETY VS-16): kept with the session's record until the person says that they have dealt with
 * it, in the app (`sealed.put_back` with its id) or in their own shell (`nebrio sealed left`). Whoever says so has it looked at once more
 * first: what can be set aside now is set aside, and what is gone is gone; only for the rest is their word asked.
 */
import fs from "node:fs"
import path from "node:path"
import type { LeftReport } from "../../../contract/ts/cli.ts"
import type { SealedFile } from "../../../contract/ts/storage.ts"
import { applyEndCheck, LEFT_ID, type EndPlan, type Left } from "./endcheck.ts"
import { setAsideEntries } from "./end.ts"
import { SET_ASIDE_SAYS, SAYS, LOOK_SAYS } from "./words.ts"
import { at, realOf, statOf } from "./raw.ts"
import { leftIn, setLeft, type LeftKept } from "./records.ts"
import { Rights } from "./rights.ts"
import type { Side } from "./side.ts"
import { visible } from "./util.ts"

export interface LeftThing {
  id: string
  sessionId: string
  /** Whole, fit to be shown. */
  path: string
  says: string
}
export type Dealt = { ok: true; already: boolean; how: "aside" | "gone" | "said" } | { ok: false; why: "none" | "runs" | "ask" | "not_kept"; says: string }

const RIGHTS = ".rights-"
/** `cli.sealed.left` (contract/ts/cli.ts). */
const LEFT_SHOWN = 500

export class Leftovers {
  readonly #s: Side
  readonly #changed: (sessionId: string) => void
  constructor(s: Side, changed: (sessionId: string) => void) {
    this.#s = s
    this.#changed = changed
  }
  /** Rights a server that was cut off had lent. */
  static tidy(stateDir: string): void {
    const dir = path.join(stateDir, "sealed")
    for (const n of fs.readdirSync(dir)) if (n.startsWith(RIGHTS)) new Rights(path.join(dir, n)).back()
  }
  static isOne(id: string): boolean {
    return LEFT_ID.test(id)
  }

  /** What still waits for a person, of one session or of all. */
  list(sessionId?: string): LeftThing[] {
    const { records } = this.#s
    return (sessionId === undefined ? records.ids() : [sessionId]).flatMap((id) => {
      const rec = records.get(id)
      return rec ? leftIn(rec).filter((l) => l.dealtAt === undefined).map((l) => ({ id: l.id, sessionId: id, path: visible(path.join(l.folder, l.rel)), says: l.says })) : []
    })
  }

  /** The same with what somebody has dealt with already, as `cli.sealed.left` has it; the newest first, and no more than that holds. */
  all(sessionId?: string): LeftReport["left"] {
    const { records } = this.#s
    return (sessionId === undefined ? records.ids() : [sessionId]).flatMap((id) => {
      const rec = records.get(id)
      return rec ? leftIn(rec).map((l) => ({ id: l.id, sessionId: id, folder: visible(l.folder), rel: visible(l.rel), says: l.says, at: l.at, ...(l.dealtAt !== undefined ? { dealtAt: l.dealtAt } : {}) })) : []
    }).sort((a, b) => b.at - a.at).slice(0, LEFT_SHOWN)
  }

  async dealtWith(id: string, said: boolean, session?: string): Promise<Dealt> {
    const { records, runs, m } = this.#s
    const sessionId = session ?? records.ids().find((x) => leftIn(records.get(x)!).some((l) => l.id === id))
    const rec = sessionId === undefined ? undefined : await records.know(sessionId)
    const l = rec && leftIn(rec).find((x) => x.id === id)
    if (!rec || !l) return { ok: false, why: "none", says: SAYS.leftThere.noSuch }
    if (l.dealtAt !== undefined) return { ok: true, already: true, how: "said" }
    if (runs.of(rec.sessionId)) return { ok: false, why: "runs", says: SAYS.stillRunning }
    const store = path.join(m.stateDir, "sealed", rec.sessionId)
    const rights = new Rights(path.join(m.stateDir, "sealed", `${RIGHTS}${rec.sessionId}`))
    let done: { how: "aside" | "gone"; plan?: EndPlan } | null
    try {
      done = await this.#now(l, rec.sessionId, store, rights)
    } finally {
      rights.back()
    }
    if (!done && !said) return { ok: false, why: "ask", says: SAYS.leftThere.question(visible(path.join(l.folder, l.rel)), l.how) }
    const entries = done?.plan ? setAsideEntries(done.plan, store, l.folder === rec.writeFolder ? "" : `${l.folder}/`) : []
    try {
      await records.update(rec.sessionId, (d) => {
        d.setAside.push(...entries)
        setLeft(d, leftIn(d).map((x) => (x.id === id ? { ...x, dealtAt: m.o.clock.now() } : x)))
        if (d.look && "findings" in d.look) d.look = without(d.look, id, done?.plan && entries[0] ? { fileId: entries[0].id, why: l.why } : undefined)
      })
    } catch {
      return { ok: false, why: "not_kept", says: SAYS.command.notKept }
    }
    this.#changed(rec.sessionId)
    return { ok: true, already: false, how: done?.how ?? "said" }
  }

  /** What can be done about it at this moment without anybody's word. Null: nothing. */
  async #now(l: LeftKept, sessionId: string, store: string, rights: Rights): Promise<{ how: "aside" | "gone"; plan?: EndPlan } | null> {
    const p = path.join(l.folder, l.rel)
    // The folder itself is another now, or the way there leads elsewhere: nothing is touched through it.
    try {
      const dir = path.dirname(p)
      if (l.rel !== "" && realOf(dir) !== dir) return null
    } catch {
      /* gone, or shut */
    }
    let st: fs.Stats | undefined
    try {
      st = rights.with([path.dirname(p)], () => fs.lstatSync(at(p), { throwIfNoEntry: false }))
    } catch {
      return null
    }
    if (!st) return l.how === "not_back" ? null : { how: "gone" }
    if (l.how === "bits") {
      if ((st.mode & 0o6000) === 0) return { how: "gone" }
      try {
        fs.chmodSync(at(p), st.mode & 0o1777)
        return { how: "gone" }
      } catch {
        return null
      }
    }
    if (l.how !== "not_moved") return null
    const plan: EndPlan = {
      format: 1, sessionId, folder: l.folder, at: this.#s.m.o.clock.now(), stripped: [], cut: false, left: [],
      findings: [{ fileId: l.id.replace("left", "sa"), rel: l.rel, why: l.why, restore: false, moved: false, restored: false, ...(l.why === "special" ? { dropped: true } : {}) }],
    }
    await applyEndCheck(plan, { snapDir: store, store, save: () => {}, rights })
    return plan.left!.length > 0 || statOf(p) !== undefined ? null : { how: "aside", plan }
  }
}

type Looked = Extract<NonNullable<SealedFile["look"]>, { findings: unknown }>
/** The look without one that is dealt with; a look that saw everything has nothing left then. */
function without(look: Looked, id: string, aside: { fileId: string; why: Left["why"] } | undefined): NonNullable<SealedFile["look"]> {
  const findings = look.findings.flatMap((f) =>
    f.fileId !== id ? [f] : aside ? [{ kind: f.kind === "link_out" ? "link_out" as const : "set_aside" as const, path: f.path, says: aside.why === "outside_link" ? LOOK_SAYS.link_out.aside : SET_ASIDE_SAYS[aside.why], fileId: aside.fileId }] : [])
  return look.kind === "found" && findings.length === 0 ? { kind: "nothing_found", at: look.at } : { ...look, findings }
}
