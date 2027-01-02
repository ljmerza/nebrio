/** Writes the notices of one product, and the one archive with those of all. The same product gives the same bytes. */
import { gzipSync } from "node:zlib"
import type { Entry } from "./account.ts"
import type { OwnLicence, Product } from "./definitions.ts"
import { writeTar } from "./tar.ts"

export const NOTICES = "NOTICES"
export const FOR_APPS = "notices.json"
export const TEXTS = "licences"

/** DESIGN §10.20: one sentence, the same everywhere, "and with the release" too. */
export const NOT_THEIRS = "Nebrio isn't made by, or connected with, Anthropic or OpenAI. Claude Code and Codex are their programs, and your account with them is yours."

const inside = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name)

/** Whether a file of a product is one of those written here. */
export function isNotices(folder: string, path: string): boolean {
  return path === inside(folder, NOTICES) || path === inside(folder, FOR_APPS) || path.startsWith(inside(folder, `${TEXTS}/`))
}

/** Letters every file system takes, and no name of a folder. */
const fileName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9.+]+/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "unnamed"

/** The files, by their path from the folder the product keeps them in. */
export function writeNotices(product: Product, version: string, entries: readonly Entry[], own: OwnLicence, ownText?: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>()
  const pathOf = new Map<string, string>()
  const textFile = (name: string, text: string): string => {
    // Many parts share a licence to the letter, and one copy is enough for all of them.
    const there = pathOf.get(text)
    if (there) return there
    let path = `${TEXTS}/${fileName(name)}.txt`
    for (let n = 2; out.has(path); n++) path = `${TEXTS}/${fileName(name)}-${n}.txt`
    out.set(path, Buffer.from(text.endsWith("\n") ? text : `${text}\n`))
    pathOf.set(text, path)
    return path
  }
  const ownPath = own && ownText !== undefined ? textFile("nebrio", ownText) : undefined
  const parts = entries.map((e) => ({
    name: e.name,
    version: e.version,
    ...(e.from ? { from: e.from } : {}),
    licence: e.licence,
    copyright: e.copyright,
    ...(e.note ? { note: e.note } : {}),
    texts: e.texts.map((t) => ({ path: textFile(`${e.name}-${e.version}`, t.text), ...(t.of ? { of: t.of } : {}) })),
  }))

  const lines = [
    `Nebrio ${version}, ${product.title}: what in it others made`,
    "",
    NOT_THEIRS,
    "",
    own ? `Nebrio itself is under the licence ${own.name}. Its text: ${ownPath}` : "The licence of Nebrio itself isn't chosen yet, and nothing here claims one.",
    "",
    parts.length
      ? `Each part below belongs to those it names and comes under its own licence. The whole texts lie in the folder ${TEXTS}/ beside this file.`
      : "Nothing in it was made by others.",
  ]
  for (const p of parts) {
    lines.push("", `${p.name} ${p.version}`)
    if (p.from) lines.push(`  From: ${p.from}`)
    lines.push(`  Licence: ${p.licence}`)
    for (const line of p.copyright) lines.push(`  ${line}`)
    if (p.note) lines.push(`  ${p.note}`)
    for (const t of p.texts) lines.push(`  Whole text${t.of ? ` (of ${t.of} in it)` : ""}: ${t.path}`)
  }
  out.set(NOTICES, Buffer.from(`${lines.join("\n")}\n`))
  const forApps = { product: product.title, version, notTheirs: NOT_THEIRS, ownLicence: own ? { name: own.name, text: ownPath } : null, parts }
  out.set(FOR_APPS, Buffer.from(`${JSON.stringify(forApps, null, 1)}\n`))
  return out
}

/** `NOTICES-<v>.tar.gz` (DESIGN §11.2): a folder for each product, under one folder of its own. */
export function bundle(version: string, products: ReadonlyMap<string, ReadonlyMap<string, Buffer>>): { name: string; bytes: Buffer } {
  const top = `NOTICES-${version}`
  const files = new Map<string, Buffer>()
  for (const [id, made] of products) for (const [path, bytes] of made) files.set(`${top}/${id}/${path}`, bytes)
  const bytes = gzipSync(writeTar(files), { level: 9 })
  // The tenth byte names the system that packed it (RFC 1952); 255 is "unknown", so that every system writes the same.
  bytes[9] = 255
  return { name: `${top}.tar.gz`, bytes }
}
