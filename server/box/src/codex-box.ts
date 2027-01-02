/**
 * Containers for Codex (DESIGN §10.21, SAFETY TS-86, TS-90, TS-107), behind the interface Codex's own piece asks
 * for (its `BoxContainers`): only this speaks to Docker, only that piece speaks to Codex. Of the volume Codex signs in to, only the one file it
 * keeps its sign-in in is ever mounted; the rest of its folder is a volume of that session's alone, or an empty one that goes with the container.
 */
import fs from "node:fs"
import path from "node:path"
import { boxVolume } from "../../storage/src/index.ts"
import type { BoxContainers, BoxRun, NamedInside, OpenedBox } from "../../codex/src/index.ts"
import { BoxVolume } from "./box-volume.ts"
import type { BoxOptions } from "./box.ts"
import { HOME_IN, onceName } from "./container.ts"
import { boxArgs, CODEX_FOLDER_IN, CODEX_SIGN_IN_FILE, porchName, type DoorSpec, type Laid } from "./door/containers.ts"
import type { Door } from "./door/door.ts"
import { RESOLV } from "./door/isolated.ts"
import { CODEX_MAKER, CODEX_SIGNS_IN } from "./door/maker.ts"
import { openWay } from "./door/signing-in.ts"
import { newRef } from "./util.ts"
import { CHECK_MS } from "./values.ts"
import { SAYS } from "./words.ts"

/** The person has a quarter of an hour to sign in; what is only asked of Codex takes seconds. */
const SIGN_IN_S = 15 * 60
const SHORT_S = 60
const VERSION_MS = 30_000
/** Docker's own trouble, or a command that took too long: it says nothing of the program. */
const DOCKERS_OWN: ReadonlySet<number> = new Set([1, 124, 125, 137])

export interface CodexBoxOptions extends Pick<BoxOptions, "docker" | "failed" | "dockerProgram" | "tag" | "uid" | "gid" | "clock" | "timer" | "dir" | "socketDir" | "dropSocketDir" | "image" | "can" | "parent" | "net" | "own" | "version"> {
  program: string
  /** The folder of an organisation's rules for Codex on this computer, or null. */
  rules: () => string | null
  /** The session made ready under this id, as `prepare` made it; null: there is none. */
  session: (id: string) => { reach: string; exec(args: readonly string[], env: Record<string, string>, lay: Laid): string[]; named(at: NamedInside): Promise<boolean>; end(): Promise<void> } | null
}

export class CodexBoxContainers implements BoxContainers {
  readonly #o: CodexBoxOptions
  readonly #volume: BoxVolume
  /** The name of what the sign-in lies in. */
  readonly name: string
  readonly #names = new Set<string>()
  readonly #ends = new Set<() => Promise<void>>()
  /** The program and the image it was seen to run in. */
  #runs: string | null = null

  constructor(o: CodexBoxOptions) {
    this.#o = o
    this.name = boxVolume("codex", o.tag)
    this.#volume = new BoxVolume({
      volume: this.name, file: CODEX_SIGN_IN_FILE, docker: (args, ms) => o.docker(args, ms), failed: (step) => o.failed(step), tag: o.tag, uid: o.uid, gid: o.gid, parent: o.parent, version: o.version, names: this.#names,
    })
  }

  async can(): Promise<{ ok: true } | { ok: false; says: string } | undefined> {
    const c = await this.#o.can()
    if (!c?.ok) return c
    const s = await this.#volume.stand(null)
    return s.kind === "refused" ? { ok: false, says: s.says } : c
  }

  /** `not_there` and `there` are Docker's own word; one that is another server's is neither made, given nor deleted. */
  async volume(what: "look" | "make" | "delete", name: string): Promise<"there" | "not_there" | null> {
    if (name !== this.name) return null
    const image = async (make: boolean): Promise<string | null> => (await this.#o.image(make))?.id ?? null
    if (what === "make") {
      const at = await image(true)
      if (at === null || (await this.#volume.stand(null)).kind === "refused" || !(await this.#volume.make())) return null
      // Asked again: one that another server made meanwhile is given as if it were new.
      return (await this.#volume.stand(at)).kind === "mine" ? "there" : null
    }
    const old = what === "delete" ? { anyDocker: true } : {}
    const s = await this.#volume.stand(what === "delete" ? null : await image(false), old)
    if (s.kind === "none") return "not_there"
    if (s.kind !== "mine") return null
    if (what === "look") return "there"
    return (await this.#volume.delete()) ? "not_there" : "there"
  }

  async open(r: BoxRun): Promise<OpenedBox> {
    if (r.volume !== this.name || r.at !== CODEX_FOLDER_IN) throw new Error("volume")
    if (r.session !== undefined) return this.#session(r, r.session)
    if (r.reach !== "nothing" && r.reach !== "signing_in") throw new Error("reach")
    if (r.hosts?.some((h) => !CODEX_SIGNS_IN.signing.includes(h))) throw new Error("hosts")
    const image = await this.#o.image(r.reach === "signing_in")
    if (!image) throw new Error("image")
    // Without this look a mount would make a new one, empty and nobody's.
    if ((await this.#volume.stand(image.id)).kind !== "mine") throw new Error("box")
    const ref = newRef()
    const dir = path.join(this.#o.dir, `box-${ref}`)
    const name = onceName(ref)
    const names = [name, porchName(name)]
    let door: Door | null = null
    let ended: Promise<void> | null = null
    const end = (): Promise<void> => (ended ??= (async () => {
      this.#ends.delete(end)
      await door?.close()
      await this.#volume.rm(r.reach === "signing_in" ? names : [name])
      fs.rmSync(dir, { recursive: true, force: true })
      this.#o.dropSocketDir(ref)
    })())
    this.#names.add(name)
    this.#ends.add(end)
    try {
      fs.mkdirSync(dir, { mode: 0o700 })
      const resolvFile = path.join(dir, "resolv.conf")
      fs.writeFileSync(resolvFile, RESOLV, { mode: 0o600 })
      const sockDir = r.reach === "signing_in" ? this.#o.socketDir(ref, path.join(dir, "sock")) : dir
      if (sockDir === null) throw new Error("socket")
      const parent = this.#o.parent()
      const rules = this.#o.rules()
      const spec: DoorSpec = {
        name, image: image.id, kind: "maker_only", uid: this.#o.uid, gid: this.#o.gid, home: HOME_IN, folder: HOME_IN, folders: [], gitGuards: [], program: this.#o.program,
        sockDir, resolvFile, ...(parent !== undefined ? { parent } : {}), way: "box", maker: CODEX_MAKER, agent: { kind: "codex", box: this.name, ...(rules !== null ? { rules } : {}) },
      }
      let network = "none"
      if (r.reach === "signing_in") {
        this.#names.add(porchName(name))
        const way = await openWay(this.#o, spec, { readyMs: CHECK_MS, signInAt: CODEX_SIGNS_IN })
        door = way.door
        network = `container:${way.porchId}`
      }
      return {
        program: this.#o.dockerProgram, env: {}, end,
        // No session, no conversation.
        named: async () => false,
        args: boxArgs(spec, this.#o.tag, { network, terminal: r.terminal, input: true, seconds: String(r.reach === "signing_in" ? SIGN_IN_S : SHORT_S), args: [...r.args], env: r.env, lay: r.own }),
      }
    } catch (e) {
      await end()
      throw e
    }
  }
  /** As the other box's (box.ts). */
  async readAnew(large: boolean): Promise<void> {
    this.#volume.unsure()
    const image = large ? await this.#o.image(false) : null
    if (image) await this.#volume.stand(image.id)
  }
  /** Whether a session may begin now: Codex runs in there, and the box's file is there, this server's, and this Docker can mount it. No `says`: it can't be told. */
  async ready(image: string): Promise<{ ok: true } | { ok: false; says?: string }> {
    if (await this.#cannotRun(image)) return { ok: false, says: SAYS.answers.cannotRun("Codex") }
    const s = await this.#volume.stand(image)
    return s.kind === "mine" ? { ok: true } : { ok: false, ...(s.kind === "refused" ? { says: s.says } : s.kind === "none" ? { says: SAYS.box.missing } : {}) }
  }

  /** Asked for its version in a container of its own, once for each program and image. What says nothing of Codex itself is no answer. */
  async #cannotRun(image: string): Promise<boolean> {
    const o = this.#o
    const st = fs.statSync(o.program, { throwIfNoEntry: false })
    const which = `${image} ${st?.size} ${st?.mtimeMs}`
    if (this.#runs === which) return false
    const ref = newRef()
    const dir = path.join(o.dir, `box-${ref}`)
    const name = onceName(ref)
    this.#names.add(name)
    try {
      fs.mkdirSync(dir, { mode: 0o700 })
      const resolvFile = path.join(dir, "resolv.conf")
      fs.writeFileSync(resolvFile, RESOLV, { mode: 0o600 })
      const parent = o.parent()
      const spec: DoorSpec = {
        name, image, kind: "maker_only", uid: o.uid, gid: o.gid, home: HOME_IN, folder: HOME_IN, folders: [], gitGuards: [], program: o.program, sockDir: dir, resolvFile, ...(parent !== undefined ? { parent } : {}), way: "box", maker: CODEX_MAKER,
        agent: { kind: "codex" },
      }
      const r = await o.docker(boxArgs(spec, o.tag, { network: "none", terminal: false, seconds: "20", args: ["--version"] }), VERSION_MS)
      if (r.code === 0) this.#runs = which
      return r.asked && r.code !== 0 && !DOCKERS_OWN.has(r.code)
    } finally {
      await this.#volume.rm([name])
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }

  #session(r: BoxRun, id: string): OpenedBox {
    const made = this.#o.session(id)
    // Never further than what was looked at and agreed to when it was made ready.
    if (!made || r.terminal || r.reach !== made.reach) throw new Error("session")
    return { program: this.#o.dockerProgram, args: made.exec(r.args, r.env, r.own), env: {}, named: (at) => made.named(at), end: () => made.end() }
  }

  /** Its containers now, for the sweep to leave alone. */
  names(): string[] {
    return [...this.#names]
  }
  stop(): void {
    for (const end of [...this.#ends]) void end().catch(() => {})
  }
}
