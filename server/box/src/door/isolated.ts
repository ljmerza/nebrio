/**
 * One isolated session and its door (DESIGN §10.13, §10.15): its door, its two containers, the check before the
 * first word, the watch while it runs, its count, and giving way. The runner owns the run and its end; this owns everything
 * about how far it reaches.
 */
import fs from "node:fs"
import path from "node:path"
import { randomBytes } from "node:crypto"
import type { SealedLess, SealedReached, SealedTried } from "../../../codec/src/index.ts"
import type { Unlisted } from "./unlisted.ts"
import { noAnswer, type Clock, type DockerResult, type DockerStep, type Timer } from "../ports.ts"
import { isObj, readJsonSmall, writePrivate, type Json } from "../util.ts"
import { SAYS } from "../words.ts"
import { CHECK_MS, NETWORK_LOOK_MS, REACHED_TOLD_MS } from "../values.ts"
import { Counter } from "./counter.ts"
import { AGENT_CPUS, agentArgs, agentProblems, countArgs, countName, porchArgs, porchName, porchProblems, lookArgs, lookAsk, lookName, lookProblems, type DoorSpec, type Wrong } from "./containers.ts"
import { fetchPorts, openDoor, type Door, type DoorNet } from "./door.ts"
import { CODEX_IN_SESSION, isRead, type Kind, type Maker, type Rule } from "./maker.ts"
import { describePlace, oddName, type Reach } from "./places.ts"
import { toolEnv, type ProjectCode } from "./registries.ts"
import type { Own } from "./addresses.ts"
import { ReadyLines } from "./ready.ts"
import type { SignInTurn } from "./turn.ts"
import { KeptAnswers } from "./kept-answers.ts"
import type { SessionPackagesHere } from "../ports.ts"

/** What of it is kept with the run (0600), so that a server that starts again makes the same door and none that is wider. */
export interface DoorState {
  kind: Kind
  /** The made-up word the container holds in place of a sign-in. */
  word: string
  /** The names it may reach, and those of them that came from one of the person's lists. */
  mayReach: string[]
  onLists: string[]
  code?: ProjectCode
  maker: Maker
  /** `box`: its agent has the closed box and speaks for itself. `key_outside`: a key of the person's own, which isn't kept, stands in its word's place outside. */
  signIn: "box" | "key_outside"
  /** Under this variable the agent finds the word that stands for the person's key, where outside the key itself would be. Without it: `ANTHROPIC_AUTH_TOKEN`. */
  keyName?: "ANTHROPIC_API_KEY"
  /** The porch's id, as the agent's container was joined to it. */
  porchId?: string
  /** It has a view of the packages kept, and these registries a plain address for it. */
  packages?: string[]
}

const KINDS = ["maker_only", "places", "internet_only", "home_network"]
export function readDoorState(v: unknown): DoorState | null {
  if (!isObj(v) || !KINDS.includes(v.kind as string) || typeof v.word !== "string" || v.word.length < 20 || !isObj(v.maker)) return null
  const names = (x: unknown): boolean => Array.isArray(x) && x.every((n) => typeof n === "string")
  const m = v.maker
  if (!names(v.mayReach) || !names(v.onLists) || typeof m.host !== "string" || typeof m.port !== "number" || typeof m.prefix !== "string") return null
  if (!["box", "key_outside"].includes(v.signIn as string) || (v.keyName !== undefined && v.keyName !== "ANTHROPIC_API_KEY")) return null
  if (v.code !== undefined && !(isObj(v.code) && typeof v.code.host === "string" && typeof v.code.path === "string")) return null
  if (v.porchId !== undefined && typeof v.porchId !== "string") return null
  if (v.packages !== undefined && !names(v.packages)) return null
  return v as unknown as DoorState
}

/** Whoever takes it for one tries 256 bits. */
const WORD_BYTES = 32
/** A word that looks like a sign-in to the agent and is one nowhere. */
export const madeUpWord = (as: string = "ANTHROPIC_AUTH_TOKEN", end = ""): string => `sk-ant-${as === "ANTHROPIC_API_KEY" ? "api03" : "oat01"}-${randomBytes(WORD_BYTES).toString("hex")}${end}`

/** What takes reach away, compared in one writing. */
export function sameLess(a: SealedLess | undefined, b: SealedLess | undefined): boolean {
  const norm = (l: SealedLess | undefined): string => (l === undefined ? "" : JSON.stringify([l.network, l.clean, l.places ? [[...l.places.lists].sort(), [...l.places.names].sort()] : null, l.tools ? [...l.tools].sort() : null]))
  return norm(a) === norm(b)
}
/** `less` as a record or an ask holds it: every word of it known. Anything else can't be kept to. */
export function knownLess(v: unknown): v is SealedLess {
  if (!isObj(v) || !KINDS.includes(v.network as string) || !["no", "own_left_out", "project_left_out_too"].includes(v.clean as string)) return false
  if (Object.keys(v).some((k) => !["network", "clean", "places", "tools"].includes(k))) return false
  const names = (x: unknown): boolean => Array.isArray(x) && x.every((n) => typeof n === "string")
  if (v.tools !== undefined && !names(v.tools)) return false
  return v.network === "places" ? isObj(v.places) && names(v.places.lists) && names(v.places.names) : v.places === undefined
}
export const reachOf = (mayReach: readonly string[], onLists: readonly string[]): Reach[] =>
  mayReach.map((name) => ({ name, how: describePlace(name)?.how === "fetch_only" ? "fetch_only" : "open", ...(onLists.includes(name) ? { onList: true } : {}) }))

/** Nothing was started, or nothing goes on: `wrong` for the owner's log, `says` for the person. */
export class NotShut extends Error {
  readonly wrong: Wrong
  /** Docker didn't answer: nothing is known, neither that it is shut nor that it isn't. */
  readonly silent: boolean
  constructor(wrong: Wrong, silent = false) {
    super(wrong)
    this.wrong = wrong
    this.silent = silent
  }
}

/** What is said of where it went. */
export type Counted = { reached: SealedReached; tried?: SealedTried }
/** 20,000 names with their numbers are a few MB. */
const COUNT_BYTES = 16 * 1024 * 1024
const countFile = (dir: string): string => path.join(dir, "count.json")
const countedOf = (c: Counter, kind: Kind, at: number): Counted => ({ reached: c.reached(at), ...(kind === "maker_only" ? { tried: c.triedNow() } : {}) })
/** The count of one whose door is gone, by its file: whole only if the server wrote it last when nothing came any more. */
export function countLeft(dir: string, state: DoorState, at: number, before: ReadonlySet<string>): Counted {
  const was = readJsonSmall(countFile(dir), COUNT_BYTES)
  const c = new Counter({ odd: (n) => oddName(n, state.mayReach), before: (n) => before.has(n) }, was?.count ?? "lost")
  if (was?.clean !== true) c.incomplete()
  return countedOf(c, state.kind, at)
}

/** How often the count is written down, for a server that is cut off. */
const COUNT_KEPT_MS = 5_000
/** Docker makes and starts a container in 2 to 5 s on a small computer; it removes, changes and describes one sooner. */
const RUN_MS = 30_000
const QUICK_MS = 10_000

export interface IsolatedOptions {
  spec: DoorSpec
  state: DoorState
  tag: string
  /** The run's folder, for its count. */
  dir: string
  clock: Clock
  timer: Timer
  /** Asks Docker. `say` logs a failure as that step. */
  docker(args: string[], timeoutMs: number): Promise<DockerResult & { asked: boolean }>
  failed(step: DockerStep): void
  signIn: () => { name: string; value: string } | null
  own: () => Own
  net?: DoorNet
  /** This computer's addresses and the server's ports, as the look tries them. */
  hosts: [string, number][]
  /** Names sessions of this project went to before. */
  before: () => ReadonlySet<string>
  /** The count changed: it may be told now. */
  counted: () => void
  /** It can't go on. */
  /** `memory`: Docker says that a program in there was ended for want of memory. */
  broke: (says: string, memory: boolean) => void
  /** The interfaces of a process of this computer, as the kernel says it here; null: that may not be read. */
  devOf?: (pid: number) => string | null
  /** A request to its maker was refused, by which rule and the how manyeth time. */
  refusal?: (rule: Rule, times: number) => void
  /** One for all of the server's sessions. */
  turn?: SignInTurn
  /** Names that went to their maker and stand on none of our lists, gathered for all sessions together. */
  unlisted?: Unlisted
  /** Its own packages of those kept; the server may be one that keeps none any more. */
  packages?: SessionPackagesHere | undefined
}
/** What a registry is called where its packages are counted. */
const CALLED = { npm: "npm", pypi: "PyPI", crates: "crates.io" }

export class Isolated {
  readonly o: IsolatedOptions
  #door: Door | null = null
  #counter: Counter
  #told = -1
  #toldAt = Number.NEGATIVE_INFINITY
  #kept = -1
  readonly #goesOn: boolean
  #stops: (() => void)[] = []
  /** The two as the kernel knows them, for while Docker doesn't answer. */
  #pids: number[] = []
  /** The first program of the agent's container, as this computer's kernel numbers it. */
  agentPid: number | null = null
  #looking = false
  #over = false
  #cpus = AGENT_CPUS
  /** The agent's container, by its id, once made. */
  #agentId: string | null = null

  constructor(o: IsolatedOptions, goesOn = false) {
    this.o = o
    const mine = o.state.mayReach
    const before = o.before()
    const was = goesOn ? readJsonSmall(countFile(this.o.dir), COUNT_BYTES) : undefined
    this.#counter = new Counter({ odd: (n) => oddName(n, mine), before: (n) => before.has(n) }, goesOn ? was?.count ?? "lost" : undefined)
    // The server wasn't stopped as it should be: what flowed after the last writing isn't in it.
    if (goesOn && was?.clean !== true) this.#counter.incomplete()
    this.#goesOn = goesOn
    if (goesOn) this.#save(false)
  }

  get kind(): Kind {
    return this.o.state.kind
  }
  #save(clean: boolean): void {
    try {
      writePrivate(countFile(this.o.dir), JSON.stringify({ clean, count: this.#counter.save() }))
    } catch {
      /* without it the count says that it isn't whole */
    }
  }

  /** What is said of it: `reached` for all, `tried` for one without internet. */
  said(): Counted {
    return countedOf(this.#counter, this.kind, this.o.clock.now())
  }

  /** Nothing comes through any more: what is counted is the whole. */
  last(): void {
    this.#save(true)
  }

  // ---- The door ---------------------------------------------------------------------------------------------------------

  /** Listens; nothing is served before `open`. */
  async listen(): Promise<void> {
    const { state, spec } = this.o
    this.#door = await openDoor({
      path: path.join(spec.sockDir, "door.sock"), kind: state.kind, reach: reachOf(state.mayReach, state.onLists), code: state.code ?? null, word: state.word, maker: state.maker, way: state.signIn === "box" ? "box" : "key_outside",
      signIn: this.o.signIn, own: this.o.own, ...(this.o.net ? { net: this.o.net } : {}), counter: this.#counter, ...(this.o.refusal ? { refusal: this.o.refusal } : {}), ...(spec.agent.kind === "codex" ? { signInAt: CODEX_IN_SESSION } : {}), ...(this.o.turn ? { turn: this.o.turn } : {}), ...(this.o.unlisted ? { unlisted: this.o.unlisted } : {}), ...(spec.web !== undefined ? { browser: true } : {}),
      ...(state.packages ? { packages: { hosts: state.packages, kept: this.o.packages ? new KeptAnswers(this.o.packages) : null } } : {}),
    })
    if (this.o.packages) this.o.packages.given = (from, n, bytes) => this.#counter.given(CALLED[from], n, bytes)
  }
  /** The check was passed. */
  open(): void {
    this.#door?.open()
  }
  async shut(): Promise<void> {
    const d = this.#door
    this.#door = null
    await d?.close()
  }

  /** The variables of the session's own programs, the word by name only. */
  env(): { env: Record<string, string>; word: Record<string, string> } {
    const { state } = this.o
    const { NEBRIO_BOX_CARGO: _c, ...tools } = toolEnv(fetchPorts(reachOf(state.mayReach, state.onLists), state.packages), state.code ?? null)
    // With the box there is nothing to give it: its agent has its own.
    return { env: tools, word: state.signIn === "box" ? {} : { [state.keyName ?? "ANTHROPIC_AUTH_TOKEN"]: state.word } }
  }

  // ---- Making it --------------------------------------------------------------------------------------------------------

  /** Makes both containers. Throws `NotShut` when one can't be made, or hasn't said by `until` that it is ready. */
  async make(until: number): Promise<void> {
    const { spec, state } = this.o
    const ready = await ReadyLines.open(spec.sockDir)
    const said = async (who: "porch" | "agent"): Promise<void> => {
      if (await ready.of(who, until, this.o)) return
      this.o.failed("ready")
      throw new NotShut("no_answer")
    }
    try {
      const porchId = await this.#run(porchArgs(spec, this.o.tag), (s) => porchArgs(s, this.o.tag), until)
      state.porchId = porchId
      await said("porch")
      this.#agentId = await this.#run(agentArgs(spec, this.o.tag, porchId), (s) => agentArgs(s, this.o.tag, porchId), until)
      await said("agent")
      await this.#run(countArgs(spec, this.o.tag), (s) => countArgs(s, this.o.tag), until, "not_counted")
    } finally {
      // Gone before anything of the session's runs: what it would say there afterwards reaches nobody.
      await ready.close()
    }
  }

  /** Another counter in the place of one that stands still. Docker may not answer: then its count goes on standing still. */
  async countAnew(): Promise<void> {
    const { spec, tag } = this.o
    if (spec.countDir === undefined) return
    try {
      fs.mkdirSync(spec.countDir, { recursive: true })
      fs.chmodSync(spec.countDir, 0o777)
    } catch {
      return
    }
    await this.o.docker(["rm", "-f", "-v", countName(spec.name)], QUICK_MS)
    if (!this.#over) await this.o.docker(countArgs(spec, tag), RUN_MS)
  }

  async #run(args: string[], again: (s: DoorSpec) => string[], until: number, wrong: Wrong = "no_answer"): Promise<string> {
    let r = await this.o.docker(args, this.#left(until, RUN_MS))
    if (r.code !== 0 && this.o.spec.parent !== undefined) {
      // A Docker that doesn't take the group: it gives way by its shares alone.
      const name = args[args.indexOf("--name") + 1]!
      await this.o.docker(["rm", "-f", "-v", name], this.#left(until, QUICK_MS))
      delete this.o.spec.parent
      r = await this.o.docker(again(this.o.spec), this.#left(until, RUN_MS))
    }
    const id = r.stdout.trim()
    if (r.code !== 0 || !/^[0-9a-f]{12,64}$/.test(id)) {
      this.o.failed("run")
      throw new NotShut(wrong)
    }
    return id
  }
  #left(until: number, most: number): number {
    return Math.max(1, Math.min(most, until - this.o.clock.now()))
  }

  // ---- The check --------------------------------------------------------------------------------------------------------

  /** Everything DESIGN's table says, within 20 s; throws `NotShut` at the first thing that isn't so. */
  async check(until: number): Promise<void> {
    const end = Math.min(until, this.o.clock.now() + CHECK_MS)
    let late: (() => void) | null = null
    const over = new Promise<never>((_ok, no) => {
      late = this.o.timer.after(Math.max(0, end - this.o.clock.now()), () => no(new NotShut("no_answer", true)))
    })
    try {
      await Promise.race([this.#check(end), over])
    } finally {
      ;(late as (() => void) | null)?.()
    }
  }
  async #check(end: number): Promise<void> {
    const { spec, state } = this.o
    const seen = await this.#look(this.#left(end, QUICK_MS))
    if (seen === "silent" || seen === "gone") throw new NotShut("no_answer", seen === "silent")
    if (seen.length > 0) throw new NotShut(seen[0]!)
    const reads = isRead(state.signIn === "box" ? "box" : "key_outside", state.kind, spec.agent.kind === "codex")
    const ask = lookAsk({ kind: state.kind, checkWord: this.#door?.checkWord ?? "", hosts: this.o.hosts, name: `n${randomBytes(6).toString("hex")}.example`, maker: state.maker, reads })
    const r = await this.o.docker(lookArgs(spec, this.o.tag, state.porchId ?? "", ask), this.#left(end, CHECK_MS))
    if (r.code !== 0) throw new NotShut("no_answer", noAnswer(r))
    const wrong = lookProblems(state.kind, this.o.hosts.length, r.stdout, reads)
    if (wrong.length > 0) throw new NotShut(wrong[0]!)
    // Once more by Docker's word: nothing was joined to it while it was being looked at.
    const after = await this.#look(this.#left(end, QUICK_MS))
    if (after === "silent" || after === "gone") throw new NotShut("no_answer", after === "silent")
    if (after.length > 0) throw new NotShut(after[0]!)
  }

  /** Both containers as Docker describes them, and as the kernel does where that may be read. */
  async #look(timeoutMs: number): Promise<Wrong[] | "silent" | "gone"> {
    const { spec, state } = this.o
    const [porch, agent] = await Promise.all([this.#inspect(porchName(spec.name), timeoutMs), this.#inspect(spec.name, timeoutMs)])
    if (porch === "silent" || agent === "silent") return "silent"
    if (porch === "gone" || agent === "gone") return "gone"
    const porchId = state.porchId ?? ""
    if (porch.Id !== porchId || (this.#agentId !== null && agent.Id !== this.#agentId)) return ["network"]
    this.#agentId = String(agent.Id)
    const short = (c: Json): boolean => isObj(c.State) && c.State.OOMKilled === true
    this.#noMemory = short(agent) ? "agent" : short(porch) ? "porch" : null
    const wrong = [...porchProblems(spec, porch), ...agentProblems(spec, agent, porchId)]
    const pids = [porch, agent].map((c) => (isObj(c.State) && typeof c.State.Pid === "number" ? c.State.Pid : 0))
    this.agentPid = pids[1]! > 0 ? pids[1]! : null
    this.#pids = pids.filter((pid) => pid > 0)
    if (this.#joined()) wrong.unshift("network")
    return wrong
  }
  /** Whether the kernel shows one of the two another network than its own; it needs no Docker for that. */
  #joined(): boolean {
    return this.#pids.some((pid) => {
      const dev = this.o.devOf?.(pid) ?? null
      return dev !== null && !onlyLoopback(dev)
    })
  }
  async #inspect(name: string, timeoutMs: number): Promise<Json | "silent" | "gone"> {
    const r = await this.o.docker(["container", "inspect", name], timeoutMs)
    if (r.code !== 0) return /No such container/i.test(r.stderr) ? "gone" : "silent"
    try {
      const v: unknown = JSON.parse(r.stdout)
      return Array.isArray(v) && v.length === 1 && isObj(v[0]) ? v[0] : "silent"
    } catch {
      return "silent"
    }
  }

  // ---- While it runs ----------------------------------------------------------------------------------------------------

  watch(): void {
    this.unwatch()
    this.#over = false
    this.#stops.push(this.o.timer.every(NETWORK_LOOK_MS, () => void this.lookNow()))
    this.#stops.push(this.o.timer.every(COUNT_KEPT_MS, () => this.#tellCount()))
    // What was counted before the server started again is on the card at once.
    if (this.#goesOn) this.#tellCount()
  }
  /** Kept as it changes; told at most once a minute. */
  #tellCount(): void {
    const v = this.#counter.version
    if (v !== this.#kept) this.#save(false)
    this.#kept = v
    const now = this.o.clock.now()
    if (v === this.#told || now - this.#toldAt < REACHED_TOLD_MS) return
    this.#told = v
    this.#toldAt = now
    this.o.counted()
  }

  /** Which of the two Docker says had a program ended for want of memory. */
  #noMemory: "agent" | "porch" | null = null
  /** One look, now: at each turn of the watch, and whenever Docker says that something happened to one of the two. */
  async lookNow(): Promise<void> {
    if (this.#over || this.#looking) return
    this.#looking = true
    try {
      const seen = await this.#look(QUICK_MS)
      if (this.#over) return
      if (seen === "silent") {
        // Only what is known to be over is over. Nobody can join it to a network without Docker, and the kernel is asked all the same.
        if (this.#joined()) this.#broke(SAYS.door.changed)
        return
      }
      if (seen === "gone" || seen[0] === "no_answer") return this.#broke(SAYS.door.containerGone(this.#noMemory === "porch"), this.#noMemory === "agent")
      if (seen.length > 0) this.#broke(SAYS.door.changed)
    } finally {
      this.#looking = false
    }
  }
  /** Whether what Docker told is about one of the two. */
  concerns(id: string): boolean {
    return id !== "" && (id === this.o.state.porchId || id === this.#agentId)
  }
  #broke(says: string, memory = false): void {
    if (this.#over) return
    this.#over = true
    // Its only way out first, whatever else Docker still does or doesn't.
    void this.shut()
    this.o.broke(says, memory)
  }

  /** How much of the processor it may take, `AGENT_CPUS` at most: less while others wait for it. */
  async yieldCpus(cpus: number): Promise<void> {
    const n = Math.min(AGENT_CPUS, cpus)
    if (n === this.#cpus) return
    const r = await this.o.docker(["update", "--cpus", String(n), this.o.spec.name], QUICK_MS)
    if (r.code === 0) this.#cpus = n
  }

  /** All its programs stand still, or go on; true once they do. What is still or goes on already is so. */
  async still(yes: boolean): Promise<boolean> {
    const r = await this.o.docker([yes ? "pause" : "unpause", this.o.spec.name], QUICK_MS)
    return r.code === 0 || (yes ? /already paused/i : /is not paused/i).test(r.stderr)
  }

  unwatch(): void {
    this.#over = true
    for (const s of this.#stops.splice(0)) s()
  }

  /** The server stops, the session goes on: without a door it reaches nothing until the server is back. */
  async leave(): Promise<void> {
    this.unwatch()
    this.#save(true)
    await this.shut()
  }

  /** Every name of a container of this one, the agent's first. */
  names(): string[] {
    return [this.o.spec.name, lookName(this.o.spec.name), countName(this.o.spec.name), porchName(this.o.spec.name)]
  }
}

/** Whether the kernel's list of a network's interfaces has the loopback and nothing else. */
export function onlyLoopback(dev: string): boolean {
  const names = dev.split("\n").slice(2).filter((l) => l.includes(":")).map((l) => l.split(":")[0]!.trim())
  return names.length === 1 && names[0] === "lo"
}
export function devOfPid(pid: number): string | null {
  try {
    return fs.readFileSync(`/proc/${pid}/net/dev`, "utf8")
  } catch {
    return null
  }
}

/** The name server file both containers read. */
export const RESOLV = "nameserver 127.0.0.1\noptions timeout:5 attempts:2\n"

/** Model names and limits a provider may set; everything else of its settings is the door's or stays here. */
export const MODEL_ENV = /^(?:ANTHROPIC_(?:MODEL|SMALL_FAST_MODEL|DEFAULT_[A-Z]+_MODEL)|CLAUDE_CODE_SUBAGENT_MODEL|CLAUDE_CODE_MAX_OUTPUT_TOKENS|MAX_THINKING_TOKENS|API_TIMEOUT_MS)$/

/**
 * How many processors each of `sessions` isolated sessions may take now. The lowest share only counts among neighbours in the
 * kernel's tree, so where others wait all the same (the load above what the computer has), theirs is lowered, and raised
 * again only once there is room to spare.
 */
export function shareNow(o: { load: number; cpus: number; sessions: number; now: number }): number {
  if (o.sessions < 1) return AGENT_CPUS
  const theirs = o.now * o.sessions
  if (o.load > o.cpus && o.load > theirs) return Math.max(0.5, o.now / 2)
  if (o.load < o.cpus * 0.7) return Math.min(AGENT_CPUS, o.now * 2)
  return o.now
}
