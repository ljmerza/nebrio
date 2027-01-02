/**
 * The closed box the isolated sessions sign in from (DESIGN §10.21, SAFETY TS-86, TS-88, TS-90): one
 * volume of Docker's for each agent. Here it is made, the agent's own sign-in is run in it, the agent is asked whether it is signed
 * in, and it is taken away. What lies in it is never opened, copied or listed: there is no path to it here and no call that would
 * bring anything out. It appears in Docker's commands in four ways only: made (or asked for its labels), its one file mounted into a
 * container that runs the agent, the whole of it mounted into a shell that makes that file, empty, where there is none (`shellArgs`), deleted. The agent alone renews what it signed in with; nothing here knows how or when.
 *
 * Of the volume only the file with the sign-in is ever given to an agent. Everything else of the agent's folder is made
 * new for each session and gone with it, so what one leaves there under any name reaches no other.
 */
import fs from "node:fs"
import path from "node:path"
import type { Unlisted } from "./door/unlisted.ts"
import type { SealedStatus } from "../../codec/src/index.ts"
import { boxVolume } from "../../storage/src/index.ts"
import { BoxVolume } from "./box-volume.ts"
import { HOME_IN, onceName } from "./container.ts"
import { boxArgs, SIGN_IN_FILE, porchName, type DoorSpec } from "./door/containers.ts"
import type { Door, DoorNet } from "./door/door.ts"
import { openWay } from "./door/signing-in.ts"
import type { Own } from "./door/addresses.ts"
import type { SignInTurn } from "./door/turn.ts"
import { RESOLV } from "./door/isolated.ts"
import { ANTHROPIC } from "./door/maker.ts"
import { orgMounts, RulesRefused, type OrgFile } from "./org-rules.ts"
import type { AgentName, Answer, Clock, DockerResult, DockerStep, FolderEnv, Program, Timer } from "./ports.ts"
import { newRef, writePrivate } from "./util.ts"
import { CHECK_MS } from "./values.ts"
import { SAYS } from "./words.ts"

export const BOX_TIMES = {
  /** An answer is taken for so long; before a start it is always asked anew. */
  askEveryMs: 10 * 60_000,
  /** That it could not be told is taken for so long, so that a screen that asks often does not start a container each time. */
  askAgainMs: 10_000,
  /** What the agent needs to say how it stands: a second or two, more on a small computer. Shorter would say "can't be told" of one that is only slow. */
  answerMs: 10_000,
  /** The person has so long to sign in, and the way out is taken away soon after. */
  signInMs: 15 * 60_000,
  readyMs: CHECK_MS,
  /** After this a terminal that never began its container won't any more. */
  beginsMs: 15_000,
  /** Signing out tells the maker, over a line that may be slow; the person waits for this one, and a cut would leave them signed in there. */
  signOutMs: 30_000,
  /** As the accounts say it: the person is told a week ahead. */
  endsSoonMs: 7 * 24 * 3600_000,
}
/** There from when the file with the sign-in was emptied for being none, until somebody has signed in again: said also by a server that starts meanwhile. */
const EMPTIED = "sign-in-emptied"
/** What ends inside after its time gets this much longer, so that its own word is heard: a sign-in, and a short container. */
const DOOR_LATER_MS = 60_000
/** And what Docker needs to make the container before and remove it after. */
const REMOVED_MS = 5_000

export interface BoxOptions {
  docker(args: string[], timeoutMs: number): Promise<DockerResult & { asked: boolean }>
  failed(step: DockerStep): void
  dockerProgram: Program
  /** What Claude Code says of its sign-in, as the accounts read it; undefined: it can't be read. */
  readAnswer(stdout: string): Answer | undefined
  /** What this computer is called. */
  server: string
  tag: string
  uid: number
  gid: number
  clock: Clock
  timer: Timer
  /** Where a folder is made for each time the agent runs here, and a short one for the door's socket (null: none can be). */
  dir: string
  socketDir(ref: string, own: string): string | null
  dropSocketDir(ref: string): void
  program: string | null
  /** The image, or null; with `make` it then begins to be made. */
  image(make: boolean): Promise<{ id: string } | null>
  /** Why there can be no sign-in here now; undefined: there are no isolated sessions at all. */
  can(): Promise<{ ok: true } | { ok: false; says: string } | undefined>
  parent: () => string | undefined
  net?: DoorNet
  /** Whose turn it is at the maker's sign-in: that of the person counts as a session's does. */
  turn: SignInTurn
  unlisted: Unlisted
  /** An organisation's rules on this computer; throws `RulesRefused` (org-rules.ts). */
  rules: () => OrgFile[]
  /** Where the first of them lies. */
  rulesBase: string
  own: () => Own
  /** Isolated sessions that have the box now. */
  running: () => number
  /** Docker's version as it says it; undefined: it doesn't. */
  version: () => string | undefined
  /** Somebody signed in to it once, as far as this server remembers. */
  everSignedIn: () => boolean
  changed: () => void
  times?: Partial<typeof BOX_TIMES>
}
export type BoxAnswer = Answer | { kind: "not_made" }
export type TakenAway = { ok: true; already: boolean; signedOut: boolean; says: string } | { ok: false; says: string }

interface Open {
  ref: string
  name: string
  door: Door
  since: number
  seen: boolean
  cancel: () => void
}

export class Box {
  readonly #o: BoxOptions
  readonly #t: typeof BOX_TIMES
  #last: { answer: BoxAnswer; at: number } | null = null
  /** The last one that said anything: when Docker doesn't answer, what was known stays. */
  #known: BoxAnswer | null = null
  #wasIn = false
  /** The name of what the sign-in lies in. */
  readonly volume: string
  readonly #volume: BoxVolume
  #asking: Promise<BoxAnswer> | null = null
  /** The sign-in that runs now: its way out, held by this server. */
  #open: Open | null = null
  #closing: Promise<void> = Promise.resolve()
  readonly #names = new Set<string>()
  #stopped = false

  constructor(o: BoxOptions) {
    this.#o = o
    this.#t = { ...BOX_TIMES, ...o.times }
    this.volume = boxVolume("claude_code", o.tag)
    this.#volume = new BoxVolume({
      volume: this.volume, file: SIGN_IN_FILE, docker: (args, ms) => o.docker(args, ms), failed: (step) => o.failed(step), tag: o.tag, uid: o.uid, gid: o.gid, parent: o.parent, version: o.version, names: this.#names,
    })
  }

  async can(agent: AgentName): Promise<{ ok: true } | { ok: false; says: string } | undefined> {
    const c = agent === "claude_code" && this.#o.program !== null ? await this.#o.can() : undefined
    if (!c?.ok) return c
    try {
      this.#o.rules()
    } catch (e) {
      return { ok: false, says: e instanceof RulesRefused ? e.says : SAYS.box.noContainer(this.#o.server) }
    }
    const s = await this.#volume.stand(null)
    return s.kind === "refused" ? { ok: false, says: s.says } : c
  }
  get #emptied(): string {
    return path.join(this.#o.dir, EMPTIED)
  }
  /** Nobody is signed in because the file was filled with something else and emptied: the sign-in didn't end by itself. */
  get emptied(): boolean {
    return fs.existsSync(this.#emptied)
  }
  /** Why the box can't be used here whoever is signed in; null: nothing is known against it. */
  get refusal(): string | null {
    return this.#volume.refusal
  }

  // ---- Signing in ---------------------------------------------------------------------------------------------------------

  /**
   * After the person's yes (`isolated_signin`, asked by the accounts): makes the volume where there is none, and a way to the maker's
   * pages for signing in and to nothing else. Gives what a terminal runs: the agent's own sign-in, with the box and no folder of the
   * person's. Throws when one of these can't be made; then nothing of it stays but the volume.
   */
  async signIn(agent: AgentName): Promise<{ volume: string; program: Program; args: string[]; env: FolderEnv }> {
    const volume = this.#volumeOf(agent)
    await this.#close()
    const image = await this.#o.image(true)
    if (!image) throw new Error("image")
    if ((await this.#volume.stand(null)).kind === "refused") throw new Error("box")
    if (!(await this.#volume.make())) throw this.#fault("volumes")
    // Asked again: one that another server made meanwhile is given as if it were new.
    if ((await this.#volume.stand(image.id)).kind !== "mine") throw new Error("box")
    const { spec, ref, drop } = this.#place(image.id)
    this.#names.add(spec.name).add(porchName(spec.name))
    try {
      const { door, porchId: id } = await openWay(this.#o, spec, { readyMs: this.#t.readyMs })
      this.#open = {
        ref, name: spec.name, door, since: this.#o.clock.now(), seen: false,
        cancel: this.#o.timer.after(this.#t.signInMs + DOOR_LATER_MS, () => void this.#close().then(() => this.look(true))),
      }
      const seconds = String(Math.round(this.#t.signInMs / 1000))
      return {
        volume, program: this.#o.dockerProgram, env: {},
        args: boxArgs(spec, this.#o.tag, { network: `container:${id}`, terminal: true, seconds, args: ["auth", "login"] }),
      }
    } catch (e) {
      await this.#volume.rm([spec.name, porchName(spec.name)])
      drop()
      throw e
    }
  }

  /** A folder of this one time for the agent to run with: nothing of the person's in it, and nothing that a session left. */
  #place(image: string): { spec: DoorSpec; ref: string; drop: () => void } {
    const ref = newRef()
    const dir = path.join(this.#o.dir, `box-${ref}`)
    const drop = (): void => {
      fs.rmSync(dir, { recursive: true, force: true })
      this.#o.dropSocketDir(ref)
    }
    fs.mkdirSync(dir, { mode: 0o700 })
    try {
      const own = path.join(dir, "claude")
      fs.mkdirSync(own, { mode: 0o700 })
      // Where the one file is mounted; this one here stays empty.
      fs.writeFileSync(path.join(own, SIGN_IN_FILE), "", { mode: 0o600 })
      const resolvFile = path.join(dir, "resolv.conf")
      fs.writeFileSync(resolvFile, RESOLV, { mode: 0o600 })
      const sockDir = this.#o.socketDir(ref, path.join(dir, "sock"))
      if (sockDir === null) throw new Error("socket")
      const parent = this.#o.parent()
      return {
        ref, drop,
        spec: {
          name: onceName(ref), image, kind: "maker_only", uid: this.#o.uid, gid: this.#o.gid, home: HOME_IN, folder: HOME_IN, folders: [], gitGuards: [], program: this.#o.program!,
          // Which account may be signed in to can be a rule of an organisation's too.
          org: orgMounts(this.#o.rules(), this.#o.rulesBase), sockDir, resolvFile, ...(parent !== undefined ? { parent } : {}), way: "box", maker: ANTHROPIC, agent: { kind: "claude_once", dir: own, box: this.volume },
        },
      }
    } catch (e) {
      drop()
      throw e
    }
  }

  #fault(step: DockerStep): Error {
    this.#o.failed(step)
    return new Error(step)
  }

  /** The way out of a sign-in goes, and the container it ran in if it still does. */
  #close(): Promise<void> {
    const open = this.#open
    this.#open = null
    if (open) {
      open.cancel()
      this.#closing = Promise.all([this.#closing, (async () => {
        await open.door.close()
        await this.#volume.rm([open.name, porchName(open.name)])
        fs.rmSync(path.join(this.#o.dir, `box-${open.ref}`), { recursive: true, force: true })
        this.#o.dropSocketDir(open.ref)
      })()]).then(() => {})
    }
    return this.#closing
  }

  // ---- Asking -------------------------------------------------------------------------------------------------------------

  /** Asked of the agent itself, in a container with the box and no network at all. One at a time: who asks meanwhile gets the same. */
  ask(agent: AgentName, timeoutMs = this.#t.answerMs): Promise<BoxAnswer> {
    this.#volumeOf(agent)
    this.#asking ??= this.#ask(timeoutMs).catch((): BoxAnswer => ({ kind: "not_known", says: SAYS.box.signInUnknown })).then((answer) => {
      this.#asking = null
      const before = JSON.stringify(this.status())
      this.#last = { answer, at: this.#o.clock.now() }
      if (answer.kind !== "not_known") this.#known = answer
      if (answer.kind === "signed_in") {
        this.#wasIn = true
        fs.rmSync(this.#emptied, { force: true })
      }
      if (JSON.stringify(this.status()) !== before && !this.#stopped) this.#o.changed()
      return answer
    })
    return this.#asking
  }
  async #ask(timeoutMs: number): Promise<BoxAnswer> {
    await this.#signInOver()
    const image = await this.#o.image(false)
    const s = await this.#volume.stand(image?.id ?? null)
    if (s.kind === "none") return { kind: "not_made" }
    if (s.kind === "refused") return { kind: "not_known", says: s.says }
    if (s.kind === "not_known") return { kind: "not_known", says: SAYS.box.signInUnknown }
    if (!image) return { kind: "not_known", says: SAYS.door.imageComes }
    const r = await this.#run(image.id, ["auth", "status", "--json"], timeoutMs)
    if (r.code !== 0 && this.#volume.olderThanNeeded(r.stderr)) return { kind: "not_known", says: SAYS.box.oldDocker }
    const a = this.#o.readAnswer(r.stdout)
    if (a?.kind !== "signed_in") return a ?? { kind: "not_known", says: SAYS.box.signInUnknown }
    // Whose it is stands in a folder that isn't kept: what the agent says of it here would be a guess.
    const { whose: _w, ...rest } = a
    return rest
  }
  /** One command of the agent's, in a container of its own that is gone afterwards. */
  async #run(image: string, args: string[], timeoutMs: number, network = "none"): Promise<DockerResult> {
    const { spec, drop } = this.#place(image)
    this.#names.add(spec.name)
    try {
      const r = await this.#o.docker(boxArgs(spec, this.#o.tag, { network, terminal: false, seconds: String(Math.ceil(timeoutMs / 1000)), args }), timeoutMs + REMOVED_MS)
      // One that was cut off here may still run there; the usual one is gone by itself.
      if (r.code === 0) this.#names.delete(spec.name)
      else await this.#volume.rm([spec.name])
      return r
    } finally {
      drop()
    }
  }
  /** Once the terminal's container is gone, so is its way out. Asked meanwhile, the sign-in goes on. */
  async #signInOver(): Promise<void> {
    const open = this.#open
    if (!open) return
    const r = await this.#o.docker(["container", "inspect", open.name], 8_000)
    if (r.code === 0) open.seen = true
    else if (/No such container/i.test(r.stderr) && (open.seen || this.#o.clock.now() - open.since >= this.#t.beginsMs) && this.#open === open) await this.#close()
  }

  /** The last answer, asked anew when it is older than ten minutes or `now`. That it couldn't be told is no answer to go by for long. */
  async look(now = false): Promise<BoxAnswer> {
    const last = this.#last
    if (!now && last && this.#o.clock.now() - last.at < (last.answer.kind === "not_known" ? this.#t.askAgainMs : this.#t.askEveryMs)) return last.answer
    return this.ask("claude_code")
  }

  status(): SealedStatus["signIn"] {
    const a = this.refusal === null ? this.#known : null
    if (a?.kind === "signed_out") return { state: this.#wasIn || this.#o.everSignedIn() ? "expired" : "missing" }
    // Nobody has said it yet, or it couldn't be told: that isn't "nobody is signed in" (DESIGN §10.21).
    if (this.refusal === null && (a === null || a.kind === "not_known")) return { state: "not_known" }
    if (a?.kind !== "signed_in") return { state: "missing" }
    if (a.endsAt === undefined) return { state: "ready" }
    const left = a.endsAt - this.#o.clock.now()
    return { state: left <= 0 ? "expired" : left <= this.#t.endsSoonMs ? "ends_soon" : "ready", endsAt: a.endsAt }
  }

  /** A session that had the box is over. `large`: its file is no sign-in any more; it is made anew at once, and what is known of it asked again. */
  async readAnew(large: boolean): Promise<void> {
    this.#volume.unsure()
    if (!large) return
    writePrivate(this.#emptied, "")
    const image = await this.#o.image(false)
    if (image) await this.#volume.stand(image.id)
    await this.look(true)
  }

  // ---- Taking it away -----------------------------------------------------------------------------------------------------

  /**
   * Ends the sign-in inside, for "Sign out of the isolated sessions" and for `nebrio uninstall` once it was answered.
   * First the agent itself signs out, then the volume goes. If the agent won't or can't, the volume goes just the same,
   * and the person hears that the maker still has a sign-in to end.
   */
  async takeAway(agent: AgentName): Promise<TakenAway> {
    this.#volumeOf(agent)
    if (this.#o.running() > 0) return { ok: false, says: SAYS.box.inUse }
    await this.#close()
    // It is taken away also where this Docker is too old to use it.
    const there = await this.#volume.stand((await this.#o.image(false))?.id ?? null, { anyDocker: true })
    if (there.kind === "refused") return { ok: false, says: there.says }
    if (there.kind === "not_known" && (await this.#volume.stand(null, { anyDocker: true })).kind !== "mine") return { ok: false, says: SAYS.box.noContainer(this.#o.server) }
    if (there.kind === "none") return { ok: true, already: true, signedOut: true, says: SAYS.box.nothingThere }
    let nobodySignedIn = false
    try {
      if ((await this.ask(agent)).kind === "signed_out") nobodySignedIn = true
      else {
        // The agent tells its maker, over the same narrow way as when it signed in.
        const run = await this.signIn(agent)
        const network = run.args[run.args.indexOf("--network") + 1]!
        const image = await this.#o.image(false)
        if (image) await this.#run(image.id, ["auth", "logout"], this.#t.signOutMs, network)
        await this.#close()
        nobodySignedIn = (await this.ask(agent)).kind === "signed_out"
      }
    } catch {
      /* it can't be run: said below */
    }
    await this.#close()
    if (!(await this.#volume.delete())) return { ok: false, says: SAYS.box.notDeleted }
    this.#wasIn = false
    fs.rmSync(this.#emptied, { force: true })
    this.#known = { kind: "not_made" }
    this.#last = { answer: this.#known, at: this.#o.clock.now() }
    this.#o.changed()
    return { ok: true, already: false, signedOut: nobodySignedIn, says: nobodySignedIn ? SAYS.box.takenAway : SAYS.box.endItThere }
  }

  // ---- The server's own start and stop --------------------------------------------------------------------------------------

  /** Its containers now, for the sweep to leave alone. */
  names(): string[] {
    return [...this.#names]
  }
  /** What a server before this one left of a sign-in: its folders here. Its containers go with the sweep. */
  tidy(): void {
    let left: string[] = []
    try {
      left = fs.readdirSync(this.#o.dir)
    } catch {
      /* nothing yet */
    }
    for (const n of left) {
      const ref = /^box-([a-z0-9]{10})$/.exec(n)?.[1]
      if (ref === undefined || this.#names.has(onceName(ref))) continue
      fs.rmSync(path.join(this.#o.dir, n), { recursive: true, force: true })
      this.#o.dropSocketDir(ref)
    }
  }
  stop(): void {
    this.#stopped = true
    void this.#close()
  }
  /** Refuses an agent without one: nothing is ever made or mounted under another name. */
  #volumeOf(agent: AgentName): string {
    if (agent !== "claude_code") throw new Error("no box")
    return this.volume
  }
}

