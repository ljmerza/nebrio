/** What a person reads of a release: what changed, written by hand in `release/notes/<version>.md`, then what is missing this time and what nobody signed. */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { ReleaseManifest } from "../../contract/ts/cli.ts"
import { SUMS } from "./files.ts"
import { NOTES_MOST } from "./numbers.ts"

export function readNotes(root: string, version: string): string {
  const path = `release/notes/${version}.md`
  let text: string
  try {
    text = readFileSync(join(root, path), "utf8").trim()
  } catch {
    throw new Error(`${path} isn't there: write what changed for the people who use it`)
  }
  if (text === "") throw new Error(`${path} is empty: write what changed for the people who use it`)
  return text
}

export function wholeNotes(changed: string, m: ReleaseManifest): string {
  const parts = [changed]
  if (m.leftOut.length > 0) parts.push(`## Missing in this release\n\n${m.leftOut.map((l) => `- \`${l.name}\`: ${l.why}`).join("\n")}`)
  if (m.unsigned.length > 0) {
    const mac = m.unsigned.some((n) => /\.(dmg|pkg)$/.test(n))
    const windows = m.unsigned.some((n) => n.endsWith(".msi"))
    parts.push([
      `## Not signed\n\nYour system can't check who made these files, and warns you before it opens one:\n\n${m.unsigned.map((n) => `- \`${n}\``).join("\n")}`,
      `Compare the file's SHA-256 with the one in \`${SUMS}\` first.`,
      ...(mac ? [`On a Mac, open Terminal in the folder where the file lies beside \`${SUMS}\`, before you open it, and paste, with the file's name in both places: \`grep '<file>$' ${SUMS} | shasum -a 256 -c && xattr -d com.apple.quarantine '<file>'\`. OK means that it is the published file, and that the Mac lets this one in.`] : []),
      ...(windows ? ["On Windows: choose More info in the warning, then Run anyway."] : []),
    ].join("\n\n"))
  }
  const all = `${parts.join("\n\n")}\n`
  if (all.length > NOTES_MOST) throw new Error(`the notes have ${all.length} characters, and servers show ${NOTES_MOST}; shorten release/notes/${m.version}.md`)
  return all
}
