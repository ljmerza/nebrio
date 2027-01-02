/**
 * Claude Code's question whether to trust a folder (recorded), as this server's own hidden terminals meet it: the look-ups and the
 * sign-in. It is answered only from the terminals' own reading of the menu (`tracker.showing.menu`, `which: "trust"`), only when the question
 * names this terminal's own folder and nothing else. Anything else gets nothing but what closes it: one Esc, which on this question means no and
 * ends Claude Code.
 *
 * A key that arrives as the question appears can be lost (§5.2, §10.4), and nobody has measured for how long. So nothing is waited for: the first
 * key is an arrow, which chooses nothing. Moves the mark, the question takes keys; stays the mark where it was, the arrow was lost and another
 * goes. The older question has its mark on the yes to begin with, so there it goes away from it and back. Enter follows only an arrow that was
 * seen to work, with the mark on the one choice that says yes (the typist's `point` and `press`, which look before each key).
 *
 * How long the question stays after its yes isn't recorded either. It is the same question until the screen has shown something else
 * (`afterYes`); still there after `answeredMs`, it wasn't taken: one Esc, never a second yes.
 */
import os from "node:os"
import fs from "node:fs/promises"
import type { TerminalsServer, Typist } from "../../../terminals/src/index.ts"
import { sleep } from "../util.ts"

/** Words that show a trust question is (or may be) on the screen, read or not. */
export const TRUST_WORDS = /Accessing workspace:|Do you trust the files in this folder|Is this a project you (created|trust)|trust this (folder|repository)/i

export const TRUST_TIMINGS = {
  /**
   * How long a question with trust's words may take to be read as the trust menu before it is closed unread. The reader has a screen that never
   * rests after 0.4 s (`READ_AT_LATEST_MS`); a drawing in pieces on a busy computer gets some seven times that.
   */
  readMs: 3_000,
  /** Tries of one step before it is given up. An arrow is looked after for 2 s (`KEY_SHOWS_MS`), so the third goes 4 s after the question could first be read: by then it isn't just appearing. */
  arrows: 3,
  /**
   * The question still there this long after its yes wasn't answered by it. Too short closes a start that was only slow, and the look-up is for
   * nothing; too long keeps somebody waiting who is about to hear a no. Half of what a program may take that only answers (`ANSWER_WAIT`).
   */
  answeredMs: 5_000,
}

/** How often the screen is looked at meanwhile. */
const LOOK_EVERY = 100

export type TrustAnswer = "refused" | "yes"

/** The ways a folder may be written in the question: as given, its real path, and under `~` for the agent's home. */
export async function folderNames(folder: string, home?: string): Promise<string[]> {
  const names = new Set([folder])
  try {
    names.add(await fs.realpath(folder))
  } catch {
    /* not there */
  }
  const h = home ?? os.homedir()
  for (const n of [...names]) if (h && h !== "/" && n.startsWith(h + "/")) names.add("~" + n.slice(h.length))
  return [...names]
}

/** A path-like word: one that starts with `/` or `~/`. */
const PATH_WORD = /(^|\s)(\/|~\/)/

/**
 * Whether the question names one of `names` and no other folder. A name counts only as a whole word (`/a/b` isn't named by `/a/b/c` or `/a/bc`);
 * what is left once each is taken out must name no path at all.
 */
export function namesOnly(question: string, names: string[]): boolean {
  // The longest first: a real path that goes on from another name is taken whole.
  const ours = names.filter((n) => n !== "").sort((a, b) => b.length - a.length).map((n) => RegExp.escape(n))
  if (ours.length === 0) return false
  const left = question.replace(new RegExp(`(?<!\\S)(?:${ours.join("|")})(?!\\S)`, "g"), "")
  return left !== question && !PATH_WORD.test(left)
}

export interface TrustOptions {
  terminals: TerminalsServer
  typist: Typist
  terminalId: string
  /** The ways the terminal's own folder may be written (`folderNames`). */
  folders: string[]
  timings?: Partial<typeof TRUST_TIMINGS>
}

/**
 * Answers the trust question on this terminal: "yes" once Yes was picked as described above and the screen has shown something
 * else; otherwise one Esc has been pressed (when the terminal is still there) and the answer is "refused".
 */
export async function answerTrust(o: TrustOptions): Promise<TrustAnswer> {
  const t = { ...TRUST_TIMINGS, ...(o.timings ?? {}) }
  const close = (): TrustAnswer => {
    try {
      const tr = o.terminals.tracker(o.terminalId)
      if (tr && !tr.ended && !tr.client.closed) tr.client.input("\x1b")
    } catch {
      /* gone */
    }
    return "refused"
  }
  const until = Date.now() + t.readMs
  for (;;) {
    const tr = o.terminals.tracker(o.terminalId)
    if (!tr || tr.ended || tr.client.closed) return "refused"
    const showing = tr.showing
    if (showing && showing.menu.which === "trust" && showing.menu.readable) {
      const m = showing.menu
      if (!namesOnly(m.question, o.folders)) return close()
      const yes = m.options.flatMap((op, i) => (/^Yes\b/i.test(op.label) ? [i] : []))
      if (yes.length !== 1 || m.options.length < 2) return close()
      if (!(await chooseYes(o, showing.id, yes[0]!, m.cursor === yes[0], t.arrows))) return close()
      // Enter went (whether the typist saw the screen change or not). The question may stay a while.
      return afterYes(o, showing.id, t.answeredMs, close)
    }
    if (Date.now() >= until) return close()
    await sleep(LOOK_EVERY)
  }
}

/** Away from the yes where the mark began there, then to it, then Enter. A step that did nothing is done again: its arrow was lost, or the screen was still being drawn. */
async function chooseYes(o: TrustOptions, showingId: string, yes: number, beganThere: boolean, arrows: number): Promise<boolean> {
  const other = yes === 0 ? 1 : 0
  const steps = [...(beganThere ? [() => o.typist.point(o.terminalId, showingId, other)] : []), () => o.typist.point(o.terminalId, showingId, yes), () => o.typist.press(o.terminalId, showingId, { kind: "pick", index: yes })]
  for (const step of steps) {
    for (let i = 1; ; i++) {
      const did = await step()
      // `not_known` can only be the Enter: it went, and what came of it is `afterYes`'s to see.
      if (did.outcome !== "not_done") break
      if (i >= arrows || o.terminals.tracker(o.terminalId)?.showing?.id !== showingId) return false
    }
  }
  return true
}

/**
 * After the Enter on Yes. "yes" once the screen has shown something else: the showing is another and trust's words are gone; a trust question
 * after that is a second one, for the caller to close. One under a new showing before that is a second one too, closed here. A terminal that ends
 * meanwhile: "refused", nothing pressed.
 */
async function afterYes(o: TrustOptions, answered: string, answeredMs: number, close: () => TrustAnswer): Promise<TrustAnswer> {
  const until = Date.now() + answeredMs
  for (;;) {
    const tr = o.terminals.tracker(o.terminalId)
    if (!tr || tr.ended || tr.client.closed) return "refused"
    const showing = tr.showing
    if (showing && showing.id !== answered && showing.menu.which === "trust") return close()
    if (showing?.id !== answered && !TRUST_WORDS.test(screenText(o))) return "yes"
    if (Date.now() >= until) return close()
    await sleep(LOOK_EVERY)
  }
}

/** The terminal's screen as text, now. */
function screenText(o: TrustOptions): string {
  try {
    const g = o.terminals.tracker(o.terminalId)?.grid()
    return g ? g.cells.map((row) => row.map((c) => (c.w === 0 ? "" : c.ch || " ")).join("")).join("\n") : ""
  } catch {
    return ""
  }
}
