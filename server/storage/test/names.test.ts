/** Whatever this part says to a person of the program, it calls it by its name. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { noticeSays, type OwnerNotice } from "../src/notices.ts"
import { checkStateFolder } from "../src/state-check.ts"
import { FaultyDisk, withRoot } from "./helpers.ts"

test("every notice that names the program says Nebrio", () => {
  const named: OwnerNotice[] = [
    { kind: "set_aside", file: "x.json", storedAs: "y", why: "damaged" },
    { kind: "set_aside", file: "x.json", storedAs: "y", why: "newer" },
    { kind: "set_aside", file: "x.json", storedAs: "y", why: "changed" },
    { kind: "devices_broken", why: "newer" },
    { kind: "sealed_reset", file: "settings.json", why: "changed" },
    { kind: "sealed_reset", file: "settings.json", why: "removed" },
    { kind: "sealed_reset", file: "settings.json", why: "newer" },
  ]
  for (const n of named) assert.match(noticeSays(n), /\bNebrio\b/, JSON.stringify(n))
})

test("a state folder that is refused is refused in Nebrio's name", () =>
  withRoot(async (root) => {
    const link = path.join(path.dirname(root), "link")
    fs.symlinkSync(root, link)
    const other = new FaultyDisk()
    other.uidValue = 4242
    for (const r of [await checkStateFolder(link, other), await checkStateFolder(root, other), await checkStateFolder(root, new FaultyDisk(), [root])]) assert.match(r.ok ? "" : r.says, /\bNebrio\b/)
  }))
