/**
 * A recogniser already on the computer, asked in the open protocol of home automation (Wyoming):
 * each message is a line of JSON saying how much data and payload follow it. Only ever on this computer (SAFETY TS-23): what
 * is handed in is a port, never an address. What it answers is held to be hostile until cleaned (`words.ts`).
 */
import { connect } from "node:net"
import { SPEECH_MAX_CHUNK_BYTES, SPEECH_RATE } from "../../../../contract/ts/speech.ts"
import { SECOND } from "../numbers.ts"
import type { Timer } from "../ports.ts"
import { SpeechTrouble } from "./trouble.ts"
import { cleanWords } from "./words.ts"

const HOST = "127.0.0.1"
/** The protocol's usual place for a recogniser (PROTOCOL §11.6). */
export const WYOMING_PORT = 10300
/** It answers from memory: whoever needs longer than this isn't one. */
const ASK_MS = 1.5 * SECOND
/** A reading of 30 s of sound on a small computer takes 5 s: four times that. */
const READ_MS = 20 * SECOND
/** The most it may answer to one question. */
const ANSWER_MOST = 16 * 1024 * 1024
/** A line that says nothing but lengths is short. */
const HEAD_MOST = 1024 * 1024
/** What it tells of itself is read this far: more programs and models than a computer has. */
const TOLD_MOST = 50
/** As many languages as the wire takes, and as long as it takes one. */
const LANGUAGES_MOST = 200
const LANGUAGE_LONGEST = 35

export interface Found {
  /** What it says it knows; empty when it doesn't say. */
  languages: string[]
}

/** One message. */
export function wyoming(type: string, data?: object, payload?: Uint8Array): Buffer {
  const d = data ? Buffer.from(JSON.stringify(data)) : Buffer.alloc(0)
  const head: Record<string, unknown> = { type, version: "1.5.2" }
  if (d.length) head.data_length = d.length
  if (payload?.length) head.payload_length = payload.length
  return Buffer.concat([Buffer.from(JSON.stringify(head) + "\n"), d, payload ?? Buffer.alloc(0)])
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)
const length = (v: unknown): number => (v === undefined || v === null ? 0 : typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : NaN)

/** Sends `out` and answers the data of the first `want` message to come back. */
function ask(port: number, out: Buffer[], want: string, o: { ms: number; timer: Timer; signal?: AbortSignal }): Promise<Obj> {
  return new Promise((resolve, reject) => {
    const s = connect({ host: HOST, port })
    let parts: Buffer[] = []
    let size = 0
    /** Nothing can be read before this much is there. */
    let need = 1
    let over = false
    const end = (e: Error | null, data?: Obj) => {
      if (over) return
      over = true
      cancel()
      o.signal?.removeEventListener("abort", stop)
      s.destroy()
      parts = []
      if (e) reject(e)
      else resolve(data!)
    }
    const bad = () => end(new SpeechTrouble("listener_stopped"))
    const stop = () => end(new SpeechTrouble("listener_stopped", true))
    const cancel = o.timer.after(o.ms, () => end(new SpeechTrouble("too_slow")))
    s.on("error", bad)
    s.on("close", bad)
    if (o.signal?.aborted) return stop()
    o.signal?.addEventListener("abort", stop)
    s.on("connect", () => {
      for (const b of out) s.write(b)
    })
    s.on("data", (b: Buffer) => {
      if (over) return
      parts.push(b)
      size += b.length
      if (size > ANSWER_MOST) return bad()
      if (size < need) return
      let got = Buffer.concat(parts)
      for (;;) {
        const nl = got.indexOf(10)
        if (nl < 0) {
          if (got.length > HEAD_MOST) return bad()
          need = 1
          break
        }
        let head: unknown
        try {
          head = JSON.parse(got.subarray(0, nl).toString("utf8"))
        } catch {
          return bad()
        }
        if (!isObj(head)) return bad()
        const dl = length(head.data_length)
        const whole = nl + 1 + dl + length(head.payload_length)
        if (!(whole <= ANSWER_MOST)) return bad()
        if (got.length < whole) {
          need = whole
          break
        }
        if (head.type === want) {
          let data = isObj(head.data) ? head.data : {}
          if (dl) {
            try {
              const more: unknown = JSON.parse(got.subarray(nl + 1, nl + 1 + dl).toString("utf8"))
              if (isObj(more)) data = { ...data, ...more }
            } catch {
              return bad()
            }
          }
          return end(null, data)
        }
        got = got.subarray(whole)
      }
      parts = [got]
      size = got.length
    })
  })
}

/** Whether a recogniser answers there now. No sound is sent. */
export async function lookFor(port: number, timer: Timer): Promise<Found | null> {
  let info: Obj
  try {
    info = await ask(port, [wyoming("describe")], "info", { ms: ASK_MS, timer })
  } catch {
    return null
  }
  if (!Array.isArray(info.asr) || info.asr.length === 0) return null
  const languages = new Set<string>()
  for (const program of info.asr.slice(0, TOLD_MOST)) {
    for (const model of isObj(program) && Array.isArray(program.models) ? program.models.slice(0, TOLD_MOST) : []) {
      for (const l of isObj(model) && Array.isArray(model.languages) ? model.languages.slice(0, LANGUAGES_MOST) : []) {
        if (typeof l === "string" && l.length <= LANGUAGE_LONGEST && /^[A-Za-z]{2,8}(?:[-_][A-Za-z0-9]{1,8})*$/.test(l) && languages.size < LANGUAGES_MOST) languages.add(l.replaceAll("_", "-"))
      }
    }
  }
  return { languages: [...languages] }
}

/** The one of its languages that the phone's is, or undefined: one it doesn't know isn't asked for. */
export function languageOf(hint: string | undefined, known: readonly string[]): string | undefined {
  if (hint === undefined) return undefined
  const lower = hint.toLowerCase()
  return known.find((l) => l.toLowerCase() === lower) ?? known.find((l) => l.toLowerCase() === lower.split(/[-_]/)[0])
}

/** The readings of one found recogniser: one after another, whoever asks. */
export class FoundReadings {
  readonly #port: number
  readonly #timer: Timer
  #before: Promise<unknown> = Promise.resolve()

  constructor(port: number, timer: Timer) {
    this.#port = port
    this.#timer = timer
  }

  read(pcm: Buffer, signal: AbortSignal, language?: string): Promise<string> {
    const mine = this.#before.then(async () => {
      const format = { rate: SPEECH_RATE, width: 2, channels: 1 }
      const out = [wyoming("transcribe", language !== undefined ? { language } : {}), wyoming("audio-start", format)]
      for (let i = 0; i < pcm.length; i += SPEECH_MAX_CHUNK_BYTES) out.push(wyoming("audio-chunk", format, pcm.subarray(i, i + SPEECH_MAX_CHUNK_BYTES)))
      out.push(wyoming("audio-stop"))
      const said = await ask(this.#port, out, "transcript", { ms: READ_MS, timer: this.#timer, signal })
      return typeof said.text === "string" ? cleanWords(said.text) : ""
    })
    this.#before = mine.catch(() => {})
    return mine
  }
}
