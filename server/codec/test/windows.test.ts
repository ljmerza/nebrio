/** Linux under Windows is told from every other computer, and Windows' drives in it from other disks. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { liesOnDriveOfWindows, isUnderWindows } from "../src/index.ts"

test("only Linux under Windows is taken for it", () => {
  const at = (platform: string, env: NodeJS.ProcessEnv, version: string | null): boolean => isUnderWindows({ platform, env, read: () => version })
  assert.equal(at("linux", { WSL_DISTRO_NAME: "Debian" }, null), true)
  assert.equal(at("linux", {}, "Linux version 5.15.153.1-microsoft-standard-WSL2 (gcc 11.2.0) #1 SMP"), true)
  assert.equal(at("linux", {}, "Linux version 6.1.0-28-amd64 (debian-kernel@lists.debian.org) #1 SMP PREEMPT_DYNAMIC"), false)
  assert.equal(at("linux", {}, null), false)
  assert.equal(at("darwin", { WSL_DISTRO_NAME: "Debian" }, null), false)
})

test("a drive goes by one letter; a disk under a name is none", () => {
  for (const yes of ["/mnt/e", "/mnt/k/", "/mnt/T/Choir/bin", "/mnt//w/quarry"]) assert.equal(liesOnDriveOfWindows(yes), true, yes)
  for (const no of ["/mnt/orchard", "/mnt/e2/bin", "/mnt/", "/srv/mnt/e", "/mnte", "/run/media/k"]) assert.equal(liesOnDriveOfWindows(no), false, no)
})
