/**
 * The fixture player: every sample of the contract, by name, read by the shared readers and written by the shared writers.
 */
import { readFileSync, readdirSync } from "node:fs"
import { SAMPLES, newContext, readMessage, registry, writeMessage, type MessageKind, type ReadMode, type Side } from "../contract.ts"

export type Role = "one" | "request" | "answer"

export interface Sample {
  /** The file's name without `.json`; no two samples share it. */
  id: string
  /** The message's name in the contract, `chat.follow`. */
  name: string
  role: Role
  /** What stands behind `~`; "" for the plain one. */
  variant: string
  kind: MessageKind
  /** Holds a word, a field or a kind that the contract doesn't list, on purpose. */
  unknown: boolean
  /** The sample as the file has it. */
  text: string
}

export interface Reading {
  value: unknown
  /** What the reader met and didn't know: fields, words, kinds of message or variant. */
  extras: string[]
  unknownWords: string[]
  unknownKinds: string[]
}

/** How the contract marks samples that hold something unknown: `~unknown-…`, `~<case>-unknown-…` or `~unknown`. */
const HOLDS_UNKNOWN = /~(?:[a-z0-9-]+-)?unknown-|~unknown$/

/** Which message a file's name speaks of. `x.answer` is the answer to `x` only where `x` is a request. */
export function partsOf(id: string): Pick<Sample, "name" | "role" | "variant"> {
  const at = id.indexOf("~")
  const stem = at < 0 ? id : id.slice(0, at)
  const variant = at < 0 ? "" : id.slice(at + 1)
  for (const role of ["request", "answer"] as const) {
    const name = stem.slice(0, -role.length - 1)
    if (stem.endsWith("." + role) && registry[name]?.kind === "request") return { name, role, variant }
  }
  return { name: stem, role: "one", variant }
}

const sideOf = (role: Role): Side | undefined => (role === "one" ? undefined : role)

export class Player {
  readonly all: readonly Sample[]
  readonly #byId = new Map<string, Sample>()

  constructor(folder: string = SAMPLES) {
    const all: Sample[] = []
    for (const file of readdirSync(folder).filter((f) => f.endsWith(".json")).sort()) {
      const id = file.slice(0, -".json".length)
      const parts = partsOf(id)
      const entry = Object.hasOwn(registry, parts.name) ? registry[parts.name] : undefined
      if (!entry) throw new Error(`sample ${id}: the contract has no message "${parts.name}"`)
      const sample: Sample = { id, ...parts, kind: entry.kind, unknown: HOLDS_UNKNOWN.test(id), text: readFileSync(folder + "/" + file, "utf8") }
      all.push(sample)
      this.#byId.set(id, sample)
    }
    this.all = all
  }

  /** The sample with this file name (without `.json`). A name that isn't there is a mistake in the test. */
  sample(id: string): Sample {
    const found = this.#byId.get(id)
    if (!found) throw new Error(`no sample "${id}"`)
    return found
  }

  /** A fresh copy of a sample's value, so that a test can change it. */
  value<T = any>(id: string): T {
    return JSON.parse(this.sample(id).text) as T
  }

  /** Every sample of a message, in the files' order. */
  of(name: string, role?: Role): Sample[] {
    return this.all.filter((s) => s.name === name && (role === undefined || s.role === role))
  }

  ofKind(...kinds: MessageKind[]): Sample[] {
    return this.all.filter((s) => kinds.includes(s.kind))
  }
}

/** Reads a sample as the side that gets it would: the server strictly what an app asks, everyone tolerantly what a server says. */
export function readSample(sample: Sample, mode: ReadMode = sample.role === "request" ? "request" : "tolerant"): Reading {
  return readText(sample.name, sample.role, sample.text, mode)
}

export function readText(name: string, role: Role, text: string, mode: ReadMode = "tolerant"): Reading {
  const entry = registry[name]
  const reader = role === "one" ? entry?.read : entry?.[role]
  if (!reader) throw new Error(`the contract has no ${role === "one" ? "message" : role} "${name}"`)
  const ctx = newContext(mode)
  const value = reader(JSON.parse(text), "$", ctx)
  return { value, extras: [...ctx.extras], unknownWords: [...ctx.unknownWords], unknownKinds: [...ctx.unknownKinds] }
}

/** Reads a sample, writes it with the shared writer and gives back both, for comparing. Not for samples with something unknown: a writer refuses those. */
export function thereAndBack(sample: Sample): { read: unknown; again: unknown } {
  const read = readSample(sample).value
  const side = sideOf(sample.role)
  return { read, again: readMessage(sample.name, writeMessage(sample.name, read, side), side) }
}

/** The same value with every object's fields in one order and without `undefined`: two that are the same JSON give the same text. */
export function sameText(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, (v as Record<string, unknown>)[k]])) : v,
  )
}
