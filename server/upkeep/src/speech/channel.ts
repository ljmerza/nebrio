/**
 * One opened speech channel: one take, then it closes (PROTOCOL §11.6). The way in has judged the pass and the size of each
 * message; kept here (SAFETY TS-24): `speech.start` comes first and once, four takes at a time, fifteen minutes, no more
 * than a second of sound ahead of the clock beyond the first three, and thirty seconds without sound end it.
 *
 * Sound and words are in this object and nowhere else, and dropped with it (TS-21): what is logged is when, how long and
 * how fast.
 */
import { SPEECH_MAX_CHUNK_BYTES, SPEECH_MAX_SECONDS, SPEECH_RATE } from "../../../../contract/ts/speech.ts"
import { readSpeechFrame, readSpeechSound, writeSpeech, type SpeechServerFrame } from "../../../codec/src/index.ts"
import { type LiveEnd, type LiveSocket } from "../../../live/src/index.ts"
import { capital, FINISHED_WITHIN_MS, inWords, MINUTE, NO_SOUND_MS, READY_WITHIN_MS, SECOND, SOUND_AHEAD_MS, SPEECH_TAKES_MOST } from "../numbers.ts"
import { REMOVED_DEVICE, type Clock, type Timer } from "../ports.ts"
import { openTake, type OpenTake } from "./take.ts"
import { SpeechTrouble, type TroubleWhy } from "./trouble.ts"
import { cutWords, TAKE_WORDS_MAX } from "./words.ts"

const SOUND_PER_MS = (SPEECH_RATE * 2) / SECOND
/** Messages that aren't sound: a take needs two. */
const WORDS_FROM_APP_MOST = 100
/** With eight seconds of sound's worth waiting for the phone, words are left out: the next ones hold them too. */
const QUEUED_MOST = 8 * SPEECH_MAX_CHUNK_BYTES
/** Its work is over, or nothing more is wanted of it. */
const DONE = 1000

export const ALL_TAKEN = `${capital(inWords(SPEECH_TAKES_MOST))} people are speaking to this server already.`
export const SAYS = {
  cannot_listen: "The recogniser didn't start.",
  listener_stopped: "The recogniser stopped.",
  too_slow: "This computer is too busy to listen.",
  too_many: ALL_TAKEN,
  too_long: `${capital(inWords(SPEECH_MAX_SECONDS / (MINUTE / SECOND)))} minutes is the most for one dictation.`,
  too_fast: "More sound came than was spoken.",
} as const
type Why = keyof typeof SAYS

/** What hears one take, chosen at its start. */
export interface Listener {
  by: "found" | "own"
  /** Resolves when it takes sound. */
  ready(): Promise<void>
  read(pcm: Buffer, signal: AbortSignal): Promise<string>
}

export interface ChannelOptions {
  clock: Clock
  timer: Timer
  /** Takes going on now, over all channels. */
  takes: Set<Channel>
  /** Whoever listens now, or null. */
  pick(language?: string): Promise<Listener | null>
  /** The live core's: calls `end` in the moment the device is removed. */
  untilRemoved(deviceId: string, end: () => void): () => void
  /** A take failed for want of the recogniser. */
  troubled(by: Listener["by"] | null): void
  closed(c: Channel): void
  log(event: string, fields?: Record<string, number | boolean>): void
}

export class Channel implements LiveEnd {
  readonly #o: ChannelOptions
  readonly #socket: LiveSocket
  #takeId: string | null = null
  #take: OpenTake | null = null
  #listener: Listener | null = null
  #finishing = false
  #over = false
  #messages = 0
  #bytes = 0
  #n = 0
  /** Time gone by since the start; a clock set back doesn't take any of it away. */
  #spent = 0
  #lastAt = 0
  #times: { ready?: number; words?: number } = {}
  #cancel: () => void
  /** Ends the wait for the recogniser: by then the app has gone on without it. */
  #waited: () => void = () => {}
  #forget: () => void = () => {}

  constructor(o: ChannelOptions, socket: LiveSocket) {
    this.#o = o
    this.#socket = socket
    this.#cancel = o.timer.after(NO_SOUND_MS, () => this.#idle())
  }

  /** Called once the channel is known to whoever keeps it. */
  open(): void {
    this.#forget = this.#o.untilRemoved(this.#socket.deviceId, () => this.end(REMOVED_DEVICE))
    if (this.#over) this.#forget()
  }

  /** Whether the server's own recogniser is needed for it. */
  usesOwn(): boolean {
    return this.#takeId !== null && this.#listener?.by !== "found"
  }

  frame(data: string | Uint8Array): void {
    if (this.#over) return
    if (typeof data !== "string") return this.#sound(data)
    if (++this.#messages > WORDS_FROM_APP_MOST) return this.end(DONE)
    const f = readSpeechFrame(data)
    if (f.kind !== "speech") return
    if (f.frame.type === "speech.start") {
      if (this.#takeId === null) this.#start(f.frame.takeId, f.frame.language)
    } else if (f.frame.takeId === this.#takeId && !this.#finishing) {
      if (f.frame.keep) void this.#finish()
      else {
        this.#log("speech_take_dropped")
        this.end(DONE)
      }
    }
  }

  closed(): void {
    if (!this.#over) this.#log("speech_take_left")
    this.#end()
  }

  /** Ends it without a word to the app. */
  end(code: number): void {
    if (this.#over) return
    this.#end()
    this.#socket.close(code)
  }

  #end(): void {
    if (this.#over) return
    this.#over = true
    this.#cancel()
    this.#waited()
    this.#forget()
    this.#take?.drop()
    this.#take = null
    this.#o.takes.delete(this)
    this.#o.closed(this)
  }

  #elapsed(): number {
    const now = this.#o.clock.now()
    this.#spent += Math.max(0, now - this.#lastAt)
    this.#lastAt = now
    return this.#spent
  }

  #log(event: string): void {
    if (this.#takeId === null) return
    const { ready, words } = this.#times
    this.#o.log(event, {
      seconds: Math.round(this.#bytes / SOUND_PER_MS / SECOND),
      tookMs: this.#elapsed(),
      ...(ready !== undefined ? { readyMs: ready } : {}),
      ...(words !== undefined ? { firstWordsMs: words } : {}),
      ...(this.#listener ? { found: this.#listener.by === "found" } : {}),
    })
  }

  #send(f: SpeechServerFrame): void {
    this.#socket.send(writeSpeech(f))
  }

  #fail(why: Why, says: string = SAYS[why], look = true): void {
    if (this.#over) return
    this.#log(`speech_take_failed.${why}`)
    this.#send({ type: "speech.failed", takeId: this.#takeId!, why, says })
    const by = this.#listener?.by ?? null
    this.end(DONE)
    if (look && (why === "cannot_listen" || why === "listener_stopped")) this.#o.troubled(by)
  }

  #idle(): void {
    if (this.#takeId === null) return this.end(DONE)
    this.#fail("listener_stopped", "Take the microphone back to go on: end the call that has it, unmute it or uncover it. The words so far stay in the message box.")
  }

  #start(takeId: string, language?: string): void {
    this.#takeId = takeId
    this.#lastAt = this.#o.clock.now()
    if (this.#o.takes.size >= SPEECH_TAKES_MOST) return this.#fail("too_many")
    this.#o.takes.add(this)
    const picked = this.#o.pick(language).then((l) => {
      if (!l) throw new SpeechTrouble("cannot_listen", true)
      this.#listener = l
      return l
    })
    // The sound that comes meanwhile waits in the take until there is somebody to hear it.
    this.#take = openTake(
      async (pcm, signal) => (await picked).read(pcm, signal),
      (heard, guess) => this.#words(heard, guess),
      (e) => this.#fail(whyOf(e)),
    )
    // It goes on loading: the next take finds it there.
    this.#waited = this.#o.timer.after(READY_WITHIN_MS, () => this.#fail("cannot_listen", SAYS.cannot_listen, false))
    picked
      .then((l) => l.ready())
      .then(() => {
        this.#waited()
        if (this.#over || this.#finishing) return
        this.#times.ready = this.#elapsed()
        this.#send({ type: "speech.ready", takeId })
      })
      .catch((e: Error) => this.#fail(whyOf(e)))
  }

  #sound(data: Uint8Array): void {
    // Nothing is heard before somebody said what for.
    if (this.#takeId === null) return this.end(DONE)
    if (this.#finishing) return
    const s = readSpeechSound(data)
    if (s.kind !== "sound") return
    this.#cancel()
    this.#cancel = this.#o.timer.after(NO_SOUND_MS, () => this.#idle())
    this.#bytes += s.sound.byteLength
    if (this.#bytes > (this.#elapsed() + SOUND_AHEAD_MS) * SOUND_PER_MS) return this.#fail("too_fast")
    // A copy: what came may be part of the network's own memory.
    if (!this.#take!.hear(Buffer.from(s.sound))) this.#fail("too_long")
  }

  #words(heard: string, guess: string): void {
    if (this.#over || this.#finishing || this.#socket.unsentBytes() > QUEUED_MOST) return
    this.#times.words ??= this.#elapsed()
    this.#send({ type: "speech.words", takeId: this.#takeId!, n: ++this.#n, heard: cutWords(heard, TAKE_WORDS_MAX), guess: cutWords(guess, TAKE_WORDS_MAX) })
  }

  async #finish(): Promise<void> {
    this.#finishing = true
    this.#waited()
    this.#cancel()
    this.#cancel = this.#o.timer.after(FINISHED_WITHIN_MS, () => this.#fail("too_slow"))
    try {
      const text = await this.#take!.finish()
      if (this.#over) return
      this.#log("speech_take_done")
      this.#send({ type: "speech.done", takeId: this.#takeId!, text: cutWords(text, TAKE_WORDS_MAX) })
      this.end(DONE)
    } catch (e) {
      this.#fail(whyOf(e as Error))
    }
  }
}

const whyOf = (e: Error): TroubleWhy => (e instanceof SpeechTrouble ? e.why : "listener_stopped")
