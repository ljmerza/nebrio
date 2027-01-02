/**
 * The terminal channel of PROTOCOL §8, for one app watching one terminal. `view.ts` finds which, and hands the connection's socket here.
 *
 * - First the whole screen (`terminal.screen`) with what the program has switched on, then the output as the terminal wrote it, none before the
 *   picture and none twice. The first screen brings the earlier lines that were asked for, the newest that fit in a frame; later ones don't, since an
 *   app that fell behind would fall behind again over them.
 * - An app that is more than `BACKLOG_BYTES` behind gets no more output; once it has caught up it gets the whole screen instead. The channel keeps
 *   an emulator of its own meanwhile, so a slow phone slows neither the agent nor the berth.
 * - `terminal.input` is typed only while the terminal still shows the session it was opened for, or was told of since (VS-23); the berth also drops the app's answers to a
 *   terminal's questions, focus reports and Ctrl+Z. `terminal.resize` takes the size: the app sends it when the person types or takes it.
 * - `terminal.ended` says why it is over, and then the socket closes: with the code for a removed device or a stopping server, else as ended. Where the
 *   connection closes it, it asks for that frame first (`lastFrame`). Said once, whoever is first, and nothing the app sends is typed after it.
 * - What an app sends can't pile up here (TS-24): with more than the berth takes the channel closes.
 *
 * Nothing of a screen is logged. Frames are written with the codec's strict writer.
 */
import xtermHeadless from "@xterm/headless"
import type { Terminal as TerminalType } from "@xterm/headless"
import { limits, readTerminalFrame, writeTerminal, type TerminalScreenFrame, type TerminalServerFrame } from "../../codec/src/index.ts"
import { BerthClient } from "./berth/client.ts"
import { ScreenModes, Unfinished } from "./berth/modes.ts"
import type { Ended, ScreenMessage } from "./berth/protocol.ts"
import { socketPath } from "./folder.ts"
import { BACKLOG_BYTES, CAUGHT_UP_BYTES, EARLIER_LINES, MAX_OUTPUT, PHONE_UNTAKEN_BYTES, SIZE_MAX, TELL_EVERY_MS } from "./numbers.ts"
import type { ChannelEnd, ChannelSocket } from "./ports.ts"
import { newestThatFit, styledRows } from "./screen/styled.ts"
import { ViewQueue } from "./view-queue.ts"

const { Terminal } = xtermHeadless

/** What the socket closes with (PROTOCOL §3.6). */
export const CLOSE = {
  /** The terminal ended, whichever way. */
  ended: 1000,
  serverStopping: 4110,
  tooFarBehind: 4120,
  deviceRemoved: 4330,
} as const

export interface ChannelOptions {
  /** The berths' folder. */
  dir: string
  terminalId: string
  /** Whether keys may be typed now: false once the terminal shows another session. Asked for each input. */
  mayType?: () => boolean
  /** So many earlier lines are wanted in the first screen, at most `EARLIER_LINES`. */
  earlier?: number
  /** For a sign-in's terminal (`signin.ts`): the key its berth answers to. */
  key?: string
  /** Behind means more than this queued. */
  behindBytes?: number
  /** Caught up means no more than this queued. */
  caughtUpBytes?: number
  /** More than this typed and not yet taken by the berth closes the channel. */
  waitingInputBytes?: number
  /** A phone fell behind and was left alone; at this pace it is looked at again. */
  pollMs?: number
}

export interface ChannelHandle {
  /** What the connection calls. */
  readonly end: ChannelEnd
  /** From now on what this terminal shows, and what is typed into it, belongs to this session: the phone hears `terminal.session`. */
  shows(sessionId: string): void
  /** Ends the channel with a reason and closes the socket. */
  close(why: "closed_unwatched" | "device_removed" | "server_stopping" | "session_ended"): void
  /** Resolves once the berth answered (or couldn't be reached). */
  readonly opened: Promise<boolean>
}

export function openTerminalChannel(socket: ChannelSocket, opts: ChannelOptions): ChannelHandle {
  const behindBytes = opts.behindBytes ?? BACKLOG_BYTES
  const caughtUpBytes = opts.caughtUpBytes ?? Math.min(CAUGHT_UP_BYTES, behindBytes)
  const pollMs = opts.pollMs ?? TELL_EVERY_MS
  const waitingInputBytes = opts.waitingInputBytes ?? PHONE_UNTAKEN_BYTES
  const who = `device:${socket.deviceId}`
  let client: BerthClient | null = null
  let term: TerminalType | null = null
  let switched: ScreenModes | null = null
  let unfinished = new Unfinished()
  /** The earlier lines, until a screen has gone out with them. */
  let earlier: string[] | undefined
  let done = false
  /** What the app gets, in its order. The emulator is fed besides. */
  const view = new ViewQueue<string>(toPhone)
  let poll: NodeJS.Timeout | undefined
  let outBuf = ""
  let flushQueued = false

  function send(f: TerminalServerFrame): void {
    if (done) return
    try {
      socket.send(writeTerminal(f))
    } catch {
      /* a frame the contract wouldn't take is never sent */
    }
  }

  function sizeFrom(): "computer" | "other_device" | "this_device" {
    const by = client?.info.sizeBy
    if (by === who) return "this_device"
    if (by === undefined || by === "computer") return "computer"
    return "other_device"
  }

  /** Takes a picture of the channel's emulator and sends it; what the terminal writes meanwhile follows it. */
  function sendPicture(): void {
    if (!term || done) return
    const t = term, m = switched!
    // The first half of a sequence isn't in the picture; the app needs it before what comes next.
    const which = view.takePicture(unfinished.text ? [unfinished.text] : [])
    t.write("", () => {
      if (done || term !== t) return
      view.pictureTaken(which, () => {
        const buf = t.buffer.active
        const screen: TerminalScreenFrame = {
          type: "terminal.screen", cols: t.cols, rows: t.rows, lines: styledRows(t).slice(0, SIZE_MAX.rows),
          cursor: { row: buf.cursorY, col: buf.cursorX }, sizeFrom: sizeFrom(), modes: m.wire(),
        }
        // Beside the other screen there is nothing to scroll back to: asked for, and none.
        if (earlier) screen.before = screen.modes!.otherScreen ? [] : fitting(screen, earlier)
        earlier = undefined
        send(screen)
      })
    })
  }

  /** The newest of the earlier lines that leave the frame small enough to be sent. */
  function fitting(screen: TerminalScreenFrame, rows: string[]): string[] {
    const room = limits.SERVER_FRAME_MAX_BYTES - Buffer.byteLength(JSON.stringify({ ...screen, before: [] }))
    return newestThatFit(rows.length, (back) => rows[rows.length - back]!, room)
  }

  function onScreen(s: ScreenMessage): void {
    if (done) return
    // A fresh start: the berth sent the whole screen (first, or after this connection fell behind on the berth's side).
    outBuf = ""
    term?.dispose()
    term = new Terminal({ cols: s.cols, rows: s.rows, scrollback: 0, allowProposedApi: true, logLevel: "off" })
    switched = new ScreenModes(term)
    unfinished = new Unfinished()
    earlier ??= s.earlier
    term.write(s.data)
    // One that is behind gets it once it has caught up.
    if (view.stage !== "behind") sendPicture()
  }

  function output(data: string): void {
    if (done || !term) return
    term.write(data)
    unfinished.feed(data)
    view.offer(data)
  }

  function toPhone(data: string): void {
    outBuf += data
    if (!flushQueued) {
      flushQueued = true
      setImmediate(flush)
    }
  }

  function flush(): void {
    flushQueued = false
    if (done || !outBuf) return
    let data = outBuf
    outBuf = ""
    while (data.length > 0) {
      let cut = Math.min(MAX_OUTPUT, data.length)
      // Never split a surrogate pair.
      if (cut < data.length && /[\ud800-\udbff]/.test(data[cut - 1]!)) cut--
      send({ type: "terminal.output", data: data.slice(0, cut) })
      data = data.slice(cut)
    }
    if (socket.unsentBytes() > behindBytes) fellBehind()
  }

  function fellBehind(): void {
    if (view.stage === "behind" || done) return
    view.fallBehind()
    outBuf = ""
    poll = setInterval(() => {
      if (done) return clearInterval(poll)
      if (socket.unsentBytes() <= caughtUpBytes) {
        clearInterval(poll)
        sendPicture()
      }
    }, pollMs)
    poll.unref()
  }

  function onSize(): void {
    if (!term || !client || done) return
    const { cols, rows } = client.info
    const behind = view.stage === "behind"
    if (!behind) flush()
    if (term.cols === cols && term.rows === rows) {
      // Only whose size it is has changed.
      if (!behind) sendPicture()
      return
    }
    // What a size does to the rows that were there (some come back from above, or go there) only the berth's screen knows: its picture is asked for,
    // and what is written until then waits, to be in it.
    term.resize(cols, rows)
    if (!behind) view.takePicture()
    client.requestScreen()
  }

  function onEnded(e: Ended): void {
    flush()
    close(e.why === "closed_unwatched" ? "closed_unwatched" : "session_ended")
  }

  function close(why: "closed_unwatched" | "device_removed" | "server_stopping" | "session_ended"): void {
    if (done) return
    send({ type: "terminal.ended", why })
    finish()
    socket.close(why === "device_removed" ? CLOSE.deviceRemoved : why === "server_stopping" ? CLOSE.serverStopping : CLOSE.ended)
  }

  /**
   * The berth takes nothing more of what this phone sends: it hangs, or its program has stopped reading (TS-24). What was typed is kept in order and
   * without a hole up to here, so nothing after it may be left out in silence: the channel closes. The terminal hasn't ended, and isn't said to have.
   */
  function stopTrying(): void {
    finish()
    socket.close(CLOSE.tooFarBehind)
  }

  function finish(): void {
    if (done) return
    done = true
    clearInterval(poll)
    client?.close()
    term?.dispose()
    term = null
  }

  const pendingSize: { cols: number; rows: number }[] = []
  const opened = BerthClient.connect(socketPath(opts.dir, opts.terminalId), { role: "view", who, output: true, ...(opts.earlier ? { earlier: Math.min(opts.earlier, EARLIER_LINES) } : {}), ...(opts.key ? { key: opts.key } : {}) })
    .then((c) => {
      if (done) {
        c.close()
        return false
      }
      client = c
      c.screenHandlers.push(onScreen)
      c.outputHandlers.push(output)
      c.sizeHandlers.push(onSize)
      c.endedHandlers.push(onEnded)
      c.closeHandlers.push(() => close("session_ended"))
      c.start()
      if (c.info.ended) onEnded(c.info.ended)
      for (const s of pendingSize.splice(0)) c.size(s.cols, s.rows, true)
      return true
    })
    .catch(() => {
      close("session_ended")
      return false
    })

  const end: ChannelEnd = {
    frame(data) {
      if (done) return
      const got = readTerminalFrame(data)
      if (got.kind !== "terminal") return
      const f = got.frame
      if (client && client.queued() > waitingInputBytes) return stopTrying()
      if (f.type === "terminal.input") {
        if (!client || (opts.mayType && !opts.mayType())) return
        client.input(f.data)
      } else if (f.type === "terminal.resize") {
        if (client) client.size(f.cols, f.rows, true)
        else pendingSize.splice(0, pendingSize.length, { cols: f.cols, rows: f.rows })
      }
    },
    lastFrame(code) {
      if (done) return null
      finish()
      const why = code === CLOSE.deviceRemoved ? "device_removed" : code === CLOSE.serverStopping ? "server_stopping" : null
      return why && writeTerminal({ type: "terminal.ended", why })
    },
    closed() {
      finish()
    },
  }

  return {
    end,
    opened,
    shows(sessionId) {
      send({ type: "terminal.session", sessionId })
    },
    close,
  }
}
