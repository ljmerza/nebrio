/** What the app's programs and libraries ask of the system, as Debian's and as RPM's dependencies, read from the files. */
import type { Needs } from "./elf.ts"
import { LIBRARIES_NEWEST } from "./numbers.ts"

/** Debian's names of the packages. Those that were renamed for 64-bit times (Debian 13, Ubuntu 24.04) stand with both. */
const PACKAGE_OF: Readonly<Record<string, string>> = {
  "ld-linux-aarch64.so.1": "libc6",
  "ld-linux-x86-64.so.2": "libc6",
  "libGL.so.1": "libgl1",
  "libX11.so.6": "libx11-6",
  "libXext.so.6": "libxext6",
  "libXi.so.6": "libxi6",
  "libXrender.so.1": "libxrender1",
  "libXtst.so.6": "libxtst6",
  "libasound.so.2": "libasound2 | libasound2t64",
  "libc.so.6": "libc6",
  "libdl.so.2": "libc6",
  "libfontconfig.so.1": "libfontconfig1",
  "libgcc_s.so.1": "libgcc-s1",
  "libm.so.6": "libc6",
  "libpthread.so.0": "libc6",
  "librt.so.1": "libc6",
  "libstdc++.so.6": "libstdc++6",
}

/** The GCC whose libstdc++ first had a version of the names it gives, by memory of GCC's "ABI Policy and Guidelines"; the later one where two were possible. */
const GCC_OF: readonly (readonly [family: "GLIBCXX" | "CXXABI", version: string, gcc: string])[] = [
  ["GLIBCXX", "3.4.21", "5"], ["GLIBCXX", "3.4.22", "6"], ["GLIBCXX", "3.4.24", "7"], ["GLIBCXX", "3.4.25", "8"], ["GLIBCXX", "3.4.28", "10"],
  ["CXXABI", "1.3.9", "5"], ["CXXABI", "1.3.10", "6"], ["CXXABI", "1.3.11", "7"], ["CXXABI", "1.3.12", "10"],
]

export function compare(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]]
  for (let n = 0; n < Math.max(x.length, y.length); n++) if ((x[n] ?? 0) !== (y[n] ?? 0)) return (x[n] ?? 0) - (y[n] ?? 0)
  return 0
}

export interface Dependencies {
  /** As a control file has them, by the alphabet: `libc6 (>= 2.17)`. */
  debian: string[]
  /** As an RPM's library dependencies are written: `libc.so.6(GLIBC_2.17)(64bit)`. Each distribution's package says the same of itself. */
  rpm: string[]
  wrong: string[]
  /** Asks for newer libraries than the oldest systems have. */
  tooNew: string[]
}

/** `parts`: each program and library in the app by its path. What one of them brings, the others needn't get from the system. */
export function dependencies(parts: ReadonlyMap<string, Needs>): Dependencies {
  const brought = new Set([...parts.keys()].map((p) => p.split("/").at(-1)!))
  const least = new Map<string, string>()
  const newest = new Map<string, string>()
  const rpm = new Set<string>()
  const wrong: string[] = []
  const tooNew: string[] = []
  for (const [path, needs] of parts) {
    const strange = needs.looksIn.flatMap((l) => l.split(":")).filter((l) => !/^\$ORIGIN(\/|$)/.test(l))
    if (strange.length > 0) wrong.push(`${path}: looks for libraries in ${strange.join(", ")}, a folder of the computer it was built on`)
    for (const [library, versions] of needs.libraries) {
      if (brought.has(library)) continue
      const name = PACKAGE_OF[library]
      if (!name) {
        wrong.push(`${path}: needs ${library}, which isn't in the app, and src/needs.ts doesn't know which package has it`)
        continue
      }
      if (!least.has(name)) least.set(name, "0")
      if (!library.startsWith("ld-linux")) rpm.add(`${library}()(64bit)`)
      for (const said of versions) {
        const [, family, version] = /^(GLIBC|GLIBCXX|CXXABI|GCC)_(\d+(?:\.\d+)*)$/.exec(said) ?? []
        // The others (ALSA_0.9 of the sound library) have had theirs since long before the oldest systems.
        if (!/^(libc|libm|libdl|libpthread|librt|libstdc\+\+|libgcc_s|ld-linux.*)\.so/.test(library)) continue
        if (!family || !version) {
          // GLIBC_ABI_DT_RELR and its like: marks of a linker newer than all we build with.
          tooNew.push(`${path}: needs ${said} of ${library}`)
          continue
        }
        if (compare(version, LIBRARIES_NEWEST[family as keyof typeof LIBRARIES_NEWEST]) > 0) tooNew.push(`${path}: needs ${said} of ${library}; the oldest systems have ${LIBRARIES_NEWEST[family as keyof typeof LIBRARIES_NEWEST]}`)
        const from = family === "GLIBCXX" || family === "CXXABI" ? (GCC_OF.find(([f, v]) => f === family && compare(v, version) >= 0)?.[2] ?? "10") : version
        if (compare(from, least.get(name)!) > 0) least.set(name, from)
        const key = `${library}(${family}_`
        if (!library.startsWith("ld-linux") && compare(version, newest.get(key) ?? "0") > 0) newest.set(key, version)
      }
    }
  }
  for (const [key, version] of newest) rpm.add(`${key}${version})(64bit)`)
  return {
    debian: [...least].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, from]) => (from === "0" || name.includes("|") ? name : `${name} (>= ${from})`)),
    rpm: [...rpm].sort(), wrong, tooNew,
  }
}
