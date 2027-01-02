/**
 * `nebrio accounts` (PROTOCOL §11.10; T-3.5; SAFETY TS-16), through the running server with a stand-in agent whose sign-in is a file only it opens.
 */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { writeCli } from "../../codec/src/index.ts"
import { accountsWords, HereSignIns, runAccountsCommand } from "../src/cli-accounts.ts"
import { command, open } from "../src/owner-client.ts"
import { added, askedOfClaude, terminalWith, withAccounts } from "./kit/accounts.ts"
import { inAgent, type More } from "./kit/cli-io.ts"
import { askYes, until } from "./kit/flow.ts"

test("T-3.5: the command does all of it: adds an account and signs in to it in this terminal, lists, uses, renames, makes main, removes; every device is told, and the folder stays", () =>
  withAccounts(async (x) => {
    const { s, live, run, names } = x
    assert.deepEqual(names(), ["Usual main in use"])
    const ran: { run: any; shown: string }[] = []
    const add = await run(["add", "Work", "--share", "none"], terminalWith("w@choir.example", ran))
    assert.equal(add.code, 0, add.err)
    assert.match(add.out, /signed in to "Work"/)
    assert.deepEqual(names(), ["Usual main in use", "Work"])
    // The agent's own sign-in, in the new account's folder, and in no terminal of the server's.
    const folder = s.accounts.agentAccounts.list()[0]!.accounts[1]!.folder
    assert.equal(ran.length, 1)
    assert.deepEqual(ran[0]!.run.args.slice(-2), ["auth", "login"])
    assert.equal(ran[0]!.run.env.CLAUDE_CONFIG_DIR, folder)
    // (The server's own hidden look-up of what is used may run by now, so its terminals aren't counted.)
    assert.equal(askedOfClaude(x.w).filter((a) => a.args.join(" ") === "auth login").length, 1, "once, and that was the one here")
    assert.ok(s.terminals.list().every((t) => path.basename(t.folder) !== "signin"))
    await live.wait((f) => f.type === "accounts_changed" && JSON.stringify(f).includes('"Work"'), 10_000, true)

    const list = await run([])
    assert.match(list.out, /Usual \(main, in use\) {2}signed in/)
    assert.match(list.out, /Work {2}signed in/)
    assert.ok(list.out.includes(folder))
    const j = JSON.parse((await run(["--json"])).out)
    writeCli("cli.accounts", j)
    assert.deepEqual(j.accounts.map((a: any) => a.agent), ["claude_code"])

    // Asked first, and only a yes does it; without a name it is the main one.
    const asked: string[] = []
    const no = await run(["use", "work"], { tty: true, ask: async (q) => (asked.push(q), false) })
    assert.deepEqual([no.code, names()], [64, ["Usual main in use", "Work"]])
    assert.match(asked[0]!, /No session is running/)
    assert.equal((await run(["use", "work", "--yes"])).code, 0)
    assert.deepEqual(names(), ["Usual main", "Work in use"])
    assert.equal((await run(["rename", "Work", "The office"])).code, 0)
    assert.equal((await run(["main", "The office"])).code, 0)
    assert.equal((await run(["use"], { tty: true, ask: async () => true })).code, 0)
    assert.deepEqual(names(), ["The office main in use", "Usual"])
    // One in use can't go; the other's folder stays when it goes.
    const inUse = await run(["remove", "The office", "--yes", "--json"])
    assert.deepEqual([inUse.code, JSON.parse(inUse.out).cause], [1, "in_use"])
    assert.equal((await run(["main", "Usual"])).code, 0)
    assert.equal((await run(["use", "Usual", "--yes"])).code, 0)
    assert.equal((await run(["remove", "The office", "--yes"])).code, 0)
    assert.deepEqual(names(), ["Usual main in use"])
    assert.ok(fs.statSync(folder).isDirectory())
    await live.wait((f) => f.type === "accounts_changed" && !JSON.stringify(f).includes('"The office"'), 10_000, true)
  }))

test("T-3.5: signing in again asks before one that is signed in is replaced; one that ends without a sign-in says so, 1, and the account stays on the list", () =>
  withAccounts(async (x) => {
    const gaveUp = await x.run(["add", "Work", "--share", "none"], terminalWith("no"))
    assert.equal(gaveUp.code, 1)
    assert.match(gaveUp.err, /sign-in/)
    assert.deepEqual(x.names(), ["Usual main in use", "Work"])
    const again = await x.run(["sign-in", "Work"], terminalWith("w@choir.example"))
    assert.equal(again.code, 0, again.err)
    const asked: string[] = []
    const ran: any[] = []
    const no = await x.run(["sign-in", "Work"], { ...terminalWith("other@choir.example", ran), ask: async (q) => (asked.push(q), false) })
    assert.deepEqual([no.code, asked.length, ran.length], [64, 1, 0], no.err)
    const yes = await x.run(["sign-in", "Work"], terminalWith("other@choir.example", ran))
    assert.deepEqual([yes.code, ran.length], [0, 1], yes.err)
  }))

test("a sign-in that runs already, from a phone, isn't taken over by the command, nor the other way round; one whose terminal goes away ends", () =>
  withAccounts(async (x) => {
    const folder = await added(x, "Work")
    const id = path.basename(folder)
    // The phone's runs in a terminal of the server's; the command, meanwhile, is told so and runs nothing.
    const a = await askYes(x.live, "accounts.signin", { agent: "claude_code", where: { kind: "account", accountId: id } })
    assert.ok(a.ok, JSON.stringify(a))
    const ran: any[] = []
    const busy = await x.run(["sign-in", "Work"], terminalWith("z@choir.example", ran))
    assert.deepEqual([busy.code, ran.length], [1, 0], busy.out)
    assert.ok((await x.live.ask("accounts.signin.stop", { attemptId: a.ok.attemptId })).ok)
    await until(() => !x.s.accounts.agentAccounts.signings.running("claude_code"), "the phone's to end")
    // The command's, with its connection cut: it is over, and another can begin.
    const conv = await open(x.s.lies.commandSocket)
    assert.ok(!("kind" in conv))
    conv.send({ cmd: "accounts", do: "sign_in", name: "Work", yes: "replace_account" })
    assert.ok((await conv.next(10_000))?.run)
    conv.close()
    await until(() => !x.s.accounts.agentAccounts.signings.running("claude_code"), "the cut one to end")
    const last: any[] = []
    const again = await x.run(["sign-in", "Work"], terminalWith("z@choir.example", last))
    assert.equal(again.code, 0, `${again.out}${again.err} ${JSON.stringify(last)}`)
  }))

test("only the attempt a command began is handed to its terminal: one that begins for somebody else meanwhile goes its own way", async () => {
  const ran: string[] = []
  const quiet: string[] = []
  const here = new HereSignIns({ start: async (r) => (quiet.push(r.attemptId), {} as never) }, () => 5)
  let end!: () => void
  const mine = { run: () => void ran.push("mine"), end: () => end(), ended: new Promise<void>((r) => (end = r)) }
  here.expect("claude_code", mine, (r) => r.attemptId === "a-1")
  const start = (attemptId: string) => here.start({ attemptId, agent: "claude_code", program: "/made/up", args: [], env: {} } as never)
  await start("a-phone")
  assert.deepEqual([ran, quiet], [[], ["a-phone"]])
  const t = await start("a-1")
  assert.deepEqual([ran, quiet, t.page()], [["mine"], ["a-phone"], undefined], "and the server sees nothing of its page")
  t.end()
  assert.deepEqual(await t.ended, { at: 5, how: "exited" })
  await start("a-1")
  assert.deepEqual(quiet, ["a-phone", "a-1"], "nobody waits any more")
})

test("a phone's sign-in that was stopped before its terminal was there: its start comes only once the command waits for the same place, and isn't handed to it", async () => {
  const quiet: string[] = []
  const sent: any[] = []
  const here = new HereSignIns({ start: async (r) => (quiet.push(r.attemptId), {} as never) }, () => 5)
  const folder = "/made/up/work"
  const start = (attemptId: string) => here.start({ attemptId, agent: "claude_code", program: "/made/up/agent", args: [attemptId], env: { CLAUDE_CONFIG_DIR: folder } } as never)
  let runs: string | undefined
  let step: { kind: string } | undefined
  const place = { kind: "account", accountId: "ac-1" }
  const accounts = {
    list: () => [{ agent: "claude_code", revision: "1", accounts: [{ accountId: "ac-1", name: "Work", folder, main: false, inUse: false }] }],
    signIn: async () => {
      // The order that a busy computer makes: the stopped one's start first, then this one's own.
      await start("as-phone")
      runs = "as-mine"
      step = { kind: "starting" }
      await start("as-mine")
      return { ok: { attemptId: "as-mine" } }
    },
    signings: { running: () => (runs ? { place, attemptId: runs } : undefined), at: () => (step ? { step } : undefined) },
  }
  const session = { send: (m: any) => void sent.push(m), end: () => {}, onClose: () => {} }
  const known = { sessions: () => [], terminals: () => [] }
  assert.equal(await runAccountsCommand({ accounts, here, known, now: () => 5 } as never, { do: "sign_in", name: "Work" }, session as never), null)
  step = { kind: "done" }
  assert.deepEqual([quiet, sent.map((m) => m.run?.args)], [["as-phone"], [["as-mine"]]])
  await until(() => sent.some((m) => m.over), "the command to be told")
})

test("T-3.5: every refusal with its cause and exit code: 64 without a yes, a terminal or the right words, 1 for what isn't there, 70 without a server; `--json` never asks", () =>
  withAccounts(async (x) => {
    await added(x, "Work")
    const never: More = { tty: true, ask: async (q) => assert.fail(`asked: ${q}`), runHere: () => assert.fail("ran something") }
    const nowhere: More = { env: { ...x.w.env, NEBRIO_STATE: path.join(x.w.dir, "nowhere") } }
    const cases: [string[], number, string, More?][] = [
      [["use", "Work"], 64, "needs_yes", never], [["remove", "Work"], 64, "needs_yes", never], [["use", "Nobody", "--yes"], 1, "not_found"], [["sign-in", "Work"], 64, "usage", never],
      [["add", "Third"], 64, "usage", never], [["add", "Third", "--yes"], 64, "usage"], [["sign-in", "--isolated"], 64, "usage"], [["sign-in", "Work", "--isolated"], 64, "usage"],
      [["add", "Third", "--share", "secrets"], 64, "usage"], [["use", "Work", "--share", "none"], 64, "usage"],
      [["add"], 64, "usage"], [["add", "a", "b"], 64, "usage"], [["keep", "Work"], 64, "usage"], [["rename", "Work"], 64, "usage"], [["--agent", "gemini"], 64, "usage"],
      [["--minutes", "3"], 64, "usage"], [[], 70, "server_not_running", nowhere], [["use", "Work", "--yes"], 70, "server_not_running", nowhere],
    ]
    for (const [args, code, cause, more] of cases) {
      const r = await x.run([...args, "--json"], more)
      const o = JSON.parse(r.out)
      writeCli("cli.refused", o)
      assert.deepEqual([r.code, o.cause, o.exitCode], [code, cause, code], args.join(" "))
    }
    assert.deepEqual(x.names(), ["Usual main in use", "Work"])
  }))

test("TS-16 (owner_program): from an agent's shell, its marks unset: `nebrio accounts use Work --yes` and every other change: 77, nothing changed; straight at the socket the same; looking is allowed", () =>
  withAccounts(async (x) => {
    await added(x, "Work")
    const before = x.names()
    const marks: More[] = [inAgent, { env: { ...x.w.env, CLAUDECODE: "1" } }, { env: { ...x.w.env, NEBRIO_BERTH: "t-0123456789ab" } }, { parents: async () => [{ pid: 9_400_003, argv: ["bash"], marked: true }] }]
    const ran: any[] = []
    const changes = [["use", "Work", "--yes"], ["add", "Other"], ["sign-in", "Work"], ["sign-in", "--isolated"], ["rename", "Work", "X"], ["main", "Work"], ["remove", "Work", "--yes"]]
    for (const [n, more] of marks.entries()) {
      for (const args of changes) {
        const r = await x.run(args, { ...terminalWith("x@magpie.example", ran), ...more })
        assert.equal(r.code, 77, `${n}: ${args.join(" ")}: ${r.out}${r.err}`)
      }
      const o = JSON.parse((await x.run(["use", "Work", "--yes", "--json"], more)).out)
      assert.deepEqual([o.cause, o.exitCode], ["from_an_agent", 77])
    }
    // Past this command: the server knows a running session's process, and takes an agent nobody knows for one.
    const folder = path.join(x.w.home, "projects", "orchard")
    fs.mkdirSync(folder)
    const a = await askYes(x.live, "session.start", { folder, agent: "claude_code", caution: "ask" }, 60_000)
    assert.ok(a.ok, JSON.stringify(a))
    const pid = await until(() => x.s.terminals.list().find((t) => !t.ended && t.pid)?.pid, "its terminal's process")
    await until(() => x.s.watcher.list().some((k) => k.terminalId), "the session to be known")
    for (const from of [{ parents: [9_400_005, pid] }, { parents: [5], agent: 77 }]) {
      for (const c of [{ do: "use", name: "Work", yes: true }, { do: "add", name: "Y" }, { do: "sign_in", isolated: true, yes: "isolated_signin" }, { do: "remove", name: "Work", yes: true }]) {
        const r = await command(x.s.lies.commandSocket, { cmd: "accounts", ...c, ...from })
        assert.ok(r.kind === "answer")
        assert.deepEqual([r.answer.ok, r.answer.exitCode, r.answer.cause], [false, 77, "from_an_agent"], JSON.stringify(c))
      }
      const box = await command(x.s.lies.commandSocket, { cmd: "take_box_away", ...from })
      assert.ok(box.kind === "answer" && box.answer.exitCode === 77)
    }
    assert.equal(ran.length, 0)
    assert.deepEqual(x.names(), before)
    assert.equal((await x.run([], inAgent)).code, 0)
    // In the owner's own shell the same is done, and it is said that a session runs.
    const asked: string[] = []
    assert.equal((await x.run(["use", "Work"], { tty: true, ask: async (q) => (asked.push(q), true) })).code, 0)
    assert.match(asked[0]!, /1 session is running/)
  }))

test("TS-16: the accounts' list changed by hand while the server is down: the usual folder is in use, and the owner is told", async () => {
  let index = ""
  await withAccounts(async (x) => {
    await added(x, "Work")
    assert.equal((await x.run(["use", "Work", "--yes"])).code, 0)
    index = fs.readFileSync(path.join(x.w.state, "agent-folders", "index.json"), "utf8")
  })
  assert.ok(index.includes('"Work"'))
  const forged = JSON.stringify({ ...JSON.parse(index), seal: "0".repeat(64) })
  await withAccounts(async (x) => {
    assert.ok(x.names().find((n) => n.includes("in use"))!.startsWith("Usual"), x.names().join())
    assert.ok(x.s.notices.list().length > 0, "the owner is told")
    assert.ok(fs.readdirSync(path.join(x.w.state, "agent-folders")).some((n) => n.includes("damaged")), "set aside, not believed")
  }, {
    before(w) {
      fs.mkdirSync(path.join(w.state, "agent-folders"), { recursive: true, mode: 0o700 })
      fs.writeFileSync(path.join(w.state, "agent-folders", "index.json"), forged, { mode: 0o600 })
    },
  })
})

test("PROTOCOL 11.10: `accounts` names what an account didn't get, until when a sign-in is good and one that is under way; `remove` says where the folder is", () =>
  withAccounts(async (x) => {
    const add = await x.run(["add", "Work", "--share", "settings"], terminalWith("w@choir.example"))
    assert.equal(add.code, 0, add.err)
    const list = await x.run([])
    assert.match(list.out, /shares settings/)
    assert.match(list.out, /left out: .*apiKeyHelper/)
    assert.ok(!list.out.includes("made-up-helper"), "names alone")
    const folder = x.s.accounts.agentAccounts.list()[0]!.accounts.find((a) => a.name === "Work")!.folder
    const gone = await x.run(["remove", "Work", "--yes"])
    assert.equal(gone.code, 0, gone.err)
    assert.ok(gone.out.includes(folder), gone.out)
  }, { before: (w) => fs.writeFileSync(path.join(w.home, ".claude", "settings.json"), JSON.stringify({ model: "opus", apiKeyHelper: "/bin/made-up-helper" })) }))

test("the list of accounts: a sign-in's end and one under way; names in it can't draw on the screen", () => {
  // The day is said by this computer's own zone, whichever that is.
  const at = new Date(2027, 0, 5, 12).getTime()
  const one = { accountId: "a", name: "Work", usual: false, main: false, inUse: true, state: "signed_in", running: 0, folder: "/f", shares: [{ part: "settings", how: "copied_once", leftOut: ["env.\u001b[2JKEY"] }], endsAt: at }
  const step = { attemptId: "s", startedAt: at, endsAt: at, step: { kind: "in_terminal" } }
  const out = accountsWords({ at, accounts: [{ agent: "claude_code", revision: "r", accounts: [one, { ...one, name: "Other", inUse: false, state: "signed_out", signingIn: step, endsAt: undefined }], canAdd: { possible: true } }] } as never)
  assert.match(out, /Work \(in use\) {2}signed in, until 5 Jan(uary)? 2027/)
  assert.match(out, /Other {2}signed out, being signed in to now/)
  assert.ok(!out.includes("\u001b"))
})
