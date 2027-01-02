/**
 * How the JSON of a frame becomes a value of a type. Uses no package, and only TypeScript that Node can strip.
 *
 * Each type stands here twice, next to itself: as TypeScript with its explanation, and as a reader put together from
 * the pieces below. Nothing compares the two when Node strips the types, so `check.ts` does it with every sample.
 * Should they differ, the type is right. A server may read with these very readers.
 *
 * What a newer or an older side may send without harm (PROTOCOL.md §1.6), decided here once for all:
 * - a field nobody here has heard of is passed over (`ctx.extras` counts them);
 * - a word outside an open list (`open([...])`) stays as it is (`ctx.unknownWords`). It is shown for what it is and
 * permits nothing;
 * - a kind outside a union (`union(tag, {...})`) becomes `{ [tag]: "unrecognised", rawKind }` (`ctx.unknownKinds`), for
 * the caller to leave out or draw as a line;
 * - a member of a list of independent things (`each(...)`) that can't be read is dropped alone (`ctx.dropped`);
 * - a field that must be there and isn't, or is of another type, spoils its frame and no more: an answer then counts as
 * "not known whether it got there". The connection lives on.
 *
 * Who reads decides how strict it is (`mode`):
 * - `tolerant`, all of the above: the app, and anything a server sent;
 * - `request`, a server hearing an app (PROTOCOL.md §1.6, "The server does"): an unlisted word or kind refuses the
 * request, except in an optional field, which is then left aside (`ctx.ignored`);
 * - `write`, a server hearing itself before it speaks: whatever the contract doesn't have is an error.
 *
 * And always:
 * - an error names the place and the fault, never the value, which may be private (`ReadError.problem`);
 * - only an object's own keys count, so that `constructor`, `toString` and `__proto__` are neither fields nor kinds;
 * - whole numbers end at 2^53, from where on they no longer come back as they went;
 * - `obj` takes readers without asking for their types: each is given its type where it is declared.
 */

/** What kind of wrong a `ReadError` is. Never carries the value. */
export type ReadProblem =
  | "missing" | "wrong_type" | "too_long" | "too_short" | "too_many" | "out_of_range"
  | "unknown_word" | "unknown_kind" | "extra" | "not_both"

export class ReadError extends Error {
  path: string
  problem: ReadProblem
  /** For `too_long`, `too_short`, `too_many`, `out_of_range`: the limit that was crossed. */
  limit?: number
  /** For `too_long`, `too_many`: how long or how many it was. A length, never the value. */
  size?: number
  constructor(path: string, message: string, problem: ReadProblem = "wrong_type", limit?: number, size?: number) {
    super(`${path}: ${message}`)
    this.path = path
    this.problem = problem
    if (limit !== undefined) this.limit = limit
    if (size !== undefined) this.size = size
  }
}

/** A word not in an open set, met while reading a request (`request` mode). See `obj` for how it is handled. */
export class UnknownWordError extends ReadError {
  constructor(path: string) {
    super(path, `a word this version doesn't know`, "unknown_word")
  }
}

/** `tolerant`: the app's side and reading what a server sent. `request`: the server reading an app. `write`: checking what the server sends. */
export type ReadMode = "tolerant" | "request" | "write"

export interface ReadContext {
  extras: string[]
  unknownWords: string[]
  unknownKinds: string[]
  /** `request` mode: optional fields left out because they held a word this version doesn't know. */
  ignored: string[]
  /** `tolerant` mode: items of an `each` list left out because they couldn't be read (where, and what was wrong). */
  dropped: string[]
  mode: ReadMode
}

export function newContext(mode: ReadMode = "tolerant"): ReadContext {
  return { extras: [], unknownWords: [], unknownKinds: [], ignored: [], dropped: [], mode }
}

export type Reader<T> = (value: unknown, path: string, ctx: ReadContext) => T

/**
 * What a reader accepts, written down beside it: for `check.ts`, which holds it against the Kotlin readers, and
 * the types. Reading itself never looks at it.
 */
export type Shape =
  | { is: "text"; min?: number; max?: number }
  | { is: "whole"; min?: number; max?: number }
  | { is: "number" } | { is: "yes_no" } | { is: "anything" }
  | { is: "exactly"; value: string | number | boolean }
  | { is: "word"; words: readonly string[]; open: boolean }
  | { is: "list"; item: Reader<unknown>; max?: number; each: boolean }
  | { is: "map"; item: Reader<unknown> }
  | { is: "or_null"; inner: Reader<unknown> }
  | { is: "object"; req: Record<string, Reader<unknown>>; opt: Record<string, Reader<unknown>> }
  | { is: "union"; tag: string; variants: Record<string, Reader<unknown>> }
  | { is: "flag"; field: string; yes: Reader<unknown>; no: Reader<unknown> }
  | { is: "same"; as: () => Reader<unknown> }
const shapes = new WeakMap<Function, Shape>()
/** Gives a reader its shape. A reader written by hand around another says `{ is: "same", as: () => theOther }`. */
export function shaped<T>(shape: Shape, reader: Reader<T>): Reader<T> {
  shapes.set(reader, shape)
  return reader
}
/** The reader this one is written around, if it is. */
export function behind(reader: Reader<unknown>): Reader<unknown> | undefined {
  const s = shapes.get(reader)
  return s?.is === "same" ? s.as() : undefined
}
/** The shape of a reader, `same` followed; undefined for one that has none (a mistake `check.ts` reports). */
export function shapeOf(reader: Reader<unknown>): Shape | undefined {
  const s = shapes.get(reader)
  return s?.is === "same" ? shapeOf(s.as()) : s
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

function whatIs(v: unknown): string {
  return v === null ? "null" : Array.isArray(v) ? "a list" : typeof v
}

export const str = (opts: { max?: number; min?: number } = {}): Reader<string> => shaped({ is: "text", ...opts }, (v, p) => {
  if (typeof v !== "string") throw new ReadError(p, `expected a string, got ${whatIs(v)}`)
  if (opts.max !== undefined && v.length > opts.max) throw new ReadError(p, `string longer than ${opts.max}`, "too_long", opts.max, v.length)
  if (opts.min !== undefined && v.length < opts.min) throw new ReadError(p, `string shorter than ${opts.min}`, "too_short", opts.min, v.length)
  return v
})

export const int = (opts: { min?: number; max?: number } = {}): Reader<number> => shaped({ is: "whole", ...opts }, (v, p) => {
  if (typeof v !== "number" || !Number.isInteger(v)) throw new ReadError(p, `expected an integer, got ${whatIs(v)}`)
  if (!Number.isSafeInteger(v)) throw new ReadError(p, `integer too large to be exact`, "out_of_range")
  if (opts.min !== undefined && v < opts.min) throw new ReadError(p, `below ${opts.min}`, "out_of_range", opts.min)
  if (opts.max !== undefined && v > opts.max) throw new ReadError(p, `above ${opts.max}`, "out_of_range", opts.max)
  return v
})

export const num = (): Reader<number> => shaped({ is: "number" }, (v, p) => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ReadError(p, `expected a number`)
  return v
})

export const bool = (): Reader<boolean> => shaped({ is: "yes_no" }, (v, p) => {
  if (typeof v !== "boolean") throw new ReadError(p, `expected true or false`)
  return v
})

/** Exactly this value. Used for `type` fields of frames and for `true`-only flags. */
export const lit = <T extends string | number | boolean>(value: T): Reader<T> => shaped({ is: "exactly", value }, (v, p) => {
  if (v !== value) throw new ReadError(p, `expected ${JSON.stringify(value)}`)
  return value
})

/** A closed set of words: anything else is an error. Used only where an unknown word can't be shown safely (rare). */
export const closed = <T extends string>(words: readonly T[]): Reader<T> => shaped({ is: "word", words, open: false }, (v, p) => {
  if (typeof v !== "string" || !(words as readonly string[]).includes(v)) throw new ReadError(p, `expected one of ${words.join(", ")}`, typeof v === "string" ? "unknown_word" : "wrong_type")
  return v as T
})

/** An open set of words: a word not listed is kept and noted (see the tolerance rules above). */
export const open = <T extends string>(words: readonly T[]): Reader<T | Unlisted> => shaped({ is: "word", words, open: true }, (v, p, ctx) => {
  if (typeof v !== "string") throw new ReadError(p, `expected a word`)
  if (!(words as readonly string[]).includes(v)) {
    if (ctx.mode === "request") throw new UnknownWordError(p)
    if (ctx.mode === "write") throw new ReadError(p, `a word the contract doesn't list`, "unknown_word")
    ctx.unknownWords.push(`${p}=${v}`)
  }
  return v as T | Unlisted
})

/**
 * For an optional field whose word changes what is started: in a request an unknown one is refused with its field, never left out
 * (PROTOCOL.md §1.6). `obj` leaves out only what throws an `UnknownWordError`.
 */
export const neverLeftOut = <T>(inner: Reader<T>): Reader<T> => shaped({ is: "same", as: () => inner }, (v, p, ctx) => {
  try {
    return inner(v, p, ctx)
  } catch (e) {
    if (e instanceof UnknownWordError) throw new ReadError(e.path, "a word this version doesn't know, and nothing is started by a guess", "unknown_word")
    throw e
  }
})

/** A word from a newer version that this side doesn't know. Shown neutrally; never read as permission. */
export type Unlisted = string & { readonly __unlisted?: true }

export const arr = <T>(item: Reader<T>, opts: { max?: number } = {}): Reader<T[]> => shaped({ is: "list", item, max: opts.max, each: false }, (v, p, ctx) => {
  if (!Array.isArray(v)) throw new ReadError(p, `expected a list`)
  if (opts.max !== undefined && v.length > opts.max) throw new ReadError(p, `list longer than ${opts.max}`, "too_many", opts.max, v.length)
  return v.map((x, i) => item(x, `${p}[${i}]`, ctx))
})

/**
 * A list whose items stand for themselves (PROTOCOL.md §1.6): reading what a server sent, an item that can't be read costs
 * only itself. In `request` and `write` mode it is `arr`: there a wrong item is a wrong message. Too long a list is an
 * error in every mode.
 */
export const each = <T>(item: Reader<T>, opts: { max?: number } = {}): Reader<T[]> => {
  const strict = arr(item, opts)
  return shaped({ is: "list", item, max: opts.max, each: true }, (v, p, ctx) => {
    if (ctx.mode !== "tolerant" || !Array.isArray(v) || (opts.max !== undefined && v.length > opts.max)) return strict(v, p, ctx)
    const out: T[] = []
    v.forEach((x, i) => {
      try {
        out.push(item(x, `${p}[${i}]`, ctx))
      } catch (e) {
        if (!(e instanceof ReadError)) throw e
        ctx.dropped.push(`${e.path}: ${e.problem}`)
      }
    })
    return out
  })
}

/** A map from string keys to values of one type (keys are ids or names). */
export const dict = <T>(item: Reader<T>): Reader<Record<string, T>> => shaped({ is: "map", item }, (v, p, ctx) => {
  if (!isObject(v)) throw new ReadError(p, `expected an object`)
  const out: Record<string, T> = {}
  for (const [k, x] of Object.entries(v)) {
    // Defined, not assigned: a key `__proto__` stays a key and never becomes the object's prototype.
    Object.defineProperty(out, k, { value: item(x, `${p}.${k}`, ctx), enumerable: true, writable: true, configurable: true })
  }
  return out
})

/** `null` is a stated "none"; anything else goes to the inner reader. Absent is handled by `obj`'s optional fields. */
export const nullable = <T>(inner: Reader<T>): Reader<T | null> => shaped({ is: "or_null", inner }, (v, p, ctx) => (v === null ? null : inner(v, p, ctx)))

/** Any JSON at all (values passed through from an agent, e.g. a setting's value). */
export const json = (): Reader<unknown> => shaped({ is: "anything" }, (v) => v)

/**
 * Field readers, loosely typed on purpose: the readers are cast to their types at each declaration.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
type Readers<T> = Record<string, Reader<any>>

/**
 * An object with required fields `req` and optional fields `opt`. An optional field that is absent stays absent; this
 * is how the wire says "not known" (PROTOCOL.md §1.5). Unknown fields are tolerated and noted.
 *
 * In `request` mode, an optional field whose own value is a word this version doesn't know is left out and noted in
 * `ctx.ignored` (PROTOCOL.md §1.6); an unknown word deeper inside an optional field is an error like any other, so
 * that e.g. an unknown `sealed.network` can never start an unsealed session.
 */
export function obj<R extends object, O extends object = {}>(req: Readers<R>, opt?: Readers<O>): Reader<R & Partial<O>> {
  return shaped({ is: "object", req, opt: opt ?? {} }, (v, p, ctx) => {
    if (!isObject(v)) throw new ReadError(p, `expected an object, got ${whatIs(v)}`)
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(req) as (keyof R & string)[]) {
      if (!has(v, k)) throw new ReadError(`${p}.${k}`, `missing`, "missing")
      out[k] = (req[k] as Reader<unknown>)(v[k], `${p}.${k}`, ctx)
    }
    if (opt) {
      for (const k of Object.keys(opt) as (keyof O & string)[]) {
        if (!has(v, k)) continue
        const at = `${p}.${k}`
        try {
          out[k] = (opt[k] as Reader<unknown>)(v[k], at, ctx)
        } catch (e) {
          if (e instanceof UnknownWordError && e.path === at) ctx.ignored.push(at)
          else throw e
        }
      }
    }
    for (const k of Object.keys(v)) {
      if (!has(req, k) && !(opt && has(opt, k))) {
        if (ctx.mode === "write") throw new ReadError(`${p}.${k}`, `a field the contract doesn't have`, "extra")
        ctx.extras.push(`${p}.${k}`)
      }
    }
    return out as R & Partial<O>
  })
}

/**
 * Which variants of every union have been read so far, so `check.ts` can show that the fixtures contain every kind of
 * thing. Each union is identified by its tag and the list of its variants; `where` is the first path it was read at.
 */
export interface UnionNote {
  tag: string
  variants: string[]
  seen: Set<string>
  where?: string
}
export const unionNotes: UnionNote[] = []
function noteUnion(tag: string, variants: string[]): Set<string> {
  const note: UnionNote = { tag, variants, seen: new Set() }
  unionNotes.push(note)
  return note.seen
}

/** What a reader yields for a variant of a tagged union that this side doesn't know. */
export interface Unrecognised<Tag extends string> {
  readonly unrecognised: true
  readonly rawKind: string
  readonly tag: Tag
}

/**
 * A tagged union. `tag` names the field (always `kind` in this design, except frames which use `type`). Each variant's
 * reader reads the whole object, including the tag. Unknown tags yield an `Unrecognised` value instead of failing
 * (in `request` and `write` mode they are errors).
 */
export function union<T>(tag: string, variants: Record<string, Reader<T>>): Reader<T | Unrecognised<string>> {
  const seen = noteUnion(tag, Object.keys(variants))
  return shaped({ is: "union", tag, variants }, (v, p, ctx) => {
    if (!isObject(v)) throw new ReadError(p, `expected an object, got ${whatIs(v)}`)
    if (!has(v, tag)) throw new ReadError(`${p}.${tag}`, `missing tag`, "missing")
    const k = v[tag]
    if (typeof k !== "string") throw new ReadError(`${p}.${tag}`, `expected a word`)
    if (!has(variants, k)) {
      if (ctx.mode !== "tolerant") throw new ReadError(`${p}.${tag}`, `a kind this version doesn't know`, "unknown_kind")
      ctx.unknownKinds.push(`${p}.${tag}=${k}`)
      return { unrecognised: true, rawKind: k, tag }
    }
    seen.add(k)
    return variants[k](v, p, ctx)
  })
}

/** Like `union` but a variant it doesn't know is an error. Used only for closed sets fixed by this version (rare). */
export function strictUnion<T>(tag: string, variants: Record<string, Reader<T>>): Reader<T> {
  return shaped({ is: "union", tag, variants }, (v, p, ctx) => {
    if (!isObject(v)) throw new ReadError(p, `expected an object`)
    const k = v[tag]
    if (typeof k !== "string" || !has(variants, k)) throw new ReadError(`${p}.${tag}`, `a kind this version doesn't know`, "unknown_kind")
    return variants[k](v, p, ctx)
  })
}

/** A union told apart by a true/false field (e.g. `{possible: true, …}` or `{possible: false, why}`). */
export function byFlag<A, B>(field: string, whenTrue: Reader<A>, whenFalse: Reader<B>): Reader<A | B> {
  const seen = noteUnion(field, ["true", "false"])
  return shaped({ is: "flag", field, yes: whenTrue, no: whenFalse }, (v, p, ctx) => {
    if (!isObject(v)) throw new ReadError(p, `expected an object`)
    const f = has(v, field) ? v[field] : undefined
    if (f === true) { seen.add("true"); return whenTrue(v, p, ctx) }
    if (f === false) { seen.add("false"); return whenFalse(v, p, ctx) }
    throw new ReadError(`${p}.${field}`, `expected true or false`, f === undefined ? "missing" : "wrong_type")
  })
}

/** Lazy reference, for recursive or later-declared readers. */
export const lazy = <T>(f: () => Reader<T>): Reader<T> => shaped({ is: "same", as: f }, (v, p, ctx) => f()(v, p, ctx))

/** `inner`, and in the strict modes `a` may not be more than `b`: two numbers of one thing, where one is a part of the other. */
export const partOf = <T>(inner: Reader<T>, a: keyof T & string, b: keyof T & string): Reader<T> => shaped({ is: "same", as: () => inner }, (v, p, ctx) => {
  const out = inner(v, p, ctx)
  if (ctx.mode !== "tolerant" && Number(out[a]) > Number(out[b])) throw new ReadError(`${p}.${a}`, `more than ${b}`, "out_of_range")
  return out
})
