/**
 * The disk image for one of the Mac's processors, made on a Mac with Apple's tools.
 *
 * Signed when both of these are set, and else unsigned, which it says as its last line and the release then says by name (`release.manifest`, `unsigned`):
 *   NEBRIO_MAC_PROGRAM_KEY   the name of a "Developer ID Application" key in the keychain
 *   NEBRIO_MAC_NOTARY        the name of a profile that notarytool keeps
 */
import { mkdirSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { bothOf, building, type Given, type Made } from "./build.ts"
import { run, write } from "./files.ts"
import { DESKTOP, TITLE } from "./numbers.ts"
import { MAC_PAGE, macPage } from "./words.ts"

const RIGHTS = fileURLToPath(new URL("../mac/entitlements.plist", import.meta.url))

export function buildMac(given: Given, env: NodeJS.ProcessEnv = process.env): Made {
  const keys = bothOf("NEBRIO_MAC_PROGRAM_KEY", "NEBRIO_MAC_NOTARY", env)
  return building(given, "mac", (b) => {
    const name = b.name("mac", "dmg")
    b.place(name)
    const stage = join(b.work, "stage")
    const app = join(stage, `${TITLE}.app`)
    mkdirSync(stage)
    // Apple's own copier: it keeps the rights and links of a bundle.
    run("ditto", [b.image.folder, app])
    const check = b.addNotices(`${DESKTOP}-mac-${b.processor}`, stage, `${TITLE}.app/${b.image.app}`)

    // From the inside out, since each seal covers what lies in it. Without a key, a seal without a name: a Mac with Apple's processor starts nothing that has none.
    const how = keys ? ["--force", "--timestamp", "--options", "runtime", "--sign", keys[0]] : ["--force", "--sign", "-"]
    for (const part of b.image.native) if (part !== `Contents/MacOS/${TITLE}`) run("codesign", [...how, "--entitlements", RIGHTS, join(app, part)])
    run("codesign", [...how, join(app, "Contents/runtime")])
    run("codesign", [...how, "--entitlements", RIGHTS, app])
    run("codesign", ["--verify", "--deep", "--strict", app])
    if (keys) {
      const zip = join(b.work, "app.zip")
      run("ditto", ["-c", "-k", "--keepParent", app, zip])
      run("xcrun", ["notarytool", "submit", zip, "--keychain-profile", keys[1], "--wait"])
      // On the app itself too, so that it opens without a network once it is out of the image.
      run("xcrun", ["stapler", "staple", app])
    }

    symlinkSync("/Applications", join(stage, "Applications"))
    if (!keys) write(join(stage, MAC_PAGE), macPage(name))
    const made = join(b.work, "made.dmg")
    run("hdiutil", ["create", "-volname", `${TITLE} ${b.version}`, "-srcfolder", stage, "-fs", "HFS+", "-format", "UDZO", made])
    if (keys) {
      run("codesign", ["--force", "--timestamp", "--sign", keys[0], made])
      run("xcrun", ["notarytool", "submit", made, "--keychain-profile", keys[1], "--wait"])
      run("xcrun", ["stapler", "staple", made])
    }
    // What was packed is looked at, not what was meant to be.
    const disk = join(b.work, "disk")
    mkdirSync(disk)
    run("hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", disk, made])
    try {
      run("codesign", ["--verify", "--deep", "--strict", join(disk, `${TITLE}.app`)])
      const again = join(b.work, "again")
      mkdirSync(again)
      run("ditto", [join(disk, `${TITLE}.app`), join(again, `${TITLE}.app`)])
      check(again)
    } finally {
      run("hdiutil", ["detach", "-force", disk])
    }
    return { file: b.put(made, name), signed: keys !== undefined }
  })
}
