/**
 * Looks at every file of what was built and asks who accounts for it: an entry written by hand, a part that npm, Gradle or the system
 * resolved, or our own work. From those who do, the notices are made; a file nobody accounts for is wrong.
 */
import { createHash } from "node:crypto"
import { posix } from "node:path"
import type { ByHand, Cover, Definitions, Own, Product, Text } from "./definitions.ts"
import { follow, openInner, type Files } from "./files.ts"
import { anyOf, glob } from "./glob.ts"
import type { GradlePart } from "./gradle.ts"
import { BY_HAND_ONLY, whatItIs, type Kind } from "./kinds.ts"
import { clean, copyrightLines, families, holder, isLegalFile, isOnlyNotice, readText, terms } from "./legal.ts"
import type { NpmPart } from "./lockfile.ts"
import { called, isObject, type List, type Part } from "./parts.ts"
import { licencesUp, readPom, type Pom } from "./pom.ts"
import { hasSystem, readSystem, type SystemPart } from "./system.ts"
import { isNotices } from "./write.ts"

export type Entry = {
  readonly name: string
  readonly version: string
  readonly from: string
  readonly licence: string
  readonly copyright: readonly string[]
  readonly note: string
  /** Whole texts; `of` says what in the thing the text is about, where it isn't about all of it. */
  readonly texts: readonly { readonly of: string; readonly text: string }[]
}

export type Account = {
  /** By the alphabet. */
  readonly entries: readonly Entry[]
  /** The build fails. Each line names what it is about and says what to do. */
  readonly wrong: readonly string[]
  /** Somebody has to look before a release. */
  readonly open: readonly string[]
  /** Entries by hand that cover nothing in this product, so they aren't in its notices. */
  readonly unused: readonly string[]
}

export type Given = {
  readonly built: Files
  readonly npm?: List<NpmPart>
  /** The folder with `node_modules/` as installed, for packages that are built into others and don't lie in the product as files. */
  readonly installed?: Files
  readonly gradle?: List<GradlePart>
  /** Of an image: the system's packages its owner asked for besides. */
  readonly asked?: readonly string[]
}

/** An app in a package in an installer, and a library with its own archive in the app: whatever goes deeper unpacks itself without end. */
const ARCHIVES_IN_ARCHIVES = 4
/** So many files of one folder are named; a forgotten folder with thousands is one line that says how many. */
const NAMED_IN_A_FOLDER = 3

/** For the tools of whoever builds with a part: Android's build never puts these into an app. */
const NEVER_BUILT_IN = /^(lint|inspector|api)\.jar$/

/** What was learnt of a part from its own files. */
type Learnt = { texts: { path: string; text: string }[]; lines: Set<string> }

const sum = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex")
const isRoot = (path: string): boolean => !path.includes("/") || /^(meta-inf|legal|licen[cs]es?)\//i.test(path) || /^classes\.jar!\/(meta-inf\/)?[^/]*$/i.test(path)

export function account(product: Product, given: Given, definitions: Definitions): Account {
  const wrong: string[] = []
  const open: string[] = []
  const { built } = given
  for (const list of product.lists) {
    if (list === "npm" && !given.npm) throw new Error("this product has packages of npm; give the lockfile")
    if (list === "gradle" && !given.gradle) throw new Error("this product has parts Gradle resolved; give Gradle's report")
    if (list === "system" && !hasSystem(built)) throw new Error("this product holds a whole system, and dpkg's list isn't in it")
  }
  if (given.npm && !product.lists.includes("npm")) throw new Error("this product has no packages of npm; leave the lockfile out")
  if (given.gradle && !product.lists.includes("gradle")) throw new Error("this product has no parts Gradle resolved; leave the report out")
  const asked = given.asked ?? []
  if (asked.length && !product.lists.includes("system")) throw new Error("this product holds no system, so nobody can have asked for packages of one; leave --asked out")
  const system = product.lists.includes("system") ? readSystem(built) : undefined
  wrong.push(...(given.npm?.wrong ?? []), ...(given.gradle?.wrong ?? []), ...(system?.wrong ?? []))

  const npmAt = product.npmAt ? `${product.npmAt}/` : ""
  const npm = new Map((given.npm?.parts ?? []).map((p) => [p.place, p]))
  const jars = new Map((given.gradle?.parts ?? []).flatMap((p) => p.files.map((f) => [f.sha256, p] as const)))
  const systemFiles = new Map((system?.parts ?? []).flatMap((p) => p.files.map((f) => [f, p] as const)))
  const learnt = new Map<string, Learnt>()
  const learn = (part: Part): Learnt => {
    const known = learnt.get(part.key) ?? { texts: [], lines: new Set() }
    learnt.set(part.key, known)
    return known
  }

  const hands = product.byHand.map((id) => definitions.byHand.get(id)!)
  const covers = hands.flatMap((hand) => hand.covers.map((cover) => ({ hand, cover, matches: anyOf(cover.paths), holds: cover.holds === undefined ? undefined : new RegExp(cover.holds) })))
  const used = new Set<ByHand>()
  const own = product.own.map((rule) => ({ rule, matches: anyOf(rule.paths) }))
  const leaveOut = product.leaveOut.map((rule) => ({ rule, matches: anyOf(rule.paths) }))
  /** Files that call on a licence their part's texts don't hold; judged once all texts are known. */
  const marked: { part: Part; path: string; own: Set<string> }[] = []
  /** What nobody accounts for, under the folder it lies in. */
  const strangers = new Map<string, { path: string; what: string }[]>()
  const strange = (group: string, path: string, what: string): void => void strangers.set(group, [...(strangers.get(group) ?? []), { path, what }])
  const unlisted = new Map<string, number>()
  const tooMuch = new Map<string, number>()

  const byHandFor = (path: string, bytes: () => Buffer): boolean => {
    let found: ByHand | undefined
    for (const { hand, cover, matches, holds } of covers) {
      if (hand === found || !matches(path) || (holds && !holds.test(readText(bytes())))) continue
      if (found) {
        wrong.push(`${path}: by-hand/${found.id}.json and by-hand/${hand.id}.json both account for it; let one of them do so`)
        return true
      }
      found = hand
      used.add(hand)
      judgeSum(hand, cover, path, bytes)
    }
    return found !== undefined
  }
  const judgeSum = (hand: ByHand, cover: Cover, path: string, bytes: () => Buffer): void => {
    if (cover.sha256?.length === 0) open.push(`by-hand/${hand.id}.json: note the sum of ${path}, once you have seen that it is the published file: ${sum(bytes())}`)
    else if (cover.sha256 && !cover.sha256.includes(sum(bytes()))) wrong.push(`${path}: isn't the file by-hand/${hand.id}.json was written for; look at its licence again and note its sum, ${sum(bytes())}`)
    if (cover.sameAs) {
      const parts = (given.npm?.parts ?? []).filter((p) => hand.for !== undefined && glob(hand.for)(p.key))
      const theirs = parts.map((p) => given.installed?.get(`${p.place}/${cover.sameAs}`)).find(Boolean)
      if (!theirs) wrong.push(`${path}: can't be compared with ${cover.sameAs} of ${hand.for}, which isn't among the installed packages; give the folder with --packages`)
      else if (!theirs.read().equals(bytes())) wrong.push(`${path}: isn't the published ${cover.sameAs} of ${parts[0]!.name} ${parts[0]!.version}; ship it unchanged`)
    }
  }

  /** Looks at a file that lies in a resolved part. */
  const insidePart = (part: Part, path: string, inside: string, bytes: Buffer, depth: number): void => {
    const kind = whatItIs(path, bytes)
    const into = learn(part)
    if (kind === "archive") return void within(path, bytes, depth, (p, b, d) => insidePart(part, p, `${inside}!/${p.slice(path.length + 2)}`, b, d))
    if (BY_HAND_ONLY.includes(kind)) return void wrong.push(`${path}: a ${kind} file in ${called(part)}, and no entry says what is in it; write one in by-hand/`)
    if (kind !== "text") return
    const text = readText(bytes)
    if (isLegalFile(inside)) into.texts.push({ path: inside, text })
    else {
      const signs = families(text)
      if (signs.size) marked.push({ part, path, own: signs })
    }
    // A map repeats every source it was made from, and the program beside it carries the lines that matter.
    if (!inside.endsWith(".map")) for (const line of copyrightLines(text)) into.lines.add(line)
  }

  /** Every file of an archive, handed on with its path `archive!/file`; an entry by hand comes first here too. */
  const within = (path: string, bytes: Buffer, depth: number, look: (path: string, bytes: Buffer, depth: number) => void): void => {
    if (depth >= ARCHIVES_IN_ARCHIVES) return void wrong.push(`${path}: lies ${depth} archives deep, and no deeper is looked; take it out or unpack it`)
    try {
      for (const file of openInner(path, bytes)) {
        const inner = `${path}!/${file.path}`
        if (file.link !== undefined || leftOut(inner) || byHandFor(inner, file.read)) continue
        look(inner, file.read(), depth + 1)
      }
    } catch (e) {
      wrong.push(`${path}: can't be opened (${(e as Error).message})`)
    }
  }

  const leftOut = (path: string): boolean => {
    const rule = leaveOut.find(({ matches }) => matches(path))?.rule
    if (rule) tooMuch.set(rule.why, (tooMuch.get(rule.why) ?? 0) + 1)
    if (rule && tooMuch.get(rule.why) === 1) firstOf.set(rule.why, path)
    return rule !== undefined
  }
  const firstOf = new Map<string, string>()

  /** Looks at a file no list names. */
  const ours = (path: string, bytes: Buffer, depth: number): void => {
    const kind = whatItIs(path, bytes)
    const jar = jars.get(sum(bytes))
    if (jar) return void within(path, bytes, depth, (p, b, d) => insidePart(jar, p, p.slice(path.length + 2), b, d))
    if (BY_HAND_ONLY.includes(kind)) return void wrong.push(`${path}: a ${kind} file, and nobody accounts for it; write an entry in by-hand/ that says what is in it, or take it out`)
    const rule = own.find((o) => o.rule.kinds.includes(kind) && o.matches(path))?.rule
    if (!rule) return void strange(posix.dirname(path), path, kind)
    if (kind === "archive") return void within(path, bytes, depth, ours)
    if (!rule.made) judgeOwn(path, kind, bytes)
  }
  const judgeOwn = (path: string, kind: Kind, bytes: Buffer): void => {
    if (kind !== "text") return
    const text = readText(bytes)
    const chosen = definitions.ownLicence
    if (posix.basename(path) === "package.json") {
      let claimed: unknown
      try {
        const manifest: unknown = JSON.parse(text)
        claimed = isObject(manifest) ? manifest.license : undefined
      } catch {
        return void wrong.push(`${path}: isn't JSON`)
      }
      if (claimed !== undefined && claimed !== chosen?.name) wrong.push(chosen ? `${path}: names the licence "${String(claimed)}", and the owner chose "${chosen.name}"` : `${path}: claims a licence, and the owner hasn't chosen one yet`)
      return
    }
    if (isLegalFile(path)) return void wrong.push(`${path}: a licence among our own files; ours stands in own-licence.json alone, and another's needs an entry in by-hand/`)
    const [line] = copyrightLines(text)
    const [sign] = families(text)
    if (line || sign) wrong.push(`${path}: lies among our own files and says it is somebody's ("${line ?? sign}"); write an entry in by-hand/, or take it out`)
  }

  // --- Every file ----------------------------------------------------------------------------------------------------

  for (const [path, file] of built) {
    if (isNotices(product.notices, path) || leftOut(path)) continue
    if (file.link !== undefined) {
      // In a system a link may lead to what is only there while it runs.
      if (system) continue
      const to = follow(built, path)
      if (to === undefined || !(built.has(to) || [...built.keys()].some((p) => p.startsWith(`${to}/`)))) wrong.push(`${path}: a link to ${clean(file.link)}, which isn't in the product`)
      continue
    }
    if (byHandFor(path, file.read) || systemFiles.has(path)) continue
    const mark = path.lastIndexOf("node_modules/")
    if (given.npm && mark >= 0 && !path.slice(mark).startsWith("node_modules/.")) {
      const name = /^node_modules\/(@[^/]+\/)?[^/]+/.exec(path.slice(mark))![0]
      const place = path.slice(0, mark) + name
      const part = place.startsWith(npmAt) ? npm.get(place.slice(npmAt.length)) : undefined
      if (!part) unlisted.set(place, (unlisted.get(place) ?? 0) + 1)
      else insidePart(part, path, path.slice(place.length + 1), file.read(), 0)
    } else ours(path, file.read(), 0)
  }

  for (const [place, count] of unlisted) wrong.push(`${place}: the lockfile doesn't name this package, and it is in the product (${count} files); install from the lockfile`)
  for (const [why, count] of tooMuch) wrong.push(`${firstOf.get(why)}${count > 1 ? ` and ${count - 1} more` : ""}: must not be shipped. ${why}`)
  for (const [folder, files] of strangers) {
    const say = (path: string, what: string): string => `${path}: ${what}, and nobody accounts for it; name it in products/ as ours, write an entry in by-hand/, or take it out`
    if (files.length <= NAMED_IN_A_FOLDER) for (const f of files) wrong.push(say(f.path, f.what))
    else wrong.push(say(`${folder}/`, `${files.length} files (${files.slice(0, NAMED_IN_A_FOLDER).map((f) => posix.basename(f.path)).join(", ")}, …)`))
  }

  // --- Every part ----------------------------------------------------------------------------------------------------

  const entries: Entry[] = []
  const inBuilt = (text: Text, about: string): { of: string; text: string }[] => {
    if ("file" in text) {
      const bytes = definitions.text(text.file)
      if (bytes) return [{ of: "", text: readText(bytes) }]
      wrong.push(`${about}: its licence text by-hand/texts/${text.file} isn't there yet; fetch it from the maker, unchanged`)
      return []
    }
    const found = [...built].filter(([path]) => glob(text.in)(path)).map(([path, file]) => [path, file.link === undefined ? file : built.get(follow(built, path) ?? "")] as const)
    const out: { of: string; text: string }[] = []
    for (const [path, file] of found) {
      if (!file) continue
      let whole = readText(file.read())
      if (text.from !== undefined || text.to !== undefined) {
        const begin = text.from === undefined ? 0 : whole.indexOf(text.from)
        const end = text.to === undefined ? whole.length : whole.indexOf(text.to, begin)
        if (begin < 0 || end < 0) {
          wrong.push(`${about}: ${path} doesn't hold the words its licence is found by any more; look at it again`)
          continue
        }
        whole = whole.slice(begin, end + (text.to?.length ?? 0)).replace(/^[ \t]*(\/\/|\*|#)[ \t]?/gm, "")
      }
      // The same text lies in many folders of a runtime.
      if (whole.trim() && !out.some((o) => o.text === whole)) out.push({ of: "", text: whole })
    }
    if (!out.length && !text.ifThere) wrong.push(`${about}: no text at ${text.in} in the product`)
    return out
  }
  /** `told`: a text it should have is missing, and that was said already. */
  const add = (about: string, e: Entry, told = false): void => {
    const lines: string[] = []
    const said = new Set<string>()
    for (const line of [...e.texts.flatMap((t) => copyrightLines(t.text)), ...e.copyright].map(clean)) {
      const who = holder(line)
      if (!said.has(who)) lines.push(line)
      said.add(who)
    }
    if (!e.texts.length && told) return
    if (!e.texts.length) wrong.push(`${about}: no licence text; write an entry in by-hand/ with the text its maker publishes`)
    else if (!lines.length) wrong.push(`${about}: nothing in it says whose it is; write the copyright line into an entry in by-hand/`)
    if (!e.licence) wrong.push(`${about}: names no licence; look at what it brings and write an entry in by-hand/`)
    if (entries.some((o) => o.name === e.name && o.version === e.version)) return
    entries.push({ ...e, name: clean(e.name), version: clean(e.version), from: clean(e.from), licence: clean(e.licence), copyright: lines, texts: e.texts.map((t) => ({ of: clean(t.of), text: clean(t.text) })) })
  }
  const beside = hands.filter((h) => h.for !== undefined).map((hand) => ({ hand, matches: glob(hand.for!) }))
  const signs = new Map<string, Set<string>>()

  const standardOf = (l: { readonly name: string; readonly url: string }) => definitions.standard.find((s) => [l.name, l.url].some((word) => word && s.means.some((m) => word.toLowerCase().includes(m.toLowerCase()))))
  const standardTerms = new Map(definitions.standard.map((s) => [s, terms(readText(definitions.text(s.file) ?? Buffer.alloc(0)))]))
  const partEntry = (part: Part, whose: readonly { readonly name: string; readonly url: string }[]): void => {
    const about = called(part)
    const found = learnt.get(part.key) ?? { texts: [], lines: new Set<string>() }
    const mine = beside.filter(({ matches }) => matches(part.key)).map(({ hand }) => hand)
    for (const hand of mine) used.add(hand)
    const texts: { of: string; text: string }[] = []
    let has = false
    for (const { path, text } of found.texts.sort((a, b) => (a.path < b.path ? -1 : 1))) {
      const whole = isRoot(path)
      if (whole && !isOnlyNotice(path)) has = true
      if (!texts.some((t) => t.text === text)) texts.push({ of: whole ? "" : posix.dirname(path), text })
    }
    for (const text of mine.flatMap((hand) => hand.texts.flatMap((t) => inBuilt(t, `by-hand/${hand.id}.json`)))) {
      texts.push(text)
      has = true
    }
    if (!has) {
      // Only when each licence it names has a text that is the same for everybody.
      const named = whose.map(standardOf)
      const same = [...new Set(named)]
      if (same.length && same.every((s) => s !== undefined)) {
        for (const s of same) {
          texts.push(...inBuilt({ file: s.file }, about))
          if (s.open && !open.includes(`by-hand/texts/${s.file}: ${s.open}`)) open.push(`by-hand/texts/${s.file}: ${s.open}`)
        }
      } else if (texts.length) wrong.push(`${about}: brings notices and no licence text; write an entry in by-hand/ with the text its maker publishes`)
    }
    signs.set(part.key, new Set(texts.flatMap((t) => [...families(t.text)])))
    add(about, {
      name: part.name,
      version: part.version,
      from: part.from,
      licence: mine.find((h) => h.licence)?.licence ?? part.licence,
      copyright: [...mine.flatMap((h) => h.copyright), ...found.lines],
      note: mine.map((h) => h.note).filter(Boolean).join(" "),
      texts,
    }, mine.some((h) => h.texts.length))
  }

  const named = (licence: string): { name: string; url: string }[] => (licence ? licence.replace(/[()]/g, "").split(/ (?:AND|OR) /).map((name) => ({ name, url: "" })) : [])
  for (const part of given.npm?.parts ?? []) {
    const shipped = [...built.keys()].some((path) => path.startsWith(`${npmAt}${part.place}/`))
    if (part.onlyForWork) {
      if (shipped) wrong.push(`${called(part)}: is only for the work on the product, and lies in it; install without such packages (npm ci --omit=dev)`)
      continue
    }
    const from = shipped ? built : given.installed
    const at = `${shipped ? npmAt : ""}${part.place}`
    if (!from || !from.has(`${at}/package.json`)) {
      // npm passes over what is made for another system, and then nothing of it is shipped.
      if (!part.optional || shipped) wrong.push(`${called(part)}: the lockfile names it, and its files are neither in the product nor among the installed packages; give the folder it is installed in with --packages`)
      continue
    }
    const manifest: unknown = JSON.parse(readText(from.get(`${at}/package.json`)!.read()))
    const version = isObject(manifest) ? manifest.version : undefined
    if (version !== part.version) wrong.push(`${called(part)}: the package that lies there is ${clean(String(version))}; install from the lockfile`)
    if (!shipped) {
      // It was built into something else, so its own files are only read for what they say.
      const into = learn(part)
      for (const [path, file] of from) {
        if (!path.startsWith(`${at}/`) || file.link !== undefined || path.slice(at.length + 1).includes("node_modules/")) continue
        const bytes = file.read()
        const inside = path.slice(at.length + 1)
        if (isLegalFile(inside) && whatItIs(path, bytes) === "text") into.texts.push({ path: inside, text: readText(bytes) })
      }
    }
    partEntry(part, named(part.licence))
  }
  for (const part of given.gradle?.parts ?? []) {
    // A jar that lies in the product was looked at there; a part that is built into something else is looked at only here.
    const lies = learnt.has(part.key)
    const into = learn(part)
    into.texts = []
    let ownPom: Pom | undefined
    const read = (path: string, bytes: Buffer, depth: number): void => {
      if (NEVER_BUILT_IN.test(path)) return
      // A copy of somebody else's in a part has an entry of its own, whether the part lies in the product or was built into something else.
      if (!lies && path && byHandFor(`${part.key}!/${path}`, () => bytes)) return
      const kind = whatItIs(path, bytes)
      if (kind === "archive" && depth < ARCHIVES_IN_ARCHIVES) for (const f of openInner(path, bytes)) read(path ? `${path}!/${f.path}` : f.path, f.read(), depth + 1)
      if (kind !== "text") return
      const text = readText(bytes)
      if (path === `META-INF/maven/${part.group}/${part.artifact}/pom.xml`) ownPom = readPom(text, `${called(part)}, ${path}`)
      for (const line of copyrightLines(text)) into.lines.add(line)
      if (isLegalFile(path)) into.texts.push({ path, text })
      else if (!lies && families(text).size) marked.push({ part, path, own: families(text) })
    }
    try {
      for (const file of part.files) read("", file.read(), 0)
    } catch (e) {
      wrong.push(`${called(part)}: can't be read (${(e as Error).message})`)
      continue
    }
    // Who says under which licence it is: Gradle's list; its POM, where Gradle had no network for it; or the whole text it brings, when that is one everybody shares.
    let whose = part.licences
    let from = part.from
    try {
      if (!whose.length) {
        const up = licencesUp(ownPom ?? definitions.pom(part.group, part.artifact, part.version), definitions.pom)
        whose = up.licences
        from ||= up.url
      }
    } catch (e) {
      wrong.push((e as Error).message)
    }
    if (!whose.length) whose = [...standardTerms].filter(([, all]) => all && into.texts.some((t) => terms(t.text) === all)).map(([s]) => ({ name: s.name, url: "" }))
    partEntry({ ...part, from, licence: whose.map((l) => standardOf(l)?.name ?? l.name).join(", ") }, whose)
  }
  const systemPart = (part: SystemPart): void => {
    if (!part.base && !product.system.has(part.name) && !asked.includes(part.name) && !part.neededBy.length) wrong.push(`${called(part)}: nobody says why this package is in the image; name it in products/ with a reason, with --asked if the image's owner asked for it, or take it out`)
    const texts = part.texts.map((path) => ({ of: "", text: readText(built.get(path)!.read()) }))
    const names = new Set([...(texts[0]?.text ?? "").matchAll(/^License: *(\S[^\n]*)$/gm)].map((m) => m[1]!.trim()))
    add(called(part), {
      name: part.name, version: part.version, from: part.from, note: "", texts,
      licence: names.size ? [...names].sort().join(", ") : texts.length ? "as its text says" : "",
      // Debian names holders in a table of its own ("Copyright: 1999 A Name"), which stands whole in the text.
      copyright: texts.length ? ["Copyright: as its text lists them"] : [],
    })
  }
  for (const part of system?.parts ?? []) systemPart(part)
  for (const name of product.system.keys()) if (system && !product.systemOnSome.has(name) && !system.parts.some((p) => p.name === name)) wrong.push(`${name}: products/ gives a reason for this system package, and it isn't in the image; take the line out`)

  for (const name of asked) if (system && !system.parts.some((p) => p.name === name)) wrong.push(`${name}: was asked for, and it isn't in the image`)

  for (const { part, path, own: calls } of marked) {
    // It has no licence text at all, which was said, and its files can only say so once more.
    if (!signs.get(part.key)?.size) continue
    const more = [...calls].filter((c) => !signs.get(part.key)?.has(c))
    if (more.length) wrong.push(`${path}: in ${called(part)}, and under a licence of its own (${more.join(", ")}); write an entry in by-hand/`)
  }

  // --- Every entry by hand that is a thing of its own -------------------------------------------------------------------

  const inLists = [...(given.npm?.parts ?? []), ...(given.gradle?.parts ?? [])].map((p) => p.key)
  const unused: string[] = []
  for (const hand of hands) {
    const about = `by-hand/${hand.id}.json`
    if (!used.has(hand) && hand.covers.length + (hand.for === undefined ? 0 : 1) > 0) {
      const what = `${about}: ${hand.name || hand.for}`
      if (hand.expected === "release") open.push(`${what} comes in with a release, and this was built without it: fine for a try, and not to be published`)
      else if (hand.expected) wrong.push(`${what} belongs in this product, and nothing in it matches; look for it under another name`)
      else if (hand.for !== undefined && inLists.some((key) => glob(hand.for!.replace(/(?<=.)@[^@]*$/, "@*"))(key))) wrong.push(`${about}: speaks for ${hand.for}, and the lists name another version; look at it again and write down that one`)
      else unused.push(hand.id)
      continue
    }
    if (hand.open) open.push(`${about}: ${hand.open}`)
    if (hand.for !== undefined) {
      if (!inLists.some(glob(hand.for))) wrong.push(`${about}: speaks for ${hand.for}, and no list names that; look at the version that is there now`)
      continue
    }
    let version = ""
    if (typeof hand.version === "string") {
      version = hand.version
      if (!version) wrong.push(`${about}: write down which version is shipped`)
    }
    else {
      const { in: at, matches } = hand.version
      const file = [...built].find(([path]) => glob(at)(path))
      const read = file && new RegExp(matches).exec(readText(file[1].read()))
      version = read ? read.slice(1).join(".") : ""
      if (!version) wrong.push(`${about}: its version can't be read out of ${at}`)
    }
    add(about, { name: hand.name, version, from: hand.from, licence: hand.licence, copyright: hand.copyright, note: hand.note, texts: hand.texts.flatMap((t) => inBuilt(t, about)) }, hand.texts.length > 0)
  }

  if (!definitions.ownLicence) open.push("own-licence.json: the owner hasn't chosen a licence for Nebrio; nothing is published before that")
  const order = (e: Entry): string => `${e.name.replace(/^@/, "").toLowerCase()} ${e.version}`
  entries.sort((a, b) => (order(a) < order(b) ? -1 : 1))
  return { entries, wrong: [...new Set(wrong)], open: [...new Set(open)], unused }
}
