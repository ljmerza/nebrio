/**
 * How the server replaces itself by a newer one without ever leaving the person without any (PROTOCOL §6.10, §9; DESIGN
 * §11.1, §11.2; SAFETY CS-51 to CS-54).
 *
 * - What counts as newer: a release from the project's own address, whose file is to the byte the one it announces,
 * with a higher number.
 * - The change is the move of one link. Each version has its folder `<root>/<version>/`, and `current` says which one
 * runs. The new one is unpacked and examined first. A guard stands by and moves the link back if the new server doesn't
 * report in time.
 * - The way back stays: besides the one that runs, the one before it is kept, and only when the new one has proved
 * itself for that long do older ones go.
 * - If it fails it is tried a few times more, with longer and longer pauses. The first failure is told, and the last.
 */
import { existsSync, promises as fsp, realpathSync } from "node:fs"
import { spawn } from "node:child_process"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { ServerUpdate } from "../../../codec/src/index.ts"
import type { ServerStorage } from "../../../storage/src/index.ts"
import { serverArchive, SERVICE_VARIABLE } from "../names.ts"
import type { UpkeepNotice } from "../notices.ts"
import { inWords, RELEASE_PROOF_MS, RELEASE_RETRY_MS, ROOM_FOR_RELEASE, spell, spellBytes } from "../numbers.ts"
import type { Clock, Log, Timer } from "../ports.ts"
import { runProgram } from "../programs.ts"
import { compareVersions, isVersion } from "../versions.ts"
import { REBUILD } from "../updates/agent-updates.ts"
import { writeTrouble, type LookResult, type Release, type ReleaseSource } from "./releases.ts"
import { pointLink, type GuardArgs } from "./self-update-guard.ts"

/** Why an installation can't update itself, whatever it knows of releases. */
type Cannot = "container" | "mac" | "not_a_service" | "source_checkout" | "system_package"

export type Installation =
  | {
      kind: "service"
      /** The folder with a folder for each version, and the link `current` the service runs through. */
      root: string
      version: string
      /** What starts the service anew: a program by its whole path, and its words. */
      restart: string[]
    }
  | { kind: "unavailable"; version: string; why: Cannot; howToUpdate: string }

export interface SelfUpdateOptions {
  storage: Pick<ServerStorage, "folder" | "selfUpdate" | "settings">
  clock: Clock
  timer: Timer
  install: Installation
  /** Absent: nobody has said where the releases are. */
  releases?: ReleaseSource
  /** Ends this server so that the service starts it again. */
  restartNow: () => void
  /** Looks for a release now, for the server and the app alike; ends in `take`. */
  look: () => void
  changed?: (u: ServerUpdate) => void
  notify?: (n: UpkeepNotice) => void
  /** Free bytes where the versions lie. */
  freeDisk?: (path: string) => Promise<number>
  proofMs?: number
  log?: Log
}

type Failure = NonNullable<ServerUpdate["failure"]>
type Why = "bad_release" | "computer_too_old" | "did_not_start" | "no_connection" | "no_room" | "not_permitted"

const BAD = "What came didn't match its published fingerprint, so it wasn't used."
/** Something else answers at the address: no release was come to, so there is no version to name (TS-124). */
const WRONG_ADDRESS = "The address of the releases leads to another project than the one this server came from. Nothing was fetched."
const NOT_PUBLISHED = { why: "not_published", howToUpdate: "This build knows no address of its releases yet. Install a newer one by hand when there is one." } as const
const NODE_MAJOR = Number(process.versions.node.split(".")[0])

export class SelfUpdate {
  readonly #o: SelfUpdateOptions
  /** The last guard that was started. */
  guardPid: number | null = null
  #now: "checking" | "downloading" | "idle" | "installing" | "putting_back" | "restarting" = "idle"
  #retry: (() => void) | null = null
  #tidy: (() => void) | null = null

  constructor(o: SelfUpdateOptions) {
    this.#o = o
  }
  get #version(): string {
    return this.#o.install.version
  }

  /** `snapshot.serverUpdate`. */
  view(): ServerUpdate {
    const d = this.#o.storage.selfUpdate.get()
    const no = this.#cannot()
    return {
      switch: no ? { available: false, ...no } : { available: true, on: this.#o.storage.settings.get().selfUpdate },
      now: this.#now,
      ...(d.last ? { last: { ...d.last } } : {}),
      ...(d.failure ? { failure: { ...(d.failure.release !== undefined ? { release: d.failure.release } : {}), why: d.failure.why as Failure["why"], says: d.failure.says, at: d.failure.at, nextTryAt: d.failure.nextTryAt } } : {}),
      ...(d.lastLookedAt !== undefined ? { lastLookedAt: d.lastLookedAt } : {}),
    }
  }

  #cannot(): { why: Cannot | "not_published"; howToUpdate: string } | null {
    const i = this.#o.install
    if (i.kind !== "service") return { why: i.why, howToUpdate: i.howToUpdate }
    return this.#o.releases ? null : NOT_PUBLISHED
  }

  /** At the server's start: an update that was under way is settled, for good or not. */
  async start(): Promise<void> {
    const { selfUpdate, folder } = this.#o.storage
    const f = selfUpdate.get().inFlight
    if (f) {
      if (f.to === this.#version) {
        await folder.writeFile(shownFile(f.to), String(this.#o.clock.now()), { mode: 0o600 })
        await selfUpdate.update((x) => {
          x.last = { from: f.from, to: f.to, at: this.#o.clock.now() }
          delete x.inFlight
          delete x.failure
        })
        this.#o.notify?.({ kind: "self_update_done", from: f.from, to: f.to })
        this.#o.log?.("self_update_done")
        // The version before the one before is needed no more once this one has run for the time it was given.
        this.#tidy = this.#o.timer.after(this.#proof, () => void this.#tidyUp(f).catch(() => this.#o.log?.("old_versions_not_deleted")))
      } else {
        this.#set("putting_back")
        await selfUpdate.update((x) => {
          delete x.inFlight
        })
        await this.#fail(f.to, "did_not_start", `${f.to} didn't start within ${spell(RELEASE_PROOF_MS)}, so ${this.#version} is running again.`)
        this.#set("idle")
      }
    }
    const next = selfUpdate.get().failure?.nextTryAt
    if (next != null) this.#again(next)
    this.#changed()
  }

  stop(): void {
    this.#retry?.()
    this.#tidy?.()
    this.#retry = this.#tidy = null
  }

  /** Whether a release is looked for at all: never while the person has it off (CS-54). */
  looks(): boolean {
    return this.#o.releases !== undefined && this.#o.storage.settings.get().selfUpdate
  }

  /** `settings.change` `self_update`. Turning it on looks at once, and gives a release that was given up another go. */
  async setSwitch(on: boolean): Promise<{ already: boolean } | { cannot: string }> {
    const no = this.#cannot()
    if (no) return { cannot: no.howToUpdate }
    if (this.#o.storage.settings.get().selfUpdate === on) return { already: true }
    await this.#o.storage.settings.set("selfUpdate", on)
    if (on) {
      await this.#o.storage.selfUpdate.update((x) => {
        delete x.failure
      })
      this.#o.look()
    } else {
      this.#retry?.()
      this.#retry = null
    }
    this.#changed()
    return { already: false }
  }

  /** A look begins: said on the server's page. */
  looking(): void {
    if (!this.#cannot() && this.#now === "idle") this.#set("checking")
  }

  /** What a look found. Resolves when nothing more happens to it; the server may be restarting then. */
  async take(found: LookResult): Promise<void> {
    try {
      await this.#take(found)
    } finally {
      if (this.#now !== "restarting") this.#set("idle")
    }
  }

  async #take(found: LookResult): Promise<void> {
    const { selfUpdate } = this.#o.storage
    const i = this.#o.install
    if (found.kind !== "no_connection") {
      await selfUpdate.update((x) => {
        x.lastLookedAt = this.#o.clock.now()
        // Whoever answered wrongly at the address answers rightly again.
        if (found.kind !== "bad_release" && x.failure && x.failure.release === undefined) delete x.failure
      })
    }
    this.#changed()
    if (this.#cannot() || i.kind !== "service" || this.#now === "restarting") return
    if (found.kind === "bad_release") {
      if (this.#due(found.release)) await this.#fail(found.release, "bad_release", found.release === undefined ? WRONG_ADDRESS : BAD)
      return
    }
    // Never back, never the same (CS-52).
    if (found.kind !== "release" || compareVersions(found.release.version, this.#version) <= 0 || !this.#due(found.release.version)) return
    await this.#install(i, found.release)
  }

  #due(release: string | undefined): boolean {
    const f = this.#o.storage.selfUpdate.get().failure
    return !f || f.release !== release || (f.nextTryAt !== null && f.nextTryAt <= this.#o.clock.now())
  }

  async #install(i: Extract<Installation, { kind: "service" }>, release: Release): Promise<void> {
    const { folder, selfUpdate } = this.#o.storage
    const v = release.version
    const keeps = `${this.#version} keeps running.`
    let archive = ""
    let beside = ""
    try {
      const need = release.server.size * ROOM_FOR_RELEASE
      // Not known isn't too little: a disk that is full says so when it is.
      const free = await (this.#o.freeDisk ?? freeDisk)(i.root).catch(() => Infinity)
      if (free < need) return await this.#fail(v, "no_room", `${spellBytes(need, Math.ceil)} are needed and ${spellBytes(free, Math.floor)} are free.`)

      this.#set("downloading")
      await folder.ensureDir("self-update")
      const rel = `self-update/${serverArchive(v)}`
      await folder.remove(rel).catch(() => {})
      archive = folder.abs(rel)
      const got = await this.#o.releases!.fetch(release.server, archive)
      if (got === "bad_release") return await this.#fail(v, got, BAD)
      if (got === "no_connection") return await this.#fail(v, got, `${v} couldn't be fetched: the connection broke off. ${keeps}`)
      if (got !== "ok") return await this.#fail(v, got, got === "no_room" ? "The disk is full." : `Nebrio may not write to its own folder. ${keeps}`)

      this.#set("installing")
      beside = join(i.root, `.${v}.new`)
      await fsp.rm(beside, { recursive: true, force: true })
      await fsp.mkdir(beside, { mode: 0o755 })
      const top = await unpack(archive, beside)
      const said = top === null ? null : await whatItSays(join(beside, top))
      if (top === null || said?.version !== v) return await this.#fail(v, "bad_release", BAD)
      if (said.node !== undefined && said.node > NODE_MAJOR) return await this.#fail(v, "computer_too_old", `${v} needs Node ${said.node} or newer, and this computer has Node ${NODE_MAJOR}. ${keeps}`)

      const target = join(i.root, v)
      const current = join(i.root, "current")
      const previous = realpathSync(current)
      if (previous === target) return
      await fsp.rm(target, { recursive: true, force: true })
      await fsp.rename(join(beside, top), target)
      await folder.remove(shownFile(v)).catch(() => {})
      await selfUpdate.update((x) => {
        x.inFlight = { from: this.#version, to: v, startedAt: this.#o.clock.now(), previousInstall: previous }
      })
      try {
        await pointLink(current, target)
      } catch (e) {
        await selfUpdate.update((x) => {
          delete x.inFlight
        })
        throw e
      }
      this.#guard({ current, previous, shown: folder.abs(shownFile(v)), proofMs: this.#proof, restart: i.restart })
      this.#o.log?.("self_update_restarting")
      this.#set("restarting")
      this.#o.restartNow()
    } catch (e) {
      const why = writeTrouble(e)
      await this.#fail(v, why, why === "no_room" ? "The disk is full." : `Nebrio may not write to ${i.root}. ${keeps}`)
    } finally {
      if (archive) await fsp.rm(archive, { force: true }).catch(() => {})
      if (beside) await fsp.rm(beside, { recursive: true, force: true }).catch(() => {})
    }
  }

  get #proof(): number {
    return this.#o.proofMs ?? RELEASE_PROOF_MS
  }

  #guard(a: GuardArgs): void {
    const script = fileURLToPath(new URL("./self-update-guard.ts", import.meta.url))
    const g = spawn(process.execPath, [script, JSON.stringify(a)], { detached: true, stdio: "ignore", cwd: "/", env: { PATH: process.env.PATH ?? "/usr/bin:/bin", ...busOf(process.env) } })
    g.on("error", () => {})
    g.unref()
    this.guardPid = g.pid ?? null
  }

  /** `release`: undefined where none was come to. */
  async #fail(release: string | undefined, why: Why, says: string): Promise<void> {
    let attempts = 1
    let nextTryAt: number | null = null
    await this.#o.storage.selfUpdate.update((x) => {
      attempts = x.failure && x.failure.release === release ? x.failure.attempts + 1 : 1
      const wait = RELEASE_RETRY_MS[attempts - 1]
      nextTryAt = wait === undefined ? null : this.#o.clock.now() + wait
      if (nextTryAt === null && release !== undefined) says = `${release} ${why === "did_not_start" ? "didn't start" : "couldn't be brought in"} ${inWords(attempts)} times. It isn't tried again; the next version is.`
      x.failure = { ...(release !== undefined ? { release } : {}), why, says, at: this.#o.clock.now(), attempts, nextTryAt }
    })
    this.#o.log?.("self_update_failed", { attempts })
    if (attempts === 1 || nextTryAt === null) this.#o.notify?.({ kind: "self_update_failed", ...(release !== undefined ? { release } : {}), says, nextTryAt })
    if (nextTryAt !== null) this.#again(nextTryAt)
    this.#changed()
  }

  /** The next try has a time of its own, beside the looks of every day. */
  #again(at: number): void {
    this.#retry?.()
    this.#retry = this.#o.timer.after(Math.max(0, at - this.#o.clock.now()), () => {
      this.#retry = null
      if (this.looks()) this.#o.look()
    })
  }

  /** Deletes every version but the one in use and the one before it. */
  async #tidyUp(f: { from: string; to: string }): Promise<void> {
    const i = this.#o.install
    if (i.kind !== "service") return
    for (const name of await fsp.readdir(i.root)) {
      const is = join(i.root, name)
      if (isVersion(name) && name !== f.from && name !== f.to && (await fsp.lstat(is)).isDirectory()) await fsp.rm(is, { recursive: true, force: true })
    }
    await this.#o.storage.folder.remove(shownFile(f.to)).catch(() => {})
  }

  #set(now: SelfUpdate["now"]): void {
    if (this.#now === now) return
    this.#now = now
    this.#changed()
  }
  get now() {
    return this.#now
  }
  #changed(): void {
    this.#o.changed?.(this.view())
  }
}

const shownFile = (version: string): string => `self-update/shown-${version}`

/** What a person's service manager is reached by. */
const busOf = (env: NodeJS.ProcessEnv): Record<string, string> => Object.fromEntries(["DBUS_SESSION_BUS_ADDRESS", "HOME", "XDG_RUNTIME_DIR"].flatMap((n) => (env[n] !== undefined ? [[n, env[n]]] : [])))

async function freeDisk(path: string): Promise<number> {
  const s = await fsp.statfs(path)
  return s.bavail * s.bsize
}

/** Unpacks an archive with one folder in it and nothing but files and folders under that; its name, or null. */
async function unpack(archive: string, into: string): Promise<string | null> {
  const tar = existsSync("/usr/bin/tar") ? "/usr/bin/tar" : "/bin/tar"
  const names = await runProgram(tar, ["-tzf", archive])
  const kinds = await runProgram(tar, ["-tvzf", archive])
  const top = names.code === 0 && kinds.code === 0 ? onlyFolder(names.output, kinds.output) : null
  if (top === null) return null
  const x = await runProgram(tar, ["-xzf", archive, "-C", into, "--no-same-owner", "--no-same-permissions"])
  if (x.code === 0) return top
  throw Object.assign(new Error("not unpacked"), { code: /no space left|disk quota/i.test(x.output) ? "ENOSPC" : "EACCES" })
}

/** The one folder that everything in an archive lies in, by its two listings; null when something in it is a link, or lies elsewhere. */
export function onlyFolder(names: string, kinds: string): string | null {
  const all = names.split("\n").filter((n) => n !== "")
  const top = all[0]?.replace(/^\.\//, "").split("/")[0] ?? ""
  if (!/^[A-Za-z0-9][\w.-]*$/.test(top)) return null
  const within = all.every((n) => {
    const parts = n.replace(/^\.\//, "").split("/")
    return parts[0] === top && !parts.includes("..")
  })
  const plain = kinds.split("\n").filter((l) => l !== "").every((l) => /^[-d]/.test(l))
  return within && plain ? top : null
}

/** Which version an unpacked program says it is, and the oldest Node it runs on. */
async function whatItSays(dir: string): Promise<{ version: unknown; node?: number } | null> {
  const read = async (name: string): Promise<Record<string, unknown>> => JSON.parse(await fsp.readFile(join(dir, name), "utf8")) as Record<string, unknown>
  try {
    const { version } = await read("version.json")
    const engines = (await read("package.json").catch(() => ({}) as Record<string, unknown>)).engines as { node?: unknown } | undefined
    const node = typeof engines?.node === "string" ? /^>=\s*(\d+)/.exec(engines.node)?.[1] : undefined
    return { version, ...(node !== undefined ? { node: Number(node) } : {}) }
  } catch {
    return null
  }
}

/** Where the package of a Debian system lays the program (DESIGN §11.1). */
export const PACKAGED = "/usr/lib/nebrio-host/program"

/** Whether this installation can update itself, and if not why, and what to do instead. */
export function detectInstall(o: { root: string; version: string; restart: string[]; platform?: NodeJS.Platform; arch?: string; env?: NodeJS.ProcessEnv; exists?: (p: string) => boolean }): Installation {
  const exists = o.exists ?? existsSync
  const env = o.env ?? process.env
  const platform = o.platform ?? process.platform
  const no = (why: Cannot, howToUpdate: string): Installation => ({ kind: "unavailable", version: o.version, why, howToUpdate })
  if (exists("/.dockerenv") || exists("/run/.containerenv") || env.container) return no("container", `Fetch the new release's files into the folder you built from, then: ${REBUILD}`)
  if (platform === "linux" && o.root === PACKAGED) {
    return no("system_package", `Fetch the package for this computer from the newest release (nebrio-host-…-linux-${o.arch === "arm64" ? "arm64" : "x86_64"}.deb), install it with sudo apt install ./ and its name, then run nebrio setup. Until then this server goes on as it is.`)
  }
  if (exists(join(o.root, ".git"))) return no("source_checkout", "Update the working copy with git pull, then restart the server.")
  if (platform === "darwin") return no("mac", "Install the new release from the project's releases page.")
  if (!env[SERVICE_VARIABLE]) return no("not_a_service", "Install the new release and restart the server. Run as a service it updates itself.")
  return { kind: "service", root: o.root, version: o.version, restart: o.restart }
}

