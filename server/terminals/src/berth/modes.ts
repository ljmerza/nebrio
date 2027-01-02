/**
 * What a program has switched on in its terminal (PROTOCOL §11.9), and the escape sequence it has begun and not finished.
 *
 * - `ScreenModes` is told by the emulator's own parser, so it knows exactly the sequences the emulator took, however they were cut or written,
 *   and is always as far as the screen is. Look at it in a write's callback, together with the screen.
 * - `Unfinished`: a screen taken in the middle of a sequence can't show its first half, and whoever gets that screen would take the second half
 *   for text. So the first half is sent again after the screen, in front of what comes next.
 */
import type { Terminal } from "@xterm/headless"
import type { TerminalScreenFrame } from "../../../codec/src/index.ts"
import { applyCsi, freshModes, type Modes } from "./sequences.ts"
import { STRING_KEPT } from "../numbers.ts"

export type WireModes = NonNullable<TerminalScreenFrame["modes"]>

export class ScreenModes {
  readonly modes: Modes = freshModes()
  readonly #term: Terminal

  constructor(term: Terminal) {
    this.#term = term
    // Every handler says false: the emulator goes on and does what the sequence says.
    for (const [prefix, final] of [["?", "h"], ["?", "l"], [">", "u"], ["<", "u"], ["=", "u"]] as const) {
      term.parser.registerCsiHandler({ prefix, final }, (params) => {
        applyCsi(this.modes, prefix, params.map((p) => (typeof p === "number" ? p : "")).join(";"), "", final)
        return false
      })
    }
    // A soft reset shows the cursor and leaves the mouse; the rest of it the emulator itself knows. A full one sets everything back.
    term.parser.registerCsiHandler({ intermediates: "!", final: "p" }, () => {
      this.modes.cursorHidden = false
      return false
    })
    term.parser.registerEscHandler({ final: "c" }, () => {
      Object.assign(this.modes, freshModes())
      return false
    })
  }

  /** As `terminal.screen` says it. */
  wire(): WireModes {
    const m = this.#term.modes
    const mouse = { none: "off", x10: "press", vt200: "press", drag: "drag", any: "all" } as const
    return {
      bracketedPaste: m.bracketedPasteMode,
      // A program that wants the mouse's place in pixels would take the app's rows and columns for them: the app is told of no mouse.
      mouse: this.modes.mousePixels ? "off" : mouse[m.mouseTrackingMode],
      mouseSgr: this.modes.mouseSgr,
      cursorKeysApp: m.applicationCursorKeysMode,
      otherScreen: this.#term.buffer.active.type === "alternate",
      cursorShown: !this.modes.cursorHidden,
    }
  }
}

export class Unfinished {
  #in: "" | "csi" | "escape" | "osc" | "string" = ""
  #text = ""

  /** The sequence begun and not finished, from its first character; "" when there is none. */
  get text(): string {
    return this.#text
  }

  feed(data: string): void {
    for (let i = 0; i < data.length; i++) {
      if (this.#in === "") {
        INTRODUCER.lastIndex = i
        const m = INTRODUCER.exec(data)
        if (!m) return
        i = m.index
      }
      this.#take(data[i]!, data.charCodeAt(i))
    }
  }

  #take(ch: string, c: number): void {
    // These count wherever they come, also inside another sequence.
    if (c === 0x1b) return this.#begin("escape", ch)
    if (c === 0x9b) return this.#begin("csi", ch)
    if (c === 0x9d) return this.#begin("osc", ch)
    if (c === 0x90 || c === 0x98 || c === 0x9e || c === 0x9f) return this.#begin("string", ch)
    if (c === 0x18 || c === 0x1a || (c >= 0x80 && c <= 0x9f)) return this.#begin("", "")
    if (this.#in === "osc" || this.#in === "string") {
      if (this.#in === "osc" && c === 0x07) this.#begin("", "")
      else if (this.#text.length < STRING_KEPT) this.#text += ch
      return
    }
    // A line end and the like in the middle has been done already.
    if (c < 0x20 || c === 0x7f) return
    if (this.#in === "escape") {
      if (c < 0x30) this.#text += ch
      else if (this.#text.length > 1) this.#begin("", "")
      else if (ch === "[") this.#begin("csi", this.#text + ch)
      else if (ch === "]") this.#begin("osc", this.#text + ch)
      else if ("PX^_".includes(ch)) this.#begin("string", this.#text + ch)
      else this.#begin("", "")
    } else if (c >= 0x40) this.#begin("", "")
    else this.#text += ch
  }

  #begin(kind: "" | "csi" | "escape" | "osc" | "string", text: string): void {
    this.#in = kind
    this.#text = text
  }
}
const INTRODUCER = /[\x1b\x90\x98\x9b\x9d-\x9f]/g
