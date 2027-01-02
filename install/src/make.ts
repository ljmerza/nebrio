/**
 * Puts the two installers together from `parts/`: `node src/make.ts <releases.json> <folder>`.
 *
 * Each comes out as one file, since one line has to fetch all of it. Everything stands between two braces, so a shell
 * that got only the beginning of it has nothing it could run, wherever it was cut.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { readyBuilds, shipped, type ReleasesPlace } from "./ports.ts"

export interface MakeOptions {
  releases: ReleasesPlace
  /** Another folder in place of `/`, for made-up systems. Nothing that is shipped has one. */
  systemRoot?: string
  /** For made-up systems. */
  ready?: readonly string[]
}

export interface Installers {
  "install-host.sh": string
  "install-desktop.sh": string
}

const part = (name: string): string => readFileSync(new URL(`./parts/${name}.sh`, import.meta.url), "utf8")

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

const whole = (first: string, body: string): string => `#!/bin/sh\n# ${first}\n# Half of this file does nothing: the brace below is closed by its last sign.\n{\n${body}\nmain "$@"; }\n`

const END = "NEBRIO_END_OF_FILE"

export function readReleasesPlace(text: string): ReleasesPlace {
  const read: unknown = JSON.parse(text)
  const { repository, number } = (typeof read === "object" && read !== null ? read : {}) as Record<string, unknown>
  if (repository === "" && number === 0) return { repository, number }
  if (typeof repository !== "string" || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repository)) throw new Error("releases.json: `repository` isn't owner/name")
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1) throw new Error("releases.json: `number` isn't the repository's number")
  return { repository, number }
}

export function makeInstallers(options: MakeOptions): Installers {
  const { repository, number } = options.releases
  const address = repository === "" ? "<address>" : `https://github.com/${repository}/releases/latest/download`
  const settings = [
    "# The number of the repository whose releases are installed, from releases.json.",
    `RELEASES_NUMBER=${quoted(number === 0 ? "" : String(number))}`,
    "# Where this system's own folders begin.",
    `SYSTEM_ROOT=${quoted(options.systemRoot ?? "")}`,
    "",
  ].join("\n")
  const hostSettings = [
    "# Systems for which the native parts come ready to use.",
    `READY_BUILDS=${quoted((options.ready ?? readyBuilds).join(" "))}`,
    "# What an archive holds, and what is taken from a checkout.",
    `SHIPPED=${quoted(shipped.join(" "))}`,
    "",
  ].join("\n")
  const uninstaller = whole("Takes the Nebrio app off this computer. With --look it only says what it would do.", part("uninstall-desktop"))
  if (uninstaller.split("\n").includes(END)) throw new Error("the uninstaller holds the line that ends it")
  const writeUninstaller = `write_uninstaller() { # file\n  cat >"$1" <<'${END}'\n${uninstaller}${END}\n}\n`
  const filled = (text: string): string => text.replaceAll("<address>", address)
  return {
    "install-host.sh": whole("Installs Nebrio's server. With --look it only says what it would do.", filled([settings, hostSettings, part("common"), part("older"), part("host")].join("\n"))),
    "install-desktop.sh": whole("Installs the Nebrio app. With --look it only says what it would do.", filled([settings, part("common"), part("older"), part("desktop"), writeUninstaller].join("\n"))),
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [releases, folder] = process.argv.slice(2)
  if (releases === undefined || folder === undefined) {
    console.error("node src/make.ts <releases.json> <folder>")
    process.exit(64)
  }
  mkdirSync(folder, { recursive: true })
  for (const [name, text] of Object.entries(makeInstallers({ releases: readReleasesPlace(readFileSync(releases, "utf8")) }))) {
    writeFileSync(join(folder, name), text)
    chmodSync(join(folder, name), 0o755)
  }
}
