/** Made-up releases: every file DESIGN §11.2 lists, small, with a manifest and sums that are right unless a test spoils them. */
import { createHash } from "node:crypto"
import type { ReleaseManifest } from "../contract.ts"
import { tarGz, type Entry } from "./archive.ts"

export const sha256 = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex")

export interface Release {
  version: string
  tag: string
  notes: string
  publishedAt: number
  files: Map<string, Buffer>
  manifest: ReleaseManifest
}
export interface ReleaseWishes {
  version: string
  notes?: string
  publishedAt?: number
  /** What is in the server's archive below its one folder; else a program that says its version. */
  server?: Entry[]
  /** Other bytes for a file, by its name. */
  files?: Record<string, Buffer>
  /** Files that aren't there, and why. */
  leftOut?: Record<string, string>
  /** Changes the manifest after it was made, for one that says something wrong. */
  spoil?: (m: ReleaseManifest) => void
}

/** 1.0.0 → 1000000. */
export const versionCode = (version: string): number => {
  const [major, minor, patch] = version.split(".").map(Number)
  return major * 1_000_000 + minor * 1000 + patch
}

type File = ReleaseManifest["files"][number]
const kinds = (v: string): Omit<File, "sha256" | "size">[] => [
  { name: `nebrio-host-${v}.tar.gz`, kind: "server" },
  { name: `nebrio-phone-${v}.apk`, kind: "phone_app" },
  ...(["deb", "rpm", "AppImage"] as const).flatMap((e) => (["x86_64", "arm64"] as const).map((processor) => ({ name: `nebrio-desktop-${v}-linux-${processor}.${e}`, kind: "desktop_app" as const, system: "linux" as const, processor }))),
  ...(["arm64", "x86_64"] as const).map((processor) => ({ name: `nebrio-desktop-${v}-mac-${processor}.dmg`, kind: "desktop_app" as const, system: "mac" as const, processor })),
  { name: `nebrio-desktop-${v}-windows-x86_64.msi`, kind: "desktop_app", system: "windows", processor: "x86_64" },
  ...(["x86_64", "arm64"] as const).map((processor) => ({ name: `nebrio-host-${v}-linux-${processor}.deb`, kind: "server_package" as const, system: "linux" as const, processor })),
  { name: `nebrio-host-${v}-mac.pkg`, kind: "server_package", system: "mac" },
  { name: "install-host.sh", kind: "installer" },
  { name: "install-desktop.sh", kind: "installer" },
  { name: `NOTICES-${v}.tar.gz`, kind: "notices" },
]

export function makeRelease(o: ReleaseWishes): Release {
  const v = o.version
  const top = `nebrio-host-${v}`
  const made: Record<string, Buffer> = {
    [`${top}.tar.gz`]: tarGz([{ path: `${top}/` }, ...(o.server ?? [{ path: "version.json", body: JSON.stringify({ version: v }) + "\n" }, { path: "main.mjs", body: `console.log(${JSON.stringify(v)})\n`, mode: 0o755 }]).map((e) => ({ ...e, path: `${top}/${e.path}` }))]),
    "install-host.sh": Buffer.from("#!/bin/sh\necho 'a made-up installer'\n"),
    "install-desktop.sh": Buffer.from("#!/bin/sh\necho 'a made-up installer'\n"),
    [`NOTICES-${v}.tar.gz`]: tarGz([{ path: "NOTICES", body: "Made up.\n" }]),
    ...o.files,
  }
  const files = new Map<string, Buffer>()
  const list: File[] = []
  for (const f of kinds(v)) {
    if (o.leftOut?.[f.name] !== undefined) continue
    const bytes = made[f.name] ?? Buffer.from(`made up: ${f.name}\n`)
    files.set(f.name, bytes)
    list.push({ ...f, size: bytes.length, sha256: sha256(bytes) })
  }
  const publishedAt = o.publishedAt ?? 1_797_152_400_000
  const manifest: ReleaseManifest = { version: v, versionCode: versionCode(v), publishedAt, files: list, leftOut: Object.entries(o.leftOut ?? {}).map(([name, why]) => ({ name, why })), unsigned: list.filter((f) => /\.(dmg|msi|pkg)$/.test(f.name)).map((f) => f.name) }
  o.spoil?.(manifest)
  files.set("SHA256SUMS", Buffer.from(list.map((f) => `${f.sha256}  ${f.name}\n`).join("")))
  files.set("nebrio-release.json", Buffer.from(JSON.stringify(manifest, null, 2) + "\n"))
  return { version: v, tag: `v${v}`, notes: o.notes ?? `What is new in ${v}.`, publishedAt, files, manifest }
}
