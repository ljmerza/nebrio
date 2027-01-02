/** Made-up products for the tests: folders and archives under scratch/, and definitions of their own. */
import { createHash } from "node:crypto"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { TestContext } from "node:test"
import { crc32, deflateRawSync, gzipSync } from "node:zlib"
import { main } from "../src/main.ts"
import { writeTar } from "../src/tar.ts"

export const WORK = dirname(dirname(fileURLToPath(import.meta.url)))
/** Nothing here waits for anything; a busy computer gets some hundred times what a test takes. */
export const LIMIT = { timeout: 60_000 }

export type Tree = Record<string, string | Buffer | { link: string }>

export function folder(t: TestContext): string {
  mkdirSync(join(WORK, "scratch"), { recursive: true })
  const path = mkdtempSync(join(WORK, "scratch", "test-"))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

export function put(root: string, tree: Tree): string {
  for (const [path, what] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    if (typeof what === "string" || Buffer.isBuffer(what)) writeFileSync(join(root, path), what)
    else symlinkSync(what.link, join(root, path))
  }
  return root
}

export const sum = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex")

export function zip(tree: Record<string, string | Buffer>): Buffer {
  const files: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const [path, what] of Object.entries(tree)) {
    const bytes = Buffer.from(what)
    const packed = deflateRawSync(bytes)
    const name = Buffer.from(path)
    const same = Buffer.alloc(26)
    same.writeUInt16LE(20, 0)
    same.writeUInt16LE(8, 4)
    same.writeUInt32LE(crc32(bytes), 10)
    same.writeUInt32LE(packed.length, 14)
    same.writeUInt32LE(bytes.length, 18)
    same.writeUInt16LE(name.length, 22)
    const local = Buffer.concat([Buffer.from("504b0304", "hex"), same, name, packed])
    const rest = Buffer.alloc(14)
    rest.writeUInt32LE(at, 10)
    list.push(Buffer.concat([Buffer.from("504b01021400", "hex"), same, rest, name]))
    files.push(local)
    at += local.length
  }
  const central = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.write("504b0506", 0, "hex")
  end.writeUInt16LE(list.length, 8)
  end.writeUInt16LE(list.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...files, central, end])
}

export const tarGz = (tree: Record<string, string>): Buffer => gzipSync(writeTar(new Map(Object.entries(tree).map(([p, b]) => [p, Buffer.from(b)]))))

export const MIT = (line: string): string => `MIT License\n\n${line}\n\nPermission is hereby granted, free of charge, to any person who likes herons.\n`
export const ISC = (line: string): string => `${line}\n\nPermission to use, copy, modify, and distribute this for any purpose is granted.\n`
export const FONT = Buffer.concat([Buffer.from("OTTO"), Buffer.from("letters of the marsh")])
export const NATIVE = Buffer.concat([Buffer.from("7f454c46", "hex"), Buffer.from([0, 1, 2, 3])])

const packed = (name: string, version: string, more: object = {}): string => JSON.stringify({ name, version, ...more })

/** Definitions with one product, "kiosk", and what a test puts in their place. */
export function definitions(root: string, over: Tree = {}, product: object = {}): string {
  return put(root, {
    "own-licence.json": JSON.stringify({ name: null, file: null }),
    "standard-texts.json": JSON.stringify({ texts: [{ name: "Apache-2.0", file: "Apache.txt", means: ["Apache-2.0", "apache.org/licenses/LICENSE-2.0"] }] }),
    "by-hand/texts/Apache.txt": "Apache License\n\nTerms for everyone.\n",
    "products/kiosk.json": JSON.stringify({
      ids: ["kiosk"], title: "the kiosk", lists: ["npm"],
      own: [
        { paths: ["*.json", "src/**/*.ts"], why: "Ours." },
        { paths: ["pictures/*"], kinds: ["picture"], why: "Drawn by the owner." },
      ],
      ...product,
    }),
    ...over,
  })
}

/** This folder's own definitions, copied, with the sums taken out (the files here are made up) and a made-up text where one isn't there yet. */
export function ownDefinitions(at: string, text: string): void {
  for (const name of ["by-hand", "own-licence.json", "products", "standard-texts.json"]) cpSync(join(WORK, name), join(at, name), { recursive: true })
  for (const name of readdirSync(join(at, "by-hand")).filter((n) => n.endsWith(".json"))) {
    const entry = JSON.parse(readFileSync(join(at, "by-hand", name), "utf8"))
    if (entry.version === "") entry.version = "1.0"
    for (const cover of entry.covers ?? []) if (cover.sha256 && !cover.paths[0].includes("node_modules")) delete cover.sha256
    for (const { file } of entry.texts ?? []) if (file && !existsSync(join(at, "by-hand/texts", file))) put(at, { [`by-hand/texts/${file}`]: `${text}${file}\n` })
    put(at, { [`by-hand/${name}`]: JSON.stringify(entry) })
  }
}

/** A product with one package, `reed`, that brings another, `marsh`. */
export const stage = (): Tree => ({
  "package.json": JSON.stringify({ name: "kiosk", dependencies: { reed: "1.0.0" } }),
  "src/start.ts": "export const open = true\n",
  "node_modules/reed/package.json": packed("reed", "1.0.0"),
  "node_modules/reed/LICENSE": MIT("Copyright (c) 2019 Ada Reedwright"),
  "node_modules/reed/index.js": "module.exports = 1\n",
  "node_modules/marsh/package.json": packed("marsh", "2.6.1"),
  "node_modules/marsh/licence.txt": ISC("Copyright 2015 Bo Marsh"),
})

export const lock = (packages: Record<string, object> = {}): string =>
  JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { dependencies: { reed: "1.0.0" } },
      "node_modules/marsh": { version: "2.6.1", license: "ISC" },
      "node_modules/reed": { version: "1.0.0", license: "MIT", dependencies: { marsh: "^2.0.0" } },
      ...packages,
    },
  })

export type Rig = {
  readonly root: string
  readonly run: (task: string, ...more: string[]) => { code: number; said: string }
}

/** Everything on the disk, and the command as a person gives it. */
export function rig(t: TestContext, given: { stage?: Tree; lock?: string; over?: Tree; product?: object } = {}): Rig {
  const root = folder(t)
  definitions(join(root, "defs"), given.over, given.product)
  put(join(root, "stage"), given.stage ?? stage())
  put(root, { "lock.json": given.lock ?? lock(), "version.json": '{ "version": "1.0.0" }' })
  const { lists } = { lists: ["npm"], ...given.product } as { lists: string[] }
  return {
    root,
    run: (task, ...more) => {
      const said: string[] = []
      const has = (name: string): boolean => more.includes(`--${name}`)
      const code = main(
        [
          task, "kiosk", "--definitions", join(root, "defs"), "--version-file", join(root, "version.json"), ...(lists.includes("npm") ? ["--lock", join(root, "lock.json")] : []),
          ...(has("built") ? [] : ["--built", join(root, "stage")]),
          ...(task === "make" && !has("out") ? ["--out", join(root, "out")] : []),
          ...more,
        ],
        (line) => said.push(line),
      )
      return { code, said: said.join("\n") }
    },
  }
}
