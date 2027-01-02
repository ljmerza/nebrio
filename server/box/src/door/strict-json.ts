/**
 * JSON that every reader reads the same way: the door judges a request and sends on the very bytes it judged, so
 * a name said twice, of which the maker's reader could take the other one, is refused, and so are broken letters.
 */
export function readStrict(b: Buffer): { ok: true; value: unknown } | { ok: false } {
  let text: string
  let value: unknown
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b)
    value = JSON.parse(text)
  } catch {
    return { ok: false }
  }
  return saysTwice(text) ? { ok: false } : { ok: true, value }
}

/** Whether an object in this (well-formed) JSON has one name twice. */
function saysTwice(t: string): boolean {
  // An open object's names; null for an open list.
  const open: (Set<string> | null)[] = []
  let name = false
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i)
    if (c === 0x22) {
      const from = i
      let slashed = false
      for (i++; t.charCodeAt(i) !== 0x22; i++) if (t.charCodeAt(i) === 0x5c) {
        slashed = true
        i++
      }
      const names = open[open.length - 1]
      if (name && names) {
        const said = slashed ? (JSON.parse(t.slice(from, i + 1)) as string) : t.slice(from + 1, i)
        if (names.has(said)) return true
        names.add(said)
        name = false
      }
    } else if (c === 0x7b) {
      open.push(new Set())
      name = true
    } else if (c === 0x5b) open.push(null)
    else if (c === 0x7d || c === 0x5d) open.pop()
    else if (c === 0x2c) name = open[open.length - 1] != null
  }
  return false
}
