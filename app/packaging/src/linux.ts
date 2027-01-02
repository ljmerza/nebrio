/** What the Debian package and the RPM both put on a computer: the app in /opt/nebrio-desktop, its entry in the menus, its icon, and a page about it. */
import { cpSync, existsSync, readFileSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import type { Build } from "./build.ts"
import { copy, copyFolder, write } from "./files.ts"
import { dependencies, type Dependencies } from "./needs.ts"
import { DESKTOP, LINE } from "./numbers.ts"
import { readme, SHORT_ALONE } from "./words.ts"

const ENTRY = new URL("../linux/nebrio-desktop.desktop", import.meta.url)
export const HOME = `opt/${DESKTOP}`
export const DOCS = `usr/share/doc/${DESKTOP}`

/** The entry in the menus, which takes links too. `exec`: the path that starts the app. */
export const entry = (exec: string): string => readFileSync(ENTRY, "utf8").replaceAll("@EXEC@", exec).replace("@SHORT@", SHORT_ALONE)

export interface Rooted {
  root: string
  needs: Dependencies
  /** Looks at the notices of the package once it is unpacked again. */
  check: (unpacked: string) => void
}

/** Lays it all out in a folder that stands for `/`. */
export function layOut(b: Build, kind: "deb" | "rpm", how: { page: string; update: string; remove: string; licences: string }): Rooted {
  const root = join(b.work, "root")
  copyFolder(b.image.folder, join(root, HOME))
  // Straight into its place: `xdg-desktop-menu` fails on a system without menus, and the package with it.
  write(join(root, "usr/share/applications", `${DESKTOP}.desktop`), entry(`/${HOME}/bin/${DESKTOP}`))
  copy(join(b.image.folder, "lib", `${DESKTOP}.png`), join(root, "usr/share/icons/hicolor/512x512/apps", `${DESKTOP}.png`), false)
  write(join(root, DOCS, how.page), readme(b.version, how.update, how.remove))
  const check = b.addNotices(`${DESKTOP}-linux-${b.processor}-${kind}`, root, `${HOME}/${b.image.app}`)
  const notices = `${HOME}/${b.image.app}/resources/notices/NOTICES`
  if (existsSync(join(root, notices))) symlinkSync(`../../../../${notices}`, join(root, DOCS, how.licences))
  const needs = dependencies(b.image.needs)
  if (needs.wrong.length > 0) throw new Error(needs.wrong.join("\n"))
  if (needs.tooNew.length > 0) b.notReady(`the oldest systems couldn't run it; build the part on an older one.\n  ${needs.tooNew.join("\n  ")}`)
  return { root, needs, check }
}

export const quoted = (line: string): string => `'${line.replaceAll("'", `'\\''`)}'`
/** A shell's command that says these lines. */
export const says = (lines: string[]): string => `printf '%s\\n' ${lines.map(quoted).join(" \\\n      ")}`

/** A paragraph in lines of at most LINE signs; a longer word has a line of its own. */
export const wrapped = (paragraph: string): string[] => paragraph.split(" ").reduce<string[]>((lines, word) => {
  const longer = `${lines.at(-1)} ${word}`
  return lines.length > 0 && longer.length <= LINE ? [...lines.slice(0, -1), longer] : [...lines, word]
}, [])

export const copyTree = (from: string, to: string): void => cpSync(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true })
