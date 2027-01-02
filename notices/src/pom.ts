/** What a published part's POM says of it (maven.apache.org/pom.html): its licences, its page and its parent. Only what stands at the top of the project counts, since a dependency has fields of the same names. */

export type Pom = {
  readonly licences: readonly { readonly name: string; readonly url: string }[]
  readonly url: string
  readonly parent?: { readonly group: string; readonly name: string; readonly version: string }
}

type Element = { readonly name: string; readonly inside: Element[]; words: string }

const plain = (words: string): string =>
  words.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|apos|gt|lt|quot));/gi, (whole, dec?: string, hex?: string, name?: string) =>
    dec ? String.fromCodePoint(Number(dec)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[name!.toLowerCase()] ?? whole)).replace(/\s+/g, " ").trim()

export function readPom(text: string, where: string): Pom {
  const top: Element = { name: "", inside: [], words: "" }
  const open = [top]
  const body = text.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, "")
  if (/<!DOCTYPE/i.test(body)) throw new Error(`${where}: a POM has no document type`)
  for (const [, cdata, close, name, single, words] of body.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)[^>]*?(\/?)>|([^<]+)/g)) {
    const at = open.at(-1)!
    if (name === undefined) at.words += cdata ?? words
    else if (close) {
      if (open.length < 2 || open.pop()!.name !== name) throw new Error(`${where}: isn't a whole POM`)
    } else {
      const element: Element = { name, inside: [], words: "" }
      at.inside.push(element)
      if (!single) open.push(element)
    }
  }
  const project = top.inside.find((e) => e.name === "project")
  if (open.length !== 1 || !project) throw new Error(`${where}: isn't a whole POM`)
  const child = (e: Element | undefined, name: string): Element | undefined => e?.inside.find((i) => i.name === name)
  const word = (e: Element | undefined, name: string): string => plain(child(e, name)?.words ?? "")
  const parent = child(project, "parent")
  return {
    licences: (child(project, "licenses")?.inside ?? []).filter((e) => e.name === "license").map((l) => ({ name: word(l, "name") || word(l, "url"), url: word(l, "url") })).filter((l) => l.name),
    url: /\$\{/.test(word(project, "url")) ? "" : word(project, "url"),
    ...(parent ? { parent: { group: word(parent, "groupId"), name: word(parent, "artifactId"), version: word(parent, "version") } } : {}),
  }
}

/** So many parents one above the other have been seen nowhere; it ends a ring. */
const PARENTS = 10

/** The licences a part's POM names, or the nearest of its parents that names any. `pom` gives the POM of a published part, or nothing where nobody has it. */
export function licencesUp(first: Pom | undefined, pom: (group: string, name: string, version: string) => Pom | undefined): { licences: Pom["licences"]; url: string } {
  let url = ""
  for (let at = first, n = 0; at && n < PARENTS; at = at.parent && pom(at.parent.group, at.parent.name, at.parent.version), n++) {
    url ||= at.url
    if (at.licences.length) return { licences: at.licences, url }
  }
  return { licences: [], url }
}
