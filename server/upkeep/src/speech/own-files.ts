/**
 * The files of the server's own recogniser (STORAGE §2.9): fetched into `speech/part/` from the addresses
 * the release names, checked there, unpacked there, and only then moved to `speech/files/`, with `speech/own.json` saying
 * what each file must be. What differs is deleted and never used (SAFETY TS-22).
 */
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { createReadStream, createWriteStream, promises as fsp } from "node:fs"
import { totalmem } from "node:os"
import { join } from "node:path"
import type { OwnSpeechFile } from "../../../../contract/ts/storage.ts"
import type { SpeechState } from "../../../../contract/ts/speech.ts"
import type { StateFolder } from "../../../storage/src/index.ts"
import { MINUTE, REDIRECTS_MOST, spellBytes } from "../numbers.ts"
import type { Clock, Timer } from "../ports.ts"
import { isObj } from "../setup/doc.ts"
import { fileSha256 } from "../upkeep/releases.ts"
import type { EngineFiles } from "./engine.ts"
import { SPEECH_NEEDS, type SpeechPiece, type SpeechRelease } from "./release.ts"

const OWN = "speech/own.json"
const FILES = "speech/files"
const PART = "speech/part"
/** Nothing came for this long: the site has stopped answering. */
const STALL_MS = MINUTE
/** Half a gigabyte of bzip2 takes a small computer two minutes. */
const UNPACK_MS = 10 * MINUTE
/** From GitHub's page to where its files lie are one or two steps. */
const MAX_HOPS = REDIRECTS_MOST

type Failed = Extract<SpeechState, { kind: "failed" }>
type Cannot = Extract<SpeechState, { kind: "cannot" }>
type Fetching = Extract<SpeechState, { kind: "fetching" }>
type FailedWhy = "download_failed" | "wrong_file" | "disk_full" | "did_not_start" | "other"

const SAYS: Record<FailedWhy, string> = {
  download_failed: "The download stopped: the site didn't answer.",
  wrong_file: "What came wasn't the file it should be. It was deleted.",
  disk_full: "The disk is full.",
  did_not_start: "It was fetched but doesn't start on this computer.",
  other: "It failed; see the server's log.",
}

class FetchTrouble extends Error {
  readonly why: FailedWhy
  readonly says: string
  constructor(why: FailedWhy, says = SAYS[why]) {
    super(why)
    this.why = why
    this.says = says
  }
}

const isFull = (e: unknown): boolean => ["ENOSPC", "EDQUOT"].includes((e as { code?: string })?.code ?? "") || /no space left|disk quota/i.test(String((e as Error)?.message ?? ""))

/** What tar's --strip-components=1 does, for any Python 3: plain files alone, and none outside the folder. */
const UNPACK = `
import os, shutil, sys, tarfile
with tarfile.open(sys.argv[1]) as archive:
    for m in archive:
        parts = m.name.split('/')[1:]
        if not m.isfile() or not parts or '..' in parts or '' in parts: continue
        to = os.path.join(sys.argv[2], *parts)
        os.makedirs(os.path.dirname(to), exist_ok=True)
        with archive.extractfile(m) as src, open(to, 'wb') as out: shutil.copyfileobj(src, out)
`

/** Runs a program to its end; it is over, not only told to stop, when this settles. */
function run(file: string, args: string[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const c = spawn(file, args, { stdio: ["ignore", "ignore", "pipe"], env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LC_ALL: "C" } })
    let said = ""
    c.stderr.on("data", (b: Buffer) => (said = (said + b.toString("utf8")).slice(-4_000)))
    const kill = () => void c.kill("SIGKILL")
    const late = setTimeout(kill, UNPACK_MS)
    if (signal.aborted) kill()
    signal.addEventListener("abort", kill)
    let broken: Error | null = null
    c.on("error", (e) => (broken = e))
    c.on("close", (code) => {
      clearTimeout(late)
      signal.removeEventListener("abort", kill)
      if (code === 0 && !broken) resolve()
      else reject(broken ?? new Error(said.trim() || "it ended early"))
    })
  })
}

export interface OwnFilesOptions {
  folder: StateFolder
  clock: Clock
  timer: Timer
  /** What this server's release names for this computer; null: none. */
  release: SpeechRelease | null
  /** What this computer is called, for a sentence about it. */
  serverName(): string
  memory?: () => number
  freeDisk?: () => number | Promise<number>
  tar?: string
  /** Starts it once, after fetching: whether it starts on this computer at all. */
  tryIt(files: EngineFiles): Promise<void>
  changed(): void
  log(event: string, fields?: Record<string, number | boolean>): void
}

export class OwnFiles {
  readonly #o: OwnFilesOptions
  readonly release: SpeechRelease | null
  readonly bytes: number
  /** What is in place, whatever release named it. */
  #own: OwnSpeechFile | null = null
  #cannot: Cannot | null = null
  #failed: Failed | null = null
  /** `inPlace`: what it fetched has taken the old one's place; `done`: and it starts. */
  #fetching: { state: Fetching; stop: AbortController; end: Promise<void>; inPlace: boolean; done: boolean } | null = null
  #stopped = false
  #lane: Promise<unknown> = Promise.resolve()

  constructor(o: OwnFilesOptions) {
    this.#o = o
    this.release = o.release
    this.bytes = (o.release?.pieces ?? []).reduce((n, p) => n + p.bytes, 0)
  }

  /** At the server's start: what a fetching left is deleted, and files that nothing vouches for. */
  async start(): Promise<void> {
    await this.#o.folder.removeTree(PART).catch(() => this.#o.log("speech_files_unreadable"))
    await this.look()
  }

  /** Looks at what is there; one that didn't start may be tried again after this. */
  look(): Promise<void> {
    return this.#alone(async () => {
      if (this.#fetching) return
      if (this.#failed?.why === "did_not_start") this.#failed = null
      try {
        this.#own = await this.#read()
        if (!this.#own) await this.#o.folder.removeTree(FILES)
      } catch {
        this.#own = null
        this.#o.log("speech_files_unreadable")
      }
      await this.#measure()
    })
  }

  /** The state without a recogniser found on the computer. */
  state(): SpeechState {
    if (this.#fetching) return { ...this.#fetching.state }
    if (this.usable()) return { kind: "ready", by: "own" }
    if (this.#failed) return { ...this.#failed }
    if (this.#cannot) return { ...this.#cannot }
    return { kind: "can_fetch", bytes: this.bytes }
  }

  get fetching(): boolean {
    return this.#fetching !== null
  }

  /** On disk now, in bytes, whether or not it is used. */
  onDisk(): number | undefined {
    return this.#own?.files.reduce((n, f) => n + f.bytes, 0)
  }

  /** What the process is started on; null when there is nothing to start. Only one that this release names (TS-22). */
  usable(): EngineFiles | null {
    if (!this.#own || this.#failed || this.#fetching || !this.release || this.#own.version !== this.release.version) return null
    return this.#engineFiles(this.#own)
  }

  #engineFiles(own: OwnSpeechFile): EngineFiles {
    return { home: this.#o.folder.abs(FILES), files: own.files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })) }
  }

  /** Begins to fetch it. */
  async fetch(bytes: number): Promise<"already" | "begun" | { cannot: string } | "stale"> {
    if (this.#fetching || this.usable()) return "already"
    await this.#alone(() => this.#measure())
    if (this.#fetching || this.usable()) return "already"
    if (this.#cannot) return { cannot: this.#cannot.why === "wrong_kind" ? "Listening isn't made for this kind of computer." : this.#cannot.says }
    if (bytes !== this.bytes) return "stale"
    const stop = new AbortController()
    const before = this.#failed
    this.#failed = null
    this.#o.log("speech_fetch_begun", { bytes: this.bytes })
    const f = { state: { kind: "fetching", got: 0, bytes: this.bytes, step: "downloading" } as Fetching, stop, end: Promise.resolve(), inPlace: false, done: false }
    this.#fetching = f
    f.end = this.#fetchAll(f, stop.signal)
      .then(
        () => {
          f.done = true
          this.#o.log("speech_fetch_done")
        },
        async (e: unknown) => {
          if (stop.signal.aborted) {
            // Only what came is deleted. When the server stops, one that is whole stays, and is tried when it is needed.
            if (f.inPlace && !this.#stopped) await this.#clear().catch(() => {})
            else if (!f.inPlace && before?.why === "did_not_start") this.#failed = before
            return
          }
          const t = e instanceof FetchTrouble ? e : new FetchTrouble(isFull(e) ? "disk_full" : "other")
          this.#o.log(`speech_fetch_failed.${t.why}`)
          this.#fail(t.why, t.says)
        },
      )
      .finally(async () => {
        await this.#o.folder.removeTree(PART).catch(() => {})
        await this.#measure().catch(() => {})
        this.#fetching = null
        this.#o.changed()
      })
    this.#o.changed()
    return "begun"
  }

  /** Stops fetching and deletes what came; false when nothing was being fetched (any more). */
  async stopFetching(): Promise<boolean> {
    const f = this.#fetching
    if (!f) return false
    f.stop.abort()
    await f.end
    return !f.done
  }

  /** Takes it off the computer; false when there was none. */
  remove(): Promise<boolean> {
    return this.#alone(async () => {
      const was = this.#own !== null
      if (was && !this.#fetching) {
        await this.#clear()
        await this.#measure()
        this.#o.log("speech_removed")
      }
      return was && !this.#fetching
    })
  }

  /** What the process said of the files, or that it doesn't start. A wrong file takes all of them with it. */
  async startFailed(why: "wrong_file" | "did_not_start"): Promise<void> {
    if (this.#fetching || !this.#own) return
    this.#fail(why, why === "wrong_file" ? "The recogniser's files on this computer weren't what they should be. They were deleted." : "The recogniser doesn't start on this computer.")
    this.#o.log(`speech_start_failed.${why}`)
    if (why === "wrong_file") await this.#alone(() => this.#clear(true)).catch(() => {})
    this.#o.changed()
  }

  /** When the fetching under way has ended. */
  settled(): Promise<void> {
    return this.#fetching?.end ?? Promise.resolve()
  }

  /** The server stops: what came is deleted at its next start. */
  stop(): void {
    this.#stopped = true
    this.#fetching?.stop.abort()
  }

  // -------------------------------------------------------------------------------------------------------------------

  #alone<T>(fn: () => Promise<T>): Promise<T> {
    const mine = this.#lane.then(fn)
    this.#lane = mine.catch(() => {})
    return mine
  }

  #fail(why: FailedWhy, says: string): void {
    this.#failed = { kind: "failed", why, says, at: this.#o.clock.now(), bytes: this.bytes }
  }

  async #clear(keepFailed = false): Promise<void> {
    // Without its list nothing there is ever used.
    this.#own = null
    if (!keepFailed) this.#failed = null
    await this.#o.folder.remove(OWN)
    await this.#o.folder.removeTree(FILES)
  }

  async #read(): Promise<OwnSpeechFile | null> {
    const r = await this.#o.folder.readFile(OWN)
    if (r.kind === "missing") return null
    if (r.kind !== "ok") throw r.error
    let v: unknown = null
    try {
      v = JSON.parse(r.data.toString("utf8"))
    } catch {
      // damaged
    }
    const good =
      isObj(v) &&
      v.format === 1 &&
      typeof v.version === "string" &&
      Array.isArray(v.files) &&
      v.files.length > 0 &&
      v.files.every((f) => isObj(f) && typeof f.path === "string" && f.path.split("/").every((p) => p !== "" && p !== "." && p !== "..") && Number.isSafeInteger(f.bytes) && (f.bytes as number) >= 0 && typeof f.sha256 === "string" && /^[0-9a-f]{64}$/.test(f.sha256))
    if (good) return v as unknown as OwnSpeechFile
    await this.#o.folder.setAside(OWN)
    this.#o.log("speech_list_damaged")
    return null
  }

  /** Whether this computer can have one. */
  async #measure(): Promise<void> {
    const says = (why: Cannot["why"], text: string) => (this.#cannot = { kind: "cannot", why, says: text })
    this.#cannot = null
    if (!this.release) return void says("wrong_kind", "It isn't made for this kind of computer.")
    const memory = (this.#o.memory ?? totalmem)()
    if (memory < SPEECH_NEEDS.memory) return void says("too_little_memory", `It needs ${spellBytes(SPEECH_NEEDS.memorySaid)} of memory; ${this.#o.serverName()} has ${spellBytes(memory)}.`)
    // Not known isn't too little: a disk that is full is said when it is.
    const free = await (async () => (this.#o.freeDisk ? this.#o.freeDisk() : fsp.statfs(this.#o.folder.root).then((s) => s.bavail * s.bsize)))().catch(() => Infinity)
    if (free < SPEECH_NEEDS.disk) says("too_little_disk", `${spellBytes(SPEECH_NEEDS.disk)} are needed and ${spellBytes(free, Math.floor)} are free.`)
  }

  async #fetchAll(f: { state: Fetching; inPlace: boolean }, signal: AbortSignal): Promise<void> {
    const { folder } = this.#o
    const { state } = f
    const step = (s: Fetching["step"]) => {
      state.step = s
      this.#o.changed()
    }
    await folder.removeTree(PART)
    await folder.ensureDir(PART)
    const pieces = this.release!.pieces
    const at = (i: number) => folder.abs(`${PART}/download-${i}`)
    for (const [i, p] of pieces.entries()) await this.#download(p, at(i), state, signal)
    // As they lie on the disk, before anything looks into them.
    step("checking")
    for (const [i, p] of pieces.entries()) {
      signal.throwIfAborted()
      if ((await fsp.stat(at(i))).size !== p.bytes || (await digestOf(at(i), p, signal)) !== p.digest) throw new FetchTrouble("wrong_file")
    }
    step("unpacking")
    const whole = folder.abs(`${PART}/files`)
    for (const [i, p] of pieces.entries()) {
      await this.#unpack(at(i), join(whole, p.into), signal)
      await fsp.rm(at(i))
    }
    const files: OwnSpeechFile["files"] = []
    await settleFiles(whole, "", files)
    signal.throwIfAborted()
    if (files.length === 0) throw new FetchTrouble("other")
    for (const x of files) x.sha256 = await fileSha256(join(whole, x.path))
    const own: OwnSpeechFile = { format: 1, version: this.release!.version, files, fetchedAt: this.#o.clock.now() }
    await this.#alone(async () => {
      signal.throwIfAborted()
      f.inPlace = true
      await this.#clear()
      await folder.move(`${PART}/files`, FILES)
      await folder.writeFile(OWN, JSON.stringify(own, null, 2) + "\n", { mode: 0o644 })
      this.#own = own
    })
    await Promise.race([
      this.#o.tryIt(this.#engineFiles(own)).catch(() => {
        throw new FetchTrouble("did_not_start")
      }),
      new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true })),
    ])
    signal.throwIfAborted()
  }

  async #download(p: SpeechPiece, file: string, state: Fetching, signal: AbortSignal): Promise<void> {
    const stalled = new AbortController()
    let cancel = () => {}
    const alive = () => {
      cancel()
      cancel = this.#o.timer.after(STALL_MS, () => stalled.abort())
    }
    const both = AbortSignal.any([signal, stalled.signal])
    alive()
    try {
      const res = await this.#answer(p, both)
      const out = createWriteStream(file, { mode: 0o600 })
      // An error may come between two writes: kept until it is looked at.
      const broken = new Promise<never>((_, reject) => out.on("error", reject))
      broken.catch(() => {})
      let size = 0
      try {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          alive()
          size += chunk.length
          if (size > p.bytes) throw new FetchTrouble("wrong_file")
          if (!out.write(chunk)) await Promise.race([once(out, "drain"), broken])
          state.got += chunk.length
          this.#o.changed()
        }
        await Promise.race([new Promise<void>((r) => out.end(() => r())), broken])
      } finally {
        out.destroy()
      }
    } catch (e) {
      if (e instanceof FetchTrouble || isFull(e)) throw e
      throw new FetchTrouble("download_failed")
    } finally {
      cancel()
    }
  }

  /** The answer with the file, its address followed only to where the release says it may lead. */
  async #answer(p: SpeechPiece, signal: AbortSignal): Promise<Response> {
    let url = new URL(p.url)
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      if (!p.origins.includes(url.origin)) throw new FetchTrouble("download_failed", "The download stopped: it was sent on to another address.")
      const res = await fetch(url, { redirect: "manual", signal, headers: { accept: "application/octet-stream" } })
      const next = res.headers.get("location")
      if (res.status >= 300 && res.status < 400 && next !== null) {
        await res.body?.cancel()
        url = new URL(next, url)
        continue
      }
      if (res.ok && res.body) return res
      await res.body?.cancel()
      throw new FetchTrouble("download_failed", `The download stopped: the site answered ${res.status}.`)
    }
    throw new FetchTrouble("download_failed", "The download stopped: it was sent on without end.")
  }

  /** Every archive holds one folder: its contents go to `into`. A tar without bzip2 beside it can't read the model's; Python can. */
  async #unpack(file: string, into: string, signal: AbortSignal): Promise<void> {
    await fsp.mkdir(into, { recursive: true, mode: 0o755 })
    try {
      await run(this.#o.tar ?? "tar", ["-xf", file, "-C", into, "--strip-components=1", "--no-same-owner"], signal)
    } catch (e) {
      if (signal.aborted || isFull(e)) throw e
      await fsp.rm(into, { recursive: true, force: true })
      await fsp.mkdir(into, { recursive: true, mode: 0o755 })
      await run("python3", ["-I", "-c", UNPACK, file, into], signal)
    }
  }
}

async function digestOf(path: string, p: SpeechPiece, signal: AbortSignal): Promise<string> {
  const h = createHash(p.algorithm)
  for await (const chunk of createReadStream(path, { signal, highWaterMark: 1024 * 1024 })) h.update(chunk as Buffer)
  return h.digest(p.algorithm === "sha256" ? "hex" : "base64")
}

/** Plain files alone, 0644 in 0755; each listed with its size. */
async function settleFiles(root: string, under: string, out: OwnSpeechFile["files"]): Promise<void> {
  await fsp.chmod(join(root, under), 0o755)
  for (const name of (await fsp.readdir(join(root, under))).sort()) {
    const path = under ? `${under}/${name}` : name
    const s = await fsp.lstat(join(root, path))
    if (s.isDirectory()) await settleFiles(root, path, out)
    else if (s.isFile()) {
      await fsp.chmod(join(root, path), 0o644)
      out.push({ path, bytes: s.size, sha256: "" })
    } else await fsp.rm(join(root, path))
  }
}
