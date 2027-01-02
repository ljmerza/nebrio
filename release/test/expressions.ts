/** Reads the `${{ … }}` of a workflow, as far as this one uses them: names, words, `==`, `!=`, `&&`, `||`, `!`, brackets, and what became of the jobs before. */
export interface Known {
  /** `github`, `matrix`, `needs`, `secrets`… A name nobody knows is empty, as on the build service. */
  contexts: Record<string, unknown>
  functions: Record<string, () => boolean>
}

type Token = { kind: "sign" | "text" | "word"; is: string }

function tokens(source: string): Token[] {
  const out: Token[] = []
  const form = /\s*(?:('(?:[^']|'')*')|(==|!=|&&|\|\||[!()])|([A-Za-z_][\w.-]*))/y
  while (form.lastIndex < source.trimEnd().length) {
    const m = form.exec(source.trimEnd())
    if (!m) throw new Error(`can't read this: ${source}`)
    if (m[1] !== undefined) out.push({ kind: "text", is: m[1].slice(1, -1).replaceAll("''", "'") })
    else if (m[2] !== undefined) out.push({ kind: "sign", is: m[2] })
    else out.push({ kind: "word", is: m[3]! })
  }
  return out
}

export function evaluate(source: string, known: Known): unknown {
  const all = tokens(source)
  let i = 0
  const sign = (s: string): boolean => all[i]?.kind === "sign" && all[i]!.is === s && (i++, true)
  const need = (s: string): void => { if (!sign(s)) throw new Error(`${s} is missing in ${source}`) }
  const or = (): unknown => { let v = and(); while (sign("||")) { const w = and(); v = v ? v : w } return v }
  const and = (): unknown => { let v = same(); while (sign("&&")) { const w = same(); v = v ? w : v } return v }
  const same = (): unknown => {
    const v = not()
    if (sign("==")) return String(v ?? "") === String(not() ?? "")
    if (sign("!=")) return String(v ?? "") !== String(not() ?? "")
    return v
  }
  const not = (): unknown => (sign("!") ? !not() : last())
  const last = (): unknown => {
    if (sign("(")) { const v = or(); need(")"); return v }
    const t = all[i++]
    if (!t || t.kind === "sign") throw new Error(`something is missing in ${source}`)
    if (t.kind === "text") return t.is
    if (sign("(")) {
      need(")")
      const f = known.functions[t.is]
      if (!f) throw new Error(`nobody knows ${t.is}()`)
      return f()
    }
    if (t.is === "true" || t.is === "false") return t.is === "true"
    const [context = "", ...path] = t.is.split(".")
    if (!(context in known.contexts)) throw new Error(`nobody knows ${context} in ${source}`)
    return path.reduce<unknown>((v, name) => (typeof v === "object" && v !== null ? (v as Record<string, unknown>)[name] : undefined), known.contexts[context])
  }
  const v = or()
  if (i < all.length) throw new Error(`something is left over in ${source}`)
  return v
}

export const fill = (text: string, known: Known): string => text.replace(/\$\{\{(.*?)\}\}/g, (_, e: string) => String(evaluate(e, known) ?? ""))

/** Whether a condition asks for itself what became of the jobs before. Otherwise all of them, and those before them, must have gone well. */
export const asksItself = (condition: string): boolean => /\b(success|failure|cancelled|always)\(/.test(condition)
