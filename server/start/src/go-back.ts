/**
 * `session.go_back`: back to just before one of the person's messages, by Claude Code's own `/rewind`. What stops, and that files keep
 * their changes, is told beforehand (VS-25). Each step looks at the screen first: Enter goes only while the row with that message's words is chosen, and only "Restore conversation" is
 * pressed, which leaves files as they are.
 */
import type { AnyRequest, ChatEntry, Question } from "../../codec/src/index.ts"
import { ConversationReader } from "../../conversations/src/index.ts"
import { emptyBox, typeCommand } from "./claude.ts"
import { helpersAtWork, isRefusal, ok, refuse, type Core, type Ctx, type Here, type Refusal, type Reply } from "./core.ts"
import { KEY, sleep } from "./drive.ts"
import { askAll } from "./isolated.ts"
import type { Known } from "./ports.ts"
import { SAYS } from "./says.ts"
import { LOOK_EVERY, ROW_COMPARED, ROW_SHOWS } from "./values.ts"

type Person = Extract<ChatEntry, { kind: "person" }>
interface Back {
  target: Person
  /** How many of the person's messages are taken back with it, itself among them: as many rows up from the present in the agent's list. */
  rowsUp: number
  willStop: string[]
}
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim()
const RESTORE = /^Restore conversation$/

export class GoBack {
  readonly #c: Core

  constructor(c: Core) {
    this.#c = c
  }

  async #entries(k: Known | undefined): Promise<ChatEntry[] | null> {
    if (!k?.at) return null
    const reader = new ConversationReader(k.at, { keepEntries: true, wentBack: this.#c.o.wentBack })
    try {
      await reader.readOnce()
      return reader.deriver.entries()
    } catch {
      return null
    } finally {
      reader.stop()
    }
  }

  async #facts(w: Here, entryId: string, working: boolean): Promise<Back | Refusal> {
    if (w.agent === "codex") return refuse("machine_cannot", SAYS.codexCantGoBack)
    const entries = await this.#entries(w.known)
    // A file that is gone or closed reads as one without a word, and whoever asks saw a message in it.
    if (!entries?.length) return refuse("busy", SAYS.conversationUnreadable, "later")
    const people = entries.filter((e): e is Person => e.kind === "person")
    const i = people.findIndex((e) => e.id === entryId)
    if (i < 0) return refuse("invalid", SAYS.noSuchMessage, "no", { field: "entryId" })
    // The agent itself would go there. But the next line it writes then hangs on the last one of before, as if nothing had been taken back (recorded on
    // 2.1.322): neither this server nor the agent, once it reads its file again, could tell that the old messages are out. A new session has no such file.
    if (i === 0) return refuse("invalid", SAYS.firstMessage, "no", { field: "entryId" })
    const target = people[i]!
    const helpers = helpersAtWork(this.#c.o.sessions.get(w.id) ?? w.known)
    return {
      target, rowsUp: people.length - i,
      willStop: [...(working ? [SAYS.whatStops] : []), ...(helpers > 0 ? [SAYS.helpers(helpers)] : [])],
    }
  }

  async preview(req: Extract<AnyRequest, { type: "session.go_back.preview" }>): Promise<Reply> {
    const w = this.#c.where(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    const f = await this.#facts(w, req.entryId, (await this.#c.now(w)).working)
    return isRefusal(f) ? f : ok({ willStop: f.willStop, filesKeepChanges: true })
  }

  async goBack(req: Extract<AnyRequest, { type: "session.go_back" }>, ctx: Ctx): Promise<Reply> {
    const w = this.#c.where(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    const now = await this.#c.now(w)
    const f = await this.#facts(w, req.entryId, now.working)
    if (isRefusal(f)) return f
    if (w.kind !== "terminal") return this.#c.notHeld(w, "Type /rewind in its terminal and choose the message.")
    if (now.asks) return refuse("busy", SAYS.answerFirst)
    const question: Question = { kind: "go_back", says: SAYS.goBackSays(f.willStop) }
    const no = askAll(ctx, [question], () => SAYS.goBackShort)
    if (no) return no
    return this.#c.onTerminal(w.terminalId, w.id, async () => {
      const stopped = now.working ? await this.#stop(w.terminalId, w.known) : null
      return stopped ?? this.#rewind(w.id, w.terminalId, f, w.known)
    })
  }

  /** The running turn, which the person was told would stop. */
  async #stop(terminalId: string, known: Known | undefined): Promise<Refusal | null> {
    const { d, typist, t } = this.#c
    const stopped = await typist.stop(terminalId)
    const still = await d.waitFor(terminalId, t.commandMs, (r) => (r.says.kind === "box" && !r.says.working ? r.says : null))
    if (!still) return stopped.outcome === "not_done" ? refuse("busy", SAYS.stopFirst) : this.#c.notSeen("session.go_back", "not_stopped")
    // Stopped before the first word of its answer, Claude Code puts the message back into the box: it isn't somebody's draft.
    if (still.words !== undefined) {
      const last = (await this.#entries(known))?.filter((e): e is Person => e.kind === "person").at(-1)
      if (last && oneLine(last.text) === oneLine(still.words)) await emptyBox(d, terminalId)
    }
    return null
  }

  async #rewind(sessionId: string, terminalId: string, f: Back, known: Known | undefined): Promise<Reply> {
    const { d, t, typist } = this.#c
    const unseen = (why: string): Refusal => this.#c.notSeen("session.go_back", why)
    const typed = await typeCommand(d, terminalId, "/rewind")
    if (!typed.ok) return this.#c.notTyped("session.go_back", typed.why)
    if (!(await d.waitFor(terminalId, t.commandMs, (r) => (r.says.kind === "menu" && r.menu?.which === "go_back" ? true : null)))) return unseen("no_list")
    // The newest stands at the bottom, below it the present: up once for each message.
    if ((await d.keys(terminalId, Array<string>(f.rowsUp).fill(KEY.up))) !== "done") return unseen("keys")
    const want = oneLine(f.target.text).slice(0, ROW_COMPARED)
    const onRow = (rows: string[]): boolean => {
      const row = rows.filter((l) => /^\s*❯\s/.test(l)).at(-1)
      return row !== undefined && oneLine(row.replace(/^\s*❯\s+/, "")).startsWith(want)
    }
    if (!(await d.waitFor(terminalId, ROW_SHOWS, (_r, rows) => (onRow(rows) ? true : null)))) {
      await this.#leave(terminalId)
      return unseen("row_not_found")
    }
    if ((await d.keys(terminalId, [KEY.enter])) !== "done") return unseen("keys")
    const asked = await d.waitFor(terminalId, t.commandMs, (r) => {
      const s = d.tracker(terminalId)?.showing
      return s && r.menu?.which === "go_back" && r.menu.identity === s.menu.identity && s.menu.readable && s.menu.options.some((x) => RESTORE.test(x.label)) ? s : null
    })
    if (!asked) {
      await this.#leave(terminalId)
      return unseen("no_chooser")
    }
    const pressed = await typist.press(terminalId, asked.id, { kind: "pick", index: asked.menu.options.findIndex((x) => RESTORE.test(x.label)) })
    if (pressed.outcome === "not_done") {
      await this.#leave(terminalId)
      return refuse("busy", SAYS.goBackChanged)
    }
    // Back: the message's words stand in the box again (recorded). They go to the app, and the box is emptied.
    const back = await d.waitFor(terminalId, t.commandMs, (r) => (r.says.kind === "box" && r.says.words !== undefined ? true : null))
    if (!back) return unseen("words_not_back")
    await emptyBox(d, terminalId)
    await this.#note(known, f.target.id)
    return ok({ sessionId, text: f.target.text, attachments: f.target.attachments, bothRemain: false })
  }

  /** The file says nothing of it until the next prompt: whoever reads it hears it from here, at once. */
  async #note(k: Known | undefined, entryId: string): Promise<void> {
    if (!k?.at) return
    const reader = new ConversationReader(k.at, { keepEntries: false })
    try {
      await reader.readOnce()
      this.#c.o.wentBack?.set(k.at.path, entryId, reader.deriver.lines, this.#c.o.clock.now())
    } catch {
      // Unreadable now: the next prompt says it in the file.
    } finally {
      reader.stop()
    }
  }

  /** Out of the list, and out of the question behind it. */
  async #leave(terminalId: string): Promise<void> {
    for (let i = 0; i < 2; i++) {
      const sent = await this.#c.d.keyIf(terminalId, KEY.esc, (_tr, now) => now.says.kind === "menu" && now.menu?.which === "go_back")
      if (sent !== "done") return
      await sleep(LOOK_EVERY)
    }
  }
}
