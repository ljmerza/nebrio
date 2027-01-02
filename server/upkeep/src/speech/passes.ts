/**
 * The passes for the speech channel (PROTOCOL §11.6; SAFETY TS-24). Each is good for `PASS_LIFE_MS`, once, for the device that asked and the certificate it
 * asked with: the first try with it uses it up, whoever makes it. A device that is removed loses its passes in that moment. In memory only, by their hash.
 */
import { createHash, randomBytes } from "node:crypto"
import { SPEECH_TAKES_MOST } from "../numbers.ts"
import { PASS_LIFE_MS, type Clock } from "../ports.ts"

/** Whose a pass is. */
export interface PassFor {
  deviceId: string
  certificateFingerprint: string
}

export class SpeechPasses {
  readonly #clock: Clock
  readonly #untilRemoved: (deviceId: string, end: () => void) => () => void
  /** The oldest first. */
  readonly #kept = new Map<string, PassFor & { expiresAt: number; forget: () => void }>()

  /** `untilRemoved`: the live core's; calls `end` in the moment the device is removed, or at once if it was already. */
  constructor(clock: Clock, untilRemoved: (deviceId: string, end: () => void) => () => void) {
    this.#clock = clock
    this.#untilRemoved = untilRemoved
  }

  make({ deviceId, certificateFingerprint }: PassFor): { pass: string; expiresAt: number } {
    const now = this.#clock.now()
    for (const [key, p] of this.#kept) if (now >= p.expiresAt) this.#drop(key)
    // One device needs no more than the takes that can go on: a further pass ends its oldest.
    const mine = [...this.#kept].filter(([, p]) => p.deviceId === deviceId).map(([key]) => key)
    for (const key of mine.slice(0, Math.max(0, mine.length - SPEECH_TAKES_MOST + 1))) this.#drop(key)
    const pass = randomBytes(32).toString("base64url")
    const key = hash(pass)
    const p = { deviceId, certificateFingerprint, expiresAt: now + PASS_LIFE_MS, forget: () => {} }
    this.#kept.set(key, p)
    p.forget = this.#untilRemoved(deviceId, () => void this.#kept.delete(key))
    return { pass, expiresAt: p.expiresAt }
  }

  /** Uses a pass up. Whether it was good; why it wasn't is never said. */
  use(pass: string, by: PassFor): boolean {
    const key = hash(pass)
    const p = this.#kept.get(key)
    this.#drop(key)
    return p !== undefined && p.deviceId === by.deviceId && p.certificateFingerprint === by.certificateFingerprint && this.#clock.now() < p.expiresAt
  }

  /** The server stops: none is good any more. */
  clear(): void {
    for (const key of [...this.#kept.keys()]) this.#drop(key)
  }

  #drop(key: string): void {
    const p = this.#kept.get(key)
    if (this.#kept.delete(key)) p!.forget()
  }
}

const hash = (pass: string): string => createHash("sha256").update(pass, "utf8").digest("hex")
