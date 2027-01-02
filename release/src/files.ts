/**
 * The files of a release (DESIGN §11.2), in the order they are named there. Everything else asks here what a file is, whether a release can do without it,
 * and on which computers it must have been installed before it may be published.
 */
import { readFileSync } from "node:fs"
import { basename } from "node:path"
import type { ReleaseFileKind, ReleaseManifest } from "../../contract/ts/cli.ts"
import { PART_BELOW } from "./numbers.ts"

export const MANIFEST = "nebrio-release.json"
export const SUMS = "SHA256SUMS"

export interface ReleaseFile {
  name: string
  kind: ReleaseFileKind
  system?: "linux" | "mac" | "windows"
  processor?: "arm64" | "x86_64"
  /** Without it there is no release. */
  needed: boolean
  /** How the sentences call it. */
  title: string
  /** The computers it is installed on, as `<system>-<processor>`; the names of the marks go by them. */
  triedOn: readonly string[]
  /** It is made while the release is put together, out of the other files. */
  madeLast?: true
  /** The system asks who published it, and warns when nobody signed. */
  asksForSigner?: true
}

/** The one Linux a release is put together and tried on (`whole` in the workflow). */
const HERE = "linux-x86_64"
const PROCESSORS = ["x86_64", "arm64"] as const

export const serverArchive = (v: string): string => `nebrio-host-${v}.tar.gz`
export const fileForPhone = (v: string): string => `nebrio-phone-${v}.apk`
export const noticesArchive = (v: string): string => `NOTICES-${v}.tar.gz`

export function releaseFiles(v: string): ReleaseFile[] {
  const app = { kind: "desktop_app", needed: false } as const
  const server = { kind: "server_package", needed: false } as const
  return [
    { name: serverArchive(v), kind: "server", needed: true, title: "The server's archive", triedOn: [HERE] },
    { name: fileForPhone(v), kind: "phone_app", needed: true, title: "The phone app", triedOn: ["android"] },
    ...([["deb", "Debian package"], ["rpm", "RPM"], ["AppImage", "AppImage"]] as const).flatMap(([ending, word]) =>
      PROCESSORS.map((processor) => ({ ...app, name: `nebrio-desktop-${v}-linux-${processor}.${ending}`, system: "linux" as const, processor, title: `The desktop app's ${word} for ${processor}`, triedOn: [`linux-${processor}`] }))),
    ...(["arm64", "x86_64"] as const).map((processor) => ({ ...app, name: `nebrio-desktop-${v}-mac-${processor}.dmg`, system: "mac" as const, processor, title: `The desktop app for Macs with ${processor}`, triedOn: [`mac-${processor}`], asksForSigner: true as const })),
    { ...app, name: `nebrio-desktop-${v}-windows-x86_64.msi`, system: "windows", processor: "x86_64", title: "The Windows package", triedOn: ["windows-x86_64"], asksForSigner: true },
    ...PROCESSORS.map((processor) => ({ ...server, name: `nebrio-host-${v}-linux-${processor}.deb`, system: "linux" as const, processor, title: `The server's Debian package for ${processor}`, triedOn: [`linux-${processor}`] })),
    { ...server, name: `nebrio-host-${v}-mac.pkg`, system: "mac", title: "The server's package for Macs", triedOn: ["mac-arm64", "mac-x86_64"], asksForSigner: true },
    // The archive is installed by the one line, so without that nobody could have tried it.
    { name: "install-host.sh", kind: "installer", needed: true, title: "The server's one-line installer", triedOn: [HERE], madeLast: true },
    { name: "install-desktop.sh", kind: "installer", needed: false, title: "The desktop app's one-line installer", triedOn: [HERE], madeLast: true },
    // Nothing of it is installed.
    { name: noticesArchive(v), kind: "notices", needed: true, title: "The licence texts", triedOn: [], madeLast: true },
  ]
}

/** What the one line for the desktop app is tried with. */
export const triedWithDesktopLine = (v: string): string => `nebrio-desktop-${v}-linux-x86_64.AppImage`

/** The mark that a try leaves: it holds the fingerprint of the very file that was installed. */
export const markOf = (name: string, on: string): string => `${name}@${on}`

export const isVersion = (v: unknown): v is string => {
  const m = typeof v === "string" ? /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/.exec(v) : null
  return m !== null && Number(m[2]) < PART_BELOW && Number(m[3]) < PART_BELOW
}

/** Android's code of a version (DESIGN §11.2). For plain versions it also says which is newer. */
export function versionCode(v: string): number {
  const [major = 0, minor = 0, patch = 0] = v.split(".").map(Number)
  return major * 1_000_000 + minor * 1_000 + patch
}

export function readVersion(file: string): string {
  const read = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown }
  if (!isVersion(read.version)) throw new Error(`${basename(file)} names no version such as 1.0.0`)
  return read.version
}

export const tagOf = (v: string): string => `v${v}`

/** The names the older program's updater looks for in the newest release of its repository, for a tag. */
export const olderNames = (tag: string): string[] => [`nebrio-${tag}.json`, `nebrio-${tag}.apk`, `nebrio-client-${tag}-android.apk`, `nebrio-server-${tag}-linux.tar.gz`]

/** Which of a release's files the older program would take up by itself, whether its tag has a `v` or not. */
export const olderTakes = (v: string, names: readonly string[]): string[] => {
  const wanted = [tagOf(v), v].flatMap(olderNames).map((n) => n.toLowerCase())
  return names.filter((n) => wanted.includes(n.toLowerCase()))
}

export type ManifestFile = ReleaseManifest["files"][number]
