/** Which packages of Debian and Ubuntu hold the libraries that our parts ask for, and from which version on. */
import type { Needs } from "./elf.ts"
import { LIBRARIES_NEWEST } from "./numbers.ts"

/** Debian's names of the packages, the same in Ubuntu. */
const PACKAGE_OF: Readonly<Record<string, string>> = {
  "ld-linux-aarch64.so.1": "libc6",
  "ld-linux-x86-64.so.2": "libc6",
  "libc.so.6": "libc6",
  "libdl.so.2": "libc6",
  "libgcc_s.so.1": "libgcc-s1",
  "libm.so.6": "libc6",
  "libpthread.so.0": "libc6",
  "librt.so.1": "libc6",
  "libstdc++.so.6": "libstdc++6",
  "libutil.so.1": "libc6",
}

/**
 * The GCC whose libstdc++ first had a version of the names it gives, from GCC's "ABI Policy and Guidelines" by memory; where two were possible the
 * later one. All that is let through by LIBRARIES_NEWEST is in here.
 */
const GCC_OF: readonly (readonly [family: "CXXABI" | "GLIBCXX", version: string, gcc: string])[] = [
  ["GLIBCXX", "3.4.21", "5"], ["GLIBCXX", "3.4.22", "6"], ["GLIBCXX", "3.4.24", "7"], ["GLIBCXX", "3.4.25", "8"], ["GLIBCXX", "3.4.28", "10"],
  ["CXXABI", "1.3.9", "5"], ["CXXABI", "1.3.10", "6"], ["CXXABI", "1.3.11", "7"], ["CXXABI", "1.3.12", "10"],
]

export function compare(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]]
  for (let n = 0; n < Math.max(x.length, y.length); n++) if ((x[n] ?? 0) !== (y[n] ?? 0)) return (x[n] ?? 0) - (y[n] ?? 0)
  return 0
}

export interface Dependencies {
  /** As a control file has them, by the alphabet: `libc6 (>= 2.28)`. */
  depends: string[]
  wrong: string[]
  /** Asks for newer libraries than the oldest systems have. */
  tooNew: string[]
}

export function dependencies(parts: ReadonlyMap<string, Needs>): Dependencies {
  const least = new Map<string, string>()
  const wrong: string[] = []
  const tooNew: string[] = []
  for (const [path, needs] of parts) {
    if (needs.looksIn.length > 0) wrong.push(`${path}: looks for libraries in ${needs.looksIn.join(", ")}, a folder of the computer it was built on`)
    for (const [library, versions] of needs.libraries) {
      const name = PACKAGE_OF[library]
      if (!name) {
        wrong.push(`${path}: needs ${library}, and src/needs.ts doesn't know which package has it`)
        continue
      }
      if (!least.has(name)) least.set(name, "0")
      for (const said of versions) {
        const [, family, version] = /^(CXXABI|GCC|GLIBC|GLIBCXX)_(\d+(?:\.\d+)*)$/.exec(said) ?? []
        if (!family || !version) {
          // GLIBC_ABI_DT_RELR and its like: marks of a linker newer than all we build with.
          tooNew.push(`${path}: needs ${said} of ${library}`)
          continue
        }
        if (compare(version, LIBRARIES_NEWEST[family as keyof typeof LIBRARIES_NEWEST]) > 0) tooNew.push(`${path}: needs ${said} of ${library}; the oldest systems have ${LIBRARIES_NEWEST[family as keyof typeof LIBRARIES_NEWEST]}`)
        const from = family === "GLIBCXX" || family === "CXXABI" ? (GCC_OF.find(([f, v]) => f === family && compare(v, version) >= 0)?.[2] ?? "10") : version
        if (compare(from, least.get(name)!) > 0) least.set(name, from)
      }
    }
  }
  return { depends: [...least].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, from]) => (from === "0" ? name : `${name} (>= ${from})`)), wrong, tooNew }
}
