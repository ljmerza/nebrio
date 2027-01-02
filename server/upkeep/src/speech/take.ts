/**
 * One take, read twice over (DESIGN §10.6): quickly, for a guess on the screen, and with care, for what counts as heard. Words that
 * were heard stay as they are shown: a full stop that may still go is left to the guess. The finished text hears a short
 * last piece again together with the piece before it, where the computer is quick enough. A recogniser that ended isn't
 * asked again.
 */

import { SPEECH_MAX_SECONDS, SPEECH_RATE } from "../../../../contract/ts/speech.ts"
import { CAREFUL_FROM_MS, QUICK_READING_MS, SECOND } from "../numbers.ts"

const SOUND_PER_MS = (SPEECH_RATE * 2) / SECOND
/** Short enough to tell a pause between two words from a voice. */
const FRAME_MS = 20
const FRAME = FRAME_MS * SOUND_PER_MS

export const takeLimits = {
  /** The least new sound worth another quick reading. */
  everyMs: QUICK_READING_MS,
  /** What quick readings start after: a short pause once this long, or the quietest moment by `quickLongestMs`. */
  quickMs: 4_000,
  quickLongestMs: 8_000,
  quickPauseMs: 240,
  /** A piece this long ends at its next pause; one with no pause ends at its quietest moment by `longestMs`: recognisers read at most 30 s at once. */
  settleMs: CAREFUL_FROM_MS,
  longestMs: 28_000,
  pauseMs: 500,
  takeMs: SPEECH_MAX_SECONDS * SECOND,
  /** Hearing the last two pieces together may take this long: the finished text is wanted in a second, and has five. */
  togetherMs: 3_000,
}

/** The loudness of [pcm], a value for each 20 ms (root mean square, so between 0 and 32767). */
export function loudness(pcm: Buffer): number[] {
  const out: number[] = []
  for (let at = 0; at + FRAME <= pcm.length; at += FRAME) {
    let sum = 0
    for (let i = at; i < at + FRAME; i += 2) sum += pcm.readInt16LE(i) ** 2
    out.push(Math.sqrt(sum / (FRAME / 2)))
  }
  return out
}

/** Quiet is measured against the piece itself: a room's hum isn't a voice, and a soft voice isn't a pause. */
function quietLine(loud: number[]): number {
  const s = [...loud].sort((a, b) => a - b)
  const floor = s[Math.floor(s.length * 0.1)] ?? 0
  const voice = s[Math.floor(s.length * 0.9)] ?? 0
  return Math.max(60, floor + (voice - floor) * 0.15)
}

type Cut = { settleMs: number; longestMs: number; pauseMs: number }

/** Where a piece this long is cut, in bytes: the middle of its last pause, else (once it is `longestMs` long) its quietest moment; null to let it grow. */
export function cutAt(pcm: Buffer, by: Cut = takeLimits): number | null {
  if (pcm.length < by.settleMs * SOUND_PER_MS) return null
  const loud = loudness(pcm)
  const line = quietLine(loud)
  const need = by.pauseMs / FRAME_MS
  // Not in its first third: what's left before the cut has to be worth reading by itself.
  const first = Math.floor(loud.length / 3)
  for (let end = loud.length; end > first; end--) {
    if (loud[end - 1]! >= line) continue
    let start = end
    while (start > first && loud[start - 1]! < line) start--
    if (end - start >= need) return Math.floor((start + end) / 2) * FRAME
    end = start + 1
  }
  if (pcm.length < by.longestMs * SOUND_PER_MS) return null
  const span = 10
  let best = first
  let least = Infinity
  for (let i = first; i + span <= loud.length; i++) {
    let sum = 0
    for (let k = i; k < i + span; k++) sum += loud[k]!
    if (sum < least) {
      least = sum
      best = i + span / 2
    }
  }
  return best * FRAME
}

/** Whether [pcm] ends in a pause: the voice stopped at least [takeLimits.pauseMs] ago. */
export function endsQuiet(pcm: Buffer): boolean {
  const loud = loudness(pcm)
  const need = takeLimits.pauseMs / FRAME_MS
  if (loud.length <= need) return false
  const line = quietLine(loud)
  return loud.slice(-need).every((l) => l < line) && loud.some((l) => l >= line)
}

/** Whether nothing was said after [from], a place in a pause. Strict: anything over the pause's own hush counts as said. */
export function stillQuiet(pcm: Buffer, from: number): boolean {
  const pause = loudness(pcm.subarray(Math.max(0, from - takeLimits.pauseMs * SOUND_PER_MS), from)).sort((a, b) => a - b)
  const line = Math.max(60, (pause[pause.length >> 1] ?? 0) * 2)
  // The last part of a frame is looked at too.
  const rest = pcm.subarray(from)
  return loudness(Buffer.concat([rest, Buffer.alloc((FRAME - (rest.length % FRAME)) % FRAME)])).every((l) => l < line)
}

/** The full stop a recogniser puts where a piece was cut in the middle of a sentence. */
const LAST_STOP = /(?<!\.)\.$/

/** Two pieces' words together: that full stop goes when the next piece carries on in lower case. */
export const joinWords = (a: string, b: string): string => (a && b ? `${/^\p{Ll}/u.test(b) ? a.replace(LAST_STOP, "") : a} ${b}` : a || b)

export interface OpenTake {
  /** False once the take is longer than one may be. */
  hear(pcm: Buffer): boolean
  /** Every word of the take, from careful readings only. One that failed on the way is tried once more here, on the same sound. */
  finish(): Promise<string>
  drop(): void
}

/**
 * One take: `hear` what the microphone gives, `finish` when the person is done. `say` gets the words heard so far and
 * the guess at those after them, to be shown one right after the other. `fail` is told when two readings in a row failed, or one with
 * `last` set.
 */
export function openTake(read: (pcm: Buffer, signal: AbortSignal) => Promise<string>, say: (heard: string, guess: string) => void, fail: (e: Error) => void = () => {}, now: () => number = () => performance.now()): OpenTake {
  const gone = new AbortController()
  let parts: Buffer[] = []
  let size = 0
  let total = 0
  let readSize = 0
  let heard = ""
  let guess = ""
  /** The sound of the piece heard last, and the words before it: heard again with a short last piece. */
  let lastHeard: { before: string; pcm: Buffer; tookMs: number } | null = null
  /** The words of the piece up to [quickAt], which quick readings go on from. */
  let soft = ""
  let quickAt = 0
  /** The last careful reading of the whole piece: it ends in a pause. */
  let whole: { words: string; size: number } | null = null
  let busy: Promise<void> | null = null
  let ending = false
  let faults = 0

  const piece = (): Buffer => {
    if (parts.length > 1) parts = [Buffer.concat(parts)]
    return parts[0] ?? Buffer.alloc(0)
  }

  async function step(): Promise<void> {
    const pcm = piece()
    const cut = cutAt(pcm)
    if (cut !== null) {
      const began = now()
      const words = await read(pcm.subarray(0, cut), gone.signal)
      const rest = piece().subarray(cut)
      lastHeard = { before: heard, pcm: Buffer.from(pcm.subarray(0, cut)), tookMs: now() - began }
      // A copy: the piece that was heard can be let go of.
      parts = [Buffer.from(rest)]
      size = rest.length
      heard = joinWords(heard, words)
      soft = ""
      quickAt = 0
      whole = null
      readSize = 0
      guess = ""
      // What was said since is read at once, and shown with it: words on the screen don't go and come back.
      if (size >= takeLimits.everyMs * SOUND_PER_MS) return
    } else if (whole && stillQuiet(pcm, whole.size)) {
      readSize = pcm.length
      return
    } else if (endsQuiet(pcm)) {
      readSize = pcm.length
      soft = await read(pcm, gone.signal)
      quickAt = pcm.length
      whole = { words: soft, size: pcm.length }
      guess = soft
    } else {
      readSize = pcm.length
      const since = pcm.subarray(quickAt)
      const by = { settleMs: takeLimits.quickMs, longestMs: takeLimits.quickLongestMs, pauseMs: takeLimits.quickPauseMs }
      const at = cutAt(since, by)
      if (at !== null) {
        soft = joinWords(soft, await read(since.subarray(0, at), gone.signal))
        quickAt += at
        readSize = quickAt
        if (since.length - at >= takeLimits.everyMs * SOUND_PER_MS) return
        guess = soft
      } else guess = joinWords(soft, await read(since, gone.signal))
    }
    if (gone.signal.aborted || ending) return
    const stays = heard.replace(LAST_STOP, "")
    say(stays, joinWords(heard, guess).slice(stays.length))
  }

  function next(): void {
    if (busy || ending || faults > 1 || gone.signal.aborted) return
    if (size - readSize < takeLimits.everyMs * SOUND_PER_MS) return
    busy = step()
      .then(
        () => {
          faults = 0
        },
        (e: Error & { last?: boolean }) => {
          readSize = 0 // The same sound again, at once.
          faults = e.last ? 2 : faults + 1
          if (faults > 1 && !ending && !gone.signal.aborted) fail(e)
        },
      )
      .then(() => {
        busy = null
        next()
      })
  }

  return {
    hear(pcm) {
      if (ending || gone.signal.aborted) return true
      if (total + pcm.length > takeLimits.takeMs * SOUND_PER_MS) return false
      parts.push(pcm)
      size += pcm.length
      total += pcm.length
      next()
      return true
    },
    async finish() {
      ending = true
      await busy
      const pcm = piece()
      if (pcm.length === 0) return heard
      const done = whole && stillQuiet(pcm, whole.size) ? whole.words : null
      // Nothing more was said, or it is long enough by itself: no need to hear the piece before it again. Nor is there time
      // on a computer as slow as this one was with that piece.
      const inTime = lastHeard !== null && (lastHeard.tookMs * (lastHeard.pcm.length + pcm.length)) / lastHeard.pcm.length <= takeLimits.togetherMs
      if (lastHeard && inTime && done !== "" && pcm.length < takeLimits.settleMs * SOUND_PER_MS) return joinWords(lastHeard.before, await read(Buffer.concat([lastHeard.pcm, pcm]), gone.signal))
      return joinWords(heard, done ?? (await read(pcm, gone.signal)))
    },
    drop() {
      gone.abort()
      parts = []
      lastHeard = null
    },
  }
}
