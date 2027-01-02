/**
 * `session.side_question`: Claude Code's `/btw`, a question about the work that doesn't interrupt it. Its answer stands in a panel over the box, is
 * read from there, and the panel is closed again.
 */
import type { AnyRequest } from "../../codec/src/index.ts"
import { readSidePanel, typeCommand } from "./claude.ts"
import { ok, refuse, type Core, type Reply } from "./core.ts"
import { KEY } from "./drive.ts"
import { SAYS } from "./says.ts"
import { QUOTED_MOST } from "./values.ts"

export class SideQuestions {
  readonly #c: Core
  readonly #asking = new Set<string>()

  constructor(c: Core) {
    this.#c = c
  }

  async ask(req: Extract<AnyRequest, { type: "session.side_question" }>): Promise<Reply> {
    // One row for Claude Code: a line end would send the first half.
    const text = req.text.replace(/\s+/g, " ").trim()
    if (!text) return refuse("invalid", SAYS.sideEmpty, "no", { field: "text" })
    const w = this.#c.where(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    if (w.agent === "codex") return refuse("feature_off", SAYS.sideCodex)
    if (w.kind !== "terminal") return this.#c.notHeld(w, `Type /btw ${text.length > QUOTED_MOST ? "and your question" : text} in its terminal.`)
    if (this.#asking.has(w.id)) return refuse("busy", SAYS.sideOne)
    this.#asking.add(w.id)
    const { terminalId } = w
    if ((await this.#c.now(w)).asks) {
      this.#asking.delete(w.id)
      return refuse("busy", SAYS.answerFirst)
    }
    // Nothing else is typed until the panel is closed, since it covers the box.
    return new Promise<Reply>((answer) => {
      this.#c.background(this.#c.onTerminal(terminalId, w.id, async () => {
        const { d, t } = this.#c
        const typed = await typeCommand(d, terminalId, `/btw ${text}`)
        if (!typed.ok) return answer(this.#c.notTyped("session.side_question", typed.why))
        const up = await d.waitFor(terminalId, t.commandMs, (_r, rows) => (readSidePanel(rows, text).state === "gone" ? null : true))
        if (!up) return answer(this.#c.notSeen("session.side_question", "no_panel"))
        answer(ok({ done: true, already: false }))
        await this.#follow(w.id, terminalId, req.questionId, text)
      }).finally(() => this.#asking.delete(w.id)))
    })
  }

  async #follow(sessionId: string, terminalId: string, questionId: string, question: string): Promise<void> {
    const { d, t, o } = this.#c
    const tell = (state: "answered" | "answered_elsewhere" | "answering" | "failed", got: { text?: string; maybeCut: boolean } = { maybeCut: false }): void =>
      o.tell({ type: "side_answer", sessionId, questionId, state, ...got })
    tell("answering")
    const end = await d.waitFor(terminalId, t.sideAnswerMs, (_r, rows) => {
      const p = readSidePanel(rows, question)
      return p.state === "answering" ? null : p
    })
    if (end?.state === "gone") return tell("answered_elsewhere")
    if (end?.state === "answered") tell("answered", { text: end.text, maybeCut: end.maybeCut })
    else tell("failed")
    // Closed with Space, and only while it shows. Esc closes it too, but when the panel has just gone Esc stops the running turn; a space is then one
    // blank in the box, which the next look at the box counts as empty.
    await d.keyIf(terminalId, KEY.space, () => readSidePanel(d.rows(terminalId), question).state !== "gone")
  }
}
