/**
 * Puts the notices into the phone app after Gradle built it and before it is signed: they are made from what is really in the file. An unsigned app is a plain
 * archive, so nothing of it is built anew.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { readVersion } from "./files.ts"
import { keepNotices, Notices } from "./notices.ts"
import { run } from "./run.ts"

const PRODUCT = "nebrio-phone"

export function phoneNotices(o: { root: string; apk: string; gradle: string; out: string }): void {
  const version = readVersion(join(o.root, "version.json"))
  mkdirSync(o.out, { recursive: true })
  const at = join(resolve(o.out), `nebrio-phone-${version}-unsigned.apk`)
  if (existsSync(at)) throw new Error(`${at} is there already, and nothing that was built is overwritten`)
  const work = mkdtempSync(join(resolve(o.out), ".notices-"))
  try {
    const notices = new Notices(o.root)
    const lists = ["--gradle", resolve(o.gradle)]
    const made = join(work, "assets/notices")
    notices.make(PRODUCT, o.apk, made, lists)
    const app = join(work, "app.apk")
    cpSync(o.apk, app)
    // Without the times and owners of this computer (-X), and without entries for folders (-D).
    run("sh", ["-c", 'cd "$1" && zip -q -X -D -r "$2" assets', "sh", work, app])
    notices.check(PRODUCT, app, lists)
    keepNotices(made, PRODUCT, o.out)
    cpSync(app, at)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
