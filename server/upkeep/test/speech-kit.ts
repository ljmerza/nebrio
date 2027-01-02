/**
 * Stand-ins for speech: sound whose words can be told from its loudness, a recogniser in the Wyoming protocol (honest, slow,
 * dying, lying), a place on loopback to fetch from with a made-up engine and model, and a door for the channel. No real
 * recogniser runs and nothing is fetched from outside.
 */
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from "node:http"
import { createServer, type AddressInfo, type Socket } from "node:net"
import { dirname, join } from "node:path"
import type { Upkeep } from "../src/index.ts"
import type { SpeechDoor, UseSpeechPass } from "../src/ports.ts"
import type { SpeechOptions } from "../src/speech/service.ts"
import type { SpeechRelease } from "../src/speech/release.ts"
import type { LiveEnd, LiveSocket, LiveCore } from "../../live/src/index.ts"
import { FakeApp, tempDir, until, type FakeTime } from "./kit.ts"
import { wholeFor } from "./whole-kit.ts"

type T = { after(fn: () => void | Promise<void>): void }

// ---- sound

export const SECOND = 32_000
const FRAME = 640
/** A word is a stretch as loud as its number says; silence is silence. */
export function sound(...parts: (number | { quiet: number } | { word: number; ms: number })[]): Buffer {
  return Buffer.concat(
    parts.map((p) => {
      if (typeof p === "object" && "quiet" in p) return Buffer.alloc(p.quiet * 32)
      const [n, ms] = typeof p === "object" ? [p.word, p.ms] : [p, 300]
      const b = Buffer.alloc(ms * 32)
      for (let i = 0; i < b.length; i += 2) b.writeInt16LE((i / 2) % 2 ? n * 100 : -n * 100, i)
      return b
    }),
  )
}
/** Numbers of the words in [pcm], as both stand-in recognisers hear them. */
export function heard(pcm: Uint8Array): number[] {
  const b = Buffer.from(pcm)
  const out: number[] = []
  let last = 0
  for (let at = 0; at + FRAME <= b.length; at += FRAME) {
    let top = 0
    for (let i = at; i < at + FRAME; i += 2) top = Math.max(top, Math.abs(b.readInt16LE(i)))
    const n = Math.round(top / 100)
    if (n !== last && n > 0) out.push(n)
    last = n
  }
  return out
}
export const wordsOf = (pcm: Uint8Array): string => heard(pcm).map((n) => `w${n}`).join(" ")

// ---- a recogniser already on the computer

export interface Wyoming {
  port: number
  /** Every message's type, in order. */
  asked: string[]
  /** What `transcribe` was given. */
  transcribes: Record<string, unknown>[]
  /** The sound of each reading, in seconds. */
  seconds: number[]
  stop(): Promise<void>
}
export type Manner = (words: string, reply: { text(t: string): void; raw(b: Buffer): void; hangUp(): void }) => void

export async function wyoming(t: T, manner: Manner = (w, r) => r.text(w), o: { port?: number; info?: object } = {}): Promise<Wyoming> {
  const open = new Set<Socket>()
  const w: Wyoming = { port: 0, asked: [], transcribes: [], seconds: [], stop: async () => {} }
  const message = (type: string, data: object) => {
    const d = Buffer.from(JSON.stringify(data))
    return Buffer.concat([Buffer.from(JSON.stringify({ type, data_length: d.length }) + "\n"), d])
  }
  const server = createServer((s) => {
    open.add(s)
    s.on("close", () => open.delete(s))
    s.on("error", () => {})
    let got = Buffer.alloc(0)
    let pcm: Buffer[] = []
    s.on("data", (b: Buffer) => {
      got = Buffer.concat([got, b])
      for (;;) {
        const nl = got.indexOf(10)
        if (nl < 0) return
        const head = JSON.parse(got.subarray(0, nl).toString())
        const dl = head.data_length ?? 0
        const whole = nl + 1 + dl + (head.payload_length ?? 0)
        if (got.length < whole) return
        const data = dl ? JSON.parse(got.subarray(nl + 1, nl + 1 + dl).toString()) : {}
        const payload = Buffer.from(got.subarray(nl + 1 + dl, whole))
        got = got.subarray(whole)
        w.asked.push(head.type)
        if (head.type === "describe") s.write(message("info", o.info ?? { asr: [{ name: "x" }] }))
        if (head.type === "transcribe") w.transcribes.push(data)
        if (head.type === "audio-chunk") pcm.push(payload)
        if (head.type === "audio-stop") {
          const all = Buffer.concat(pcm)
          pcm = []
          w.seconds.push(all.length / SECOND)
          manner(wordsOf(all), { text: (x) => s.write(message("transcript", { text: x })), raw: (x) => s.write(x), hangUp: () => s.destroy() })
        }
      }
    })
  })
  await new Promise<void>((r) => server.listen(o.port ?? 0, "127.0.0.1", r))
  w.port = (server.address() as AddressInfo).port
  let stopped = false
  w.stop = async () => {
    if (stopped) return
    stopped = true
    for (const s of open) s.destroy()
    await new Promise<void>((r) => server.close(() => r()))
  }
  t.after(() => w.stop())
  return w
}

/** A port nobody answers at, and nobody will: from below 32768, where Linux begins to give ports out by itself to whoever asks for any. */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 12_000)
    const s = createServer()
    const free = await new Promise<boolean>((r) => s.once("error", () => r(false)).listen(port, "127.0.0.1", () => r(true)))
    if (!free) continue
    await new Promise<void>((r) => s.close(() => r()))
    return port
  }
}

// ---- a place to fetch from

/**
 * The made-up engine: hears as `heard` does. The model's tokens say what each word is, written backwards (so that a word
 * found on disk was put there by the server), and how it behaves.
 */
const ENGINE = `
const { readFileSync } = require("node:fs")
const { getPriority } = require("node:os")
class OfflineRecognizer {
  constructor(c) {
    this.t = JSON.parse(readFileSync(c.modelConfig.tokens, "utf8"))
    this.threads = c.modelConfig.numThreads
    if (this.t.dies === "at the start") process.exit(3)
    if (this.t.dies === "loading for ever") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
  }
  createStream() { return { acceptWaveform: function (w) { this.s = w.samples } } }
  decode(x) {
    const out = []
    let last = 0
    for (let at = 0; at + 320 <= x.s.length; at += 320) {
      let top = 0
      for (let i = at; i < at + 320; i++) top = Math.max(top, Math.abs(x.s[i]))
      const n = Math.round((top * 32768) / 100)
      if (n !== last && n > 0) out.push(n)
      last = n
    }
    if (out.includes(66)) process.exit(4)
    if (out.includes(67)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
    x.words = out.map((n) => {
      if (n === 90) return Object.keys(process.env).sort().join(",") || "none"
      if (n === 91) return "threads" + this.threads
      if (n === 92) return "pid" + process.pid
      if (n === 93) return readFileSync("/proc/self/limits", "utf8").split("\\n").find((l) => l.startsWith("Max core")).replace(/\\s+/g, " ")
      const w = (this.t.words || {})[n]
      return w ? [...w].reverse().join("") : "w" + n
    }).join(" ")
  }
  getResult(x) { return { text: x.words } }
}
module.exports = { OfflineRecognizer }
`

export interface Place {
  release: SpeechRelease
  /** Paths asked for, in order. */
  asked: string[]
  /** Changes how one path is answered. */
  answer: Map<string, (req: IncomingMessage, res: ServerResponse, body: Buffer) => void>
  bytes: number
}

export async function fetchPlace(t: T, tokens: object = {}, version = "made-up-1"): Promise<Place> {
  const dir = tempDir(t as never, "place")
  const files = new Map<string, Buffer>()
  const pack = (name: string, tree: Record<string, string>): Buffer => {
    for (const [f, text] of Object.entries(tree)) {
      mkdirSync(dirname(join(dir, name, f)), { recursive: true })
      writeFileSync(join(dir, name, f), text)
    }
    execFileSync("tar", ["-czf", join(dir, `${name}.tgz`), "-C", dir, name])
    return readFileSync(join(dir, `${name}.tgz`))
  }
  files.set("/engine.tgz", pack("package", { "package.json": '{"name":"sherpa-onnx-node","main":"main.js"}', "main.js": ENGINE }))
  files.set("/model.tgz", pack("parakeet", { "encoder.int8.onnx": "encoder", "decoder.int8.onnx": "decoder", "joiner.int8.onnx": "joiner", "tokens.txt": JSON.stringify(tokens) }))
  const place: Place = { release: null as never, asked: [], answer: new Map(), bytes: 0 }
  const http = createHttp((req, res) => {
    const path = req.url!
    place.asked.push(path)
    const body = files.get(path) ?? Buffer.from("no")
    const other = place.answer.get(path)
    if (other) return other(req, res, body)
    res.writeHead(files.has(path) ? 200 : 404, { "content-length": body.length })
    res.end(body)
  })
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r))
  t.after(() => {
    http.closeAllConnections()
    http.close()
  })
  const at = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
  const piece = (path: string, into: string) => ({
    url: at + path,
    origins: [at],
    bytes: files.get(path)!.length,
    algorithm: "sha256" as const,
    digest: createHash("sha256").update(files.get(path)!).digest("hex"),
    into,
  })
  place.release = { version, credit: "Speech model: made up.\nProgram that runs it: made up too.", languages: ["en"], pieces: [piece("/engine.tgz", "node_modules/sherpa-onnx-node"), piece("/model.tgz", "model")] }
  place.bytes = place.release.pieces.reduce((n, p) => n + p.bytes, 0)
  return place
}

// ---- the channel's door and a phone at it

export interface Phone {
  frames: any[]
  closedWith: number | null
  start(takeId?: string, more?: object): void
  hear(pcm: Uint8Array): void
  /** Once it listens: sound in pieces of a tenth of a second, the clock going with it. */
  speak(pcm: Buffer, time: FakeTime): Promise<void>
  stop(keep?: boolean, takeId?: string): void
  raw(d: string | Uint8Array): void
  hangUp(code?: number): void
  of(type: string): any[]
  over(ms?: number): Promise<any>
}

/** The way in as speaking sees it: it says which certificate a connection came with, and lets in whoever brings a good pass. */
export class FakeDoor implements SpeechDoor {
  #use: UseSpeechPass | null = null
  #speech: Upkeep["speech"] | null = null
  /** The connection that asks for a pass is closing. */
  gone = false
  queued = 0
  /** The certificate every connection of these tests comes with. */
  readonly certificate = "c0".repeat(32)
  readonly connections = { openOn: (_connectionId: string) => (this.gone ? null : { fingerprint: this.certificate }) }
  openSpeech(use: UseSpeechPass): void {
    this.#use = use
  }
  /** Hands itself over, as whoever joins the pieces does. */
  join(upkeep: Upkeep): void {
    this.#speech = upkeep.speech
    upkeep.speech.listenOn(this)
  }
  /** Tries a pass; null: it is refused. Else how the channel is opened. */
  enter(pass: string, deviceId = "dev-91c4e2", certificate = this.certificate): (() => Phone) | null {
    const open = this.#use!(pass, { deviceId, certificateFingerprint: certificate })
    return open && (() => this.#phone(open, deviceId))
  }
  /** A phone let in with a pass of its own. */
  phone(deviceId = "dev-91c4e2"): Phone {
    return this.enter(this.#speech!.passFor({ deviceId, certificateFingerprint: this.certificate }).pass, deviceId)!()
  }
  #phone(open: (socket: LiveSocket) => LiveEnd, deviceId: string): Phone {
    let end: LiveEnd | null = null
    const p: Phone = {
      frames: [],
      closedWith: null,
      start: (takeId = "take-1", more = {}) => p.raw(JSON.stringify({ type: "speech.start", takeId, rate: 16000, ...more })),
      hear: (pcm) => {
        for (let at = 0; at < pcm.length; at += SECOND) p.raw(pcm.subarray(at, at + SECOND))
      },
      async speak(pcm, time) {
        // The made-up clock isn't to run past what is waited for in real time.
        await until(() => p.of("speech.ready").length > 0 || p.closedWith !== null, 30_000, "ready")
        for (let at = 0; at < pcm.length; at += 3_200) {
          p.raw(pcm.subarray(at, at + 3_200))
          await time.advance(100)
        }
      },
      stop: (keep = true, takeId = "take-1") => p.raw(JSON.stringify({ type: "speech.stop", takeId, keep })),
      raw: (d) => {
        if (p.closedWith === null) end!.frame(d)
      },
      hangUp: (code = 1000) => {
        if (p.closedWith !== null) return
        p.closedWith = code
        end!.closed(code)
      },
      of: (type) => p.frames.filter((f) => f.type === type),
      over: async (ms = 30_000) => {
        await until(() => p.closedWith !== null, ms, `the end of the take (${p.frames.map((f) => f.type).join(" ")})`)
        return p.frames.at(-1)
      },
    }
    const socket: LiveSocket = {
      connectionId: `s-${Math.random().toString(36).slice(2, 8)}`,
      deviceId,
      send: (text) => {
        if (p.closedWith === null) p.frames.push(JSON.parse(text))
      },
      unsentBytes: () => this.queued,
      close: (code) => p.hangUp(code),
    }
    end = open(socket)
    return p
  }
}

// ---- all of it on the real live core

export interface Speaking {
  root: string
  time: FakeTime
  core: LiveCore
  upkeep: Upkeep
  door: FakeDoor
  app(deviceId?: string): FakeApp
  state(): any
  /** Waits until the picture's state is of this kind. */
  became(kind: string): Promise<any>
  /** Every state told, in order. */
  told: any[]
  stop(): void
}

export async function speaking(t: T, o: SpeechOptions = {}, more: { root?: string } = {}): Promise<Speaking> {
  const door = new FakeDoor()
  const w = await wholeFor(t, {
    ...more,
    // Swap stays as it is unless a test stands in for what turns it off: no service of this computer's is started.
    speech: { foundPort: await freePort(), release: null, memory: () => 8 * 2 ** 30, freeDisk: () => 50 * 2 ** 30, withoutSwap: null, ...o },
    joined: (upkeep) => door.join(upkeep),
  })
  await w.upkeep.speech!.looked()
  const told: any[] = []
  const put = w.core.picture.setSpeech.bind(w.core.picture)
  w.core.picture.setSpeech = (x) => (told.push(x.state), put(x))
  let stopped = false
  const state = () => (w.core.picture.view().speech as any)?.state
  const s: Speaking = {
    root: w.root, time: w.time, core: w.core, upkeep: w.upkeep, door, told,
    app: (id) => new FakeApp(w.core, id),
    state,
    became: async (kind) => {
      await until(() => state()?.kind === kind, 30_000, `${kind} (it is ${JSON.stringify(state())})`)
      return state()
    },
    stop: () => {
      if (stopped) return
      stopped = true
      w.upkeep.stop()
      w.core.stop()
    },
  }
  t.after(async () => {
    s.stop()
    await w.upkeep.logs.flushed()
    await w.upkeep.speech!.settled()
  })
  return s
}

/** One whose own recogniser is fetched and in place. */
export async function withOwn(t: T, tokens: object = {}, o: SpeechOptions = {}): Promise<Speaking & { place: Place; phone1: FakeApp }> {
  const place = await fetchPlace(t, tokens)
  const s = await speaking(t, { release: place.release, ...o })
  const a = await s.app().ask("speech.fetch", { bytes: place.bytes })
  if (!a.ok) throw new Error(JSON.stringify(a))
  await s.became("ready")
  return {
    ...s,
    place,
    // A connection of its own each time: one is closed after a minute of silence, and the tests move the clock by more.
    get phone1() {
      return s.app()
    },
  }
}
