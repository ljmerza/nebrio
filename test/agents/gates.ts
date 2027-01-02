/** Gates between a test and a program it started: files in a folder, so that they work across processes. */
import { existsSync, mkdirSync, watch, writeFileSync } from "node:fs"
import { join } from "node:path"

const name = (gate: string) => {
  if (!/^[\w-]+$/.test(gate)) throw new Error("a gate's name is a word")
  return gate
}
export class Gates {
  readonly #folder: string
  constructor(folder: string) {
    this.#folder = folder
    mkdirSync(folder, { recursive: true })
  }
  open(gate: string): void {
    writeFileSync(join(this.#folder, `open-${name(gate)}`), "")
  }
  isOpen(gate: string): boolean {
    return existsSync(join(this.#folder, `open-${name(gate)}`))
  }
  /** Says "I am here", then waits until it is opened. */
  async pass(gate: string, stop?: AbortSignal): Promise<void> {
    writeFileSync(join(this.#folder, `at-${name(gate)}`), "")
    await this.#there(`open-${gate}`, stop)
  }
  /** The same, as words for a shell: a script that a fake agent really runs stands at the gate so. It goes on when the folder is gone. */
  shell(gate: string): string {
    const quoted = (file: string) => "'" + join(this.#folder, file).replaceAll("'", "'\\''") + "'"
    return `: > ${quoted(`at-${name(gate)}`)}; while [ -e ${quoted(`at-${gate}`)} ] && [ ! -e ${quoted(`open-${gate}`)} ]; do sleep 0.02; done`
  }
  /** Waits until the other side stands at the gate. */
  reached(gate: string, stop?: AbortSignal): Promise<void> {
    return this.#there(`at-${name(gate)}`, stop)
  }
  #there(file: string, stop?: AbortSignal): Promise<void> {
    const path = join(this.#folder, file)
    return new Promise((done, fail) => {
      if (stop?.aborted) return fail(stop.reason)
      const end = (how: () => void) => {
        watcher.close()
        clearInterval(look)
        stop?.removeEventListener("abort", stopped)
        how()
      }
      const stopped = () => end(() => fail(stop!.reason))
      const seen = () => existsSync(path) && end(done)
      const watcher = watch(this.#folder, seen)
      // Some file systems lose a watch's news; looking now and then costs nothing.
      const look = setInterval(seen, 50)
      stop?.addEventListener("abort", stopped)
      seen()
    })
  }
}
