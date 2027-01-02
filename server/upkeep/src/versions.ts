/** Version numbers as programs print them and as releases carry them. */

/** Takes the version out of what an agent says of itself: `2.1.345 (Claude Code)`, `codex-cli 0.163.0`, `GitHub Copilot CLI 1.0.130-6.` */
export function versionIn(text: string): string | null {
  const m = /(?:^|[\s v])(\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)(?=$|[\s)]|\.(?:\s|$))/m.exec(text)
  return m && m[1]!.length <= 40 ? m[1]! : null
}

/** Whether the whole text is one version and nothing else. */
export const isVersion = (v: unknown): v is string => typeof v === "string" && versionIn(v) === v

/** `1.0.130-6`: something before the version itself, for whoever chose to try it. */
export const isPreview = (v: string): boolean => v.includes("-")

/** Below, at or above zero, as versions are ordered (semver 2.0.0 §11): a preview comes before its version. */
export function compareVersions(a: string, b: string): number {
  const [na, pa] = parts(a)
  const [nb, pb] = parts(b)
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    const d = (na[i] ?? 0) - (nb[i] ?? 0)
    if (d !== 0) return d
  }
  if (!pa.length || !pb.length) return pb.length - pa.length
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i]
    const y = pb[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny) return Number(x) - Number(y)
    if (nx !== ny) return nx ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

function parts(v: string): [number[], string[]] {
  const at = v.indexOf("-")
  const main = at < 0 ? v : v.slice(0, at)
  return [main.split(".").map(Number), at < 0 ? [] : v.slice(at + 1).split(/[.-]/)]
}

/** The Android version code of a version (DESIGN §11.2): major × 1,000,000 + minor × 1,000 + patch. */
export function versionCode(v: string): number {
  const [n] = parts(v)
  return (n[0] ?? 0) * 1_000_000 + (n[1] ?? 0) * 1_000 + (n[2] ?? 0)
}
