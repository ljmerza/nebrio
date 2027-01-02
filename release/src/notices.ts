/** The notices' tool (`notices/`), as the release calls it. */
import { spawnSync } from "node:child_process"
import { cpSync, existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

/** What the program looks for at the top of its folder (DESIGN §11.1), and what lies beside it. */
export const NOTICES = ["licences", "NOTICES", "notices.json"] as const

export class Notices {
  readonly #tool: string
  readonly #products: string
  readonly #version: string

  constructor(root: string) {
    this.#tool = join(root, "notices/src/main.ts")
    this.#version = join(root, "version.json")
    this.#products = join(root, "notices/products")
  }

  #run(words: string[]): void {
    const r = spawnSync(process.execPath, [this.#tool, ...words, "--version-file", this.#version], { encoding: "utf8", maxBuffer: 1 << 28 })
    // "Not in this product" is no news: the lists are of all products.
    const said = `${r.stdout}${r.stderr}`.split("\n").filter((l) => l !== "" && !l.startsWith("not in this product"))
    if (r.status !== 0) throw new Error(`the notices: ${said.join("\n")}`)
  }

  make(product: string, built: string, out: string, more: string[] = []): void {
    this.#run(["make", product, "--built", built, "--out", out, "--release", ...more])
  }
  check(product: string, built: string, more: string[] = []): void {
    this.#run(["check", product, "--built", built, "--release", ...more])
  }
  /** Writes `NOTICES-<v>.tar.gz` of what is given, and says of every other product that this release does without it. */
  bundle(out: string, given: ReadonlyMap<string, string>): void {
    const all = readdirSync(this.#products).flatMap((f) => (JSON.parse(readFileSync(join(this.#products, f), "utf8")) as { ids: string[] }).ids)
    this.#run(["bundle", "--out", out, ...all.filter((id) => !given.has(id)).flatMap((id) => ["--left-out", id]), ...[...given].map(([id, folder]) => `${id}=${folder}`)])
  }
}

/** Puts a product's notices beside its file, where the release finds them: `<made>/notices/<product>/`. */
export function keepNotices(from: string, product: string, made: string): void {
  if (!existsSync(join(from, NOTICES[0]))) throw new Error(`${from} holds no ${NOTICES[0]}, and nobody could read whose the parts of ${product} are`)
  for (const n of NOTICES) if (existsSync(join(from, n))) cpSync(join(from, n), join(made, "notices", product, n), { recursive: true })
}

/** The product's name of a release's file: the file's own, without number and ending (`ids` in `notices/products/`). */
export function productOf(name: string, version: string): string {
  const plain = name.replace(`-${version}`, "")
  const [, stem = plain, ending = ""] = /^(.*)\.(apk|AppImage|deb|dmg|msi|pkg|rpm|tar\.gz)$/.exec(plain) ?? []
  // Of the desktop app's files for Linux there are three for each processor.
  return stem.startsWith("nebrio-desktop-linux-") ? `${stem}-${ending}` : stem
}
