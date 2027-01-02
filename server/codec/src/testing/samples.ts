/**
 * The contract's samples (`contract/fixtures/`), by name and by message. For tests only.
 *
 * A sample's name is its file name without `.json`: `session.start.request`, `session.start.answer~needs-trust`,
 * `snapshot~unknown-extras`. They are the tree's; another folder of them can be named with `NEBRIO_FIXTURES`, or given to each call as `dir`.
 */
import { readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { messageInfo, type Sender } from "../messages.ts"
import { isRequestType } from "../requests.ts"

export interface SampleInfo {
  /** `session.start.answer~needs-trust` */
  name: string
  /** The name without its variant: `session.start.answer`. */
  base: string
  /** The message as PROTOCOL.md names it: `session.start`. */
  message: string
  /** For requests: which half. */
  part: "answer" | "request" | null
  /** `needs-trust`, or null for the plain sample. */
  variant: string | null
  /** Who sends it; null when the name is no message of this protocol. */
  sender: Sender | null
  file: string
}

export interface Sample extends SampleInfo {
  /** The file's text, exactly. */
  text: string
  /** Parsed with `JSON.parse`. */
  value: unknown
}

export interface SampleOptions {
  /** The fixtures folder; goes before the environment and the tree's. */
  dir?: string
}

const OURS = fileURLToPath(new URL("../../../../contract/fixtures", import.meta.url))

/** The fixtures folder. */
export function fixturesDir(options: SampleOptions = {}): string {
  return options.dir ?? (process.env.NEBRIO_FIXTURES || OURS)
}

/** What a sample name says about itself. */
export function describeSample(nameOrFile: string, dir = ""): SampleInfo {
  const name = nameOrFile.replace(/\.json$/, "")
  const tilde = name.indexOf("~")
  const base = tilde < 0 ? name : name.slice(0, tilde)
  const variant = tilde < 0 ? null : name.slice(tilde + 1)
  const m = base.match(/^(.*)\.(request|answer)$/)
  const isRequestHalf = m !== null && isRequestType(m[1])
  const info = messageInfo(base)
  return {
    name,
    base,
    message: isRequestHalf ? m[1] : base,
    part: isRequestHalf ? (m[2] as "answer" | "request") : null,
    variant,
    sender: info ? info.sender : null,
    file: dir ? join(dir, `${name}.json`) : `${name}.json`,
  }
}

/**
 * Every sample, or those of one message. `message` matches the message (`session.start` gives its request and every
 * answer) or the exact base name (`session.start.answer`). Sorted by name.
 */
export function listSamples(message?: string, options: SampleOptions = {}): SampleInfo[] {
  const dir = resolve(fixturesDir(options))
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => describeSample(f, dir))
    .filter((s) => message === undefined || s.message === message || s.base === message)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** One sample by name (`session.stop.request`, `chat_update~unknown-entry`; `.json` may be given). Throws if missing. */
export function loadSample(name: string, options: SampleOptions = {}): Sample {
  const dir = resolve(fixturesDir(options))
  const info = describeSample(name, dir)
  const text = readFileSync(info.file, "utf8")
  return { ...info, text, value: JSON.parse(text) }
}
