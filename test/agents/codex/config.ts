/**
 * Codex's `config.toml`, as far as the fake reads and writes it: tables, quoted keys, strings, numbers, booleans, lists and
 * inline tables. What it doesn't understand it refuses, so that no test passes on a file read half.
 */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

type Value = string | number | boolean | Value[] | { [k: string]: Value }

class Reader {
  at = 0
  readonly s: string
  constructor(s: string) {
    this.s = s
  }
  fail(): never {
    throw new Error(`config.toml can't be read at line ${this.s.slice(0, this.at).split("\n").length}`)
  }
  blanks(lines = false): void {
    for (;;) {
      const m = (lines ? /[ \t\r\n]+|#[^\n]*/y : /[ \t]+/y)
      m.lastIndex = this.at
      const got = m.exec(this.s)
      if (!got) return
      this.at = m.lastIndex
    }
  }
  take(p: RegExp): string | undefined {
    const r = new RegExp(p.source, "y")
    r.lastIndex = this.at
    const m = r.exec(this.s)
    if (!m) return undefined
    this.at = r.lastIndex
    return m[0]
  }
  string(): string | undefined {
    const plain = this.take(/'[^'\n]*'/)
    if (plain) return plain.slice(1, -1)
    const quoted = this.take(/"(?:[^"\\\n]|\\.)*"/)
    return quoted === undefined ? undefined : (JSON.parse(quoted) as string)
  }
  keys(): string[] {
    const out: string[] = []
    do {
      this.blanks()
      const k = this.string() ?? this.take(/[A-Za-z0-9_-]+/)
      if (k === undefined) this.fail()
      out.push(k!)
      this.blanks()
    } while (this.take(/\./))
    return out
  }
  value(): Value {
    if (this.s.startsWith('"""', this.at) || this.s.startsWith("'''", this.at)) this.fail()
    const s = this.string()
    if (s !== undefined) return s
    const word = this.take(/true|false/)
    if (word) return word === "true"
    const n = this.take(/[+-]?\d[\d_]*(?:\.\d+)?(?![\d:T-])/)
    if (n) return Number(n.replaceAll("_", ""))
    if (this.take(/\[/)) {
      const list: Value[] = []
      for (;;) {
        this.blanks(true)
        if (this.take(/\]/)) return list
        list.push(this.value())
        this.blanks(true)
        if (!this.take(/,/) && this.s[this.at] !== "]") this.fail()
      }
    }
    if (this.take(/\{/)) {
      const table: { [k: string]: Value } = {}
      this.blanks()
      if (this.take(/\}/)) return table
      for (;;) {
        put(table, this.keys(), (this.take(/=/) ?? this.fail(), this.blanks(), this.value()))
        this.blanks()
        if (this.take(/\}/)) return table
        if (!this.take(/,/)) this.fail()
      }
    }
    return this.fail()
  }
}

function put(into: { [k: string]: Value }, keys: string[], v: Value): void {
  let t = into
  for (const k of keys.slice(0, -1)) t = (Array.isArray(t[k]) ? (t[k] as Value[]).at(-1) : (t[k] ??= {})) as { [k: string]: Value }
  t[keys.at(-1)!] = v
}

export function readToml(text: string): { [k: string]: any } {
  const r = new Reader(text)
  const all: { [k: string]: Value } = {}
  let table: string[] = []
  for (;;) {
    r.blanks(true)
    if (r.at >= text.length) return all
    if (r.take(/\[\[/)) {
      table = r.keys()
      if (!r.take(/\]\]/)) r.fail()
      let t: any = all
      for (const k of table.slice(0, -1)) t = Array.isArray(t[k]) ? t[k].at(-1) : (t[k] ??= {})
      ;(t[table.at(-1)!] ??= []).push({})
      // What follows goes into the entry just begun.
      continue
    }
    if (r.take(/\[/)) {
      table = r.keys()
      if (!r.take(/\]/)) r.fail()
      put(all, [...table, "\u0000"], true)
      let t: any = all
      for (const k of table) t = Array.isArray(t[k]) ? t[k].at(-1) : t[k]
      delete t["\u0000"]
      continue
    }
    const keys = r.keys()
    if (!r.take(/=/)) r.fail()
    r.blanks()
    const v = r.value()
    let t: any = all
    for (const k of table) t = Array.isArray(t[k]) ? t[k].at(-1) : (t[k] ??= {})
    put(t, keys, v)
    r.blanks()
    if (r.at < text.length && !/[\r\n#]/.test(text[r.at])) r.fail()
  }
}

const key = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k))
export const say = (v: Value): string => (Array.isArray(v) ? `[${v.map(say).join(", ")}]` : typeof v === "object" ? `{ ${Object.entries(v).map(([k, x]) => `${key(k)} = ${say(x)}`).join(", ")} }` : JSON.stringify(v))

/** Sets one value and leaves every other byte, comments too, as it was. */
export function setInToml(text: string, keys: string[], v: Value): string {
  const rows = text.split("\n")
  const head = `[${keys.slice(0, -1).map(key).join(".")}]`
  const line = `${key(keys.at(-1)!)} = ${say(v)}`
  const isTable = (l: string) => /^\s*\[/.test(l)
  const same = (l: string) => {
    if (!isTable(l) || /^\s*\[\[/.test(l)) return false
    const r = new Reader(l.trim().slice(1))
    return JSON.stringify(r.keys()) === JSON.stringify(keys.slice(0, -1))
  }
  const from = keys.length === 1 ? -1 : rows.findIndex(same)
  if (keys.length > 1 && from < 0) return text + (text && !text.endsWith("\n") ? "\n" : "") + (text ? "\n" : "") + `${head}\n${line}\n`
  const next = rows.findIndex((l, i) => i > from && isTable(l))
  const end = next < 0 ? rows.length : next
  for (let i = from + 1; i < end; i++) {
    const m = /^\s*("(?:[^"\\]|\\.)*"|'[^']*'|[\w-]+)\s*=/.exec(rows[i])
    if (m && new Reader(m[1]).keys()[0] === keys.at(-1)) {
      rows[i] = line
      return rows.join("\n")
    }
  }
  rows.splice(from + 1, 0, line)
  return rows.join("\n")
}

export class CodexConfig {
  readonly file: string
  constructor(file: string) {
    this.file = file
  }
  get text(): string {
    return existsSync(this.file) ? readFileSync(this.file, "utf8") : ""
  }
  read(): { [k: string]: any } {
    return readToml(this.text)
  }
  get version(): string {
    return `sha256:${createHash("sha256").update(this.text).digest("hex")}`
  }
  set(keys: string[], v: Value): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, setInToml(this.text, keys, v))
  }
  trusts(folder: string): boolean | undefined {
    const level = this.read().projects?.[folder]?.trust_level
    return level === undefined ? undefined : level === "trusted"
  }
  trust(folder: string): void {
    this.set(["projects", folder, "trust_level"], "trusted")
  }
}
/** `a."b.c".d` → its parts. */
export const pathOf = (dotted: string): string[] => new Reader(dotted).keys()
