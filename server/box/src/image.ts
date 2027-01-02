/**
 * The images isolated sessions run in (DESIGN §10.25): built from this server's own copy of `src/image`, copied to a build folder of its own
 * first, so that nothing a session can write is ever its source; labelled as this server's; recorded by id with the recipe it came from.
 * Sessions run the recorded id, never a tag. A changed recipe (an update, another user) builds again.
 *
 * `Images` makes one at a time for whoever asks (a start, a device, the owner), with each step Docker names said in this server's words.
 */
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import type { SealedImage } from "../../../contract/ts/sealed.ts"
import type { SealedImageWord } from "../../../contract/ts/reach.ts"
import type { SealedImageFile } from "../../../contract/ts/storage.ts"
import type { NoteStore } from "../../storage/src/index.ts"
import type { Clock, DockerPort, Timer } from "./ports.ts"
import { labelArgs } from "./container.ts"
import { ensurePrivateDir, newRef } from "./util.ts"
import { IMAGE_PROGRESS_MS } from "./values.ts"
import { SAYS } from "./words.ts"

export type { SealedImageWord } from "../../../contract/ts/reach.ts"
export const IMAGE_SOURCE = path.join(import.meta.dirname, "image")
/** What both hold of ours: the porch's and the agent's first programs, and the check's. */
const SCRIPTS = ["agent.sh", "ask.py", "codex.py", "porch.py", "porch.sh", "probe.py", "said.py", "setup.py", "shut.py"]
const BROWSER_SCRIPTS = ["pages.py", "web-settings.json", "web.py"]

/** Its file, as the storage hands it out: null when none was built. */
export type ImageStore = Pick<NoteStore<SealedImageFile>, "get" | "put">
/** One of the server's images: what it is called, its files, the first of which says how it is made, and what lies in it for building. */
export interface ImageKind {
  name: string
  files: readonly string[]
  args?: Record<string, string>
  tools: readonly string[]
}
/** One may do the same in either (SAFETY TS-113); only what lies ready inside differs. */
export const IMAGE_KINDS: Readonly<Record<SealedImageWord, ImageKind>> = {
  with_tools: { name: "with-tools", files: ["Dockerfile.tools", ...SCRIPTS], tools: ["cargo", "gcc", "go", "make", "pip", "pnpm", "poetry", "uv", "yarn"] },
  small: { name: "small", files: ["Dockerfile", ...SCRIPTS], tools: ["git"] },
}
/** With a browser. `web`: the user the browser runs as. */
export const browserImage = (web: number): ImageKind => ({ name: "browser", files: ["Dockerfile.browser", ...SCRIPTS, ...BROWSER_SCRIPTS], args: { NEBRIO_BOX_WEB: `${web}` }, tools: IMAGE_KINDS.with_tools.tools })

const IMAGE_ID = /^sha256:[0-9a-f]{64}$/
/** Docker answers for what it has at once; it removes an image within a minute. */
const ASK_MS = 8_000
const REMOVE_MS = 60_000
/** Fetching some GB over a slow line and unpacking them. */
const BUILD_MS = 30 * 60_000
/** Of the recipe's sum in its name: enough that two don't meet. */
const TAG_LETTERS = 12

export function recipeOf(source: string, uid: number, gid: number, kind: ImageKind): string {
  const h = createHash("sha256").update(JSON.stringify({ uid, gid, ...kind.args }))
  for (const f of kind.files) h.update(JSON.stringify([f, fs.readFileSync(path.join(source, f)).toString("base64")]))
  return h.digest("hex")
}
export const tagOf = (kind: ImageKind, recipe: string): string => `nebrio-box:${kind.name}-${recipe.slice(0, TAG_LETTERS)}`

/** What is recorded, when Docker could have given such an id. */
function recorded(store: ImageStore): Readonly<SealedImageFile> | null {
  const v = store.get()
  return v !== null && IMAGE_ID.test(v.imageId) ? v : null
}

export type ImageResult = { ok: true; id: string; built: boolean; /** How large it became, when Docker says. */ bytes?: number } | { ok: false; step: "image" | "build" }

export interface ImageAsk {
  docker: DockerPort
  tag: string
  store: ImageStore
  /** A private folder for what is handed to Docker while it builds. */
  buildDir: string
  uid: number
  gid: number
  now: () => number
  source?: string
  build?: boolean
  kind: ImageKind
  /** Make it again from the start, whatever is there (nothing kept from an earlier making). */
  force?: boolean
  /** A making begins. */
  begins?: () => void
  /** Each line Docker prints while it makes the image. */
  onLine?: (line: string) => void
}

/** What Docker says of an image it has: its id and its size. Null: it hasn't it, or doesn't answer. */
async function lookAt(docker: DockerPort, name: string): Promise<{ id: string; bytes?: number } | "gone" | null> {
  const r = await docker(["image", "inspect", "--format", "{{.Id}} {{.Size}}", name], { timeoutMs: ASK_MS })
  if (r.code !== 0) return /no such image/i.test(r.stderr) ? "gone" : null
  const [id = "", size = ""] = r.stdout.trim().split(" ")
  return IMAGE_ID.test(id) ? { id, ...(/^\d{1,15}$/.test(size) ? { bytes: Number(size) } : {}) } : null
}

/** The image to run: the recorded one when its recipe is today's and Docker still has it, else built now, which takes minutes. */
export async function ensureImage(o: ImageAsk): Promise<ImageResult> {
  const source = o.source ?? IMAGE_SOURCE
  const recipe = recipeOf(source, o.uid, o.gid, o.kind)
  const rec = recorded(o.store)
  if (rec && rec.recipeSha256 === recipe && !o.force) {
    const there = await lookAt(o.docker, rec.imageId)
    if (there !== null && there !== "gone" && there.id === rec.imageId) return { ok: true, built: false, ...there }
    // Docker didn't say that it is gone: it is away, and nothing is made in the place of one that may be there.
    if (there === null) return { ok: false, step: "image" }
  }
  if (o.build === false) return { ok: false, step: "image" }
  o.begins?.()
  const dir = path.join(o.buildDir, newRef())
  const tag = tagOf(o.kind, recipe)
  try {
    ensurePrivateDir(o.buildDir)
    fs.mkdirSync(dir, { mode: 0o700 })
    for (const f of o.kind.files) {
      fs.copyFileSync(path.join(source, f), path.join(dir, f))
      fs.chmodSync(path.join(dir, f), f.endsWith(".sh") ? 0o755 : 0o644)
    }
    const b = await o.docker(["build", ...(o.force ? ["--pull", "--no-cache"] : []), "-f", path.join(dir, o.kind.files[0]!),
      "--build-arg", `NEBRIO_BOX_UID=${o.uid}`, "--build-arg", `NEBRIO_BOX_GID=${o.gid}`, ...Object.entries(o.kind.args ?? {}).flatMap(([k, v]) => ["--build-arg", `${k}=${v}`]),
      ...labelArgs(o.tag), "-t", tag, dir], { timeoutMs: BUILD_MS, ...(o.onLine ? { onLine: o.onLine } : {}) })
    if (b.code !== 0) {
      for (const l of b.stderr.split("\n")) o.onLine?.(l)
      return { ok: false, step: "build" }
    }
    const made = await lookAt(o.docker, tag)
    if (made === null || made === "gone") return { ok: false, step: "build" }
    await o.store.put({ format: 1, imageId: made.id, recipeSha256: recipe, builtAt: o.now() })
    // The one before is there for nothing now: Docker keeps it while a session still runs in it.
    if (rec && rec.imageId !== made.id) await o.docker(["image", "rm", rec.imageId], { timeoutMs: REMOVE_MS }).catch(() => {})
    return { ok: true, built: true, ...made }
  } catch {
    return { ok: false, step: "build" }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// What Docker prints while it makes the image, in this server's words.

export type ImageStep = { step: number; of: number; says: string }

/** The step a line of Docker's names (`#7 [3/5] RUN …` or `Step 3/9 : RUN …`), or null. */
export function stepOf(line: string): ImageStep | null {
  const m = /^#\d+ \[(?:[A-Za-z0-9_-]{1,40} )?(\d{1,3})\/(\d{1,3})\] (.*)/.exec(line) ?? /^Step (\d{1,3})\/(\d{1,3}) : (.*)/.exec(line)
  if (!m) return null
  const step = Number(m[1])
  const of = Number(m[2])
  if (step < 1 || of < 1 || step > of) return null
  const what = m[3]!
  const w = SAYS.imageSteps
  const says = /^FROM\b/.test(what) ? w.base
    : /install.* chromium\b/.test(what) ? w.browser
    : /apt-get install.*\bgit\b/.test(what) ? w.git
    : /apt-get|npm install|pip install/.test(what) ? w.tools
    : /passwd|useradd|groupadd/.test(what) ? w.user
    : /^COPY\b/.test(what) ? w.scripts
    : /a-s|\/usr\/local\/lib\/nebrio-box/.test(what) ? w.closing
    : w.other
  return { step, of, says }
}

const FAILURES: [RegExp, "disk" | "network" | "docker"][] = [
  [/cannot connect to the docker daemon|is the docker daemon running|error during connect/i, "docker"],
  [/no space left on device|disk quota exceeded/i, "disk"],
  [/temporary failure (in name resolution|resolving)|could not resolve|no such host|network is unreachable|i\/o timeout|tls handshake|connection (refused|timed out|reset)|dial tcp|failed to fetch|unable to fetch/i, "network"],
]
export function failureOf(text: string): "disk" | "network" | "docker" | "other" {
  for (const [re, why] of FAILURES) if (re.test(text)) return why
  return "other"
}

type Last = { kind: "building"; step: ImageStep | null } | { kind: "failed"; says: string } | null

export interface ImagesOptions extends Omit<ImageAsk, "build" | "force" | "begins" | "onLine"> {
  clock: Clock
  timer: Timer
  /** The state changed (while it is made, at most once a second). */
  changed: () => void
  result: (r: ImageResult) => void
}

/** The image, made once at a time whoever asks. */
export class Images {
  readonly #o: ImagesOptions
  #line: Promise<unknown> = Promise.resolve()
  #making = 0
  #last: Last = null
  /** Whether Docker has the recorded image, and how large it is; null when it hasn't been asked. */
  #there: boolean | null = null
  #bytes: number | undefined
  #toldAt = Number.NEGATIVE_INFINITY
  #telling: (() => void) | null = null

  constructor(o: ImagesOptions) {
    this.#o = o
  }

  /** Whether Docker was asked about the recorded image. */
  get looked(): boolean {
    return this.#there !== null
  }

  get making(): boolean {
    return this.#making > 0
  }

  /** The image for a start: a good one at once, even while another is being made; else the one being made, or made now. */
  async ensure(): Promise<ImageResult> {
    const { clock: _c, timer: _t, changed: _h, result: _r, ...ask } = this.#o
    if (this.making) {
      const r = await ensureImage({ ...ask, build: false })
      if (r.ok) return r
    }
    return this.#make(false)
  }

  /** A good one that is there, or null and one begins to be made: a start that must answer in time can't wait for it. */
  async ready(): Promise<{ ok: true; id: string } | null> {
    const { clock: _c, timer: _t, changed: _h, result: _r, ...ask } = this.#o
    const r = await ensureImage({ ...ask, build: false })
    if (r.ok) {
      this.#has(r.bytes)
      return { ok: true, id: r.id }
    }
    if (!this.making) void this.#make(false).catch(() => {})
    return null
  }

  /** Makes it again whatever is there. */
  build(): Promise<ImageResult> {
    return this.#make(true)
  }

  #make(force: boolean): Promise<ImageResult> {
    if (force) this.#making++
    if (force) this.#begins()
    const p = this.#line.then(async () => {
      const { clock: _c, timer: _t, changed: _h, result: _r, ...ask } = this.#o
      let begun = force
      let step: ImageStep | null = null
      let why: "disk" | "network" | "docker" | "other" = "other"
      try {
        const r = await ensureImage({
          ...ask,
          force,
          begins: () => {
            if (!begun) this.#making++
            if (!begun) this.#begins()
            begun = true
          },
          onLine: (l) => {
            const s = stepOf(l)
            if (s) {
              step = s
              this.#last = { kind: "building", step: s }
              this.#soon()
            }
            const f = failureOf(l)
            if (f !== "other" && why !== "disk") why = f
          },
        })
        if (begun) this.#last = r.ok ? null : { kind: "failed", says: SAYS.imageMakingFailed(step, why) }
        if (r.ok) this.#has(r.bytes)
        this.#o.result(r)
        return r
      } finally {
        if (begun) {
          this.#making--
          this.#now()
        }
      }
    })
    this.#line = p.catch(() => {})
    return p
  }

  #begins(): void {
    this.#last = { kind: "building", step: null }
    this.#now()
  }
  #now(): void {
    this.#telling?.()
    this.#telling = null
    this.#toldAt = this.#o.clock.now()
    this.#o.changed()
  }
  /** Progress, for `sealed_status_changed`. */
  #soon(): void {
    if (this.#telling) return
    const wait = this.#toldAt + IMAGE_PROGRESS_MS - this.#o.clock.now()
    if (wait <= 0) this.#now()
    else this.#telling = this.#o.timer.after(wait, () => this.#now())
  }

  #has(bytes: number | undefined): void {
    this.#there = true
    this.#bytes = bytes
  }

  /** Asks Docker whether the recorded image is still there. */
  async look(): Promise<void> {
    const rec = recorded(this.#o.store)
    if (!rec) return
    const r = await lookAt(this.#o.docker, rec.imageId).catch(() => null)
    if (r === "gone") this.#there = false
    else if (r !== null) this.#has(r.bytes)
  }

  /** Its state as `SealedStatus.images` has it. */
  shown(image: SealedImageWord): SealedImage {
    const { state } = this.state()
    return { image, ...state, ...(this.#bytes !== undefined && this.#there !== false && state.builtAt !== undefined ? { bytes: this.#bytes } : {}), tools: [...this.#o.kind.tools] }
  }

  /** How it stands, and whether a session could start from what is there. */
  state(): { state: Omit<SealedImage, "image">; usable: boolean } {
    const rec = recorded(this.#o.store)
    const there = rec !== null && this.#there !== false
    const last = this.#last
    if (last?.kind === "building" && this.making) {
      return { state: { state: "building", ...(rec && there ? { builtAt: rec.builtAt } : {}), ...(last.step ? { progress: last.step } : {}), says: SAYS.imageBeingMade }, usable: there }
    }
    if (last?.kind === "failed") return { state: { state: "failed", ...(rec && there ? { builtAt: rec.builtAt } : {}), says: last.says }, usable: there }
    if (!rec || !there) return { state: { state: "missing", says: SAYS.imageMissing }, usable: false }
    let recipe = ""
    try {
      recipe = recipeOf(this.#o.source ?? IMAGE_SOURCE, this.#o.uid, this.#o.gid, this.#o.kind)
    } catch {
      /* our own files can't be read: it reads outdated */
    }
    if (rec.recipeSha256 !== recipe) return { state: { state: "outdated", builtAt: rec.builtAt, says: SAYS.imageOutdated }, usable: true }
    return { state: { state: "ready", builtAt: rec.builtAt }, usable: true }
  }

  stop(): void {
    this.#telling?.()
    this.#telling = null
  }
}
