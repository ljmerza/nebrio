/** The Debian package (DESIGN §11.1). Its scripts only say things: they start nothing and look into no person's folder. */
import { createHash } from "node:crypto"
import { lstatSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { building, type Given } from "./build.ts"
import { everything, run, write } from "./files.ts"
import { layOut, says, wrapped } from "./linux.ts"
import { DESKTOP, PACKING_THREADS } from "./numbers.ts"
import { ABOUT, installed, removed, SHORT, updated } from "./words.ts"

/** Debian's words for the processors. */
export const DEBIAN = { x86_64: "amd64", arm64: "arm64" } as const

/**
 * Things the app works without: a keychain with the tool that reaches it, notifications, and what opens links. apt puts them in where nobody says otherwise.
 * Whoever has one of the keychains keeps it.
 */
const RECOMMENDS = ["gnome-keyring | kwalletmanager | keepassxc", "libnotify-bin", "libsecret-tools", "xdg-utils"]

/** Which word each script is called with: Debian Policy §6.5. What isn't named here ends quietly and well. */
export const scripts = (version: string): Record<"postinst" | "postrm", string> => ({
  postinst: `#!/bin/sh
# Says what comes next, and does nothing: whose links the app opens is each person's own setting.
set -e
case "$1:$2" in
  configure:)
    ${says(installed(version))}
    ;;
  configure:*)
    ${says(updated(version))}
    ;;
esac
`,
  postrm: `#!/bin/sh
# Says what stays and where, and does nothing: a person's folders are theirs.
set -e
case "$1" in
  remove)
    ${says(removed())}
    ;;
esac
`,
})

/** Builds it and gives its path. */
export function buildDeb(given: Given): string {
  return building(given, "linux", (b) => {
    const name = b.name("linux", "deb")
    b.place(name)
    const maintainer = b.maintainer()
    const { root, needs, check } = layOut(b, "deb", {
      page: "README.Debian", licences: "copyright",
      update: `sudo apt install ./${DESKTOP}-<version>-linux-${b.processor}.deb`, remove: `sudo apt remove ${DESKTOP}`,
    })
    const found = everything(root)
    const files = found.filter((f) => lstatSync(f).isFile())
    const control = {
      Package: DESKTOP,
      // `~` sorts before the end of a version: a release goes over what was tried.
      Version: `${b.version}${given.try ? "~try" : ""}`,
      Architecture: DEBIAN[b.processor],
      Maintainer: maintainer,
      // As dpkg-gencontrol reckons it: files in whole kilobytes, and one for everything else.
      "Installed-Size": String(found.reduce((sum, f) => sum + (lstatSync(f).isFile() ? Math.ceil(lstatSync(f).size / 1024) : 1), 0)),
      Depends: needs.debian.join(", "),
      Recommends: RECOMMENDS.join(", "),
      Section: "devel",
      Priority: "optional",
      Description: `${SHORT}\n${ABOUT.map((p) => wrapped(p).map((l) => ` ${l}`).join("\n")).join("\n .\n")}`,
    }
    write(join(root, "DEBIAN/control"), Object.entries(control).map(([k, v]) => `${k}: ${v}\n`).join(""))
    write(join(root, "DEBIAN/md5sums"), files.map((f) => `${createHash("md5").update(readFileSync(f)).digest("hex")}  ${f.slice(root.length + 1)}\n`).join(""))
    for (const [script, text] of Object.entries(scripts(b.version))) write(join(root, "DEBIAN", script), text, true)
    b.dated(root)

    // xz, since the dpkg of Debian 11 knows no zstd, which Ubuntu's takes by itself.
    const packed = join(b.work, "packed.deb")
    run("dpkg-deb", ["--root-owner-group", "-Zxz", "--build", root, packed], { env: { SOURCE_DATE_EPOCH: String(given.date), DPKG_DEB_THREADS_MAX: String(PACKING_THREADS) } })
    // What was packed is looked at, not what was meant to be.
    const again = join(b.work, "again")
    run("dpkg-deb", ["--extract", packed, again])
    check(again)
    return b.put(packed, name)
  })
}
