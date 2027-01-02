/**
 * A person's project, a session that worked on a copy of it, and the requests about its work, asked as an app asks them. The place the
 * code is kept at is a stand-in: `Forge` answers for `git`, `gh` and `glab` and remembers what arrived.
 */
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import type { SealedFile } from "../../../../contract/ts/storage.ts"
import type { FilesAndWebOptions, FilesProblem, Ran, RunAsk, Runner } from "../../src/index.ts"
import { GitMaker, type Files } from "../changes/git-maker.ts"
import { LiveClient, makeWorld, sample, type World, type WorldOptions } from "../helpers/world.ts"
import { filesOf, fsck, objectsOf } from "../work/check.ts"
import { commit } from "../work/kit.ts"

export const ID = "e7e7e7e7-copy"
/** The session it goes on as after `/clear`. */
export const CLEARED = "c1c1c1c1-cleared"
export const NAME = "Cut the rehearsal recordings into songs"
export const HTTPS = '[remote "origin"]\n\turl = https://github.com/priya/choirbook.git\n'
export const ME = "[user]\n\tname = Priya Example\n\temail = priya@example.org\n"

export const BEGUN: Files = {
  LICENSE: "MIT\n", "CLAUDE.md": "Read me.\n", "recordings/cut.py": "def cut(track):\n    return [track]\n", ".env": "KEY=1\n", "waves.png": Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(3000, 7)]),
}
const CHANGED: Files = { ...BEGUN, LICENSE: "Mine\n", "CLAUDE.md": "Read me.\nTwice.\n", "recordings/cut.py": "def cut(track):\n    return at_pauses(track)\n", ".env": "KEY=2\n" }

export interface Desk {
  w: World
  c: LiveClient
  real: GitMaker
  copy: GitMaker
  /** `copies/<id>`. */
  keep: string
  forge: Forge
  /** Another session on a copy of the same folder. */
  another(id: string): Promise<GitMaker>
  record(id?: string): Promise<Readonly<SealedFile>>
  change(fn: (r: SealedFile) => void): Promise<void>
  /** `/clear` was typed in it: from now on the requests go to `CLEARED`, whose record is the old one's, and the copy stays where it is. */
  cleared(): Promise<void>
  /** As the app does: reads, and brings or pushes what it read. */
  read(): Promise<any>
  ask(type: string, fields?: Record<string, unknown>): Promise<any>
  /** Says yes to what is asked, and gives the question and the answer. */
  yes(type: string, fields: Record<string, unknown>, between?: () => unknown): Promise<{ asked: any; a: any }>
  inCopy(p: string): string
  inReal(p: string): string
  said(text: string): string
  close(): Promise<void>
}

export interface DeskOptions extends WorldOptions {
  files?: Files
  config?: string
  record?: Partial<SealedFile>
  /** What the session did; the samples' work when nothing is said. */
  work?: (copy: GitMaker) => void
  forge?: Forge
}

export const sampleWork = (copy: GitMaker): void => {
  const at = (p: string): string => path.join(copy.root, p)
  commit(copy, CHANGED, "Cut recordings at the pauses\n\nAlso names the songs.")
  fs.mkdirSync(at(".husky"))
  fs.writeFileSync(at(".husky/pre-commit"), "npm test\n")
  fs.renameSync(at("waves.png"), at("recordings/waves.png"))
}

export async function desk(o: DeskOptions = {}): Promise<Desk> {
  const forge = o.forge ?? new Forge()
  const tools: FilesAndWebOptions["tools"] = { git: "/opt/tools/git", gh: "/opt/tools/gh", glab: "/opt/tools/glab" }
  const w = await makeWorld({ runner: forge, tools, ...o })
  try {
    const real = GitMaker.init(path.join(fs.realpathSync(w.projects), "choirbook"))
    real.config((o.config ?? HTTPS) + ME)
    real.begin(o.files ?? BEGUN)
    const isolated = w.isolated
    const make = async (id: string): Promise<GitMaker> => {
      const keep = path.join(w.stateRoot, "copies", id)
      fs.mkdirSync(keep, { recursive: true })
      const m = await w.piece.work.copy({ folder: real.root, to: path.join(keep, "copy") })
      assert.ok(m.r === "made", JSON.stringify(m))
      await w.storage.isolatedSessions.create({
        format: 1, sessionId: id, network: "internet_only", writeFolder: real.root, readFolders: [], setAside: [],
        copy: { real: m.real, beganAtCommit: m.beganAtCommit, beganOnBranch: "main" }, protectedList: { kind: "read", lines: ["LICENSE", "docs/plan.md"] }, pushPlaceThen: { host: "github.com", path: "priya/choirbook" }, ...o.record,
      })
      w.lies.set(id, id)
      isolated.set(id, { name: NAME, state: "ended", lastWords: "Cuts at each long pause, then names the songs. Adds tests." })
      return new GitMaker(path.join(keep, "copy"))
    }
    const copy = await make(ID)
    ;(o.work ?? sampleWork)(copy)
    const c = await w.live()
    let id = ID
    const d: Desk = {
      w, c, real, copy, forge, keep: path.join(w.stateRoot, "copies", ID), another: make,
      record: async (id = ID) => (await w.storage.isolatedSessions.open(id))!.get(),
      change: async (fn) => void (await (await w.storage.isolatedSessions.open(ID))!.update(fn)),
      async cleared() {
        await w.storage.isolatedSessions.create({ ...structuredClone(await d.record() as SealedFile), sessionId: CLEARED, keptWith: ID })
        w.isolated.set(CLEARED, w.isolated.get(ID)!)
        w.lies.set(CLEARED, ID)
        w.sessions.set(ID, { folder: real.root, moved: { to: CLEARED, how: "cleared", old: "finished", at: w.clock.now() } })
        id = CLEARED
      },
      ask: (type, fields = {}) => c.ask(type, { sessionId: id, ...fields }),
      async read() {
        const a = await d.ask("sealed.work.read")
        assert.ok(a.ok, JSON.stringify(a))
        return a.ok
      },
      async yes(type, fields, between) {
        const q = await d.ask(type, fields)
        assert.equal(q.refused?.cause, "needs_confirmation", JSON.stringify(q))
        await between?.()
        return { asked: q.refused.confirmation, a: await d.ask(type, { ...fields, confirmed: [q.refused.confirmation.id] }) }
      },
      inCopy: (p) => path.join(copy.root, p),
      inReal: (p) => path.join(real.root, p),
      said: (text) => text.replaceAll(real.root, "/home/priya/code/choirbook"),
      async close() {
        await w.close()
        assert.deepEqual(w.badReplies, [], "every answer was one the contract knows")
      },
    }
    return d
  } catch (e) {
    await w.close()
    throw e
  }
}

/** A sample's answer without what the live core adds. */
export function answerOf(name: string): any {
  const { ok, refused } = sample(name)
  return ok ? { ok } : { refused }
}
/** An answer the same way. */
export const bare = (a: any): any => (a.ok ? { ok: a.ok } : { refused: a.refused })

// ---- the place the code is kept at ----------------------------------------------------------------------------------

const ended = (code: number, out = "", err = ""): Ran => ({ kind: "ended", code, out, err })

/** What the place does with the next push, or with the next pull request. */
export type Mishap =
  | "none"
  /** The connection breaks before, or after, it took it. */
  | "broken_after" | "broken_before"
  | "no_sign_in" | "over_time" | "rejected"

export class Forge implements Runner {
  readonly branches = new Map<string, { commit: string; files: Record<string, string>; message: string }>()
  readonly pulls: { number: number; branch: string; base: string; title: string; text: string; draft: boolean }[] = []
  readonly calls: RunAsk[] = []
  push: Mishap = "none"
  pull: Mishap = "none"
  /** Nobody answers when asked for a branch or a pull request. */
  silent = false
  signedIn = true
  /** What `git config` says beside the person's name. */
  settings: [string, string][] = [["user.name", "Priya Example"], ["user.email", "priya@example.org"]]
  /** Its own words when it says no. */
  words = "must be a collaborator"
  host = "github.com"
  path = "priya/choirbook"

  async run(o: RunAsk): Promise<Ran> {
    this.calls.push(o)
    const tool = path.basename(o.program)
    return tool === "git" ? this.#git(o) : this.#hub(tool as "gh" | "glab", o)
  }

  argsOf(word: string): readonly string[][] {
    return this.calls.filter((c) => c.args.includes(word)).map((c) => [...c.args])
  }

  #git(o: RunAsk): Ran {
    const { args } = o
    if (args[0] === "config") return ended(this.settings.length > 0 ? 0 : 1, this.settings.map(([k, v]) => `${k}\n${v}\0`).join(""))
    const rest = args.slice(args.lastIndexOf("--") + 1)
    if (args.includes("ls-remote")) {
      if (this.silent) return ended(128, "", "fatal: unable to access")
      const at = this.branches.get(rest[1]!.replace("refs/heads/", ""))
      return ended(0, at ? `${at.commit}\t${rest[1]}\n` : "")
    }
    assert.ok(args.includes("push"), args.join(" "))
    const [commitId, ref] = rest[1]!.split(":") as [string, string]
    const branch = ref.replace("refs/heads/", "")
    const line = (flag: string, said: string): string => `To ${rest[0]}\n${flag}\t${commitId}:${ref}\t${said}\nDone\n`
    if (this.push === "no_sign_in") return ended(128, "", "remote: No.\nfatal: Authentication failed for 'https://github.com/priya/choirbook.git/'\n")
    if (this.push === "broken_before") return ended(128, "", "fatal: the remote end hung up unexpectedly\n")
    if (this.push === "over_time") return { kind: "over_time", out: "", err: "" }
    if (this.branches.has(branch)) return ended(1, line("!", "[rejected] (stale info)"))
    if (this.push === "rejected") return ended(1, line("!", `[remote rejected] (${this.words})`))
    // The place takes what lies there, as git would send it.
    // It borrows the project's own objects: both are laid together.
    const git = `${o.folder}-as-sent`
    fs.cpSync(path.join(o.folder, ".git"), git, { recursive: true })
    fs.cpSync(fs.readFileSync(path.join(git, "objects/info/alternates"), "utf8").trim(), path.join(git, "objects"), { recursive: true, force: false })
    fsck(git)
    this.branches.set(branch, { commit: commitId, files: filesOf(git, commitId), message: objectsOf(git).get(commitId)!.data.toString().replace(/^[^]*?\n\n/, "") })
    fs.rmSync(git, { recursive: true })
    return this.push === "broken_after" ? ended(128, "", "fatal: the remote end hung up unexpectedly\n") : ended(0, line("*", "[new branch]"))
  }

  #hub(tool: "gh" | "glab", o: RunAsk): Ran {
    const { args } = o
    if (args[0] === "auth") return ended(this.signedIn && args.includes(`--hostname=${this.host}`) && (tool === "gh") === (this.host !== "gitlab.com") ? 0 : 1)
    const value = (name: string): string => (args.find((a) => a.startsWith(`--${name}=`)) ?? "").slice(name.length + 3)
    const url = (n: number): string => `https://${this.host}/${this.path}/${tool === "gh" ? "pull" : "-/merge_requests"}/${n}`
    if (args[1] === "list") {
      if (this.silent) return ended(1, "", "error connecting to api.github.com")
      const found = this.pulls.filter((p) => p.branch === value(tool === "gh" ? "head" : "source-branch"))
      return ended(0, JSON.stringify(found.map((p) => (tool === "gh" ? { number: p.number, url: url(p.number) } : { iid: p.number, web_url: url(p.number) }))))
    }
    assert.equal(args[1], "create")
    if (this.pull === "rejected") return ended(1, "", `\nCreating pull request\npull request create failed: GraphQL: ${this.words} (createPullRequest)\n`)
    if (this.pull === "broken_before") return ended(1, "", "error connecting to api.github.com\n")
    if (this.pull === "over_time") return { kind: "over_time", out: "", err: "" }
    if (this.pull === "no_sign_in") return ended(4, "", "")
    const number = 41 + this.pulls.length
    this.pulls.push({ number, branch: value(tool === "gh" ? "head" : "source-branch"), base: value(tool === "gh" ? "base" : "target-branch"), title: value("title"), text: tool === "gh" ? (o.input ?? "") : value("description"), draft: args.includes("--draft") })
    return this.pull === "broken_after" ? ended(1, "", "unexpected EOF\n") : ended(0, `${url(number)}\n`)
  }
}

/** A step a test waits for: that it isn't reached is a failure, and soon. */
export function step(): { reached: () => void; soon: Promise<void> } {
  let reached: () => void = () => {}
  const soon = new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("the step was never reached")), 10_000)
    reached = () => (clearTimeout(t), resolve())
  })
  return { reached, soon }
}

export const kinds = (p: readonly FilesProblem[]): string[] => p.map((x) => x.kind)
