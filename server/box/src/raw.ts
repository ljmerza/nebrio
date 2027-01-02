/**
 * Names are bytes on Linux. In this part a path is text in which each byte that is no UTF-8 stands as a lone surrogate (U+DC80 to U+DCFF),
 * as the `files` part writes them down: it can be kept in JSON and turned back into exactly the bytes it was. Every call of the system about
 * something a session named goes through `at`.
 */
import fs from "node:fs"
import path from "node:path"
import { fromText, toText } from "../../files/src/changes/disk.ts"

/** A path as the system takes it. */
export const at = (p: string): string | Buffer => (p.isWellFormed() ? p : Buffer.from(fromText(p), "latin1"))
const textOf = (b: Buffer): string => toText(b.toString("latin1"))
/** What Node puts where a byte is no text: only then is a name asked for once more, as bytes. */
const LOST = "\ufffd"

export function namesIn(dir: string): string[] {
  const names = fs.readdirSync(at(dir))
  return names.some((n) => n.includes(LOST)) ? fs.readdirSync(at(dir), { encoding: "buffer" }).map(textOf) : names
}
export type Kind = "dir" | "file" | "link" | "special"
const whatItIs = (e: { isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean }): Kind => (e.isDirectory() ? "dir" : e.isFile() ? "file" : e.isSymbolicLink() ? "link" : "special")
/** The same with what each is, without asking for each. */
export function kindsIn(dir: string): { name: string; kind: Kind }[] {
  const all = fs.readdirSync(at(dir), { withFileTypes: true })
  if (!all.some((e) => e.name.includes(LOST))) return all.map((e) => ({ name: e.name, kind: whatItIs(e) }))
  return fs.readdirSync(at(dir), { withFileTypes: true, encoding: "buffer" }).map((e) => ({ name: textOf(e.name as unknown as Buffer), kind: whatItIs(e) }))
}
/** Where a link says it leads. */
export function linkOf(p: string): string {
  const said = fs.readlinkSync(at(p))
  return said.includes(LOST) ? textOf(fs.readlinkSync(at(p), { encoding: "buffer" })) : said
}
export function realOf(p: string): string {
  const real = fs.realpathSync.native(at(p))
  return real.includes(LOST) ? textOf(fs.realpathSync.native(at(p), { encoding: "buffer" })) : real
}
export const statOf = (p: string): fs.Stats | undefined => {
  try {
    return fs.lstatSync(at(p), { throwIfNoEntry: false })
  } catch {
    return undefined
  }
}
/** Its length as the system counts it. */
export const bytesOf = (p: string): number => (p.isWellFormed() ? Buffer.byteLength(p) : fromText(p).length)
export const under = (dir: string, name: string): string => (dir === "" ? name : `${dir}/${name}`)
/** `rel` is one of these, or lies in one. */
export const isIn = (rel: string, folders: Iterable<string>): boolean => {
  for (const f of folders) if (rel === f || rel.startsWith(`${f}/`)) return true
  return false
}
export const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "")
export const upOf = (rel: string): string => path.posix.dirname(rel)
