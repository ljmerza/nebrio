/** Takes a terminal's input apart into keys, as a program in raw mode has to. */
export type Key =
  | { key: "text"; text: string }
  /** Between the marks of bracketed paste. */
  | { key: "paste"; text: string }
  | { key: "backspace" | "ctrl-b" | "ctrl-c" | "ctrl-end" | "ctrl-o" | "ctrl-s" | "ctrl-u" | "ctrl-x" | "ctrl-z" | "down" | "enter" | "escape" | "focus-in" | "focus-out" | "left" | "page-down" | "page-up" | "right" | "shift-tab" | "tab" | "up" | "wheel-down" | "wheel-up" }
  /** An answer to a question the program asked its terminal. */
  | { key: "answer"; text: string }

const CSI: Record<string, Key["key"]> = { A: "up", B: "down", C: "right", D: "left", Z: "shift-tab", I: "focus-in", O: "focus-out", "5~": "page-up", "6~": "page-down", "1;5F": "ctrl-end", "122;5u": "ctrl-z" }
const CONTROL: Record<string, Key["key"]> = { "\r": "enter", "\t": "tab", "\u007f": "backspace", "\u0003": "ctrl-c", "\u0015": "ctrl-u", "\u001a": "ctrl-z", "\u0002": "ctrl-b", "\u000f": "ctrl-o", "\u0018": "ctrl-x", "\u0013": "ctrl-s" }
/** An Esc with nothing behind it for so long is the key itself, not the start of a longer one. */
const ESCAPE_ALONE_MS = 25

export class Keys {
  #held = ""
  #paste: string | undefined
  #timer: NodeJS.Timeout | undefined
  readonly #give: (k: Key) => void
  constructor(give: (k: Key) => void) {
    this.#give = give
  }

  take(data: string): void {
    clearTimeout(this.#timer)
    let s = this.#held + data
    this.#held = ""
    while (s) {
      if (this.#paste !== undefined) {
        const end = s.indexOf("\u001b[201~")
        if (end < 0) {
          // The end mark itself can be cut between two writes.
          const keep = s.lastIndexOf("\u001b")
          const cut = keep >= 0 && "\u001b[201~".startsWith(s.slice(keep)) ? keep : s.length
          this.#paste += s.slice(0, cut)
          this.#held = s.slice(cut)
          return
        }
        let text = this.#paste + s.slice(0, end)
        s = s.slice(end + 6)
        this.#paste = undefined
        // Enter in the same write as the paste is taken as part of it.
        if (s.startsWith("\r")) {
          text += "\n"
          s = s.slice(1)
        }
        this.#give({ key: "paste", text: text.replaceAll(/\r\n?/g, "\n") })
        continue
      }
      if (s[0] === "\u001b") {
        if (s.startsWith("\u001b[200~")) {
          this.#paste = ""
          s = s.slice(6)
          continue
        }
        const wheel = /^\u001b\[<(\d+);\d+;\d+[Mm]/.exec(s)
        if (wheel) {
          s = s.slice(wheel[0].length)
          const button = Number(wheel[1])
          if (button >= 64 && button <= 95) this.#give({ key: button % 2 ? "wheel-down" : "wheel-up" } as Key)
          continue
        }
        const told = /^\u001b\[[?>]?[\d;]*[cnR]|^\u001b\[\?[\d;]*\$y|^\u001bP[^\u001b]*\u001b\\|^\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/.exec(s)
        if (told) {
          s = s.slice(told[0].length)
          this.#give({ key: "answer", text: told[0] })
          continue
        }
        const csi = /^\u001b(?:\[([\d;]*[A-Za-z~])|O([ABCD]))/.exec(s)
        if (csi) {
          s = s.slice(csi[0].length)
          const key = CSI[csi[1] ?? csi[2]]
          if (key) this.#give({ key } as Key)
          continue
        }
        if (/^\u001b(?:\[[<?>\d;$]*|O|P[^\u001b]*|\][^\u0007]*)?$/.test(s)) {
          this.#held = s
          this.#timer = setTimeout(() => {
            this.#held = ""
            this.#give({ key: "escape" })
            if (s.length > 1) this.#give({ key: "text", text: s.slice(1) })
          }, ESCAPE_ALONE_MS)
          return
        }
        s = s.slice(1)
        this.#give({ key: "escape" })
        continue
      }
      const control = CONTROL[s[0]]
      if (control) {
        s = s.slice(1)
        this.#give({ key: control } as Key)
        continue
      }
      const text = /^[^\u0000-\u001f\u007f]+/u.exec(s)?.[0]
      if (text) this.#give({ key: "text", text })
      else if (s[0] === "\n") this.#give({ key: "text", text: "\n" })
      s = s.slice(text?.length ?? 1)
    }
  }
}
