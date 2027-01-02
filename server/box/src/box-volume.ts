/**
 * The volume an agent's sign-in for isolated sessions lies in (DESIGN §10.21), one for each agent: made, asked whose it is, given its
 * one file, empty, and deleted. What lies in it is never opened, copied or listed; nothing here or anywhere brings anything out of it.
 */
import { LABEL_SERVER, labelArgs, onceName } from "./container.ts"
import { shellArgs } from "./door/containers.ts"
import type { DockerResult, DockerStep } from "./ports.ts"
import { isObj, newRef } from "./util.ts"
import { SAYS } from "./words.ts"
import { BOX_DOCKER_OLDEST } from "./values.ts"

/** The same, as an older command or an older daemon behind a newer command says it. */
const NO_SUBPATH = /unexpected key '?volume-subpath|Subpath"?.{0,20}(needs|requires) API/i
/** Docker answers at once or is busy; making or deleting waits for its disk, and a container has to come up. */
const ASK_MS = 8_000
const MAKE_MS = 20_000
const DELETE_MS = 30_000
const SHELL_MS = 60_000

export interface BoxVolumeOptions {
  /** Its name, and the one file of it. */
  volume: string
  file: string
  docker(args: string[], timeoutMs: number): Promise<DockerResult & { asked: boolean }>
  failed(step: DockerStep): void
  tag: string
  uid: number
  gid: number
  parent: () => string | undefined
  /** Docker's version as it says it; undefined: it doesn't. */
  version: () => string | undefined
  /** The names of its containers now, for the sweep. */
  names: Set<string>
}
/** How it stands with the volume, before anything is done with it. */
export type Stand = { kind: "mine" } | { kind: "none" } | { kind: "refused"; says: string } | { kind: "not_known" }

export class BoxVolume {
  readonly #o: BoxVolumeOptions
  /** The volume this server made sure of since it started, by its making: its one file is there. */
  #sure: string | null = null
  #refusal: string | null = null
  #noSubpath = false

  constructor(o: BoxVolumeOptions) {
    this.#o = o
  }
  /** Why it can't be used here at all, in the person's words; null: nothing is known against it. */
  get refusal(): string | null {
    return this.#refusal
  }

  /**
   * Whether the volume is there and this server's, and, with an image, that its one file is there: the first time since the server
   * started a container makes it where there is none, before anything mounts it.
   */
  async stand(image: string | null, o: { anyDocker?: boolean } = {}): Promise<Stand> {
    const { volume, tag } = this.#o
    const major = Number.parseInt(this.#o.version() ?? "", 10)
    if (!o.anyDocker && (this.#noSubpath || major < BOX_DOCKER_OLDEST)) return this.#refuse(SAYS.box.oldDocker)
    const r = await this.#o.docker(["volume", "inspect", "--format", "{{json .}}", volume], ASK_MS)
    if (r.code !== 0) {
      if (!/No such volume/i.test(r.stderr)) return { kind: "not_known" }
      this.#sure = null
      this.#refusal = null
      return { kind: "none" }
    }
    let v: unknown
    try {
      v = JSON.parse(r.stdout)
    } catch {
      v = null
    }
    if (!isObj(v) || v.Name !== volume) return { kind: "not_known" }
    if (!isObj(v.Labels) || v.Labels[LABEL_SERVER] !== tag) return this.#refuse(SAYS.box.anothers)
    const made = String(v.CreatedAt)
    if (image !== null && this.#sure !== made) {
      const name = onceName(newRef())
      this.#o.names.add(name)
      const shell = await this.#o.docker(shellArgs({ name, image, uid: this.#o.uid, gid: this.#o.gid, parent: this.#o.parent(), volume, file: this.#o.file }, tag), SHELL_MS)
      if (shell.code === 0) this.#o.names.delete(name)
      else await this.rm([name])
      if (shell.code !== 0 || shell.stdout.trim() !== "made") {
        this.#o.failed("volumes")
        return { kind: "not_known" }
      }
      this.#sure = made
    }
    if (!o.anyDocker) this.#refusal = null
    return { kind: "mine" }
  }
  /** Something may have been done to its file: whoever mounts it next has it looked at first. */
  unsure(): void {
    this.#sure = null
  }
  #refuse(says: string): Stand {
    this.#refusal = says
    return { kind: "refused", says }
  }
  /** What Docker said when a container with its file wasn't made: true when this Docker can't mount one file of a volume. */
  olderThanNeeded(stderr: string): boolean {
    if (!NO_SUBPATH.test(stderr)) return false
    this.#noSubpath = true
    this.#refuse(SAYS.box.oldDocker)
    return true
  }

  /** Makes it; one that is there stays as it is, whoever made it, so whoever calls looks again. */
  async make(): Promise<boolean> {
    return (await this.#o.docker(["volume", "create", ...labelArgs(this.#o.tag), this.#o.volume], MAKE_MS)).code === 0
  }
  async delete(): Promise<boolean> {
    const gone = await this.#o.docker(["volume", "rm", this.#o.volume], DELETE_MS)
    if (gone.code !== 0 && !/No such volume/i.test(gone.stderr)) {
      this.#o.failed("volumes")
      return false
    }
    this.#sure = null
    this.#refusal = null
    return true
  }
  async rm(names: string[]): Promise<void> {
    for (const n of names) {
      const r = await this.#o.docker(["rm", "-f", "-v", n], MAKE_MS)
      if (r.code === 0 || /No such container/i.test(r.stderr)) this.#o.names.delete(n)
      else this.#o.failed("remove")
    }
  }
}
