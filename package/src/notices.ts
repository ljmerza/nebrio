/** The notices of a package, made by the notices' tool out of what really lies in it. What each product is made of stands there too (`notices/products`, `notices/by-hand`). */
import { spawnSync } from "node:child_process"
import { join } from "node:path"

export interface NoticesOf {
  /** The folder of the notices' tool. */
  tool: string
  product: "nebrio-host-linux-arm64" | "nebrio-host-linux-system" | "nebrio-host-linux-x86_64" | "nebrio-host-mac"
  server: string
  packages: string
  release: boolean
}

export interface Judged { well: boolean; lines: string[] }

function call(o: NoticesOf, task: "check" | "make", built: string, more: string[]): Judged {
  const r = spawnSync(process.execPath, [
    join(o.tool, "src/main.ts"), task, o.product, "--built", built, "--version-file", join(o.server, "version.json"), "--lock", join(o.server, "package-lock.json"), "--packages", o.packages,
    ...(o.release ? ["--release"] : []), ...more,
  ], { encoding: "utf8" })
  // "Not in this product" is no news: the lists are of all products.
  return { well: r.status === 0, lines: `${r.stdout}${r.stderr}`.split("\n").filter((l) => l !== "" && !l.startsWith("not in this product")) }
}

export const makeNotices = (o: NoticesOf, built: string, out: string): Judged => call(o, "make", built, ["--out", out])
export const checkNotices = (o: NoticesOf, built: string): Judged => call(o, "check", built, [])
