/** Why listening can't go on, in the words of `speech.failed`. */
export type TroubleWhy = "cannot_listen" | "listener_stopped" | "too_slow"

export class SpeechTrouble extends Error {
  readonly why: TroubleWhy
  /** The recogniser itself ended: asking it the same again is no use. */
  readonly last: boolean
  constructor(why: TroubleWhy, last = false) {
    super(why)
    this.why = why
    this.last = last
  }
}
