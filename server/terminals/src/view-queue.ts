/**
 * What one viewer of a terminal is given, in its order: a picture of the whole screen, then what the terminal wrote since that picture was taken.
 *
 * Taking a picture takes a moment, and the terminal goes on writing. What it writes then is in no picture and must not come before this one, so it
 * waits in a queue that is this viewer's alone. A viewer that can't keep up falls behind: it is given nothing more until it asks for a new
 * picture, which is less than all it missed. Used by the berth (frames, for each client) and by a phone's channel (text, for its app).
 */
export type Stage =
  /** Has asked for no picture. */
  | "idle"
  /** One is being taken; what comes meanwhile waits. */
  | "picture"
  /** Is given everything as it comes. */
  | "live"
  /** Couldn't keep up; is given nothing until the next picture. */
  | "behind"

export class ViewQueue<T> {
  readonly #give: (item: T) => void
  #stage: Stage = "idle"
  #waiting: T[] = []
  #picture = 0

  constructor(give: (item: T) => void) {
    this.#give = give
  }

  get stage(): Stage {
    return this.#stage
  }

  /** A picture is being taken now. `first`: what must come right after it. Returns its number, for `pictureTaken`. */
  takePicture(first: T[] = []): number {
    this.#stage = "picture"
    this.#waiting = first
    return ++this.#picture
  }

  /**
   * That picture is there: `send` gives it, and what waited follows. Nothing happens, and it says false, when a newer one was begun or this viewer
   * fell behind meanwhile: what came between the two is in the newer one and nowhere else.
   */
  pictureTaken(which: number, send: () => void): boolean {
    if (this.#stage !== "picture" || which !== this.#picture) return false
    send()
    const waited = this.#waiting
    this.#waiting = []
    this.#stage = "live"
    for (const item of waited) this.offer(item)
    return true
  }

  /** Something the terminal wrote. */
  offer(item: T): void {
    if (this.#stage === "picture") this.#waiting.push(item)
    else if (this.#stage === "live") this.#give(item)
  }

  /** Everything there is, from the first byte on, is still to come: no picture is needed. */
  goLive(): void {
    this.#stage = "live"
  }

  fallBehind(): void {
    this.#stage = "behind"
    this.#waiting = []
  }
}
