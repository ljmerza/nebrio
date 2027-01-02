/**
 * Escape sequences the berth and its viewers must handle themselves (recorded).
 *
 * - `ModeTracker` notes, from the output as it passes, the modes a serialised screen leaves out (the mouse's encoding, a
 *   hidden cursor, theme reports, the kitty keyboard, an open synchronised block). The server keeps one for the screen it
 *   reads (`tracker.ts`), and `nebrio attach` one while it draws a cropped screen (`attach.ts`). The berth hands a late
 *   viewer what its own switches say, by `extraModes`.
 * - `resetSequence` puts a person's terminal back when a viewer leaves.
 * - `filterViewerInput` takes out of a viewer's keys what must never reach the program from it: the program's questions'
 *   answers and focus reports from anyone but the one answering terminal, and Ctrl+Z in either form.
 * - `allowedAnswer` decides which of the emulator's own answers may go to the program: only the fixed, content-free
 *   shapes. Anything that could echo text (a title, a colour, a status string) is dropped, so nothing a screen shows can
 *   make anyone type.
 */

const ESC = "\x1b"

export interface Modes {
  mouseSgr: boolean
  cursorHidden: boolean
  themeReports: boolean
  /** Kitty keyboard flags pushed, newest last. */
  kitty: number[]
  sync: boolean
  alt: boolean
  bracketedPaste: boolean
  focus: boolean
  mouse: boolean
  /** The mouse's place in pixels instead of rows and columns (1016). It and `mouseSgr` take each other's place. */
  mousePixels: boolean
}

export function freshModes(): Modes {
  return { mouseSgr: false, cursorHidden: false, themeReports: false, kitty: [], sync: false, alt: false, bracketedPaste: false, focus: false, mouse: false, mousePixels: false }
}

// CSI with an optional private marker, numeric parameters, an optional intermediate and a final byte.
const CSI_RE = /\x1b\[([?>=<]?)([0-9;:]*)([ $]?)([@-~])/g

export class ModeTracker {
  readonly modes: Modes = freshModes()
  #tail = ""

  feed(data: string): void {
    let s = this.#tail + data
    this.#tail = ""
    // Keep an unfinished escape at the end for the next chunk (at most a short one: anything longer isn't ours).
    const lastEsc = s.lastIndexOf(ESC)
    if (lastEsc >= 0 && s.length - lastEsc < 32) {
      const rest = s.slice(lastEsc)
      if (!/^\x1b\[[?>=<]?[0-9;:]*[ $]?[@-~]/.test(rest) && !/^\x1b[^[]/.test(rest)) {
        this.#tail = rest
        s = s.slice(0, lastEsc)
      }
    }
    CSI_RE.lastIndex = 0
    for (let m = CSI_RE.exec(s); m; m = CSI_RE.exec(s)) applyCsi(this.modes, m[1]!, m[2]!, m[3]!, m[4]!)
  }

  /** A full reset (RIS) seen. */
  reset(): void {
    Object.assign(this.modes, freshModes())
  }
}

/** What one CSI sequence does to the modes. */
export function applyCsi(m: Modes, marker: string, params: string, inter: string, final: string): void {
  if (marker === "?" && inter === "" && (final === "h" || final === "l")) {
    const on = final === "h"
    for (const p of params.split(";")) {
      switch (p) {
        case "1006": m.mouseSgr = on; m.mousePixels = false; break
        case "1016": m.mousePixels = on; m.mouseSgr = false; break
        case "25": m.cursorHidden = !on; break
        case "2031": m.themeReports = on; break
        case "2026": m.sync = on; break
        case "1049": case "1047": case "47": m.alt = on; break
        case "2004": m.bracketedPaste = on; break
        case "1004": m.focus = on; break
        case "1000": case "1002": case "1003": case "9": m.mouse = on; break
      }
    }
  } else if (final === "u" && inter === "") {
    if (marker === ">") {
      m.kitty.push(Number(params.split(";")[0] || "0") | 0)
      if (m.kitty.length > 16) m.kitty.shift()
    } else if (marker === "<") {
      const n = Math.max(1, Number(params || "1") | 0)
      m.kitty.splice(Math.max(0, m.kitty.length - n))
    } else if (marker === "=") {
      const flags = Number(params.split(";")[0] || "0") | 0
      if (m.kitty.length === 0) m.kitty.push(flags)
      else m.kitty[m.kitty.length - 1] = flags
    }
  }
}

/** What a late viewer needs beyond the serialised screen (recorded): the modes by their number, then the keyboard's. */
export function extraModes(m: Modes): string {
  const on: [boolean, string][] = [
    [m.cursorHidden, "?25l"], [m.mouseSgr, "?1006h"], [m.mousePixels, "?1016h"], [m.sync, "?2026h"], [m.themeReports, "?2031h"],
  ]
  return on.map(([is, mode]) => (is ? `${ESC}[${mode}` : "")).join("") + m.kitty.map((k) => `${ESC}[>${k}u`).join("")
}

/**
 * What an agent may leave switched on in a person's terminal, by its number: 1 the cursor keys' other codes; 9 and 1000 to 1003 which moves of the mouse are told, 1005, 1006, 1015
 * and 1016 in what form; 1004 whether the window has the focus; 2004 pastes in brackets; 2026 drawing held back; 2031 a change of the theme.
 */
const SWITCHED_OFF = [1, 9, 1000, 1002, 1003, 1004, 1005, 1006, 1015, 1016, 2004, 2026, 2031] as const

/** Puts a person's terminal back when a viewer leaves (recorded): the modes off by their number, then the keyboard, the cursor, the style and the screen. */
export function resetSequence(alt: boolean): string {
  return (
    SWITCHED_OFF.map((n) => `${ESC}[?${n}l`).join("") +
    `${ESC}[<u${ESC}[<u${ESC}[<u${ESC}[>4;0m` +
    `${ESC}[?25h${ESC}[0m` +
    (alt ? `${ESC}[?1049l` : "")
  )
}

/** Clears a real terminal before a screen is drawn on it: to the first cell, then what is seen, then what has scrolled away. The papers record no clearing; these are the terminals' own codes for it. */
export const CLEAR_REAL = `${ESC}[H${ESC}[2J${ESC}[3J`

// What a real terminal answers, each beside the question it follows. Then the focus reports, which nobody asked for.
const ANSWER_RES = [
  /\x1b\[[?>]?[0-9;]*c/g, // `[c`, `[>c`: which kind it is, and which version
  /\x1b\[[0-9]+n/g, // `[5n`: that it is well
  /\x1b\[\??[0-9]+;[0-9]+R/g, // `[6n`, `[?6n`: row and column
  /\x1b\[\?[0-9;]*\$y/g, // `[?…$p`: whether it has that mode
  /\x1bP[^\x1b]*\x1b\\/g, // `P$qm`, `[>0q`: the style in use; its name
  /\x1b\][0-9]+;rgb:[0-9a-fA-F/]*(?:\x07|\x1b\\)/g, // `]10;?`, `]11;?`: its colours
]
const FOCUS_RE = /\x1b\[[IO]/g
// Ctrl with a letter in the kitty form: the locks (64, 128) may be added to the modifiers, and it may say press (1) or repeat (2).
const CTRL_U = "(?:5|69|133|197)(?::[12])?u"
const SUSPEND_RE = new RegExp(`\\x1a|\\x1b\\[122(?::\\d*)*;${CTRL_U}|\\x1b\\[27;5;122~`, "g")

/** Takes out of a viewer's input what must not reach the program from it. */
export function filterViewerInput(data: string, answerer: boolean): string {
  let s = data.replace(SUSPEND_RE, "")
  if (!answerer) {
    for (const re of ANSWER_RES) s = s.replace(re, "")
    s = s.replace(FOCUS_RE, "")
  }
  return s
}

const ALLOWED_ANSWER = [
  /^\x1b\[\?[0-9;]*c$/, // which kind it is
  /^\x1b\[>[0-9;]*c$/, // which version
  /^\x1b\[0n$/, // status: fine
  /^\x1b\[\??[0-9]{1,4};[0-9]{1,4}R$/, // cursor position
  /^\x1b\[\?[0-9]{1,5};[0-4]\$y$/, // mode report
  /^\x1bP[01]\$r[0-9;:]*m\x1b\\$/, // the current style only
]

/** Splits an emulator answer into sequences and keeps only the allowed ones. */
export function allowedAnswer(data: string): string {
  const parts = data.match(/\x1b(?:\[[^@-~]*[@-~]|P[^\x1b]*\x1b\\|\][^\x07\x1b]*(?:\x07|\x1b\\)|.)/gs) ?? []
  return parts.filter((p) => ALLOWED_ANSWER.some((re) => re.test(p))).join("")
}

/** The key that leaves a view on the computer (`attach.ts` says why this one): F9, with or without what the locks add to it. */
export const LEAVE_KEY = "F9"
export const LEAVE_RE = /\x1b\[20(?:;(?:1|65|129|193)(?::[12])?)?~/
/** Ctrl+Z in either form. */
export const SUSPEND_KEY_RE = new RegExp(SUSPEND_RE.source)

/** Whether input holds something a person typed: not only the terminal's answers, focus reports and the mouse, which come by themselves. */
export function isTyping(data: string): boolean {
  let s = data
  for (const re of ANSWER_RES) s = s.replace(re, "")
  return s.replace(FOCUS_RE, "").replace(/\x1b\[<[0-9;]*[Mm]/g, "").length > 0
}

/**
 * Whether input may move the mark of a menu, the one that shows or, typed ahead, the next. Enter or Esc by itself moves none, nor do a
 * terminal's answers and focus reports. Everything else may, the mouse too.
 */
export function mayMoveMark(data: string): boolean {
  let s = data
  for (const re of ANSWER_RES) s = s.replace(re, "")
  return !/^(?:\r*|\x1b)$/.test(s.replace(FOCUS_RE, ""))
}

/**
 * What a program has changed on a real terminal and not put back: fed everything written to it, it says what puts it back exactly,
 * and nothing where the program did so itself.
 */
export class Undo {
  #tail = ""
  /** Modes that aren't as a terminal has them at first. */
  #modes = new Set<string>()
  /** Kitty keyboard flags pushed, on the normal and the alternate screen (each has its own pile). */
  #kitty = [0, 0]
  #alt = ""
  #modKeys = false
  #keypad = false
  #cursor = false
  #region = false
  #styled = false

  get alt(): boolean {
    return this.#alt !== ""
  }

  /** `data`: one character per byte, or plain text. */
  feed(data: string): void {
    let s = this.#tail + data
    this.#tail = ""
    const last = s.lastIndexOf(ESC)
    if (last >= 0 && s.length - last < 64 && /^\x1b(?:\[[?>=<]?[0-9;:]*[ $!"']?)?$/.test(s.slice(last))) {
      this.#tail = s.slice(last)
      s = s.slice(0, last)
    }
    for (const m of s.matchAll(/\x1b(?:\[([?>=<]?)([0-9;:]*)([ $!"']?)([@-~])|([=>c]))/g)) {
      if (m[5] === "c") this.#fresh()
      else if (m[5]) this.#keypad = m[5] === "="
      else this.#csi(m[1]!, m[2]!, m[3]!, m[4]!)
    }
  }

  #fresh(): void {
    this.#modes.clear()
    this.#kitty = [0, 0]
    this.#alt = ""
    this.#modKeys = this.#keypad = this.#cursor = this.#region = this.#styled = false
  }

  #csi(marker: string, params: string, inter: string, final: string): void {
    if (marker === "?" && !inter && (final === "h" || final === "l")) {
      const on = final === "h"
      for (const p of params.split(";")) {
        if (p === "1049" || p === "1047" || p === "47") this.#alt = on ? p : ""
        else if (KNOWN_MODES.has(p)) {
          if (on === (p === "7" || p === "25")) this.#modes.delete(p)
          else this.#modes.add(p)
        }
      }
    } else if (final === "u" && !inter && (marker === ">" || marker === "<")) {
      const i = this.alt ? 1 : 0
      this.#kitty[i] = marker === ">" ? this.#kitty[i]! + 1 : Math.max(0, this.#kitty[i]! - Math.max(1, Number(params || "1") | 0))
    } else if (marker === ">" && final === "m" && !inter) this.#modKeys = /^4;[1-9]/.test(params)
    else if (marker === "" && inter === " " && final === "q") this.#cursor = params !== "" && params !== "0"
    else if (marker === "" && !inter && final === "r") this.#region = params !== ""
    else if (marker === "" && !inter && final === "m") this.#styled = !/(?:^|;)0?$/.test(params)
  }

  /** What puts it all back; with `keepAlt`, all but the alternate screen. Feed it too, if it is written. */
  text(keepAlt = false): string {
    let s = ""
    const pop = (i: number): string => (this.#kitty[i]! > 0 ? `${ESC}[<${this.#kitty[i]}u` : "")
    if (this.#modKeys) s += `${ESC}[>4;0m`
    for (const p of [...this.#modes].sort((a, b) => Number(a) - Number(b))) s += `${ESC}[?${p}${p === "7" || p === "25" ? "h" : "l"}`
    if (this.#keypad) s += `${ESC}>`
    if (this.#cursor) s += `${ESC}[0 q`
    if (this.#styled) s += `${ESC}[0m`
    if (this.#region) s += `${ESC}7${ESC}[r${ESC}8`
    if (this.alt) {
      s += pop(1)
      if (!keepAlt) s += `${ESC}[?${this.#alt}l${pop(0)}`
    } else s += pop(0)
    return s
  }
}
/** Cursor keys, wrapping, the mouse and how it reports, the cursor, focus, paste, synchronised drawing, the theme. Others are left as they are. */
const KNOWN_MODES = new Set(["7", "25", ...SWITCHED_OFF.map(String)])
