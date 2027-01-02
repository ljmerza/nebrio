/** Reads the part of YAML that the workflow keeps to: maps, lists, `|` texts, flow lists and maps, quoted and plain words. Whatever is beyond that is refused. */
export type Yaml = string | boolean | number | null | Yaml[] | { [key: string]: Yaml }
interface Line { indent: number; text: string; n: number }

const KEY = /^("[^"]*"|[\w.-]+):(?: +(.*))?$/

export function readYaml(source: string): Yaml {
  const raw = source.split("\n")
  const lines: Line[] = raw.map((l, n) => ({ indent: l.length - l.trimStart().length, text: l.trim(), n }))
  const blank = (l: Line): boolean => l.text === "" || l.text.startsWith("#")
  let at = 0
  const next = (): Line | undefined => {
    while (at < lines.length && blank(lines[at]!)) at++
    return lines[at]
  }
  const fail = (l: Line, why: string): never => {
    throw new Error(`line ${l.n + 1}: ${why}: ${l.text}`)
  }

  function value(text: string, indent: number, l: Line): Yaml {
    if (text === "|") {
      const out: string[] = []
      let own = -1
      for (; at < lines.length; at++) {
        const x = lines[at]!
        if (x.text === "") { out.push(""); continue }
        if (x.indent <= indent) break
        if (own < 0) own = x.indent
        out.push(raw[x.n]!.slice(own))
      }
      return `${out.join("\n").trimEnd()}\n`
    }
    if (text === "") {
      const n = next()
      if (n && (n.indent > indent || (n.indent === indent && n.text.startsWith("- ")))) return block(n.indent)
      return null
    }
    return flow(text, l)
  }

  function block(indent: number): Yaml {
    const first = next()!
    if (first.text.startsWith("- ")) {
      const list: Yaml[] = []
      for (let l = next(); l && l.indent === indent && l.text.startsWith("- "); l = next()) {
        const rest = l.text.slice(2).trimStart()
        if (KEY.test(rest) && !rest.startsWith("{")) {
          // The first key of a map stands on the dash's own line.
          const deeper = l.indent + (l.text.length - rest.length)
          lines[at] = { indent: deeper, text: rest, n: l.n }
          list.push(block(deeper))
        } else {
          at++
          list.push(value(rest, indent, l))
        }
      }
      return list
    }
    const map: { [key: string]: Yaml } = {}
    for (let l = next(); l && l.indent === indent; l = next()) {
      const m = KEY.exec(l.text)
      if (!m) fail(l, "no key")
      const key = m![1]!.replace(/^"|"$/g, "")
      if (key in map) fail(l, "named twice")
      at++
      map[key] = value(m![2] ?? "", indent, l)
    }
    const l = next()
    if (l && l.indent > indent) fail(l, "stands too far in")
    return map
  }

  function flow(text: string, l: Line): Yaml {
    let i = 0
    const space = (): void => { while (text[i] === " ") i++ }
    const one = (ends: string): Yaml => {
      space()
      if (text[i] === "[" || text[i] === "{") {
        const map = text[i++] === "{"
        const list: Yaml[] = []
        const pairs: { [key: string]: Yaml } = {}
        for (space(); text[i] !== (map ? "}" : "]"); space()) {
          if (i >= text.length) fail(l, "isn't closed")
          if (map) {
            const k = /^([\w.-]+): */.exec(text.slice(i)) ?? fail(l, "no key")
            i += k[0].length
            pairs[k[1]!] = one(",}")
          } else list.push(one(",]"))
          space()
          if (text[i] === ",") i++
        }
        i++
        return map ? pairs : list
      }
      if (text[i] === '"') {
        const end = text.indexOf('"', i + 1)
        const word = text.slice(i + 1, end)
        if (end < 0 || word.includes("\\")) fail(l, "a word in quotes that this can't read")
        i = end + 1
        return word
      }
      const from = i
      if (ends === "") {
        const note = text.indexOf(" #", i)
        i = note < 0 ? text.length : note
        const plain = text.slice(from, i)
        if (/: |^[&*!|>%@`']/.test(plain)) fail(l, "a plain word that means something else to others")
      } else while (i < text.length && !ends.includes(text[i]!)) i++
      return word(text.slice(from, i).trim())
    }
    const v = one("")
    space()
    if (i < text.length && !text.slice(i).startsWith("#")) fail(l, "something is left over")
    return v
  }
  const word = (w: string): Yaml => (w === "true" ? true : w === "false" ? false : w === "" || w === "null" ? null : /^\d+$/.test(w) ? Number(w) : w)

  const start = next()
  const out = start ? block(start.indent) : null
  const left = next()
  if (left) fail(left, "nobody expects this here")
  return out
}
