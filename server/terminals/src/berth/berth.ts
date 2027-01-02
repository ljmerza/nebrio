/**
 * A process of its own for each terminal, so that an agent doesn't die with the server. In it are the pseudo-terminal
 * the agent runs in, an emulator that knows what the screen looks like, and a Unix socket to reach both. It stays
 * shortly after its program has ended, for a server just coming up to hear how, and leaves by itself after
 * `UNWATCHED_MS` without anybody or anything. What passes through is written nowhere, and neither is its own output.
 *
 * - **At the door** (NS-6). Folder 0700, socket 0600: the kernel lets only the owner in. Node has no way to ask who
 * is calling, so with every caller those rights are looked at again. Found wider, they are set right and the caller is
 * dropped in silence.
 * - **To those who look on** goes the screen as it is, then each byte that follows, once. Each has a queue
 * (`view-queue.ts`). Whoever can't keep up gets a fresh screen later, and the agent never waits for them.
 * - **From those who type** nothing is stored here: it stays with them until the program takes it (TS-24). One who has
 * stopped reading is let go after a while.
 * - **When the program ends,** all hear of it, after its last byte. When it is merely stopped, a key or a visitor wakes
 * it, there being no shell to do so.
 * - **In the owner's own shell** the program waits for that shell. It gets every byte from the first, unchanged both
 * ways, and no agent runs without anybody showing it.
 * - **For an agent's sign-in** (TS-97) it is stricter: a key is needed for any answer; there is no looking back, nor a
 * screen after the end; it begins with the server that holds the key and ends with it, or with its time. It is as large
 * as the screen of the device that came first, for as long as that stays.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import pty from "node-pty"
import { StringDecoder } from "node:string_decoder"
import xtermHeadless from "@xterm/headless"
import serializeAddon from "@xterm/addon-serialize"
import {
  FrameReader, Kind, PROTOCOL, frame, jsonFrame, readMessage, num, str, clampSize,
  SHELL_SIGNALS, type Agent, type ClientRole, type Ended, type BerthHello, type Origin, type ShellSignal,
} from "./protocol.ts"
import {
  BACKLOG_BYTES, EARLIER_LINES, EARLIER_MAX_BYTES, EARLIER_PART_BYTES, END_GRACE_MS, HELLO_MS, JUST_AFTER_MS, KEEPER_MS, KEPT_BACK_BYTES,
  KEYS_SAID_EVERY_MS, LINGER_MS, LOCK_MS, SIGN_IN_LINGER_MS, SIZE_READ_MAX, STOPPED_LOOK_MS, TAKEN_LOOK_MS, THERE_EVERY_LOOKS, UNREAD_BYTES, UNTAKEN_BYTES,
  UNWATCHED_LOOK_MS, UNWATCHED_MS, WHO_MAX_CHARS, WRITE_COST_BYTES,
} from "../numbers.ts"
import { SESSION_KEY_VARIABLE } from "../names.ts"
import { ViewQueue } from "../view-queue.ts"
import { forSerializing } from "./picture.ts"
import { isStopped, wake } from "./stopped.ts"
import { ScreenModes, Unfinished } from "./modes.ts"
import { extraModes, filterViewerInput, allowedAnswer, isTyping, mayMoveMark } from "./sequences.ts"
import { earlierRows } from "../screen/styled.ts"

const { Terminal } = xtermHeadless
const { SerializeAddon } = serializeAddon

/** What makes a berth one for a sign-in. */
export interface SignInSpec {
  /** Who doesn't say it isn't answered. In the memory of the server and the berth only. */
  key: string
  /** The program is ended this long after `startedAt`. */
  lifeMs: number
  /** The program starts only when its server is there; none within this long, and the berth goes, nothing started. */
  keeperMs?: number
}

export interface BerthSpec {
  id: string
  socket: string
  agent: Agent
  program: string
  args: string[]
  folder: string
  env: Record<string, string>
  cols: number
  rows: number
  startedFor?: string
  startedAt: number
  /** Nobody watching and nothing happening for this long ends it. */
  unwatchedMs?: number
  /** How long the berth stays after its program ended, so a server can learn how. */
  lingerMs?: number
  /** After asking the program to end (SIGHUP), how long before SIGKILL. */
  killAfterMs?: number
  origin?: Origin
  /** The program starts only when its shell is there (a hello with `fresh`); none within this long after `startedAt`, and the berth goes, nothing started. */
  waitForShellMs?: number
  /** The folder as the shell calls it (it may go through links); the same folder as `folder`. */
  cwd?: string
  /** What the terminal calls itself (`TERM`); the shell's own word for its program, else ours. */
  term?: string
  signIn?: SignInSpec
}

interface Conn {
  sock: net.Socket
  reader: FrameReader
  greeted: boolean
  role: ClientRole
  who: string
  answers: boolean
  wantsOutput: boolean
  /** Takes output as bytes; without it, whole characters. */
  bytes: boolean
  /** Its pictures and the output after them. */
  view: ViewQueue<Buffer>
  joinedAt: number
  /** The program ended while a picture for this client was still to come: it is told after that. */
  endedLater: boolean
  /** Earlier lines still to be sent, with the first screen. */
  earlier: number
  /** This client began a bracketed paste it hasn't ended. */
  insidePaste: boolean
  /** Not read for now: the program doesn't take what this one types. */
  waits?: NodeJS.Timeout
  /** The size it last asked for, in a sign-in's terminal: used once it is this one's turn. */
  wants?: { cols: number; rows: number }
}

export function runBerth(spec: BerthSpec): void {
  const unwatchedMs = spec.unwatchedMs ?? UNWATCHED_MS
  const signIn = spec.signIn
  // After a sign-in only as long as the last words need to get out: nobody is let in any more.
  const lingerMs = spec.lingerMs ?? (signIn ? SIGN_IN_LINGER_MS : LINGER_MS)
  const killAfterMs = spec.killAfterMs ?? END_GRACE_MS
  let { cols, rows } = clampSize(spec.cols, spec.rows)
  let sizeBy: string | undefined = signIn ? undefined : "computer"
  let ended: Ended | undefined
  let endWhy: Ended["why"] = "exited"
  /** The server that keeps a sign-in. */
  let keeper: Conn | undefined
  let outOfTime = false
  let lastActivity = Date.now()
  let lock: { conn: Conn; until: number } | null = null
  /** Input is kept as one character per byte (latin1), so that nothing is lost in looking through it. */
  const held: { conn: Conn; data: string }[] = []
  let heldBytes = 0
  /** Whether anything was typed that may move a menu's mark. */
  let typed = false
  /** When a key was last pressed in a shell on this computer, and when servers were last told so. */
  let keysAt: number | undefined
  let keysSaidAt = 0
  /** No less than what waits for the program to take it; counted anew only when it grows large. */
  let waiting = 0
  const conns = new Set<Conn>()
  /** When it was last looked whether the program was stopped. */
  let stoppedLookAt = 0

  const term = new Terminal({ cols, rows, scrollback: signIn ? 0 : EARLIER_LINES, allowProposedApi: true, logLevel: "off" })
  const serializer = new SerializeAddon()
  serializer.activate(forSerializing(term))
  const switched = new ScreenModes(term)
  const unfinishedSequence = new Unfinished()

  let child: pty.IPty | undefined
  /** Whole characters for the emulator and for clients that didn't ask for bytes. */
  const decoder = new StringDecoder("utf8")
  /** The bytes of a character the program has begun and not finished: not in the picture, so a client that takes bytes gets them after it. */
  let begun: Buffer = Buffer.alloc(0)

  function startProgram(): void {
    child = pty.spawn(spec.program, spec.args, { name: spec.term ?? "xterm-256color", cols, rows, cwd: spec.cwd ?? spec.folder, env: spec.env, encoding: null })
    // With no encoding node-pty hands over the bytes as they come (its types say string).
    child.onData((data) => onOutput(data as unknown as Buffer))
    child.onExit(({ exitCode, signal }) => onExit(exitCode, signal))
  }

  /** Ends a berth nobody came for: the shell that was to have its agent begun, or the server that started a sign-in. */
  let nobodyCame: NodeJS.Timeout | undefined
  /** After this its shell has started the agent itself. Looked at by the clock too: a berth that was held up hears the shell before its own timer. */
  const startBy = spec.waitForShellMs === undefined ? Infinity : spec.startedAt + spec.waitForShellMs
  let lifeTimer: NodeJS.Timeout | undefined
  if (signIn) {
    nobodyCame = setTimeout(() => shutdown(), signIn.keeperMs ?? KEEPER_MS)
    // Not a moment early by the clock everybody else reads.
    const over = (): void => {
      const left = spec.startedAt + signIn.lifeMs - Date.now()
      if (left > 0) lifeTimer = setTimeout(over, left)
      else if (!ended) {
        outOfTime = true
        endProgram("ended_by_request")
      }
    }
    lifeTimer = setTimeout(over, signIn.lifeMs)
  } else if (spec.waitForShellMs === undefined) {
    try {
      startProgram()
    } catch {
      process.exit(1)
    }
  } else nobodyCame = setTimeout(() => shutdown(), Math.max(0, startBy - Date.now()))

  // ---- the program's output
  function onOutput(data: Buffer): void {
    lastActivity = Date.now()
    begun = unfinished(begun, data)
    const raw = frame(Kind.Output, data)
    const text = decoder.write(data)
    if (text) {
      term.write(text)
      unfinishedSequence.feed(text)
    }
    toAll(raw, text)
  }

  function toAll(raw: Buffer | null, text: string): void {
    let whole: Buffer | null = null
    for (const c of conns) {
      if (!c.wantsOutput) continue
      const buf = c.bytes ? raw : text ? (whole ??= frame(Kind.Output, text)) : null
      if (buf) c.view.offer(buf)
    }
  }

  // Two answers to one question are one too many: the second lands in the agent's box as letters. A real terminal at the other end has answered
  // already, so then this one says nothing; and what it does say has to be of a shape known beforehand, since it goes in as if typed.
  term.onData((answer) => {
    if (ended || answerer()) return
    const ok = allowedAnswer(answer)
    if (ok) child?.write(ok)
  })
  function onExit(exitCode: number, signal?: number): void {
    ended = { at: Date.now(), why: endWhy, ...(outOfTime ? { timedOut: true as const } : {}), ...(signal ? { signal: signalName(signal) } : { exitCode }) }
    const rest = decoder.end()
    if (rest) {
      term.write(rest)
      toAll(null, rest)
    }
    // Everything the program wrote is in before the end is told; whoever is behind is told after the last picture.
    term.write("", () => {
      for (const c of conns) {
        if (!c.greeted) continue
        if (c.view.stage === "behind" || c.view.stage === "picture") c.endedLater = true
        else send(c, jsonFrame({ type: "ended", ended }))
      }
      setTimeout(shutdown, lingerMs).unref()
    })
  }

  // ---- the socket
  const server = net.createServer((sock) => accept(sock))
  server.on("error", () => shutdown())
  // The socket is made under a name nobody looks for, made the owner's alone, and only then put in place: a server looking at the
  // folder never meets a socket that isn't listening yet (it would take it for a dead berth's and remove it), nor one open to others.
  const starting = path.join(path.dirname(spec.socket), `.${spec.id}.${process.pid}.starting`)
  try {
    fs.rmSync(spec.socket, { force: true })
    fs.rmSync(starting, { force: true })
  } catch {
    /* a leftover we can't remove: listen or the rename will fail */
  }
  server.listen(starting, () => {
    try {
      fs.chmodSync(starting, 0o600)
      fs.renameSync(starting, spec.socket)
    } catch {
      shutdown()
    }
  })

  /** Still the owner's alone (NS-6)? If not, the rights are put back and the answer is no: whoever has just connected may be anyone. */
  function stillOwn(): boolean {
    const uid = process.getuid?.()
    const dir = path.dirname(spec.socket)
    try {
      const d = fs.lstatSync(dir)
      const s = fs.lstatSync(spec.socket)
      if (!d.isDirectory() || !s.isSocket() || (uid !== undefined && (d.uid !== uid || s.uid !== uid))) return false
      if ((d.mode & 0o077) === 0 && (s.mode & 0o077) === 0) return true
      fs.chmodSync(dir, 0o700)
      fs.chmodSync(spec.socket, 0o600)
    } catch {
      /* gone, or not ours to change */
    }
    return false
  }

  function accept(sock: net.Socket): void {
    if (!stillOwn()) {
      sock.on("error", () => {})
      sock.destroy()
      return
    }
    const c: Conn = {
      sock, reader: new FrameReader(), greeted: false, role: "server", who: "", answers: false, wantsOutput: false,
      bytes: false, view: new ViewQueue((buf) => give(c, buf)), joinedAt: Date.now(), endedLater: false, earlier: 0, insidePaste: false,
    }
    conns.add(c)
    const helloBy = setTimeout(() => sock.destroy(), HELLO_MS)
    sock.on("data", (chunk: Buffer) => {
      const frames = c.reader.push(chunk)
      if (!frames) return sock.destroy()
      for (const f of frames) {
        try {
          onFrame(c, f.kind, f.body)
        } catch {
          sock.destroy()
          return
        }
        if (c.greeted) clearTimeout(helloBy)
      }
    })
    sock.on("error", () => sock.destroy())
    sock.on("close", () => {
      clearTimeout(helloBy)
      clearInterval(c.waits)
      const wasWatching = watches(c)
      conns.delete(c)
      dropHeld(c)
      if (signIn) sizeGoesOn()
      // A client gone half way through a paste (a server killed mid-typing) would leave the program taking every later key as pasted
      // text: the paste is ended for it.
      if (c.insidePaste && !ended) child?.write("\x1b[201~")
      if (lock?.conn === c) release()
      if (keeper === c) endProgram("ended_by_request")
      if (wasWatching) {
        lastActivity = Date.now()
        tellWatching()
      }
    })
  }

  function onFrame(c: Conn, kind: number, body: Buffer): void {
    if (kind === Kind.Input) {
      if (!c.greeted || ended) return
      input(c, body.toString("latin1"))
      return
    }
    if (kind !== Kind.Json) return // a kind this berth doesn't know
    const m = readMessage(body)
    if (!m) return
    if (!c.greeted) {
      if (m.type !== "hello") return
      greet(c, m)
      return
    }
    switch (m.type) {
      case "size": {
        const cc = num(m.cols, 1, SIZE_READ_MAX), rr = num(m.rows, 1, SIZE_READ_MAX)
        if (cc !== undefined && rr !== undefined && m.take === true) takeSize(c, cc, rr)
        break
      }
      case "screen":
        if (c.wantsOutput) picture(c)
        break
      case "end":
        endProgram("ended_by_request")
        break
      case "lock": {
        if (signIn) break // nobody holds up what a person types there
        const ms = Math.min(num(m.ms, 1, Number.MAX_SAFE_INTEGER) ?? LOCK_MS, LOCK_MS)
        const now = Date.now()
        if (!lock || lock.conn === c || lock.until <= now) {
          if (lock && lock.conn !== c) release()
          lock = { conn: c, until: now + ms }
          wakeProgram()
          send(c, jsonFrame({ type: "locked", ok: true }))
        } else send(c, jsonFrame({ type: "locked", ok: false }))
        break
      }
      case "unlock":
        if (lock?.conn === c) release()
        break
      case "signal": {
        const name = SHELL_SIGNALS.find((s): s is ShellSignal => s === m.name)
        if (!name || c.role !== "shell" || ended || !child) break
        try {
          process.kill(child.pid, name)
        } catch {
          /* gone */
        }
        break
      }
      case "bye":
        c.sock.end()
        break
      default:
        break // a message this berth doesn't know
    }
  }

  function greet(c: Conn, m: Record<string, unknown>): void {
    const role = m.role === "shell" || m.role === "view" ? m.role : "server"
    if (signIn && (ended || role === "shell" || !sameKey(m.key, signIn.key))) {
      c.sock.destroy()
      return
    }
    c.greeted = true
    c.role = role
    c.who = str(m.who, WHO_MAX_CHARS) ?? (role === "shell" ? "computer" : role)
    c.answers = m.answers === true && role === "shell"
    c.wantsOutput = m.output === true
    c.earlier = signIn ? 0 : Math.min(num(m.earlier, 1, Number.MAX_SAFE_INTEGER) ?? 0, EARLIER_LINES)
    c.bytes = m.bytes === true
    const size = m.size as { cols?: unknown; rows?: unknown } | undefined
    const fresh = m.fresh === true && role === "shell" && !child && !ended && nobodyCame !== undefined && Date.now() < startBy
    if (fresh) startFor(c, size)
    if (signIn && m.keep === true && !keeper) {
      keeper = c
      startNow()
    }
    if (signIn && watches(c)) sizeBy ??= c.who
    const hello: BerthHello = {
      type: "hello", protocol: PROTOCOL, id: spec.id, agent: spec.agent,
      folder: spec.folder, startedAt: spec.startedAt, ...(child ? { pid: child.pid } : {}), berthPid: process.pid,
      ...(spec.origin ? { origin: spec.origin } : {}), ...(fresh ? { fresh: true } : {}),
      ...(spec.startedFor ? { startedFor: spec.startedFor } : {}),
      cols, rows, ...(sizeBy ? { sizeBy } : {}), watching: 0, shells: 0, ...(ended ? { ended } : {}), ...(signIn ? {} : { typed, ...(keysAt !== undefined ? { keysAt } : {}) }),
    }
    if (size && m.takeSize === true && !signIn) {
      const cc = num(size.cols, 1, SIZE_READ_MAX), rr = num(size.rows, 1, SIZE_READ_MAX)
      if (cc !== undefined && rr !== undefined && !ended) {
        const s = clampSize(cc, rr)
        hello.cols = s.cols
        hello.rows = s.rows
        hello.sizeBy = c.who
      }
    }
    hello.watching = [...conns].filter(watches).length
    hello.shells = shells()
    const tellsKey = !signIn && role === "server" && m.sessionKey === true
    send(c, jsonFrame(tellsKey ? { ...hello, sessionKey: spec.env[SESSION_KEY_VARIABLE] } : hello))
    if (hello.sizeBy === c.who && (hello.cols !== cols || hello.rows !== rows || sizeBy !== c.who)) takeSize(c, hello.cols, hello.rows)
    if (c.answers) c.joinedAt = Date.now()
    if (watches(c)) {
      wakeProgram()
      lastActivity = Date.now()
      tellWatching()
    }
    if (fresh) {
      for (const x of conns) if (x !== c && x.greeted && child) send(x, jsonFrame({ type: "started", pid: child.pid }))
      // Nothing has been written yet: this shell has everything there is, and gets the rest as it comes.
      c.view.goLive()
    } else if (c.wantsOutput) picture(c)
  }

  /** The shell the program waited for is there: the program starts, at that window's size. */
  function startFor(c: Conn, size: { cols?: unknown; rows?: unknown } | undefined): void {
    const cc = num(size?.cols, 1, SIZE_READ_MAX), rr = num(size?.rows, 1, SIZE_READ_MAX)
    if (cc !== undefined && rr !== undefined) {
      ;({ cols, rows } = clampSize(cc, rr))
      term.resize(cols, rows)
      sizeBy = c.who
    }
    startNow()
  }

  /** Whoever the program waited for is there. */
  function startNow(): void {
    clearTimeout(nobodyCame)
    lastActivity = Date.now()
    try {
      startProgram()
    } catch {
      ended = { at: Date.now(), why: "exited", exitCode: 126 }
      setTimeout(shutdown, lingerMs).unref()
    }
  }

  function shells(): number {
    return [...conns].filter((c) => c.greeted && c.role === "shell").length
  }

  function watches(c: Conn): boolean {
    return c.greeted && (c.role === "shell" || c.role === "view")
  }

  function tellWatching(): void {
    const count = [...conns].filter(watches).length
    for (const c of conns) if (c.greeted && c.role === "server") send(c, jsonFrame({ type: "watching", count, shells: shells() }))
  }

  /** The real terminal that answers the program's questions: the newest attached one that says it does. */
  function answerer(): Conn | undefined {
    let best: Conn | undefined
    for (const c of conns) if (c.answers && c.greeted && (!best || c.joinedAt >= best.joinedAt)) best = c
    return best
  }

  function input(c: Conn, data: string): void {
    lastActivity = Date.now()
    const clean = filterViewerInput(data, answerer() === c)
    if (!clean) return
    noteKeys(c, clean)
    if (Date.now() - stoppedLookAt >= STOPPED_LOOK_MS) wakeProgram()
    if (lock && lock.conn !== c && lock.until > Date.now()) {
      if (heldBytes + clean.length <= KEPT_BACK_BYTES) {
        held.push({ conn: c, data: clean })
        heldBytes += clean.length
      }
      return
    }
    writeFrom(c, clean)
  }

  /** Somebody at the computer is at the keys: the server holds a sound back for it (DESIGN §4.4). */
  function noteKeys(c: Conn, data: string): void {
    if (signIn || c.role !== "shell" || !isTyping(data)) return
    keysAt = Date.now()
    if (keysAt - keysSaidAt < KEYS_SAID_EVERY_MS) return
    keysSaidAt = keysAt
    for (const x of conns) if (x.greeted && x.role === "server") send(x, jsonFrame({ type: "keys" }))
  }

  function writeFrom(c: Conn, data: string): void {
    // node-pty takes bytes as well as strings (its types say string and Buffer both, by version).
    if (!signIn && mayMoveMark(data)) {
      typed = true
      for (const x of conns) if (x.greeted && x.role === "server" && x.wantsOutput) send(x, jsonFrame({ type: "typed" }))
    }
    child?.write(Buffer.from(data, "latin1") as unknown as string)
    waiting += data.length + WRITE_COST_BYTES
    if (waiting > UNTAKEN_BYTES && (waiting = unread(child)) > UNTAKEN_BYTES / 2) wait(c)
    const opened = data.lastIndexOf("\x1b[200~")
    const closed = data.lastIndexOf("\x1b[201~")
    if (opened > closed) c.insidePaste = true
    else if (closed > opened) c.insidePaste = false
  }

  /** Stops reading who types on, until the program has taken most of what there is. A server is never kept waiting: it must be able to end it. */
  function wait(c: Conn): void {
    if (c.waits || c.role === "server" || c.sock.destroyed) return
    c.sock.pause()
    let looks = 0
    c.waits = setInterval(() => {
      if (!ended && (waiting = unread(child)) > UNTAKEN_BYTES / 4) {
        // One that isn't read isn't seen to go, either, until something is sent to it.
        if (++looks % THERE_EVERY_LOOKS === 0) send(c, jsonFrame({ type: "there" }))
        return
      }
      clearInterval(c.waits)
      c.waits = undefined
      c.sock.resume()
    }, TAKEN_LOOK_MS)
  }

  /** A stopped program goes on again: somebody wants something of it. */
  function wakeProgram(): void {
    stoppedLookAt = Date.now()
    if (child && !ended && isStopped(child.pid)) wake(child.pid)
  }

  function release(): void {
    lock = null
    const queued = held.splice(0)
    heldBytes = 0
    for (const h of queued) if (!ended) writeFrom(h.conn, h.data)
  }

  function dropHeld(c: Conn): void {
    for (let i = held.length - 1; i >= 0; i--) if (held[i]!.conn === c) {
      heldBytes -= held[i]!.data.length
      held.splice(i, 1)
    }
  }

  /**
   * Somebody has left a sign-in's terminal: if its size was that device's and it hasn't come back meanwhile, it is now that of the one who has
   * been there longest, as that one last asked for it.
   */
  function sizeGoesOn(): void {
    const there = [...conns].filter(watches)
    if (there.some((x) => x.who === sizeBy)) return
    const next = there[0]
    sizeBy = next?.who
    if (!next) return
    const wants = there.findLast((x) => x.who === next.who && x.wants)?.wants
    takeSize(next, wants?.cols ?? cols, wants?.rows ?? rows)
  }

  function takeSize(c: Conn, wantCols: number, wantRows: number): void {
    if (ended) return
    const s = clampSize(wantCols, wantRows)
    if (signIn) {
      c.wants = s
      if (!watches(c) || c.who !== sizeBy) return
    }
    lastActivity = Date.now()
    const changed = s.cols !== cols || s.rows !== rows
    sizeBy = c.who
    if (changed) {
      cols = s.cols
      rows = s.rows
      try {
        child?.resize(cols, rows)
      } catch {
        /* the program has just ended */
      }
      term.resize(cols, rows)
    }
    for (const x of conns) if (x.greeted) send(x, jsonFrame({ type: "size", cols, rows, by: sizeBy }))
  }

  /** Sends the whole screen (the first time after the earlier lines asked for), then every output byte after it. */
  function picture(c: Conn): void {
    // What the program is in the middle of isn't in the picture: a sequence, then a character of it.
    const first = unfinishedSequence.text ? [frame(Kind.Output, unfinishedSequence.text)] : []
    if (begun.length > 0 && c.bytes) first.push(frame(Kind.Output, begun))
    const which = c.view.takePicture(first)
    term.write("", () => {
      if (c.sock.destroyed) return
      const taken = c.view.pictureTaken(which, () => {
        const buf = term.buffer.active
        const data = serializer.serialize({ scrollback: 0 }) + extraModes(switched.modes)
        let screen: Buffer
        try {
          screen = jsonFrame({ type: "screen", cols, rows, data, cursor: { row: buf.cursorY, col: buf.cursorX }, ...(sizeBy ? { sizeBy } : {}) })
        } catch {
          // Too large for one frame (every cell of a huge window styled differently). Half a picture would be wrong, so this client is let go and
          // may come back when the screen is simpler.
          c.sock.destroy()
          return
        }
        if (c.earlier > 0) sendEarlier(c, earlierRows(term, c.earlier, EARLIER_MAX_BYTES))
        c.earlier = 0
        send(c, screen)
      })
      if (taken && c.endedLater && c.view.stage === "live") {
        c.endedLater = false
        send(c, jsonFrame({ type: "ended", ended }))
      }
    })
  }

  function sendEarlier(c: Conn, rows: string[]): void {
    let lines: string[] = []
    let bytes = 0
    for (const row of rows) {
      const size = Buffer.byteLength(row)
      if (lines.length > 0 && bytes + size > EARLIER_PART_BYTES) {
        send(c, jsonFrame({ type: "earlier", lines }))
        lines = []
        bytes = 0
      }
      lines.push(row)
      bytes += size
    }
    if (lines.length > 0) send(c, jsonFrame({ type: "earlier", lines }))
  }

  function send(c: Conn, buf: Buffer): void {
    if (c.sock.destroyed) return
    if (c.sock.writableLength > UNREAD_BYTES) return void c.sock.destroy()
    c.sock.write(buf)
  }

  /** Output for one client. With too much unread it falls behind, until its socket is empty again. */
  function give(c: Conn, buf: Buffer): void {
    if (c.sock.destroyed) return
    c.sock.write(buf)
    if (c.sock.writableLength <= BACKLOG_BYTES) return
    c.view.fallBehind()
    c.sock.once("drain", () => {
      if (!c.sock.destroyed) picture(c)
    })
  }

  function endProgram(why: Ended["why"]): void {
    if (ended) return
    if (!child) return shutdown()
    endWhy = why
    try {
      child.kill("SIGHUP")
    } catch {
      /* gone */
    }
    const pid = child.pid
    // A stopped one hears of it only once it goes on.
    if (isStopped(pid)) wake(pid)
    setTimeout(() => {
      if (!ended) {
        try {
          process.kill(pid, "SIGKILL")
        } catch {
          /* gone */
        }
      }
    }, killAfterMs).unref()
  }

  // ---- nobody watching and nothing happening
  const unwatchedCheck = setInterval(() => {
    if (ended || !child) return
    if ([...conns].some(watches)) return
    if (Date.now() - lastActivity >= unwatchedMs) endProgram("closed_unwatched")
  }, Math.max(TAKEN_LOOK_MS, Math.min(UNWATCHED_LOOK_MS, Math.floor(unwatchedMs / 4))))

  let down = false
  function shutdown(): void {
    if (down) return
    down = true
    clearInterval(unwatchedCheck)
    clearTimeout(nobodyCame)
    clearTimeout(lifeTimer)
    for (const c of conns) c.sock.destroy()
    server.close()
    try {
      fs.rmSync(spec.socket, { force: true })
      fs.rmSync(starting, { force: true })
    } catch {
      /* nothing to do */
    }
    if (!ended) {
      try {
        child?.kill("SIGHUP")
      } catch {
        /* gone */
      }
    }
    setTimeout(() => process.exit(0), JUST_AFTER_MS)
  }

  process.on("SIGTERM", () => {
    if (ended) shutdown()
    else endProgram("ended_by_request")
  })
}

/**
 * What was written to the program and not yet taken by the system for it. node-pty keeps it in a list of its own and tells nobody; where that
 * looks otherwise one day, nobody is kept waiting (and the test of TS-24 says so).
 */
function unread(child: pty.IPty | undefined): number {
  const queue = (child as unknown as { _writeStream?: { _writeQueue?: { buffer: Buffer; offset: number }[] } } | undefined)?._writeStream?._writeQueue
  let n = 0
  for (const w of queue ?? []) n += w.buffer.length - w.offset + WRITE_COST_BYTES
  return n
}

function sameKey(said: unknown, key: string): boolean {
  if (typeof said !== "string" || said.length !== key.length) return false
  const a = Buffer.from(said), b = Buffer.from(key)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/** The bytes at the end that begin a UTF-8 character and don't finish it (at most three). `before` is what was so before `data`. */
export function unfinished(before: Buffer, data: Buffer): Buffer {
  const b = before.length > 0 ? Buffer.concat([before, data.subarray(0, Math.min(4, data.length)), data.subarray(Math.max(Math.min(4, data.length), data.length - 4))]) : data
  for (let i = 1; i <= 3 && i <= b.length; i++) {
    const x = b[b.length - i]!
    if ((x & 0xc0) === 0x80) continue
    const needs = x >= 0xf0 && x <= 0xf4 ? 4 : x >= 0xe0 && x < 0xf0 ? 3 : x >= 0xc2 && x < 0xe0 ? 2 : 1
    return needs > i ? Buffer.from(b.subarray(b.length - i)) : Buffer.alloc(0)
  }
  return Buffer.alloc(0)
}

/** A signal's name from its number on this system (the numbers differ between Linux and a Mac). */
export function signalName(n: number): string {
  for (const [name, num] of Object.entries(os.constants.signals)) if (num === n) return name
  return `SIG${n}`
}
