/** A stand-in for the given typist, for tests about order and refusals rather than screens (those use the real one). */
import type { MenuPress } from "../../../codec/src/index.ts"
import type { Outcome, TypeRequest, Typist } from "../../../terminals/src/index.ts"

export class FakeTypist implements Typist {
  readonly said: { terminalId: string; text: string; replace?: string }[] = []
  readonly pressed: { terminalId: string; showingId: string; press: MenuPress }[] = []
  readonly stopped: string[] = []
  /** Words someone left in the box, per terminal. */
  words = new Map<string, string>()
  /** The next outcomes to give, in order (else done). */
  next: Outcome[] = []
  stillShows: (terminalId: string) => boolean = () => true
  /** Called while "typing", before the keys go (to change the world in between). */
  during: (() => void | Promise<void>) | undefined

  async type(terminalId: string, req: TypeRequest): Promise<Outcome> {
    return this.say(terminalId, req)
  }
  async send(): Promise<Outcome> {
    return { outcome: "done" }
  }
  async say(terminalId: string, req: TypeRequest): Promise<Outcome> {
    await this.during?.()
    const n = this.next.shift()
    if (n) return n
    if (!this.stillShows(terminalId)) return { outcome: "not_done", why: "busy" }
    const there = this.words.get(terminalId)
    if (there !== undefined) {
      const { wordsDigest } = await import("../../../terminals/src/index.ts")
      if (req.replace !== wordsDigest(there)) return { outcome: "not_done", why: "terminal_has_words", terminalWords: { text: there, digest: wordsDigest(there) } }
      this.words.delete(terminalId)
    }
    await req.step?.("keys")
    await req.step?.("enter")
    this.said.push({ terminalId, text: req.text, ...(req.replace ? { replace: req.replace } : {}) })
    return { outcome: "done" }
  }
  async mode(): Promise<Outcome> {
    return { outcome: "done" }
  }
  async stop(terminalId: string): Promise<Outcome> {
    const n = this.next.shift()
    if (n) return n
    this.stopped.push(terminalId)
    return { outcome: "done" }
  }
  async point(): Promise<Outcome> {
    return { outcome: "done" }
  }
  async press(terminalId: string, showingId: string, press: MenuPress): Promise<Outcome> {
    await this.during?.()
    const n = this.next.shift()
    if (n) return n
    this.pressed.push({ terminalId, showingId, press })
    return { outcome: "done" }
  }
}
