/**
 * Patterns for paths: `*` is any part of one name, `**` any number of folders (into opened archives too),
 * `{a,b}` one of several. Nothing else is special, and case counts.
 */
export function glob(pattern: string): (path: string) => boolean {
  let out = ""
  let open = 0
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!
    if (pattern.startsWith("**/", i)) {
      out += "(?:.*/)?"
      i += 2
    } else if (pattern.startsWith("**", i)) {
      out += ".*"
      i += 1
    } else if (c === "*") out += "[^/]*"
    else if (c === "{") {
      out += "(?:"
      open++
    } else if (c === "}" && open) {
      out += ")"
      open--
    } else if (c === "," && open) out += "|"
    else out += c.replace(/[\\^$.*+?()[\]{}|]/, "\\$&")
  }
  if (open) throw new Error(`"${pattern}" opens a { and doesn't close it`)
  const whole = new RegExp(`^${out}$`, "s")
  return (path) => whole.test(path)
}

export function anyOf(patterns: readonly string[]): (path: string) => boolean {
  const each = patterns.map(glob)
  return (path) => each.some((matches) => matches(path))
}
