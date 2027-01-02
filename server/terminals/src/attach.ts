/**
 * A held terminal in the person's own terminal, as if the agent ran right there: what the shell's line becomes (`shell/hold.ts`), and `nebrio attach`.
 *
 * - Joining: the berth's whole screen on a cleared terminal, the modes the picture lacks, then every byte after it. A program started for this
 *   shell (`fresh`) sends no picture: its bytes come from the first one, and nothing of the person's is cleared.
 * - Bytes pass both ways as they are, also when they are cut inside a character or aren't text.
 * - Size: that of whoever works in it (PROTOCOL §8). This window's size is taken on joining, when the person types here after somebody else took the size, and
 *   when the window changes while the size is this window's. The mouse, focus reports and a terminal's answers aren't typing. While the size is
 *   somebody else's, the window shows the terminal's grid cut to what fits (`crop.ts`), never the raw bytes of another width.
 * - This terminal is the one that answers the program's questions while it is attached.
 * - F9 leaves the view and the agent keeps running: one key, on every keyboard in the same row, with one fixed form in every terminal, and neither
 *   agent's documentation names it. The first line says it. Ctrl+Z is refused with one line: job control would leave the agent stopped where the phone can't reach it. In a paste neither counts.
 * - Leaving, a lost connection or the program's end put the terminal back as it was found and say so plainly. A closed window just lets go.
 */
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import { SHELL_SIGNALS, clampSize, type Ended, type ScreenMessage } from "./berth/protocol.ts"
import { BerthClient } from "./berth/client.ts"
import { CLEAR_REAL, LEAVE_KEY, LEAVE_RE, ModeTracker, SUSPEND_KEY_RE, Undo, isTyping, resetSequence } from "./berth/sequences.ts"
import { COMMAND_SAYS } from "./names.ts"
import { DRAW_JOINED_MS, NOTICE_MS, OWN_TOOL_MS, SIZE_ANSWER_MS } from "./numbers.ts"
import type { Cropped } from "./crop.ts"

export interface AttachIo {
  stdin: NodeJS.ReadStream
  stdout: NodeJS.WriteStream
  stderr: NodeJS.WritableStream
}

export interface AttachOptions {
  /** The program waits for this shell and starts now. */
  fresh?: boolean
  /** Signals sent to this process are passed on to the program. */
  signals?: boolean
  /** How to come back, for the line about Ctrl+Z. */
  comeBack?: string
  /** Called once, as soon as the berth has answered (and, if `fresh`, the program has started). */
  connected?: () => void
  /** How long the berth may take to answer. */
  answerMs?: number
}

export type AttachEnd =
  | { how: "left" }
  | { how: "ended"; ended: Ended }
  | { how: "lost" }
  | { how: "hung_up" }
  | { how: "not_reached" }

const WHO = "computer"
/** What the first line says, and the help. */
export const LEAVE_SAYS = `${LEAVE_KEY} gives you your shell back; that doesn't stop the agent`

/** Attaches to the berth at `socket` until the person leaves or the terminal ends. */
export async function attach(
  socket: string, io: AttachIo = { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr }, opts: AttachOptions = {},
): Promise<AttachEnd> {
  const size = (): { cols: number; rows: number } => ({ cols: io.stdout.columns || 80, rows: io.stdout.rows || 24 })
  let client: BerthClient
  try {
    client = await BerthClient.connect(socket, {
      role: "shell", who: WHO, output: true, answers: true, size: size(), takeSize: true, bytes: true,
      ...(opts.fresh ? { fresh: true } : {}),
    }, opts.answerMs)
  } catch {
    return { how: "not_reached" }
  }
  if (opts.fresh && (!client.info.fresh || client.info.pid === undefined)) {
    // The berth is there, but the program didn't start for this shell (no terminal left to give it, say): nothing runs.
    client.close()
    return { how: "not_reached" }
  }
  opts.connected?.()

  /** Everything written to the person's terminal goes through here, so that it can be put back. */
  const undo = new Undo()
  function out(d: string | Buffer): void {
    if (d.length === 0) return
    undo.feed(typeof d === "string" ? d : d.toString("latin1"))
    io.stdout.write(d)
  }
  const raw = (on: boolean): void => {
    if (!io.stdin.isTTY) return
    try {
      io.stdin.setRawMode(on)
    } catch {
      return // the window has gone
    }
    // Node leaves the terminal's own turning of line ends on; the program's bytes have been through its own terminal already.
    const stty = on ? ["/bin/stty", "/usr/bin/stty"].find((p) => fs.existsSync(p)) : undefined
    if (stty) spawnSync(stty, ["-opost"], { stdio: ["inherit", "ignore", "ignore"], timeout: OWN_TOOL_MS })
  }

  return new Promise<AttachEnd>((resolve) => {
    let finished = false
    /** Bytes as they come, or the terminal's grid cut to this window. */
    let showing: "cropped" | "raw" = "raw"
    let crop: Cropped | null = null
    /** Output is passed over until the picture asked for has come (it is in that picture). */
    let awaiting = !client.info.fresh
    /** The modes and the cursor of the program while it is drawn cropped. */
    let theirs = new ModeTracker()
    /** Sizes this client took and hasn't been told of yet, and whether the size in force is this window's. */
    let asked: string[] = []
    let askedTimer: NodeJS.Timeout | undefined
    let mine = true
    let drawTimer: NodeJS.Timeout | undefined
    let noticeTimer: NodeJS.Timeout | undefined
    let ending: AttachEnd | undefined

    function finish(end: AttachEnd): void {
      if (finished || ending) return
      ending = end
      if (end.how === "ended" && crop) void crop.last().then((words) => close(end, words))
      else close(end, "")
    }

    function close(end: AttachEnd, words: string): void {
      if (finished) return
      finished = true
      io.stdin.off("data", onKeys)
      io.stdin.off("end", onHup)
      io.stdin.off("error", onHup)
      io.stdout.off("error", onHup)
      io.stdout.off("resize", onResize)
      process.off("SIGCONT", again)
      process.off("SIGHUP", onHup)
      for (const [s, f] of passing) process.off(s, f)
      clearTimeout(askedTimer)
      clearTimeout(drawTimer)
      if (end.how === "hung_up") io.stdout.on("error", () => {})
      else {
        hideNotice()
        const alt = undo.alt
        if (!opts.fresh) io.stdout.write(resetSequence(alt))
        else out(undo.text())
        // Left in the middle of a picture on the normal screen: the shell goes on under it.
        if (!alt && end.how !== "ended") out(`\x1b[${size().rows};1H\r\n`)
        if (words) out(words + "\x1b[0m\r\n")
        raw(false)
      }
      io.stdin.pause()
      crop?.dispose()
      client.close()
      resolve(end)
    }

    // ---- what the terminal shows

    function onScreen(s: ScreenMessage): void {
      if (finished) return
      if (showing === "cropped") {
        if (!crop) return
        awaiting = false
        theirs = new ModeTracker()
        theirs.feed(s.data)
        crop.picture(s)
        out(undo.text(true) + modesOf(s.data))
        drawSoon()
        return
      }
      awaiting = false
      noticeGone()
      out(undo.text(true) + picture(s.data))
      decide()
      sayFirst()
    }

    /** What draws a picture here. The part of it for the screen this terminal is on already isn't drawn on the other one. */
    function picture(data: string): string {
      const at = data.indexOf("\x1b[?1049h")
      const clear = "\x1b[H\x1b[2J"
      if (at < 0) return (undo.alt ? "\x1b[?1049l" : "") + (opts.fresh ? clear : CLEAR_REAL) + data
      if (undo.alt) return clear + data.slice(at + 8)
      if (opts.fresh) return "\x1b[?1049h" + clear + data.slice(at + 8)
      return CLEAR_REAL + data
    }

    function onBytes(d: Buffer): void {
      if (finished || awaiting) return
      if (showing === "raw") return out(d)
      const s = d.toString("latin1")
      theirs.feed(s)
      crop?.output(d)
      out(modesOf(s))
      drawSoon()
    }

    let modesOf: (s: string) => string = () => ""

    function drawSoon(): void {
      drawTimer ??= setTimeout(() => {
        // What comes while this one is drawn is drawn once more: this picture may be from before it.
        drawTimer = undefined
        void crop?.draw(size(), theirs.modes.cursorHidden).then((s) => {
          if (finished || showing !== "cropped") return
          out(s + (noticeTimer ? noticeText() : ""))
          sayFirst()
        })
      }, DRAW_JOINED_MS)
    }

    /** Raw bytes only when the terminal is as large as this window; a size just asked for is waited for first. */
    function decide(): void {
      if (finished || asked.length > 0) return
      const w = size()
      const fits = client.info.cols === w.cols && client.info.rows === w.rows
      if (fits && showing === "cropped") {
        showing = "raw"
        crop?.dispose()
        crop = null
        awaiting = true
        client.requestScreen()
      } else if (!fits && showing === "raw") {
        showing = "cropped"
        awaiting = true
        // Drawn on the alternate screen, so that nothing of the person's is lost under it.
        if (!undo.alt) out("\x1b[?1049h")
        void import("./crop.ts").then((m) => {
          if (finished || showing !== "cropped" || crop) return
          modesOf = m.modesIn
          crop = new m.Cropped(client.info.cols, client.info.rows, (s) => client.input(s))
          client.requestScreen()
        })
      } else if (showing === "cropped") drawSoon()
    }

    function take(): void {
      const { cols, rows } = size()
      const c = clampSize(cols, rows)
      asked.push(`${c.cols}x${c.rows}`)
      mine = true
      clearTimeout(askedTimer)
      askedTimer = setTimeout(() => {
        asked = []
        decide()
      }, SIZE_ANSWER_MS)
      client.size(cols, rows, true)
    }

    client.sizeHandlers.push((s) => {
      const at = s.by === WHO ? asked.indexOf(`${s.cols}x${s.rows}`) : -1
      if (at >= 0) asked.splice(0, at + 1)
      else if (asked.length === 0) mine = s.by === WHO && client.info.cols === clampSize(size().cols, size().rows).cols && client.info.rows === clampSize(size().cols, size().rows).rows
      if (showing === "cropped" && crop) {
        crop.resize(s.cols, s.rows)
        // Which rows came back from above only the berth's screen knows.
        awaiting = true
        client.requestScreen()
      }
      decide()
    })
    client.screenHandlers.push(onScreen)
    client.bytesHandlers.push(onBytes)
    client.endedHandlers.push((e) => finish({ how: "ended", ended: e }))
    client.closeHandlers.push(() => finish({ how: "lost" }))

    // ---- a line of ours at the bottom, for a while

    let noticeSays: "leave" | "suspend" = "leave"
    let saidFirst = false
    /** A picture has just taken the whole window, and any line before it: how to leave is said over it. A fresh program's was said before it. */
    function sayFirst(): void {
      if (saidFirst || opts.fresh || awaiting) return
      saidFirst = true
      notice("leave")
    }

    function noticeText(): string {
      const { cols, rows } = size()
      const words = noticeSays === "leave"
        ? [LEAVE_SAYS, `${LEAVE_KEY} gives you your shell back`]
        : [...(opts.comeBack ? [`can't be suspended here. Use ${LEAVE_KEY}; then back: ${opts.comeBack}`] : []), `can't be suspended here. Use ${LEAVE_KEY}.`]
      const said = words.map((w) => COMMAND_SAYS + w)
      const line = said.find((w) => w.length < cols) ?? said.at(-1)!.slice(0, cols - 1)
      return `\x1b7\x1b[${rows};1H\x1b[0;7m\x1b[2K${line}\x1b[0m\x1b8`
    }

    function notice(says: typeof noticeSays): void {
      if (awaiting) return
      noticeSays = says
      clearTimeout(noticeTimer)
      noticeTimer = setTimeout(redraw, NOTICE_MS)
      out(noticeText())
    }

    /** The line goes when the screen is drawn again. */
    function redraw(): void {
      if (!noticeTimer || finished) return
      noticeGone()
      if (showing === "cropped") return drawSoon()
      awaiting = true
      client.requestScreen()
    }

    function noticeGone(): void {
      clearTimeout(noticeTimer)
      noticeTimer = undefined
    }

    function hideNotice(): void {
      if (!noticeTimer) return
      noticeGone()
      out(`\x1b7\x1b[${size().rows};1H\x1b[0m\x1b[2K\x1b8`)
    }

    // ---- keys

    function type(s: string): void {
      client.input(Buffer.from(s, "latin1"))
    }

    let pasting = false
    /** The keys with what is pasted blanked out, so that nothing in a paste is taken for a key of ours. */
    function keysOnly(s: string): string {
      let r = ""
      for (const part of s.split(/(\x1b\[20[01]~)/)) {
        if (part === "\x1b[200~") pasting = true
        else if (part === "\x1b[201~") pasting = false
        r += pasting ? " ".repeat(part.length) : part
      }
      return r
    }

    function onKeys(chunk: Buffer | string): void {
      let s = typeof chunk === "string" ? Buffer.from(chunk, "utf8").toString("latin1") : chunk.toString("latin1")
      let keys = keysOnly(s)
      const leave = LEAVE_RE.exec(keys)
      if (leave) {
        type(s.slice(0, leave.index))
        finish({ how: "left" })
        return
      }
      for (let z = SUSPEND_KEY_RE.exec(keys); z; z = SUSPEND_KEY_RE.exec(keys)) {
        s = s.slice(0, z.index) + s.slice(z.index + z[0].length)
        keys = keys.slice(0, z.index) + keys.slice(z.index + z[0].length)
        notice("suspend")
        if (!s) return
      }
      if (isTyping(s)) {
        if (!mine) take()
        redraw()
      }
      type(crop && showing === "cropped" ? crop.mouse(s) : s)
    }

    /** Stopped from outside and brought back: the shell has had the terminal meanwhile. */
    function again(): void {
      if (finished) return
      raw(true)
      take()
      awaiting = true
      client.requestScreen()
    }

    function onResize(): void {
      if (mine) take()
      else decide()
    }

    function onHup(): void {
      finish({ how: "hung_up" })
    }

    const passing = opts.signals ? SHELL_SIGNALS.map((s) => [s, () => client.signal(s)] as const) : []

    if (opts.fresh) out(`${COMMAND_SAYS}${LEAVE_SAYS}.\r\n`)
    raw(true)
    io.stdin.resume()
    io.stdin.on("data", onKeys)
    io.stdin.on("end", onHup)
    io.stdin.on("error", onHup)
    io.stdout.on("error", onHup)
    io.stdout.on("resize", onResize)
    process.on("SIGCONT", again)
    process.on("SIGHUP", onHup)
    for (const [s, f] of passing) process.on(s, f)
    client.start()
    if (client.info.ended) finish({ how: "ended", ended: client.info.ended })
    else if (client.info.fresh) decide()
  })
}
