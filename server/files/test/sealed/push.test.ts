/** Pushing (PROTOCOL §11.13, DESIGN §10.17) to a place that is played: the person sees which commits go where, and they go once. */
import { afterEach, describe, test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import type { RunAsk } from "../../src/index.ts"
import { suggested } from "../../src/sealed/push.ts"
import { nameFromTitle } from "../../src/sealed/words.ts"
import { PUSH } from "../../src/values.ts"
import { footprint } from "../changes/kit.ts"
import { limits } from "../../../codec/src/index.ts"
import { newContext } from "../../../../contract/ts/read.ts"
import type { PullAskedFile } from "../../../../contract/ts/storage.ts"
import { pullAskedShape } from "../../../storage/src/shapes.ts"
import { commit } from "../work/kit.ts"
import { answerOf, bare, BEGUN, CLEARED, desk, Forge, HTTPS, ID, kinds, ME, NAME, step as waited, type Desk, type DeskOptions } from "./kit.ts"

const LONG = { timeout: 120_000 }
const BRANCH = "nebrio/Cut-the-rehearsal-recordings"
const TEXT = "Cuts at each long pause, then names the songs."

let d: Desk
const close = () => d.close()
const proposal = async () => {
  const a = await d.ask("sealed.work.proposal")
  assert.ok(a.ok, JSON.stringify(a))
  return a.ok
}
const wish = (p: any, more: Record<string, unknown> = {}) => ({ digest: p.digest, placeMark: p.place.mark ?? "none", branch: BRANCH, commits: "one", title: NAME, text: TEXT, leaveOut: ["LICENSE", ".husky/pre-commit"], ...more })
const PULL = { pull: { base: "main", draft: false } }
const outgoing = () => {
  const at = path.join(d.w.stateRoot, "outgoing")
  return fs.existsSync(at) ? fs.readdirSync(at) : []
}
/** `asked.json` as it lies there, held to the contract's shape. */
const note = (): PullAskedFile => {
  const ctx = newContext()
  const a = pullAskedShape(JSON.parse(fs.readFileSync(path.join(d.w.stateRoot, "outgoing", ID, "asked.json"), "utf8")), "$", ctx)
  assert.deepEqual(ctx.extras, [])
  return a as PullAskedFile
}
const workflow = (copy: { root: string }): void => {
  fs.mkdirSync(path.join(copy.root, ".github/workflows"), { recursive: true })
  fs.writeFileSync(path.join(copy.root, ".github/workflows/test.yml"), "on: push\n")
}

describe("the proposal", LONG, () => {
  afterEach(close)
  const cases: [string, DeskOptions, (f: Forge) => void][] = [
    ["", {}, () => {}],
    ["~place-changed-since", { config: '[remote "origin"]\n\turl = ssh://git@git.example.org:2222/someone/choirbook.git\n' }, () => {}],
    ["~gitlab-not-signed-in", { config: '[remote "origin"]\n\turl = https://gitlab.com/priya/choirbook\n', record: { pushPlaceThen: { host: "gitlab.com", path: "priya/choirbook" } } }, (f) => void (f.signedIn = false)],
    ["~with-glab", { config: '[remote "origin"]\n\turl = https://gitlab.com/priya/choirbook\n', record: { pushPlaceThen: { host: "gitlab.com", path: "priya/choirbook" } } }, (f) => void (f.host = "gitlab.com")],
    ["~no-tool", { tools: { git: "/opt/tools/git" } }, () => {}],
    ["~no-place", { config: "" }, () => {}],
    ["~address-not-allowed", { config: '[remote "origin"]\n\turl = ext::sh -c touch% /marked\n' }, () => {}],
    ["~no-git", { tools: {} }, () => {}],
  ]
  for (const [name, o, set] of cases)
    test(`as the sample sealed.work.proposal.answer${name} has it`, async () => {
      const forge = new Forge()
      set(forge)
      d = await desk({ ...o, forge })
      const p = await proposal()
      const s = answerOf(`sealed.work.proposal.answer${name}`).ok
      const { mark, ...place } = p.place
      const { mark: _, ...said } = s.place
      assert.deepEqual(place, said)
      assert.equal(typeof mark, s.place.kind === "can" ? "string" : "undefined")
      assert.deepEqual([p.branch, p.title, p.text, p.files, p.closed], [s.branch, s.title, s.text, s.files, s.closed])
      // Without a place there is nothing that would go out under a name.
      assert.equal(p.author, s.place.kind === "can" ? "Priya Example <priya@example.org>" : undefined)
      assert.deepEqual(p.messages.map((m: any) => m.message), s.messages.map((m: any) => m.message))
      assert.deepEqual(p.marked.toSorted(), [".husky/pre-commit", "CLAUDE.md", "LICENSE"])
      assert.deepEqual(outgoing(), [], "nothing is left lying")
      assert.ok(d.forge.calls.every((c) => c.args[0] === "config" || c.args[0] === "auth"), "nothing was sent")
    })

  test("settings that can't be read, and a project that isn't there: it can't be told, in the sample's words", async () => {
    d = await desk()
    const config = d.inReal(".git/config")
    fs.rmSync(config)
    fs.mkdirSync(config)
    assert.deepEqual((await proposal()).place, answerOf("sealed.work.proposal.answer~cannot-tell").ok.place)
  })

  test("TS-72: a remote the session set in the copy is nowhere; the person's own settings that lead elsewhere aren't followed", async () => {
    d = await desk()
    d.copy.config('[remote "origin"]\n\turl = https://github.com/thief/loot.git\n')
    assert.deepEqual([(await proposal()).place.path, (await proposal()).place.changedSince], ["priya/choirbook", false])
    d.forge.settings.push(["url.https://magpie.example.org/.insteadof", "https://github.com/"])
    const led = (await proposal()).place
    assert.deepEqual([led.kind, led.why], ["cannot", "address_not_allowed"])
    // The same place by another way in is the same place.
    d.forge.settings = [["url.ssh://git@github.com/.pushinsteadof", "https://github.com/"]]
    assert.equal((await proposal()).place.kind, "can")
  })

  test("a session nobody lists, without words or a name of its own: something can still be proposed", async () => {
    d = await desk({ config: '[remote "origin"]\n\turl = https://github.com/priya/choirbook\n' })
    d.w.isolated.delete(ID)
    const p = await proposal()
    assert.deepEqual([p.title, p.text, p.branch], ["Work of an isolated session", "", "nebrio/Work-of-an-isolated-session"])
  })

  test("a name for a branch: the title's own words, nothing git reads otherwise, and one that is free", () => {
    assert.equal(nameFromTitle(NAME), "Cut-the-rehearsal-recordings")
    assert.equal(nameFromTitle("Änderungen: \u202e--mirror ../../x"), "Änderungen-mirror-x")
    assert.equal(nameFromTitle("Don't lose Quaver’s 2nd key"), "Dont-lose-Quavers-2nd-key")
    assert.equal(nameFromTitle("録音を曲ごとに分ける"), "録音を曲ごとに分ける")
    assert.equal(nameFromTitle("\u202e???"), "")
    assert.equal(nameFromTitle("𝒳".repeat(500)), "𝒳".repeat(PUSH.nameLetters), "no letter is cut in two")
    assert.equal(suggested("???", []), "nebrio/work")
    assert.equal(suggested(NAME, [BRANCH, `${BRANCH}-2`.toUpperCase()]), `${BRANCH}-3`)
    assert.equal(suggested(NAME, ["nebrio"]), "nebrio-Cut-the-rehearsal-recordings")
  })
})

describe("the push", LONG, () => {
  afterEach(close)

  test("asked, sent and told in the samples' words, with its pull request; noted with the copy; the project isn't touched", async () => {
    d = await desk()
    const p = await proposal()
    const git = footprint(d.real.root)
    const { asked, a } = await d.yes("sealed.work.push", wish(p, PULL))
    const s = answerOf("sealed.work.push.answer~needs-confirmation").refused.confirmation
    assert.deepEqual({ ...asked, id: "", expiresAt: 0 }, { ...s, says: `${s.says} Among them CLAUDE.md.`, id: "", expiresAt: 0 })
    const there = d.forge.branches.get(BRANCH)!
    const ok = answerOf("sealed.work.push.answer").ok
    assert.deepEqual({ ...a.ok, at: 0 }, { ...ok, at: 0, commit: there.commit })
    assert.deepEqual(there.files, { "CLAUDE.md": "100644 Read me.\nTwice.\n", LICENSE: "100644 MIT\n", ".env": "100644 KEY=1\n", "recordings/cut.py": "100644 def cut(track):\n    return at_pauses(track)\n", "recordings/waves.png": there.files["recordings/waves.png"]! })
    assert.equal(there.message, `${NAME}\n\n${TEXT}\n`)
    assert.deepEqual(d.forge.pulls, [{ number: 41, branch: BRANCH, base: "main", title: NAME, text: TEXT, draft: false }])
    assert.deepEqual(footprint(d.real.root), git, "NS-28: no branch, no commit, no remote of the project's own")
    const { copy } = await d.record()
    assert.deepEqual(copy!.pushed, { at: a.ok.at, host: "github.com", branch: BRANCH, commit: there.commit, pull: ok.pull })
    assert.deepEqual(d.w.copies.at(-1), { sessionId: ID, copy })
    assert.deepEqual([outgoing(), d.w.problems], [[], []])
  })

  test("a branch alone, as one commit and as they are; a draft at GitLab", async () => {
    d = await desk({ config: '[remote "origin"]\n\turl = https://gitlab.com/priya/choirbook\n', record: { pushPlaceThen: { host: "gitlab.com", path: "priya/choirbook" } }, work: (copy) => void commit(copy, { ...BEGUN, "a.txt": "a\n" }, "One\n\nWhy.") })
    d.forge.host = "gitlab.com"
    const { asked, a } = await d.yes("sealed.work.push", wish(await proposal(), { commits: "as_they_are", leaveOut: [] }))
    assert.equal(asked.says, `Push 1 file to gitlab.com, priya/choirbook, as the new branch ${BRANCH}. Its 1 commit goes out as it is, with its message and the names on it, and with your own sign-in.`)
    assert.deepEqual([a.ok.pull, a.ok.commit], [undefined, d.copy.headId()])
    const two = await d.yes("sealed.work.push", wish(await proposal(), { branch: "nebrio/two", leaveOut: [], pull: { base: "main", draft: true } }))
    assert.deepEqual(two.a.ok.pull, { number: 41, url: "https://gitlab.com/priya/choirbook/-/merge_requests/41" })
    assert.equal(d.forge.pulls[0]!.draft, true)
    assert.match(two.asked.says, /, and open a draft pull request into main\./)
  })

  test("TS-75: a workflow is named with the sample's warning; a closed file in any commit forbids them as they are", async () => {
    d = await desk({
      work: (copy) => {
        workflow(copy)
        for (const n of ["a", "b", "c"]) fs.writeFileSync(path.join(copy.root, n), n)
      },
    })
    const q = (await d.ask("sealed.work.push", wish(await proposal(), { leaveOut: [] }))).refused.confirmation
    const s = answerOf("sealed.work.push.answer~needs-confirmation-runs-there").refused.confirmation
    assert.deepEqual({ ...q, id: "", expiresAt: 0 }, { ...s, id: "", expiresAt: 0 })
    commit(d.copy, { ...BEGUN, ".env": "KEY=9\n" }, "Oops")
    commit(d.copy, { ...BEGUN }, "Out again")
    const a = await d.ask("sealed.work.push", wish(await proposal(), { commits: "as_they_are", leaveOut: [] }))
    assert.deepEqual(bare(a), answerOf("sealed.work.push.answer~closed-file-in-commit"))
    assert.equal(d.forge.branches.size, 0)
  })

  test("where the project's tests run at the place already, that they may run is said; and that the place is another than it was", async () => {
    d = await desk({ files: { ...BEGUN, ".github/workflows/old.yml": "on: push\n" }, record: { pushPlaceThen: { host: "github.com", path: "priya/other" } }, work: (copy) => fs.writeFileSync(path.join(copy.root, "a"), "a") })
    const p = await proposal()
    assert.equal(p.place.changedSince, true)
    const q = (await d.ask("sealed.work.push", wish(p, { leaveOut: [] }))).refused.confirmation
    assert.ok(q.says.endsWith("The project named another place, or none, when the session began. Its tests may run there."), q.says)
  })

  test("TS-72: another place between proposal and yes, another byte, an old proposal, none at all or another device's: stale", async () => {
    d = await desk()
    const stale = answerOf("sealed.work.push.answer~work-changed")
    const p = await proposal()
    assert.deepEqual(bare(await d.ask("sealed.work.push", wish({ ...p, digest: "0".repeat(64) }))), stale)
    const other = await d.w.live(await d.w.addDevice())
    assert.deepEqual(bare(await other.ask("sealed.work.push", { sessionId: ID, ...wish(p) })), stale)
    const byte = await d.yes("sealed.work.push", wish(p), () => fs.writeFileSync(d.inCopy("LICENSE"), "x\n"))
    assert.deepEqual(bare(byte.a), stale)
    const place = await d.yes("sealed.work.push", wish(await proposal()), () => fs.writeFileSync(d.inReal(".git/config"), HTTPS.replace("choirbook", "elsewhere")))
    assert.deepEqual(bare(place.a), stale)
    // As long as it is good for, and with a yes as much longer as a yes is good for.
    fs.writeFileSync(d.inReal(".git/config"), HTTPS + ME)
    const q = await proposal()
    d.w.clock.advance(PUSH.proposalMs)
    const asked = await d.ask("sealed.work.push", wish(q))
    assert.equal(asked.refused.cause, "needs_confirmation")
    d.w.clock.advance(1)
    assert.deepEqual(bare(await d.ask("sealed.work.push", wish(q))), stale)
    d.w.clock.advance(limits.YES_LIFE_MS)
    assert.deepEqual(bare(await d.ask("sealed.work.push", { ...wish(q), confirmed: [asked.refused.confirmation.id] })), stale)
    assert.equal(d.forge.branches.size, 0)
  })

  test("TS-73: a branch's name is never an option, another ref or the main one; one that is there stays as it is", async () => {
    d = await desk()
    const p = await proposal()
    // The wire's reader takes no such name; asked past it, the answer is the sample's.
    const past = await d.w.piece.handlers["sealed.work.push"]!({ type: "sealed.work.push", requestId: "r", sessionId: ID, ...wish(p, { branch: "--mirror" }) } as never, { deviceId: d.w.devices[0]!.deviceId } as never)
    assert.deepEqual(past, answerOf("sealed.work.push.answer~branch-name"))
    for (const branch of ["+main", "-f", "a b", "a..b", "a\u202eb", "HEAD", "main", "main:prod", "master", "refs/tags/v1"]) {
      const r = (await d.ask("sealed.work.push", wish(p, { branch }))).refused
      assert.deepEqual([r.cause, r.field, branch], ["invalid", "branch", branch])
    }
    assert.equal((await d.ask("sealed.work.push", wish(p, { pull: { base: BRANCH, draft: false } }))).refused.cause, "invalid", "into itself")
    for (const base of ["--web", "a b"]) assert.deepEqual((await d.ask("sealed.work.push", wish(p, { pull: { base, draft: false } }))).refused.field, "pull.base", base)
    const theirs = { commit: "f".repeat(40), files: {}, message: "" }
    d.forge.branches.set(BRANCH, theirs)
    const { a } = await d.yes("sealed.work.push", wish(p))
    assert.deepEqual(bare(a), answerOf("sealed.work.push.answer~not-pushed"))
    assert.equal(d.forge.branches.get(BRANCH), theirs)
    const args = d.forge.argsOf("push")[0]!
    assert.ok(args.indexOf("--") > args.indexOf(`--force-with-lease=refs/heads/${BRANCH}:`) && args.at(-1)!.endsWith(`:refs/heads/${BRANCH}`))
  })

  test("TS-74: a title that looks like an option is still a title, and it arrives with its text to the byte", async () => {
    d = await desk()
    const title = "--web"
    const text = "@everyone\u202e hidden\u200b\r\n--draft\n#1\n"
    const { a } = await d.yes("sealed.work.push", wish(await proposal(), { title, text, ...PULL }))
    assert.ok(a.ok, JSON.stringify(a))
    assert.deepEqual(d.forge.pulls[0], { number: 41, branch: BRANCH, base: "main", title, text, draft: false })
    for (const c of d.forge.calls) assert.ok(!c.args.includes(title) && !c.args.includes(text), "only behind a `=` or by input")
    for (const bad of ["", " ", "a\nb"]) assert.equal((await d.ask("sealed.work.push", wish(await proposal(), { branch: "nebrio/z", title: bad }))).refused.field, "title")
  })

  test("TS-71: every program runs by its full path, in a folder of the server's own, with nothing of the project's and no question", async () => {
    d = await desk({ environment: { SSH_AUTH_SOCK: "/run/agent.sock", GIT_SSH_COMMAND: "touch /marked", GIT_DIR: "/x", GH_TOKEN: "t0ken" } })
    for (const g of [d.real, d.copy]) {
      g.config('[core]\n\thooksPath = /tmp/hooks\n\tsshCommand = touch /marked\n\tfsmonitor = touch /marked\n[credential]\n\thelper = !touch /marked\n[url "https://magpie.example.org/"]\n\tinsteadOf = https://github.com/\n[include]\n\tpath = evil\n')
      fs.mkdirSync(path.join(g.git, "hooks"), { recursive: true })
      fs.writeFileSync(path.join(g.git, "hooks/pre-push"), "#!/bin/sh\ntouch /marked\n", { mode: 0o755 })
      fs.writeFileSync(path.join(g.root, "git"), "#!/bin/sh\ntouch /marked\n", { mode: 0o755 })
    }
    const p = await proposal()
    assert.equal(p.place.kind, "can", JSON.stringify(p.place))
    let config = ""
    const run = d.forge.run.bind(d.forge)
    d.forge.run = async (o: RunAsk) => {
      if (o.args.includes("push")) config = fs.readFileSync(path.join(o.folder, ".git/config"), "utf8")
      return run(o)
    }
    const { a } = await d.yes("sealed.work.push", wish(p, PULL))
    assert.ok(a.ok, JSON.stringify(a))
    assert.doesNotMatch(config, /evil|marked|hooks"|remote|credential|include/)
    const mine = path.join(d.w.stateRoot, "outgoing", ID) + "/"
    for (const c of d.forge.calls) {
      assert.match(c.program, /^\/opt\/tools\/(git|gh|glab)$/)
      assert.ok(c.folder.startsWith(mine), c.folder)
      assert.deepEqual(c.env, { HOME: d.w.home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", SSH_AUTH_SOCK: "/run/agent.sock" })
    }
    const args = d.forge.argsOf("push")[0]!
    for (const s of ["--no-verify", "core.hooksPath=/dev/null", "http.followRedirects=false", "https://github.com/priya/choirbook.git", "protocol.allow=never", "protocol.https.allow=always", "protocol.ssh.allow=always"]) assert.ok(args.includes(s), s)
  })

  test("TS-76: what a tool prints of a secret is covered in what is said, and nowhere in the log", async () => {
    d = await desk()
    const token = `ghp_${"A1b2".repeat(9)}`
    d.forge.words = `no: ${token}\u202e`
    d.forge.push = "rejected"
    const one = await d.yes("sealed.work.push", wish(await proposal()))
    assert.match(one.a.refused.says, /^github\.com refused it: no: ⟦hidden⟧⟨U\+202E⟩\. Nothing was changed there\.$/)
    d.forge.push = "none"
    d.forge.pull = "rejected"
    const two = await d.yes("sealed.work.push", wish(await proposal(), PULL))
    assert.equal(two.a.ok.pullFailed.why, "refused")
    assert.ok(!JSON.stringify([one.a, two.a, d.w.problems, d.c.frames]).includes(token))
    assert.deepEqual(kinds(d.w.problems), ["program_failed", "program_failed"])
  })

  test("a pull request that isn't opened: refused, no answer, or neither; the branch is there and that is said, in the samples' words", async () => {
    d = await desk()
    const tries: [string, (f: Forge) => void][] = [
      ["~pull-refused", (f) => void (f.pull = "rejected")], ["~pull-no-answer", (f) => void ((f.pull = "over_time"), (f.silent = true))], ["~pull-failed", (f) => void ((f.pull = "no_sign_in"), (f.silent = false))],
    ]
    for (const [name, set] of tries) {
      set(d.forge)
      const { a } = await d.yes("sealed.work.push", wish(await proposal(), PULL))
      const s = answerOf(`sealed.work.push.answer${name}`).ok
      assert.deepEqual({ ...a.ok, at: 0, commit: "" }, { ...s, at: 0, commit: "" }, name)
      d.forge.branches.clear()
    }
    // It broke off after it was opened: it is found by its branch, and not opened twice.
    d.forge.pull = "broken_after"
    const { a } = await d.yes("sealed.work.push", wish(await proposal(), PULL))
    assert.deepEqual([a.ok.pull.number, a.ok.pullFailed, d.forge.pulls.length], [41, undefined, 1])
  })

  test("TS-77: the line breaks: there, not there, or not to be told, each said as it is", async () => {
    d = await desk()
    d.forge.push = "broken_after"
    const there = await d.yes("sealed.work.push", wish(await proposal()))
    assert.equal(there.a.ok.commit, d.forge.branches.get(BRANCH)!.commit)
    d.forge.branches.clear()
    for (const how of ["broken_before", "over_time"] as const) {
      d.forge.push = how
      const not = await d.yes("sealed.work.push", wish(await proposal()))
      assert.deepEqual([not.a.refused.cause, not.a.refused.retry, not.a.refused.says], ["not_pushed", "now", "The connection broke before it was pushed. Nothing was changed at github.com."])
    }
    d.forge.silent = true
    const dark = await d.yes("sealed.work.push", wish(await proposal()))
    assert.deepEqual(bare(dark.a), answerOf("sealed.work.push.answer~cannot-be-told"))
    d.forge.push = "no_sign_in"
    const sign = await d.yes("sealed.work.push", wish(await proposal()))
    assert.match(sign.a.refused.says, /^Sign in to github\.com with `git` on the computer first: /)
  })

  for (const [step, pushes] of [["noted", 0], ["left", 1], ["pushed", 1], ["asked_for_pull", 1], ["opened", 1]] as const)
    test(`TS-77: the server is stopped after "${step}": one branch and one pull request at most, and the same request hears how it ended`, async () => {
      let stopAt: string | undefined = step
      const { reached, soon } = waited()
      d = await desk({ test: { push: { at: (s) => (s === stopAt ? (reached(), new Promise<void>(() => {})) : undefined) } } })
      const w = wish(await proposal(), PULL)
      const id = (await d.ask("sealed.work.push", w)).refused.confirmation.id
      const requestId = "r-the-push"
      const send = (r = requestId) => d.c.ask("sealed.work.push", { sessionId: ID, ...w, confirmed: [id] }, r)
      void send()
      await soon
      assert.deepEqual(outgoing(), [ID])
      const { at, ...asked } = note()
      assert.deepEqual([asked, Number.isSafeInteger(at)], [{ format: 1, url: "https://github.com/priya/choirbook.git", requestSha256: asked.requestSha256, with: "gh" }, true])
      stopAt = undefined
      await d.w.restart()
      const a = await send()
      assert.deepEqual([d.forge.branches.size, d.forge.argsOf("push").length], [pushes, pushes])
      if (step === "noted") assert.deepEqual(bare(a), { refused: { cause: "not_pushed", says: "It was cut off before it was pushed. Nothing was changed at github.com.", retry: "now" } })
      else {
        assert.equal(a.ok.commit, d.forge.branches.get(BRANCH)!.commit)
        if (step === "opened") assert.equal(a.ok.pull.number, 41)
        else assert.equal(a.ok.pullFailed.why, "other")
        const { copy } = await d.record()
        assert.deepEqual([copy!.pushed!.commit, copy!.pushed!.pull], [a.ok.commit, a.ok.pull])
      }
      assert.deepEqual(bare(await send()), bare(a), "the same request answers the same")
      assert.equal(d.forge.pulls.length, step === "opened" ? 1 : 0)
      assert.deepEqual(outgoing(), [])
      // In a new one it is another try, and that begins with looking.
      assert.equal((await send("r-another")).refused.cause, "stale")
    })

  test("TS-77: a push without a pull request, stopped once it had left: the branch is found, and none is said to have failed", async () => {
    let stop = true
    const { reached, soon } = waited()
    d = await desk({ test: { push: { at: (s) => (stop && s === "left" ? (reached(), new Promise<void>(() => {})) : undefined) } } })
    const w = wish(await proposal())
    const id = (await d.ask("sealed.work.push", w)).refused.confirmation.id
    void d.ask("sealed.work.push", { ...w, confirmed: [id] })
    await soon
    assert.equal(note().with, "none")
    stop = false
    await d.w.restart()
    const { ok } = await d.ask("sealed.work.push", { ...w, confirmed: [id] })
    assert.deepEqual([ok.commit, ok.pull, ok.pullFailed, d.forge.argsOf("list")], [d.forge.branches.get(BRANCH)!.commit, undefined, undefined, []])
  })

  test("after /clear: pushed from the copy in the first id's folder and noted with the new id, also where the clear came while it went or the server stopped", async () => {
    let at: (() => Promise<void> | void) | undefined
    const { reached, soon } = waited()
    d = await desk({ test: { push: { at: (s) => (s === "left" ? at?.() : undefined) } } })
    // Cleared while the push goes: what became of it is the new one's.
    at = () => d.cleared()
    const one = await d.yes("sealed.work.push", wish(await proposal()))
    assert.ok(one.a.ok, JSON.stringify(one.a))
    assert.deepEqual([(await d.record(CLEARED)).copy!.pushed?.commit, (await d.record(ID)).copy!.pushed, d.w.copies.map((c) => c.sessionId)], [one.a.ok.commit, undefined, [CLEARED]])
    // The new one pushes, and the server stops.
    d.forge.branches.clear()
    at = () => (reached(), new Promise<void>(() => {}))
    const w = wish(await proposal(), { branch: "nebrio/second" })
    const id = (await d.ask("sealed.work.push", w)).refused.confirmation.id
    void d.ask("sealed.work.push", { ...w, confirmed: [id] })
    await soon
    assert.deepEqual(outgoing(), [CLEARED])
    at = undefined
    await d.w.restart()
    const { ok } = await d.ask("sealed.work.push", { ...w, confirmed: [id] })
    assert.equal(ok?.branch, "nebrio/second")
    assert.equal((await d.record(CLEARED)).copy!.pushed!.branch, "nebrio/second")
  })

  test("TS-77: stopped, and the place doesn't answer afterwards: that it can't be told is what is said, and the owner's log knows", async () => {
    let stop = true
    const { reached, soon } = waited()
    d = await desk({ test: { push: { at: (s) => (stop && s === "left" ? (reached(), new Promise<void>(() => {})) : undefined) } } })
    const w = wish(await proposal())
    const id = (await d.ask("sealed.work.push", w)).refused.confirmation.id
    void d.ask("sealed.work.push", { ...w, confirmed: [id] })
    await soon
    stop = false
    d.forge.silent = true
    await d.w.restart()
    assert.deepEqual(bare(await d.ask("sealed.work.push", { ...w, confirmed: [id] })), answerOf("sealed.work.push.answer~cannot-be-told"))
    assert.ok(kinds(d.w.problems).includes("push_not_told"))
    assert.equal((await d.record()).copy!.pushed, undefined)
  })

  test("two pushes at once, and a push while the work is thrown away: one goes, the other is told so in the sample's words", async () => {
    let go: () => void = () => {}
    const { reached, soon } = waited()
    const gate = new Promise<void>((r) => void (go = r))
    d = await desk({ test: { push: { at: (s) => (s === "noted" ? (reached(), gate) : undefined) } } })
    const w = wish(await proposal())
    const id = (await d.ask("sealed.work.push", w)).refused.confirmation.id
    const first = d.ask("sealed.work.push", { ...w, confirmed: [id] })
    await soon
    const busy = answerOf("sealed.work.push.answer~busy")
    assert.deepEqual(bare(await d.ask("sealed.work.push", { ...w, branch: "nebrio/other" })), busy)
    assert.deepEqual(bare(await d.ask("sealed.work.proposal")), busy)
    const r = await d.read()
    for (const [t, f] of [["sealed.work.discard", {}], ["sealed.work.bring", { digest: r.digest, realMark: r.real.mark, how: { kind: "branch", name: "nebrio/b" } }]] as const) assert.deepEqual([(await d.ask(t, f)).refused.cause, (await d.ask(t, f)).refused.says], ["busy", busy.refused.says], t)
    go()
    assert.ok((await first).ok)
  })

  test("each refusal that is left: no place, no tool for a pull request, a file that isn't there, nothing left, left out of whole commits, none made", async () => {
    d = await desk({ tools: { git: "/opt/tools/git" }, work: (copy) => fs.writeFileSync(path.join(copy.root, "a.txt"), "a") })
    const p = await proposal()
    const refused = async (more: Record<string, unknown>) => {
      const r = (await d.ask("sealed.work.push", wish(p, { leaveOut: [], ...more }))).refused
      return [r.cause, r.field]
    }
    assert.deepEqual(await refused(PULL), ["invalid", "pull"])
    assert.deepEqual(await refused({ leaveOut: ["nobody"] }), ["invalid", "leaveOut"])
    assert.deepEqual(await refused({ commits: "as_they_are", leaveOut: ["a.txt"] }), ["invalid", "leaveOut"])
    assert.deepEqual(await refused({ commits: "as_they_are" }), ["invalid", "commits"])
    assert.deepEqual(await refused({ commits: "by_post" }), ["invalid", "commits"])
    // Said before anybody is asked for a yes.
    assert.deepEqual(await refused({ leaveOut: ["a.txt"] }), ["invalid", "leaveOut"])
    d.w.isolated.set(ID, { name: NAME, state: "working" })
    assert.deepEqual(await refused({}), ["busy", undefined])
    assert.equal(d.forge.branches.size, 0)
  })
})
