/**
 * What this computer can do for isolated sessions, and what they are made with: Docker as it answered last, the images, the closed box, the words
 * the agent asks at its first start, the folder judge's view of this computer. Kept as `SealedStatus` says it and told when it changes.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { MachineCan, SealedStatus } from "../../codec/src/index.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"
import type { SealedImageWord } from "./image.ts"
import { FILES } from "../../storage/src/index.ts"
import { Box } from "./box.ts"
import { CLAUDE_IN, onceName, ownFilter, serverTag } from "./container.ts"
import { askArgs, webUser } from "./door/containers.ts"
import { thisComputer, type Own } from "./door/addresses.ts"
import { narrow, type Kind } from "./door/maker.ts"
import { SignInTurn } from "./door/turn.ts"
import { Unlisted } from "./door/unlisted.ts"
import { cannotRunThere, readFirstQuestions, whatToAsk, type FirstQuestions } from "./first-questions.ts"
import { readMountinfo, type FolderPlaces } from "./folders.ts"
import { browserImage, IMAGE_KINDS, Images, type ImageKind, type ImageStore } from "./image.ts"
import { FirstAnswers } from "./isolated-answers.ts"
import { managedHere } from "./managed.ts"
import { isOwnMachine, memoryHere, type MemoryHere } from "./memory.ts"
import { HomeAddresses } from "./net.ts"
import type { BoxHanded } from "./options.ts"
import { orgMounts, orgRules, type OrgFile } from "./org-rules.ts"
import { lookupPublicAddress, noAnswer, type DockerResult, type DockerStep, type Report } from "./ports.ts"
import { freeOf, lowOf, ROOM_NUMBERS, sizeIn, systemStatFs, type Free, type RoomNumbers, type StatFs } from "./room.ts"
import { SockDirs } from "./sock-dirs.ts"
import { dockerFacts, type DockerFacts } from "./status.ts"
import { ensurePrivateDir, newRef } from "./util.ts"
import { STATUS_ASK_MS } from "./values.ts"
import { SAYS } from "./words.ts"
import { CHOICE_SAYS } from "./choice-words.ts"

/** Who only shows the state is answered from what is known for so long; the page with a "look again" asks for less (`STATUS_ASK_MS`). */
const KNOWN_MS = 60_000
/** Changed when the words are read another way: then they are read anew. */
const READ_AS = "1"
/** Docker's own answer about itself, asked by a person who waits, and at the server's start, when it may only just be starting too. */
const INFO_MS = 8_000
const INFO_FIRST_MS = 20_000
/** Docker that is away is asked for every ten seconds; after five minutes once a minute while something runs, else as seldom as the line does. */
const AWAY_ASK_MS = 10_000
const AWAY_SOON_MS = 5 * 60_000
const AWAY_ASK_LATER_MS = 60_000
const AWAY_ASK_IDLE_MS = 5 * 60_000
/** Reading the agent's first questions: its start, its screens, and an image that Docker unpacks for the first time. */
const ASK_MS = 100_000

export type SealedCan = NonNullable<MachineCan["sealed"]>
export type Asked = DockerResult & { asked: boolean }

export class Machine {
  readonly o: BoxHanded
  readonly report: Report
  readonly platform: string
  /** Why isolated sessions can never run where this server runs, whatever is installed or switched on; `refusal`: to a device that asks for one. */
  readonly never: { why: "not_linux" | "container"; says: string; refusal: string } | null
  readonly uid: number
  readonly gid: number
  readonly tag: string
  readonly stateDir: string
  readonly runsDir: string
  readonly web: number
  readonly room: RoomNumbers
  readonly statfs: StatFs
  readonly dockerProgram: string
  readonly rulesBase: string
  readonly turn: SignInTurn
  readonly unlisted = new Unlisted()
  readonly homes: HomeAddresses
  readonly socks: SockDirs
  readonly images: Readonly<Record<SealedImageWord, Images>>
  readonly browserImages: Images
  readonly box: Box
  readonly first: FirstAnswers
  facts: DockerFacts | null = null
  stopped = false
  /** Of the runs, as far as the box is asked about them. */
  running: () => number = () => 0
  /** Whether any isolated session runs, however it is signed in. */
  runs: () => boolean = () => false
  everSignedIn: () => boolean = () => false
  /** Said behind Docker's own state while the line waits for it. */
  lineWaits: () => boolean = () => false
  /** Whether a session that just started waits for its maker's rules, which it can't ask for. */
  asksRules: () => boolean = () => false
  /** Docker, a switch or an image is another than before. */
  onCan: () => void = () => {}
  onAnswers: (by?: string) => void = () => {}

  /** Since when Docker hasn't answered; null: it did, the last time it was asked anything. */
  #awayAt: number | null = null
  /** When a question got no answer, until it is known what became of Docker. */
  #suspectAt: number | null = null
  /** It answered this server once; it is there and lets whoever asks wait. */
  #heard = false
  #late = false
  #askAgain: (() => void) | null = null
  #asking: Promise<void> | null = null
  #lastTold = ""
  /** The container the first questions are read in now: not one that was left over. */
  askingIn: string | null = null

  static async open(o: BoxHanded): Promise<Machine> {
    const files = o.storage.files
    const stores: Record<SealedImageWord, ImageStore> = { with_tools: await files.note(FILES.image), small: await files.note(FILES.imageSmall) }
    return new Machine(o, stores, await files.note(FILES.imageBrowser))
  }
  private constructor(o: BoxHanded, stores: Record<SealedImageWord, ImageStore>, browserStore: ImageStore) {
    this.o = o
    this.report = o.report ?? (() => {})
    this.platform = o.platform ?? process.platform
    this.never = this.platform !== "linux" ? { why: "not_linux", says: SAYS.notLinux, refusal: SAYS.needLinux(this.platform) } : o.inContainer ? { why: "container", says: SAYS.inContainer, refusal: SAYS.inContainer } : null
    this.uid = o.uid ?? process.getuid?.() ?? 1000
    this.gid = o.gid ?? process.getgid?.() ?? 1000
    this.stateDir = fs.realpathSync.native(o.storage.folder.root)
    this.tag = idOf(o.storage) ?? serverTag(this.stateDir)
    this.runsDir = path.join(this.stateDir, "sealed", ".runs")
    this.web = webUser(this.uid, this.gid)
    this.room = { ...ROOM_NUMBERS, ...o.room }
    this.statfs = o.statfs ?? systemStatFs
    this.dockerProgram = o.dockerProgram ?? "docker"
    this.rulesBase = o.managedSettings ?? managedHere(this.platform)
    this.turn = new SignInTurn(o.turnClock)
    this.socks = new SockDirs(o.socketBase, process.getuid?.() ?? this.uid)
    ensurePrivateDir(path.join(this.stateDir, "sealed"))
    ensurePrivateDir(this.runsDir)
    this.homes = new HomeAddresses({
      named: () => o.storage.settings.get().statedAddress?.host, ask: o.lookupHome ?? ((family) => lookupPublicAddress(family)), own: () => this.ownAddresses(), ...(o.net ? { resolve: (n) => o.net!.resolve(n) } : {}),
    })
    const images = (kind: ImageKind, store: ImageStore): Images => new Images({
      docker: o.docker, tag: this.tag, store, buildDir: path.join(this.stateDir, "sealed", ".build"), uid: this.uid, gid: this.gid, now: () => o.clock.now(), ...(o.imageSource ? { source: o.imageSource } : {}), clock: o.clock, timer: o.timer, kind,
      changed: () => this.statusChanged(),
      result: (r) => {
        if (!r.ok) return this.report({ kind: "docker_failed", step: r.step })
        if (r.built) this.report({ kind: "image_built", ...(r.bytes !== undefined ? { bytes: r.bytes } : {}) })
        void this.knowFirst()
        // Without an image the agent couldn't be asked.
        if (this.box.status().state === "not_known") this.#askBox(true)
      },
    })
    this.images = { with_tools: images(IMAGE_KINDS.with_tools, stores.with_tools), small: images(IMAGE_KINDS.small, stores.small) }
    this.browserImages = images(browserImage(this.web), browserStore)
    this.box = new Box({ ...this.boxParts(), turn: this.turn, unlisted: this.unlisted, rules: () => this.rules(), rulesBase: this.rulesBase, program: this.platform === "linux" ? o.claudeProgram : null, running: () => this.running(), everSignedIn: () => this.everSignedIn(), changed: () => this.statusChanged() })
    this.first = new FirstAnswers({
      file: o.storage.isolatedAnswers, now: () => o.clock.now(), kept: path.join(this.stateDir, "sealed", ".first-questions.json"), version: () => this.#agentNow(), read: () => this.#readAsked(),
      changed: () => {
        this.onAnswers()
        const no = this.first.trouble()
        if (this.stopped || no?.kind !== "unknown") return
        this.report({ kind: "first_questions_unknown", ...(no.version !== undefined ? { version: no.version } : {}) })
        o.tellOwner(`${SAYS.answers.mayAsk(no.version)} ${SAYS.answers.asksItself}`)
      },
    })
  }

  /** What the boxes of both agents stand on. */
  boxParts() {
    const { o } = this
    return {
      docker: (args: string[], ms: number) => this.ask(args, ms), readAnswer: this.o.readAnswer, failed: (step: DockerStep) => this.report({ kind: "docker_failed", step }), dockerProgram: { command: this.dockerProgram }, server: o.serverName(),
      tag: this.tag, uid: this.uid, gid: this.gid, clock: o.clock, timer: o.timer, dir: this.runsDir,
      socketDir: (ref: string, own: string) => this.socks.make(ref, own), dropSocketDir: (ref: string) => this.socks.drop(ref),
      image: async (make: boolean) => {
        const there = this.#usable()
        return !make && !there ? null : (there ?? this.images.with_tools).ready()
      },
      can: () => this.#boxCan(), version: () => this.facts?.container.version, parent: () => this.facts?.group, ...(o.net ? { net: o.net } : {}), own: () => this.own(),
    }
  }
  async #boxCan(): Promise<{ ok: true } | { ok: false; says: string } | undefined> {
    const { o } = this
    if (this.never) return { ok: false, says: this.never.says }
    if (!o.storage.settings.isOn("sealed")) return undefined
    await this.fresh(true)
    const { facts } = this
    if (facts?.container.state !== "ready") return { ok: false, says: facts && !facts.can.ok && (facts.container.state === "no_permission" || facts.container.state === "too_old") ? facts.can.says : SAYS.box.noContainer(o.serverName()) }
    const c = this.can()
    if (!c.possible) return { ok: false, says: this.cannotSays(c) }
    if (!this.#usable()) return { ok: false, says: this.images.with_tools.making || this.images.small.making ? SAYS.door.imageComes : SAYS.box.imageFirst }
    return { ok: true }
  }

  // ---- Docker

  /** Without a word in the log; `asked` is false when the docker program itself couldn't be run. */
  async ask(args: string[], timeoutMs?: number): Promise<Asked> {
    // Where they can never run there is nothing of ours to ask after.
    if (this.never) return { code: 1, stdout: "", stderr: "", asked: false }
    try {
      const at = this.o.clock.now()
      const r = await this.o.docker(args, timeoutMs ? { timeoutMs } : {})
      // Its own question of how it is decides; anything else that got no answer has that asked at once.
      if (args[0] !== "info" && noAnswer(r) && !this.stopped) {
        if (this.#awayAt === null && this.facts?.container.state === "ready") this.#suspectAt ??= at
        void this.askNow()
      }
      return { ...r, asked: true }
    } catch {
      return { code: 1, stdout: "", stderr: "", asked: false }
    }
  }
  async call(step: DockerStep, args: string[], timeoutMs?: number): Promise<Asked> {
    const r = await this.ask(args, timeoutMs)
    if (r.code !== 0) this.report({ kind: "docker_failed", step })
    return r
  }
  /** Whether these containers are gone; Docker saying that one never was counts. */
  async removed(names: readonly string[], timeoutMs: number): Promise<boolean> {
    const all = await Promise.all(names.map((n) => this.ask(["rm", "-f", "-v", n], timeoutMs)))
    const left = all.filter((r) => r.code !== 0 && !/No such container/i.test(r.stderr))
    for (const _ of left) this.report({ kind: "docker_failed", step: "remove" })
    return left.length === 0
  }
  /** The names of every container of this server that is there; null: it can't be told. */
  async containers(): Promise<string[] | null> {
    const ls = await this.call("list", ["ps", "-a", ...ownFilter(this.tag), "--format", "{{.Names}}"], 30_000)
    return ls.code === 0 ? ls.stdout.split("\n").map((s) => s.trim()).filter(Boolean) : null
  }

  // ---- What it can do

  can(): SealedCan {
    const { settings } = this.o.storage
    if (this.never) return { possible: false, why: this.never.why }
    if (!settings.isOn("sealed")) return { possible: false, why: "turned_off" }
    if (!this.facts) return { possible: false, why: "no_container_tool" }
    if (!this.facts.can.ok) return { possible: false, why: this.facts.can.why }
    return { possible: true, homeNetworkPossible: settings.isOn("sealedHomeNetwork") }
  }
  cannotSays(c: SealedCan): string {
    if (c.possible) return ""
    return this.never ? this.never.says : c.why === "turned_off" ? SAYS.turnedOff : this.facts && !this.facts.can.ok ? this.facts.can.says : SAYS.noContainerTool
  }
  /** Docker asked now, and why isolated sessions can't run; for the line. */
  async readyNow(): Promise<{ ok: true } | { ok: false; why: string; says: string }> {
    await this.askNow()
    const c = this.can()
    if (c.possible) return { ok: true }
    const its = this.facts?.container.state
    return { ok: false, why: c.why, says: c.why !== "no_container_tool" ? this.cannotSays(c) : its === "missing" || its === "no_permission" || its === "too_old" ? this.facts!.container.says : SAYS.line.notReady }
  }
  /** Docker doesn't answer: what runs is left as it is, and nothing is concluded from what can't be asked. */
  get away(): boolean {
    return this.#awayAt !== null
  }
  /** What `docker info` said last is where Docker stands; while it is away it is asked again and again. */
  #stands(): void {
    const state = this.facts?.container.state
    if (state === "ready") this.#heard = true
    if (state !== "not_running") this.#awayAt = null
    else this.#awayAt ??= this.#suspectAt ?? this.facts!.at
    this.#suspectAt = null
    this.#askAgain?.()
    this.#askAgain = null
    if (this.#awayAt === null || this.stopped || !this.o.storage.settings.isOn("sealed")) return
    const soon = this.o.clock.now() - this.#awayAt < AWAY_SOON_MS
    this.#askAgain = this.o.timer.after(soon ? AWAY_ASK_MS : this.runs() ? AWAY_ASK_LATER_MS : AWAY_ASK_IDLE_MS, () => void this.askNow())
  }
  /** Asks Docker now, once for everyone asking at the same time. */
  askNow(ms = INFO_MS): Promise<void> {
    this.#asking ??= (async () => {
      const before = JSON.stringify(this.can())
      try {
        if (this.never) return
        const said = await this.ask(["info", "--format", "{{json .}}"], ms)
        this.#late = said.late === true
        this.facts = dockerFacts(said, this.o.clock.now())
        if (this.facts.container.state === "ready") await Promise.all([this.images.with_tools.look(), this.images.small.look()])
        // Told by themselves when they are known: whoever asked doesn't wait for a container.
        this.#askBox()
        void this.knowFirst()
      } finally {
        this.#asking = null
        this.#stands()
        if (JSON.stringify(this.can()) !== before) this.onCan()
        this.statusChanged()
      }
    })()
    return this.#asking
  }
  /** At the server's start. */
  probe(): Promise<void> {
    return this.askNow(INFO_FIRST_MS)
  }
  /** Docker's answer no older than a minute, or ten seconds when asked to look again. */
  async fresh(refresh: boolean): Promise<void> {
    if (!this.facts || this.o.clock.now() - this.facts.at >= (refresh ? STATUS_ASK_MS : KNOWN_MS)) await this.askNow()
    // Nobody has asked the box since this server started: not known isn't "nobody is signed in".
    if (this.box.status().state === "not_known") this.#askBox()
  }
  #askBox(now = false): void {
    if (this.facts?.can.ok && this.o.storage.settings.isOn("sealed")) void this.box.look(now)
  }

  /** This computer's addresses as they are now, in both families. */
  ownAddresses(): string[] | null {
    return (this.o.ownAddresses ?? thisComputer)()
  }
  own(): Own {
    return { own: this.ownAddresses(), homePublic: this.homes.known() }
  }
  /** Throws `RulesRefused` where an organisation's rules can't hold in a container. */
  rules(): OrgFile[] {
    return orgRules(this.rulesBase)
  }
  codexRules(): string | null {
    const at = this.o.codexRules ?? "/etc/codex"
    try {
      return fs.realpathSync.native(at) === at && fs.lstatSync(at).isDirectory() ? at : null
    } catch {
      return null
    }
  }

  // ---- How much there is of it (DESIGN §10.33, §10.34)

  /** Where every isolated session writes, whatever its folder: here, and into Docker's storage where that is this computer's. */
  shared(): string[] {
    return [this.stateDir, ...(this.facts?.storage !== undefined && !this.ownMachine() ? [this.facts.storage] : [])]
  }
  /** The disk of these folders and of what all of them write to, where less is free than the computer keeps for itself; null: there is room. */
  low(folders: readonly string[] = []): Free | null {
    return lowOf(freeOf([...this.shared(), ...folders], this.room, this.statfs))
  }
  /** The same as half a sentence, with what could be gained; null: there is room. */
  async noRoom(folders: readonly string[] = []): Promise<string | null> {
    const low = this.low(folders)
    if (low === null) return null
    if (low.bytes >= low.kept) return SAYS.room.noFiles
    return SAYS.room.low(low.bytes, low.kept, await this.could().catch(() => 0))
  }
  /** What the copies would give whose work is in the person's folders. */
  could: () => Promise<number> = () => Promise.resolve(0)
  /** Each disk they write to, for the page with the sizes. */
  free(folders: readonly string[] = []): Free[] {
    return freeOf([...this.shared(), ...folders], this.room, this.statfs)
  }
  /** This computer's own; null: it can't be read. */
  #memory(): MemoryHere | null {
    return (this.o.memory ?? memoryHere)()
  }
  /** Docker has a machine of its own, and its memory and disk are that machine's. */
  ownMachine(): boolean {
    const here = this.#memory()
    return here !== null && isOwnMachine({ memTotal: this.facts?.memTotal, system: this.facts?.system }, here.totalBytes)
  }
  /** What a container could have of memory now. In a machine of Docker's own it is known as the last count in there saw it (`inside`), and before the first one not at all. */
  memory(): { totalBytes: number; freeBytes: number | null; ownMachine: boolean; computerShort?: true } | null {
    const here = this.#memory()
    if (!this.ownMachine()) return here && { ...here, ownMachine: false }
    const its = this.inside()
    const total = its?.total ?? this.facts?.memTotal
    if (total === undefined) return null
    // Docker has a computer of its own here, which may have room while the real one has none left: below 2 GB, or an eighth of a small one, it begins to write memory to its disk.
    return { totalBytes: total, freeBytes: its?.free ?? null, ownMachine: true, ...(here !== null && here.freeBytes < Math.min(2 * 1024 ** 3, here.totalBytes / 8) ? { computerShort: true as const } : {}) }
  }
  /** The memory of Docker's own machine by the last count. */
  inside: () => { total: number; free: number } | null = () => null
  /** The two sizes as the person set them, or the first ones for this computer. */
  sizes(): { disk: RoomSize; memory: RoomSize } {
    return this.o.storage.settings.isolatedRoom(this.memory()?.totalBytes ?? this.#memory()?.totalBytes ?? 0)
  }
  /** What a session may write by its record: what it was given itself, else what holds for all. */
  diskOf(record: { disk?: unknown } | undefined): RoomSize {
    return sizeIn(record?.disk) ?? this.sizes().disk
  }

  places(othersWritable: readonly string[]): FolderPlaces {
    const { o } = this
    return {
      home: o.home, agentFolders: [o.claudeDir, o.claudeJson, ...o.agentFolders], serverFolders: [this.stateDir, ...o.serverFolders],
      pathDirs: o.pathDirs ?? (process.env.PATH ?? "").split(":").filter((d) => d.startsWith("/")), othersWritable: [...othersWritable], mountinfo: (o.mountinfo ?? readMountinfo)(),
    }
  }

  // ---- Images

  /** One that is there to run something of the agent's own in. */
  #usable(): Images | null {
    return [this.images.with_tools, this.images.small].find((i) => i.state().usable) ?? null
  }
  /** One with a browser holds all the tools: there is no small one of that kind. */
  imageFor(image: SealedImageWord, browser: boolean): Images {
    return browser ? this.browserImages : this.images[image]
  }
  /** Why a session that reaches this far can't have a browser, or null. */
  noBrowser(reach: Kind): string | null {
    return narrow(reach) && this.o.browserWhenShut !== true ? CHOICE_SAYS.browserNotShut : null
  }

  // ---- What the agent asks at its first start

  /** The agent's program as it is now: another file is another version, whatever it calls itself. */
  #agentNow(): string | null {
    if (this.never || !this.o.claudeProgram) return null
    try {
      const real = fs.realpathSync.native(this.o.claudeProgram)
      const st = fs.statSync(real)
      return st.isFile() ? `${READ_AS} ${real} ${st.size} ${Math.floor(st.mtimeMs)}` : null
    } catch {
      return null
    }
  }
  async #readAsked(): Promise<FirstQuestions | "cannot_run" | null> {
    const img = await this.#usable()?.ready()
    if (!img) return null
    if (this.o.readQuestions) return this.o.readQuestions(img.id)
    const name = (this.askingIn = onceName(newRef()))
    const r = await this.ask(askArgs({ name, image: img.id, uid: this.uid, gid: this.gid, parent: this.facts?.group, program: this.o.claudeProgram!, org: orgMounts(this.rules(), this.rulesBase) }, this.tag, whatToAsk(CLAUDE_IN)), ASK_MS)
    if (r.code !== 0) {
      this.report({ kind: "docker_failed", step: "run" })
      // Docker waits for its disk when it removes something.
      await this.ask(["rm", "-f", "-v", name], 20_000)
    }
    return r.code !== 0 ? null : cannotRunThere(r.stdout) ? "cannot_run" : readFirstQuestions(r.stdout)
  }
  /** Reads them when they aren't known and can be; `ms`: no longer than this is waited for. */
  async knowFirst(ms = 0): Promise<void> {
    if (this.stopped || !this.o.storage.settings.isOn("sealed") || !this.facts?.can.ok || !this.#usable()) return
    const known = this.first.know().catch(() => {}).then(() => this.statusChanged())
    if (ms === 0) return
    let stop = (): void => {}
    await Promise.race([known, new Promise<void>((done) => (stop = this.o.timer.after(ms, done)))])
    stop()
  }
  get canRead(): boolean {
    return this.#usable() !== null
  }
  #imageSays(): string | null {
    if (!this.o.storage.settings.isOn("sealed")) return null
    const no = this.first.trouble()
    const says = [
      ...(!no ? [] : [no.kind === "unknown" ? SAYS.answers.mayAsk(no.version) : no.kind === "cannot_run" ? SAYS.answers.cannotRun("Claude Code") : SAYS.answers.notReadInImage]), ...(this.asksRules() ? [SAYS.answers.asksRules] : []),
    ]
    return says.length > 0 ? says.join(" ") : null
  }
  /** What one that reaches this far does before it works, for whoever starts it, each by itself; empty: nothing that is known. */
  saysFirst(kind: Kind, asks = this.first.trouble()?.kind === "unknown"): string[] {
    const no = this.first.trouble()
    return [
      ...(narrow(kind) ? [SAYS.answers.asksRules] : []),
      ...(asks ? [`${SAYS.answers.mayAsk(no?.kind === "unknown" ? no.version : undefined)} ${narrow(kind) ? SAYS.answers.asksItselfShut : SAYS.answers.asksItself}`] : []),
    ]
  }

  // ---- As devices see it

  status(): SealedStatus {
    const f: DockerFacts = this.facts ?? { container: { state: "missing", says: this.never?.says ?? SAYS.docker.dockerUnknown }, can: { ok: false, why: "no_container_tool", says: SAYS.noContainerTool }, at: this.o.clock.now() }
    const more = this.#imageSays()
    /** What is wrong with one that is there; one that is being made, or wasn't, has its own words. */
    const said = (word: SealedImageWord) => {
      const i = this.images[word].shown(word)
      return more !== null && (i.state === "ready" || i.state === "outdated") ? { ...i, says: i.says ? `${i.says} ${more}` : more } : i
    }
    const signIn = this.box.status()
    const canStart = this.can().possible && this.#usable() !== null && this.first.trouble()?.kind !== "cannot_run" && (signIn.state === "ready" || signIn.state === "ends_soon")
    // Whoever sees that Docker isn't there sees what becomes of the line.
    // With isolated sessions off nothing waits for it, and since when is nobody's concern.
    const its = this.#awayAt === null || !this.o.storage.settings.isOn("sealed") || !(this.#heard || this.#late || this.runs()) ? f.container
      : { ...f.container, state: "not_answering" as const, since: this.#awayAt, says: SAYS.docker.away(this.o.clock.now() - this.#awayAt, this.runs()) }
    const container = its.state !== "ready" && this.lineWaits() ? { ...its, says: `${its.says} ${SAYS.line.waitsForDocker}` } : its
    return { container, images: [said("with_tools"), said("small")], signIn, canStart, checkedAt: f.at }
  }
  /** Tells every device, if anything but the time of the look changed. */
  statusChanged(): void {
    if (this.stopped) return
    const s = this.status()
    const text = JSON.stringify({ ...s, checkedAt: 0 })
    if (text === this.#lastTold) return
    this.#lastTold = text
    this.o.picture.setSealedStatus(s)
  }

  stop(): void {
    this.stopped = true
    this.#askAgain?.()
    for (const i of [this.images.with_tools, this.images.small, this.browserImages]) i.stop()
    this.box.stop()
  }
}

/** The load others make and the processors there are (`giving way`). */
export const loadNow = (o: BoxHanded): { load: number; cpus: number } => ({ load: (o.load ?? (() => os.loadavg()[0]!))(), cpus: o.cpus ?? os.cpus().length })

function idOf(storage: BoxHanded["storage"]): string | null {
  try {
    return storage.identity.serverId()
  } catch {
    return null
  }
}
