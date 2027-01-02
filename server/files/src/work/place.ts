/**
 * Where a project's code is kept (DESIGN §10.17, SAFETY TS-72): the remote out of the real folder's own settings,
 * read as data. No git is asked, no other file the settings name is opened, and nothing they would run is looked at. What
 * comes out is an address put together anew from parts that were each held to a short list of characters, so that it can't
 * be an option, a program, a file or a password.
 */
import { createHash } from "node:crypto"
import { NotPlain, Place, Stop, toWords } from "../changes/disk.ts"
import { judgeOf, shownPath } from "../changes/look.ts"
import { findRepository, Repository } from "../changes/repo.ts"
import { REPO, WORK } from "../values.ts"
import { notAllowed, readAddress, type Cannot } from "./address.ts"
import { JobBudget, type WorkKit } from "./reader.ts"
import { cannotRead } from "./says.ts"
import type { PlaceFound, WorkJob } from "./types.ts"

const noPlace = (): Cannot => ({ r: "cannot", why: "no_place", says: "This project isn't kept anywhere but here." })

// ---- settings ----

export interface Setting {
  /** `section.subsection.name`; section and name in small letters, the subsection as it stands. Raw. */
  key: string
  /** Undefined: the name stood alone. */
  value: string | undefined
}

/** Git's settings by git's own rules, each as often as it stands there; null where git itself would refuse the file. */
export function readSettings(text: string): Setting[] | null {
  const out: Setting[] = []
  const s = text.startsWith("\xef\xbb\xbf") ? text.slice(3) : text
  let i = 0
  let section: string | undefined
  const eol = (at: number): boolean => at >= s.length || s[at] === "\n" || (s[at] === "\r" && s[at + 1] === "\n")
  const toLineEnd = (): void => {
    const n = s.indexOf("\n", i)
    i = n < 0 ? s.length : n
  }
  while (i < s.length) {
    const c = s[i]!
    if (c === "\n" || c === " " || c === "\t" || c === "\r") {
      i++
      continue
    }
    if (c === "#" || c === ";") {
      toLineEnd()
      continue
    }
    if (c === "[") {
      let name = ""
      for (i++; /[A-Za-z0-9.-]/.test(s[i] ?? ""); i++) name += s[i]!
      if (name === "") return null
      section = name.toLowerCase()
      if (s[i] === " " || s[i] === "\t") {
        while (s[i] === " " || s[i] === "\t") i++
        if (s[i] !== '"') return null
        let sub = ""
        for (i++; s[i] !== '"'; i++) {
          if (s[i] === "\\") i++
          if (i >= s.length || s[i] === "\n") return null
          sub += s[i]!
        }
        i++
        section = `${section}.${sub}`
      }
      if (s[i] !== "]") return null
      i++
      continue
    }
    if (section === undefined || !/[A-Za-z]/.test(c)) return null
    const from = i
    while (/[A-Za-z0-9-]/.test(s[i] ?? "")) i++
    const key = `${section}.${s.slice(from, i).toLowerCase()}`
    while (s[i] === " " || s[i] === "\t") i++
    if (eol(i) || s[i] === "#" || s[i] === ";") {
      out.push({ key, value: undefined })
      toLineEnd()
      continue
    }
    if (s[i] !== "=") return null
    const parts: string[] = []
    let quoted = false
    // Spaces count only when something follows them.
    let spaces = ""
    for (i++; ; i++) {
      if (eol(i)) {
        if (quoted) return null
        break
      }
      const v = s[i]!
      if (!quoted && (v === " " || v === "\t")) {
        if (parts.length > 0) spaces += v
        continue
      }
      if (!quoted && (v === "#" || v === ";")) {
        toLineEnd()
        break
      }
      let is = v
      if (v === '"') {
        quoted = !quoted
        is = ""
      } else if (v === "\\") {
        i++
        if (s[i] === "\r" && s[i + 1] === "\n") i++
        if (s[i] === "\n") continue
        const to = ({ n: "\n", t: "\t", b: "\b", "\\": "\\", '"': '"' } as Record<string, string>)[s[i] ?? ""]
        if (to === undefined) return null
        is = to
      }
      parts.push(spaces, is)
      spaces = ""
    }
    out.push({ key, value: parts.join("") })
  }
  return out
}

/** All values of one setting; an empty one takes back those before it, as git has it for lists. */
function valuesOf(all: readonly Setting[], key: string): string[] {
  const out: string[] = []
  for (const x of all) {
    if (x.key !== key) continue
    if (!x.value) out.length = 0
    else if (!out.includes(x.value)) out.push(x.value)
  }
  return out
}
const lastOf = (all: readonly Setting[], key: string): string | undefined => all.findLast((x) => x.key === key)?.value

// ---- the project's ----

export function findPlace(j: Extract<WorkJob, { kind: "place" }>, kit: WorkKit): PlaceFound {
  try {
    return find(j, kit)
  } catch (e) {
    if (e instanceof Stop || e instanceof NotPlain) return cannotRead()
    throw e
  }
}

function find(j: Extract<WorkJob, { kind: "place" }>, kit: WorkKit): PlaceFound {
  const budget = new JobBudget(j.within, { stop: j.stop })
  const judge = judgeOf(j.judge)
  const may = (p: string): boolean => judge.judgeReal(p, "view").open
  const found = findRepository(Place.of(j.folder), may)
  if (!found) return noPlace()
  const repo = new Repository(found, may, budget, kit.objects)
  const all = readSettings(found.common.read("config", REPO.configBytes)?.toString("latin1") ?? "")
  if (!all) return cannotRead()
  if (lastOf(all, "extensions.worktreeconfig")?.toLowerCase() === "true") {
    const own = readSettings(found.own.read("config.worktree", REPO.configBytes)?.toString("latin1") ?? "")
    if (!own) return cannotRead()
    all.push(...own)
  }

  const { branch } = repo.head()
  const follows = branch !== undefined ? lastOf(all, `branch.${branch}.remote`) : undefined
  const remote = follows === undefined || follows === "" || follows === "." ? "origin" : follows
  if (lastOf(all, `remote.${remote}.vcs`) !== undefined) return notAllowed("with a program of its own")
  // Where git's own push would go.
  const pushed = valuesOf(all, `remote.${remote}.pushurl`)
  const said = pushed.length > 0 ? pushed : valuesOf(all, `remote.${remote}.url`)
  if (said.length === 0) return noPlace()
  if (said.length > 1) return { r: "cannot", why: "cannot_tell", says: "The project's git settings name more than one address to push to." }
  const a = readAddress(said[0]!)
  if ("r" in a) return a

  const there = `refs/remotes/${remote}`
  const known = repo.refsBelow(there)
  const names = [...known.keys()].map((k) => k.slice(there.length + 1)).filter((n) => n !== "HEAD")
  const head = repo.symbolic(`${there}/HEAD`)
  const base =
    head?.startsWith(`${there}/`) === true ? head.slice(there.length + 1)
    : (["main", "master"].find((b) => names.includes(b)) ?? ["main", "master"].find((b) => repo.ref(`refs/heads/${b}`) !== undefined))
  const user = { name: lastOf(all, "user.name"), email: lastOf(all, "user.email") }
  const notFollowed: ("include" | "insteadOf")[] = []
  if (all.some((x) => x.key === "include.path" || /^includeif\..*\.path$/s.test(x.key))) notFollowed.push("include")
  if (all.some((x) => /^url\..*\.(?:pushinsteadof|insteadof)$/s.test(x.key))) notFollowed.push("insteadOf")
  return {
    r: "place", ...a, remote: shownPath(remote), ...(base !== undefined ? { base: shownPath(base) } : {}), branches: names.slice(0, WORK.branchesKnown).map(shownPath),
    mark: createHash("sha256").update(JSON.stringify([a.address, base ?? ""])).digest("hex").slice(0, 40),
    user: { ...(user.name ? { name: toWords(user.name) } : {}), ...(user.email ? { email: toWords(user.email) } : {}) },
    notFollowed,
  }
}
