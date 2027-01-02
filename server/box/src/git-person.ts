/**
 * The person's name and address for commits in a project, as their git has them: the settings of the
 * computer, their own and the project's are read as data, in git's order, with what they take in. No git is run, no
 * variable of the server counts, and nothing else of the settings goes anywhere: no signing key, no sign-in.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFile } from "node:child_process"
import { readGitConfig } from "./gitconfig.ts"
import { readSmall } from "./util.ts"

export interface Person {
  name: string
  email: string
}
/** Who stands on a commit when the person's git names nobody. `.invalid` is nobody's address anywhere. */
export const nobody: Person = { name: "Isolated session", email: "isolated@nebrio.invalid" }

/** Somebody's git settings are a few kB in one or two files. Past any of these it is no person's own any more, and what was read so far is all there is. Git itself stops at ten files inside each other. */
const FILE_MAX = 1024 * 1024
const FILES_MAX = 100
const DEEP = 10

export function personOf(real: string, o: { home?: string; system?: string } = {}): Person {
  const home = o.home ?? os.homedir()
  const git = path.join(real, ".git")
  const found: Record<string, string> = {}
  const urls: string[] = []
  let files = 0
  let branch: string | null | undefined
  const onBranch = (): string | null => (branch ??= /^ref: refs\/heads\/(.+)$/.exec(readSmall(path.join(git, "HEAD"), 4096)?.toString("utf8").trim() ?? "")?.[1] ?? null)

  const holds = (condition: string, from: string): boolean => {
    const at = condition.indexOf(":")
    const kind = condition.slice(0, at)
    let p = condition.slice(at + 1)
    if (at < 0 || p === "") return false
    if (kind === "gitdir" || kind === "gitdir/i") {
      if (p.startsWith("~/")) p = path.join(home, p.slice(1))
      else if (p.startsWith("./")) p = path.join(path.dirname(from), p.slice(1))
      else if (!p.startsWith("/")) p = `**/${p}`
      return [git, realOf(git)].some((g) => fits(p.endsWith("/") ? `${p}**` : p, g, kind.endsWith("/i")))
    }
    if (kind === "onbranch") {
      const b = onBranch()
      return b !== null && fits(p.endsWith("/") ? `${p}**` : p, b)
    }
    return kind === "hasconfig" && p.startsWith("remote.*.url:") && urls.some((u) => fits(p.slice("remote.*.url:".length), u))
  }
  const read = (file: string, deep: number): void => {
    if (deep > DEEP || ++files > FILES_MAX) return
    // A person's settings are often links into a folder of theirs.
    const b = readSmall(realOf(file), FILE_MAX)
    if (!b) return
    for (const s of readGitConfig(b.toString("utf8"))) {
      if (s.value === null) continue
      if (s.section === "user" || s.section === "author") {
        if (s.sub === "" && (s.key === "name" || s.key === "email")) found[`${s.section}.${s.key}`] = s.value
      } else if (s.key === "path" && (s.section === "include" || (s.section === "includeif" && holds(s.sub, file)))) {
        read(s.value.startsWith("~/") ? path.join(home, s.value.slice(2)) : path.resolve(path.dirname(file), s.value), deep + 1)
      }
    }
  }
  const own = path.join(git, "config")
  for (const s of readGitConfig(readSmall(own, FILE_MAX)?.toString("utf8") ?? "")) if (s.section === "remote" && s.key === "url" && s.value) urls.push(s.value)
  for (const f of [o.system ?? "/etc/gitconfig", path.join(home, ".config", "git", "config"), path.join(home, ".gitconfig"), own]) read(f, 0)
  return personFrom(found)
}

/** What is asked of git, for its answer as one text; null: it can't be run, or took too long. */
export type AskGit = (args: string[], o: { cwd: string; env: Record<string, string>; timeoutMs: number }) => Promise<string | null>
export const realGit: AskGit = (args, o) =>
  new Promise((done) => {
    execFile("git", args, { cwd: o.cwd, env: o.env, timeout: o.timeoutMs, maxBuffer: 256 * 1024 }, (e, out) => {
      // 1: none of them is set.
      done(e && e.code !== 1 ? null : String(out))
    })
  })
/**
 * The same, asked of git itself for the real folder, with the person's home and nothing of this server's
 * environment. Only settings are asked for, which starts no program. Where git can't be asked, its settings are read as before.
 */
export async function personByGit(real: string, o: { home?: string; git?: AskGit } = {}): Promise<Person> {
  const home = o.home ?? os.homedir()
  const env = { HOME: home, PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" }
  // Git answers this in some hundredths of a second. A home folder on a network that sleeps doesn't, and a start waits for it.
  const said = await (o.git ?? realGit)(["config", "-z", "--get-regexp", "^(user|author)\\.(name|email)$"], { cwd: real, env, timeoutMs: 3_000 }).catch(() => null)
  if (said === null) return personOf(real, { home })
  const found: Record<string, string> = {}
  for (const one of said.split("\0")) {
    const at = one.indexOf("\n")
    if (at > 0) found[one.slice(0, at)] = one.slice(at + 1)
  }
  return personFrom(found)
}
const personFrom = (found: Record<string, string>): Person => ({
  name: plainly(found["author.name"]) || plainly(found["user.name"]) || nobody.name,
  email: (plainly(found["author.email"]) || plainly(found["user.email"])).replace(/\s/g, "") || nobody.email,
})

/** For a session's own start. */
export const asAuthor = (p: Person): Record<string, string> => ({ GIT_AUTHOR_NAME: p.name, GIT_AUTHOR_EMAIL: p.email, GIT_COMMITTER_NAME: p.name, GIT_COMMITTER_EMAIL: p.email })

/** Fit for a commit and to be shown: what git itself would take out of it, and nothing hidden. */
export const plainly = (s: string | undefined): string =>
  (s ?? "").replace(/[<>\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "").trim().slice(0, 140)

function realOf(p: string): string {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return p
  }
}

/** Git's patterns: `*` and `?` within a name, `**` over any number of folders. */
function fits(pattern: string, text: string, anyCase = false): boolean {
  let re = ""
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!
    if (pattern.startsWith("**/", i) && (i === 0 || pattern[i - 1] === "/")) (re += "(?:[^/]+/)*?"), (i += 2)
    else if (c === "*" && pattern[i + 1] === "*") (re += ".*"), i++
    else if (c === "*") re += "[^/]*"
    else if (c === "?") re += "[^/]"
    else re += c.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")
  }
  // `**/` at the beginning of a whole path stands for its first `/` as well.
  return new RegExp(`^${pattern.startsWith("**/") ? "/?" : ""}${re}$`, anyCase ? "i" : "").test(text)
}
