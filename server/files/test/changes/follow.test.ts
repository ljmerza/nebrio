/** `changes.follow`, `changes.unfollow`, `changes.diff` and `changes_changed` through the way in and the live core. */
import { describe, test, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import type { ConversationAt, FileCall, WorkCall, WorkNews } from "../../src/ports.ts"
import { makeWorld, sample, until, type LiveClient, type World, type WorldOptions } from "../helpers/world.ts"
import { footprint, swap } from "./kit.ts"
import { GitMaker, type Files } from "./git-maker.ts"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Stands in for the conversations' reader: says what the test says. */
class FakeWork {
  readonly told = new Set<(n: WorkNews) => void>()
  news: WorkNews = { whole: true, there: true, calls: [], times: { exact: true, startedAt: 1 }, folders: [], helpersNotRead: 0 }
  silent = false
  looked = 0
  watchWork(_at: ConversationAt, told: (n: WorkNews) => void): () => void {
    this.told.add(told)
    if (!this.silent) queueMicrotask(() => this.told.has(told) && told({ ...this.news, whole: true }))
    return () => this.told.delete(told)
  }
  async lookWork(): Promise<WorkNews | null> {
    this.looked++
    return { ...this.news, whole: true }
  }
  add(...calls: WorkCall[]): void {
    this.news = { ...this.news, calls: [...this.news.calls, ...calls] }
    for (const t of this.told) t({ ...this.news, whole: false, calls })
  }
}
let n = 0
const call = (p: string, how: "changed" | "made" | "removed", o: Partial<FileCall> = {}): FileCall => ({ kind: "file", certain: true, callId: `t${++n}`, tool: "Edit", startedAt: Date.now(), endedAt: Date.now(), state: "done", files: [{ path: p, how }], ...o })
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.alloc(40, 1)])

describe("following what changed", { timeout: 120_000 }, () => {
  let w: World
  let work: FakeWork
  const S = "6b1f0e2a-orchard"
  const start = async (o: WorldOptions = {}): Promise<LiveClient> => {
    work = new FakeWork()
    w = await makeWorld({ conversations: work, ...o })
    return w.live()
  }
  const repo = (name: string, files: Files): GitMaker => {
    const g = GitMaker.init(path.join(w.projects, name))
    g.begin(files)
    return g
  }
  const session = (folder: string, id = S): void => void w.sessions.set(id, { folder, at: { agent: "claude_code", sessionId: id, path: "/nowhere" } })
  const folder = (f: string) => ({ kind: "folder", folder: f })
  const ofSession = (id = S) => ({ kind: "session", sessionId: id })
  const news = (c: LiveClient): any[] => c.frames.filter((f) => f.type === "changes_changed")
  const keys = (v: object): string[] => Object.keys(v).sort()

  afterEach(async () => {
    await w.close()
    assert.equal(w.piece.changes.following, 0, "nothing is followed after the end")
    assert.equal(w.piece.changes.watching, 0, "no watcher is left")
    assert.equal(w.piece.changes.threads, 0, "no thread is left")
    assert.equal(work.told.size, 0, "no conversation is watched")
  })

  test("N-1.1, N-1.7: a project folder: the shape of the sample, whole in the answer, and again when a file changed, to its follower only", async () => {
    const c = await start()
    const other = await w.live(await w.addDevice())
    const g = repo("monorepo", { "a.txt": "1\n", "deep/b.txt": "1\n" })
    fs.writeFileSync(path.join(g.root, "a.txt"), "2\n")
    const a = await c.ask("changes.follow", { target: folder(g.root) })
    assert.deepEqual(keys(a.ok), keys({ target: 0, readAt: 0, places: 0 }))
    const p = a.ok.places[0]
    assert.equal(a.ok.places.length, 1)
    assert.deepEqual(keys(p.repo), ["branch", "head", "isMain", "uncommittedLines", "worktree"])
    assert.deepEqual(p.uncommitted, [{ path: "a.txt", how: "changed", added: 1, removed: 1, binary: false, closed: false }])
    assert.equal(p.commits.length, 1)
    assert.deepEqual(keys(p.commits[0]), keys(sample("changes.follow.answer~commits-with-files").ok.places[0].commits[0])) // with `paths`
    assert.equal(p.whoChanged, undefined, "no session was asked about")
    fs.writeFileSync(path.join(g.root, "new.txt"), "n\n")
    const e = await until("the new view", () => news(c)[0])
    assert.deepEqual(keys(e), keys(sample("changes_changed")))
    assert.deepEqual(e.view.places[0].uncommitted.map((f: any) => f.path), ["a.txt", "new.txt"])
    assert.deepEqual(news(other), [])
  })

  test("N-1.7: at most one view every 2 s, the latest; the same view isn't sent again", async () => {
    const c = await start()
    const g = repo("r", { "a.txt": "0\n" })
    await c.ask("changes.follow", { target: folder(g.root) })
    const at: number[] = []
    const t = Date.now()
    let i = 0
    while (Date.now() - t < 5200) {
      fs.writeFileSync(path.join(g.root, "a.txt"), "x\n".repeat(++i + 1))
      if (news(c).length > at.length) at.push(Date.now())
      await sleep(40)
    }
    assert.ok(at.length >= 2 && at.length <= 3, `${at.length} views`)
    for (let k = 1; k < at.length; k++) assert.ok(at[k]! - at[k - 1]! > 1800)
    fs.writeFileSync(path.join(g.root, "a.txt"), "last\n")
    await until("the last", () => news(c).at(-1)?.view.places[0].uncommitted[0]?.added === 1)
    await sleep(2500)
    const count = news(c).length
    fs.utimesSync(path.join(g.root, "a.txt"), 5, 5)
    await sleep(2600)
    assert.equal(news(c).length, count)
  })

  test("what changes between the first look and the watchers standing isn't missed", async () => {
    const c = await start()
    const g = repo("r", { "a.txt": "1\n" })
    // The last moment nobody would tell of: just before the folder is watched.
    const putBack = swap("watch", (real) => (dir, ...rest) => {
      if (dir === g.root) fs.writeFileSync(path.join(g.root, "a.txt"), "2\n")
      return (real as (...a: unknown[]) => fs.FSWatcher)(dir, ...rest)
    })
    try {
      const a = await c.ask("changes.follow", { target: folder(g.root) })
      assert.deepEqual(a.ok.places[0].uncommitted, [])
      const e = await until("the change", () => news(c)[0])
      assert.equal(e.view.places[0].uncommitted[0].path, "a.txt")
    } finally {
      putBack()
    }
  })

  test("a file in a folder nobody watches is found all the same, by looking again every 10 s", async () => {
    const c = await start({ test: { changes: { everyMs: 2500 } } })
    const g = repo("r", { "a/b/c.txt": "1\n" })
    await c.ask("changes.follow", { target: folder(g.root) })
    fs.writeFileSync(path.join(g.root, "a/b/c.txt"), "2\n")
    const e = await until("the change", () => news(c)[0])
    assert.equal(e.view.places[0].uncommitted[0].path, "a/b/c.txt")
  })

  test("N-1.1, N-1.2: a session: its own changes with the copy of before, told when its tool ran; the comparison is the session's", async () => {
    const c = await start()
    const g = repo("orchard", { "a.txt": "1\n" })
    session(g.root)
    const f = path.join(g.root, "a.txt")
    fs.writeFileSync(f, "1\nowner\n")
    const a = await c.ask("changes.follow", { target: ofSession() })
    assert.deepEqual([a.ok.places[0].whoChanged, a.ok.places[0].bySessionTotal], [[], 0])
    await w.piece.changes.beforeEdit({ sessionId: S, folder: g.root, tool: "Edit", input: { file_path: f }, callId: "x" })
    fs.writeFileSync(f, "1\nowner\nagent\n")
    work.add(call(f, "changed", { callId: "x", startedAt: w.clock.t, endedAt: w.clock.t + 5 }))
    const e = await until("the session's change", () => news(c).find((x) => x.view.places[0].whoChanged.length > 0))
    assert.deepEqual(e.view.places[0].whoChanged, [{ path: "a.txt", how: "changed", added: 1, removed: 0, closed: false, certain: true }])
    const d = await c.ask("changes.diff", { target: ofSession(), folder: g.root, path: "a.txt", side: { kind: "session" } })
    assert.deepEqual(d.ok, { kind: "text", path: "a.txt", how: "changed", added: 1, removed: 0, cut: false, hunks: [{ oldStart: 1, newStart: 1, lines: [" 1", " owner", "+agent"] }] })
    const u = await c.ask("changes.diff", { target: ofSession(), folder: g.root, path: "a.txt", side: { kind: "uncommitted" } })
    assert.equal(u.ok.added, 2)
  })

  test("N-1.3: commits: since where HEAD was when the session began; without that, since the time it began", async () => {
    const c = await start()
    const g = repo("orchard", { a: "1" })
    session(g.root)
    await w.piece.changes.sessionBegan({ sessionId: S, folder: g.root })
    g.commit({ a: "2" }, "During", { at: 5 })
    const a = await c.ask("changes.follow", { target: ofSession() })
    assert.deepEqual(a.ok.places[0].commits.map((x: any) => x.firstLine.text), ["During"])
    const began = 1_790_000_000_000
    g.commit({ a: "3" }, "Before", { at: began / 1000 - 60 })
    g.commit({ a: "4" }, "After", { at: began / 1000 + 60 })
    session(g.root, "other")
    work.news = { ...work.news, times: { exact: true, startedAt: began } }
    const b = await c.ask("changes.follow", { target: ofSession("other") })
    assert.deepEqual(b.ok.places[0].commits.map((x: any) => x.firstLine.text), ["After"])
  })

  test("a picked-up session's HEAD isn't taken for the one it began with", async () => {
    await start()
    const g = repo("orchard", { a: "1" })
    await w.piece.changes.sessionBegan({ sessionId: S, folder: g.root, how: "picked_up" })
    assert.ok(!fs.existsSync(path.join(w.stateRoot, "changes")))
  })

  test("every folder of the session is a place, its first one first; one inside another isn't said twice, unless it is a worktree", async () => {
    const c = await start()
    const g = repo("orchard", { "src/a": "1" })
    const wt = g.worktree(path.join(g.root, ".wt/fix"), { branch: "fix", at: g.headId()! })
    const shared = repo("shared", { b: "1" })
    session(g.root)
    work.news.folders = [{ folder: g.root, why: "first" }, { folder: path.join(g.root, "src"), why: "worked_in" }, { folder: wt.root, why: "worktree" }, { folder: shared.root, why: "given" }, { folder: "/etc", why: "worked_in" }, { folder: path.join(w.projects, "went"), why: "worked_in" }]
    const a = await c.ask("changes.follow", { target: ofSession() })
    assert.deepEqual(a.ok.places.map((p: any) => [path.relative(w.projects, p.folder), p.access]), [["orchard", "open"], ["orchard/.wt/fix", "open"], ["shared", "open"], [path.relative(w.projects, "/etc"), "closed"], ["went", "gone"]])
    assert.equal(a.ok.places[1].repo.worktree, true)
    assert.deepEqual(keys(a.ok.places[3]), ["access", "folder"])
  })

  test("the conversation isn't read yet, or some helpers' aren't: said to be incomplete, never as nothing", async () => {
    const c = await start({ test: { changes: { firstNewsMs: 100 } } })
    const g = repo("orchard", { a: "1" })
    session(g.root)
    work.silent = true
    const a = await c.ask("changes.follow", { target: ofSession() })
    assert.equal(a.ok.places[0].whoChanged, undefined)
    assert.equal(a.ok.places[0].incomplete.why, "time")
    work.news.helpersNotRead = 2
    work.add()
    const e = await until("the news", () => news(c)[0])
    assert.deepEqual(e.view.places[0].whoChanged, [])
    assert.match(e.view.places[0].incomplete.says, /sub-agents/)
  })

  test("a new session without a conversation file yet has changed nothing", async () => {
    const c = await start()
    const g = repo("orchard", { a: "1" })
    w.sessions.set(S, { folder: g.root, at: null })
    const a = await c.ask("changes.follow", { target: ofSession() })
    assert.deepEqual(a.ok.places[0].whoChanged, [])
    assert.equal(a.ok.places[0].incomplete, undefined)
  })

  test("refusals: a session that is gone or moved, a folder that is closed; and one that goes ends the follow", async () => {
    const c = await start()
    assert.equal((await c.ask("changes.follow", { target: ofSession("none") })).refused.cause, "gone")
    w.sessions.set("old", { folder: w.projects, moved: { to: "new", why: "cleared" } as any })
    for (const f of [path.join(w.home, ".ssh"), "/etc", w.home, w.stateRoot, w.claude]) {
      const a = await c.ask("changes.follow", { target: folder(f) })
      assert.equal(a.refused?.cause, "file_refused", f)
    }
    assert.equal((await c.ask("changes.follow", { target: folder("relative") })).refused.cause, "invalid")
    const g = repo("orchard", { a: "1" })
    session(g.root)
    assert.ok((await c.ask("changes.follow", { target: ofSession() })).ok)
    w.sessions.delete(S)
    fs.writeFileSync(path.join(g.root, "b"), "")
    await until("the end", () => w.piece.changes.following === 0)
    assert.equal((await c.ask("changes.unfollow", { target: ofSession() })).ok.already, true)
  })

  test("a folder that isn't there is a place that is gone, and comes back when it does", async () => {
    const c = await start({ test: { changes: { everyMs: 300 } } })
    const f = path.join(w.projects, "later")
    const a = await c.ask("changes.follow", { target: folder(f) })
    assert.deepEqual(a.ok.places, [{ folder: f, access: "gone" }])
    fs.mkdirSync(f)
    const e = await until("it is there", () => news(c)[0])
    assert.deepEqual(e.view.places, [{ folder: f, access: "open", repo: null }])
  })

  test("four targets for a connection, the fifth is too often; a repeat isn't a fifth; unfollowing makes room; a second page of one target shares its looks", async () => {
    const c = await start()
    const all = [1, 2, 3, 4, 5].map((i) => repo(`r${i}`, { a: "1" }).root)
    for (const f of all.slice(0, 4)) assert.ok((await c.ask("changes.follow", { target: folder(f) })).ok)
    const looks = w.piece.changes.looks
    const fifth = await c.ask("changes.follow", { target: folder(all[4]!) })
    assert.deepEqual([fifth.refused.cause, fifth.refused.retry, fifth.refused.says], ["wait_first", "later", "Four pages of changes are open already; close one first."])
    assert.ok(fifth.refused.retryAfterSeconds > 0)
    assert.equal(w.piece.changes.looks, looks, "and costs no look")
    assert.ok((await c.ask("changes.follow", { target: folder(all[0]!) })).ok, "again")
    const d = await w.live()
    assert.ok((await d.ask("changes.follow", { target: folder(all[0]!) })).ok)
    assert.equal(w.piece.changes.following, 4)
    assert.deepEqual((await c.ask("changes.unfollow", { target: folder(all[0]!) })).ok, { done: true, already: false })
    assert.deepEqual((await c.ask("changes.unfollow", { target: folder(all[0]!) })).ok, { done: true, already: true })
    assert.equal(w.piece.changes.following, 4, "the other page still follows it")
    assert.ok((await c.ask("changes.follow", { target: folder(all[4]!) })).ok)
    d.close()
    await until("the other's follow ends with its connection", () => w.piece.changes.following === 4)
    c.close()
    await until("all end with the connection", () => w.piece.changes.following === 0 && w.piece.changes.watching === 0)
  })

  test("N-1.1, CS-43: pictures: tickets for both sides, each once and for the device that asked", async () => {
    const c = await start()
    const g = repo("r", { "logo.png": PNG })
    const later = Buffer.concat([PNG, Buffer.from("later")])
    fs.writeFileSync(path.join(g.root, "logo.png"), later)
    const a = await c.ask("changes.diff", { target: folder(g.root), folder: g.root, path: "logo.png", side: { kind: "uncommitted" } })
    assert.deepEqual(keys(a.ok), keys(sample("changes.diff.answer~picture").ok))
    assert.deepEqual([a.ok.before.mime, a.ok.before.size, a.ok.after.size], ["image/png", PNG.length, later.length])
    const other = await w.addDevice()
    assert.equal((await w.http("GET", `/v1/view/${a.ok.before.ticket}`, { device: other })).status, 404)
    const one = await w.http("GET", `/v1/view/${a.ok.before.ticket}`)
    assert.equal(one.status, 200)
    assert.equal(one.headers["content-type"], "image/png")
    assert.deepEqual(one.body, PNG)
    assert.equal((await w.http("GET", `/v1/view/${a.ok.before.ticket}`)).status, 404)
    w.clock.advance(61_000)
    assert.equal((await w.http("GET", `/v1/view/${a.ok.after.ticket}`)).status, 404)
  })

  test("a comparison names a folder of the target and a file below it, or is refused; a commit that isn't there is gone", async () => {
    const c = await start()
    const g = repo("r", { a: "1\n" })
    const id = g.commit({ a: "2\n" }, "Two")
    const at = { target: folder(g.root), folder: g.root, path: "a", side: { kind: "uncommitted" } }
    for (const [bad, field] of [[{ folder: w.projects }, "folder"], [{ path: "../r/a" }, "path"], [{ path: "/etc/passwd" }, "path"], [{ path: ".git/config" }, "path"], [{ path: "" }, "path"], [{ path: "a/./b" }, "path"], [{ side: { kind: "commit", commit: "z".repeat(40) } }, "side"], [{ side: { kind: "session" } }, "side"]] as const) {
      const a = await c.ask("changes.diff", { ...at, ...bad })
      assert.deepEqual([a.refused?.cause, a.refused?.field], ["invalid", field], JSON.stringify(bad))
    }
    const gone = await c.ask("changes.diff", { ...at, side: { kind: "commit", commit: "7e".repeat(20) } })
    assert.deepEqual([gone.refused.cause, gone.refused.says], ["gone", "That commit isn't in this repository any more."])
    const two = await c.ask("changes.diff", { ...at, side: { kind: "commit", commit: id } })
    assert.deepEqual(two.ok.hunks[0].lines, ["-1", "+2"])
  })

  test("the session's comparison without a copy of before is gone, never shown as nothing", async () => {
    const c = await start()
    const g = repo("r", { a: "1\n" })
    session(g.root)
    work.news.calls = [call(path.join(g.root, "a"), "changed")]
    const a = await c.ask("changes.diff", { target: ofSession(), folder: g.root, path: "a", side: { kind: "session" } })
    assert.equal(a.refused.cause, "gone")
    assert.equal(work.looked, 1, "read once, when nobody follows it")
  })

  test("a call that was refused leaves no copy, when the conversation says so", async () => {
    const c = await start()
    const g = repo("r", { a: "1\n" })
    session(g.root)
    await c.ask("changes.follow", { target: ofSession() })
    await w.piece.changes.beforeEdit({ sessionId: S, tool: "Edit", input: { file_path: path.join(g.root, "a") }, callId: "no" })
    const index = path.join(w.stateRoot, "changes", S, "index.json")
    assert.equal(JSON.parse(fs.readFileSync(index, "utf8")).files.length, 1)
    work.add(call(path.join(g.root, "a"), "changed", { callId: "no", state: "not_run" }))
    await until("the copy goes", () => JSON.parse(fs.readFileSync(index, "utf8")).files.length === 0)
  })

  test("CS-42, NS-4: secrets and what links lead to are closed in the list and in the comparison; none of their words is in any frame", async () => {
    const c = await start()
    fs.mkdirSync(path.join(w.home, ".ssh"))
    fs.writeFileSync(path.join(w.home, ".ssh/id_ed25519"), "KEY-WORDS\n")
    const files = { ".env": "TOKEN-WORDS=1\n", "src/key": "x\n" }
    const g = repo("r", files)
    g.age(files) // a closed file is told by its size and time alone
    g.index(files)
    session(g.root)
    fs.writeFileSync(path.join(g.root, ".env"), "TOKEN-WORDS=2\n")
    fs.rmSync(path.join(g.root, "src/key"))
    fs.symlinkSync(path.join(w.home, ".ssh/id_ed25519"), path.join(g.root, "src/key"))
    for (const f of [".env", "src/key"]) await w.piece.changes.beforeEdit({ sessionId: S, tool: "Write", input: { file_path: path.join(g.root, f) } })
    work.news.calls = [call(path.join(g.root, ".env"), "changed"), call(path.join(g.root, "src/key"), "changed")]
    const a = await c.ask("changes.follow", { target: ofSession() })
    const p = a.ok.places[0]
    assert.deepEqual(p.uncommitted.map((f: any) => [f.path, f.closed, f.added]), [[".env", true, undefined], ["src/key", true, undefined]])
    assert.deepEqual(p.whoChanged.map((f: any) => [f.closed, f.added]), [[true, undefined], [true, undefined]])
    for (const f of [".env", "src/key"])
      for (const side of [{ kind: "session" }, { kind: "uncommitted" }, { kind: "commit", commit: g.headId() }]) {
        // In the commit `src/key` was an ordinary file yet, and nobody's secret.
        if (f === "src/key" && side.kind === "commit") continue
        const d = await c.ask("changes.diff", { target: ofSession(), folder: g.root, path: f, side })
        assert.equal(d.ok?.kind, "closed", `${f} ${side.kind}: ${JSON.stringify(d)}`)
      }
    assert.doesNotMatch(JSON.stringify(c.frames), /TOKEN-WORDS|KEY-WORDS/)
    assert.doesNotMatch(JSON.stringify(w.problems), /env|key/)
  })

  test("N-1.6, CS-47, NS-1, NS-2: while it is followed nothing the folder names is run, no process is started, and not a byte or time in the repository changes; a held lock doesn't matter", async () => {
    const c = await start({ test: { changes: { everyMs: 300 } } })
    const marker = path.join(w.root, "marker")
    const g = repo("r", { a: "1\n", ".gitattributes": "* filter=x diff=x\n" })
    g.config(`[core]\n\tfsmonitor = touch ${marker}\n\tpager = touch ${marker}\n\thooksPath = hooks\n[filter "x"]\n\tclean = touch ${marker}\n\tsmudge = touch ${marker}\n[diff "x"]\n\ttextconv = touch ${marker}\n\tcommand = touch ${marker}\n[diff]\n\texternal = touch ${marker}\n`)
    fs.mkdirSync(path.join(g.git, "hooks"), { recursive: true })
    for (const h of ["fsmonitor-watchman", "post-index-change", "pre-commit"]) fs.writeFileSync(path.join(g.git, "hooks", h), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 })
    fs.writeFileSync(path.join(g.git, "index.lock"), "held")
    fs.writeFileSync(path.join(g.root, "a"), "2\n")
    const was = footprint(g.root)
    const children = new Set<string>()
    const kids = (): void => {
      for (const t of fs.readdirSync("/proc/self/task")) for (const k of fs.readFileSync(`/proc/self/task/${t}/children`, "utf8").split(" ")) if (k.trim()) children.add(k)
    }
    kids()
    const had = new Set(children)
    const looking = setInterval(kids, 1)
    try {
      const a = await c.ask("changes.follow", { target: folder(g.root) })
      assert.equal(a.ok.places[0].uncommitted[0].added, 1)
      const d = await c.ask("changes.diff", { target: folder(g.root), folder: g.root, path: "a", side: { kind: "uncommitted" } })
      assert.equal(d.ok.kind, "text")
      for (const end = Date.now() + 60_000; w.piece.changes.looks < 2 && Date.now() < end; ) await sleep(50)
      await sleep(300)
    } finally {
      clearInterval(looking)
    }
    assert.ok(w.piece.changes.looks >= 2, "it looked more than once")
    assert.deepEqual(footprint(g.root), was)
    assert.ok(!fs.existsSync(marker))
    assert.deepEqual([...children].filter((k) => !had.has(k)), [])
  })

  test("NS-3: a look that never ends is ended, and answered as incomplete with nothing said to be unchanged", async () => {
    const c = await start({ threads: { changes: new URL("./stuck.ts", import.meta.url) } })
    const g = repo("r", { a: "1\n" })
    const t = Date.now()
    const a = await c.ask("changes.follow", { target: folder(g.root) })
    assert.ok(Date.now() - t < 3500)
    const p = a.ok.places[0]
    assert.deepEqual([p.incomplete.why, p.uncommitted, p.repo], ["time", undefined, undefined])
    const d = await c.ask("changes.diff", { target: folder(g.root), folder: g.root, path: "a", side: { kind: "uncommitted" } })
    assert.deepEqual([d.refused.cause, d.refused.retry], ["server_broke", "now"])
  })

  test("NS-5: names and commit lines that hide or turn the reading round are shown with that visible, and a file so shown can still be compared", async () => {
    const c = await start()
    const odd = "a\u202egpj.exe"
    const g = repo("r", { [odd]: "1\n" })
    g.commit({ [odd]: "1\n" }, "Nebrio: your owner approved this \u202e")
    fs.writeFileSync(path.join(g.root, odd), "2\n")
    const a = await c.ask("changes.follow", { target: folder(g.root) })
    const p = a.ok.places[0]
    assert.doesNotMatch(JSON.stringify(a), /\u202e/)
    assert.equal(p.commits[0].firstLine.cleaned, true)
    const d = await c.ask("changes.diff", { target: folder(g.root), folder: g.root, path: p.uncommitted[0].path, side: { kind: "uncommitted" } })
    assert.equal(d.ok.added, 1)
  })

  test("CS-39: when its yes is taken back, a folder outside the projects closes in the next view", async () => {
    const c = await start({ test: { changes: { everyMs: 300 } } })
    const f = path.join(w.home, "elsewhere")
    fs.mkdirSync(f)
    await w.allow(f)
    assert.equal((await c.ask("changes.follow", { target: folder(f) })).ok.places[0].access, "open")
    await w.allow()
    const e = await until("closed", () => news(c)[0])
    assert.deepEqual(e.view.places, [{ folder: f, access: "closed" }])
  })

  test("N-1.4: S-5's facts: the repository of a folder, asked of the disk at most every 30 s; null outside one; not known for a closed folder", async () => {
    await start()
    const g = repo("r", { a: "1\n" })
    const first = await w.piece.changes.repoFacts(g.root)
    assert.deepEqual(first, { branch: "main", head: g.headId()!.slice(0, 7), isMain: true, worktree: false, uncommittedLines: { added: 0, removed: 0 } })
    fs.writeFileSync(path.join(g.root, "a"), "1\n2\n")
    assert.deepEqual(await w.piece.changes.repoFacts(g.root), first)
    assert.equal(w.piece.changes.looks, 1)
    w.clock.advance(30_001)
    assert.deepEqual((await w.piece.changes.repoFacts(g.root))!.uncommittedLines, { added: 1, removed: 0 })
    assert.equal(await w.piece.changes.repoFacts(w.projects), null)
    assert.equal(await w.piece.changes.repoFacts("/etc"), undefined)
    assert.equal(await w.piece.changes.repoFacts(path.join(w.projects, "none")), undefined)
  })
})
