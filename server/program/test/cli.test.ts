/** Every command by itself: its words, its exit codes, what it says to people and to scripts, with no server, a made-up one, and inside an agent. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { COMMAND_NAMES } from "../src/cli.ts"
import { HELP } from "../src/cli-help.ts"
import { takeLock } from "../src/lock.ts"
import { FIRST_PORT, LAST_PORT, portsOf, ROWS } from "../src/port-row.ts"
import { inAgent, run } from "./kit/cli-io.ts"
import { parseCliLine } from "./kit/lines.ts"
import { sample, withOwner } from "./kit/owner.ts"
import { makeWorld } from "./kit/scratch.ts"
import { SAMPLES } from "../../../test/contract.ts"

/** What needs a server, each with words that are right. */
const NEEDS_SERVER: string[][] = [
  ["status"], ["pair"], ["devices"], ["devices", "rename", "d1", "Attic", "Phone"], ["devices", "remove", "d1", "--yes"],
  ["way-in", "on"], ["way-in", "off"], ["way-in"], ["way-in", "address", "--clear"],
  ["hooks", "status"], ["hooks", "show"], ["hooks", "on", "--yes"], ["hooks", "off"], ["self-update", "on"], ["notices"], ["debug"], ["reset-pairing", "--yes"], ["stop"],
  ["sealed", "count the apples"], ["sealed", "follow", "s1"], ["sealed", "tell", "s1", "Now the plums too"], ["sealed", "answer", "s1", "1"], ["sealed", "stop", "s1"], ["sealed", "status"],
  ["sealed", "more", "s1"], ["sealed", "choices"], ["sealed", "preset", "list"], ["sealed", "places", "list"], ["sealed", "line"], ["sealed", "left"], ["sealed", "line", "remove", "q1"],
  ["isolated", "run", "--ticket", "t"], ["isolated", "watch", "s1"], ["isolated", "report", "s1"],
  ["work", "begin", "Build"], ["work", "say", "w1", "half"], ["work", "end", "w1"],
  ["accounts"], ["accounts", "use", "Work", "--yes"], ["accounts", "rename", "Work", "Shop"], ["accounts", "main", "Work"], ["accounts", "remove", "Work", "--yes"],
]

test("help: every command has its text, in the order of PROTOCOL's tables; the ports, the minutes, what a code lasts and every number in it are the program's own", async () => {
  const w = makeWorld()
  try {
    const all = await run(w, ["help"])
    assert.equal(all.code, 0)
    // `isolated` is for the small helper, which is told of it by the server.
    for (const c of COMMAND_NAMES) assert.ok(HELP[c] && (c === "isolated") !== all.out.includes(`nebrio ${c}`), c)
    const at = (c: string): number => all.out.indexOf(`  nebrio ${c}`)
    const order = ["setup", "doctor", "logs", "licences", "agents", "attach", "shell", "sealed", "accounts", "uninstall", "work"]
    assert.deepEqual([...order].sort((a, b) => at(a) - at(b)), order)
    for (const [c, text] of Object.entries(HELP)) {
      const said = await run(w, c === "" ? [] : ["help", c])
      assert.deepEqual([said.code, said.out, said.err], [0, `${text}\n`, ""])
      if (c !== "" && c !== "nb") assert.equal((await run(w, [c, "--help"])).out, `${text}\n`)
      for (const l of text.split("\n")) assert.ok(l.length <= 170, `${c}: ${l}`)
    }
    for (const p of [FIRST_PORT, LAST_PORT]) assert.ok(HELP.setup!.includes(String(p)))
    assert.deepEqual([portsOf(ROWS[0]!), portsOf(ROWS[1]!), ROWS.length, LAST_PORT], [[6327, 6328, 6329], [6330, 6331, 6332], 10, 6356])
    assert.match(HELP.sealed!, /--minutes <1-240>.*[^]*30 when not said/)
    for (const c of ["setup", "pair"]) assert.match(HELP[c]!, /One device can use it, within (\d+) minutes;/, "how long a code lasts, and what then")
    assert.match(HELP.isolated!, /after 150 seconds/)
    assert.match((await run(w, ["nb", "--help"])).out, /^nb \[--json\]/)
  } finally {
    w.done()
  }
})

test("CS-21: typed wrongly nothing is asked of anybody, and it ends with the number its row has, 64 where the row says nothing; with --json as `cli.refused`", async () => {
  const w = makeWorld()
  try {
    const wrong: [number, ...string[]][] = [
      [64, "tidy"], [64, "tidy", "up"], [64, "status", "--lines", "3"], [64, "help", "tidy"], [64, "run", "now"], [64, "stop", "now"], [64, "--what"],
      [64, "setup", "now"], [64, "setup", "--state"], [64, "uninstall", "all"], [3, "doctor", "me"], [3, "doctor", "--what"],
      [1, "logs", "all"], [1, "logs", "--since", "soon"], [1, "logs", "--lines", "none"], [1, "logs", "--device", "Phone", "--follow"], [1, "logs", "--what"],
      [1, "shell", "maybe"], [1, "agents", "all"], [1, "attach"], [1, "attach", "a", "b"], [1, "attach", "a"], [1, "licences", "all"],
      [64, "devices", "rename", "d1"], [64, "devices", "remove"], [64, "devices", "add"], [64, "way-in", "port", "0"], [64, "way-in", "port", "65536"], [64, "way-in", "port", "x"], [64, "way-in", "address", "host"], [64, "way-in", "on", "now"], [64, "way-in", "on", "--clear"],
      [64, "hooks", "maybe"], [64, "self-update"], [64, "debug", "x"], [64, "notices", "x"], [64, "service"], [64, "service", "mend"],
      [64, "sealed"], [64, "sealed", "aple"], [64, "sealed", "count the apples", "--minutes", "241"], [64, "sealed", "count the apples", "--minutes", "0"], [64, "sealed", "count the apples", "--minutes", "x"],
      [64, "sealed", "count the apples", "--minutes"], [64, "sealed", "count the apples", "--clean="], [64, "sealed", "count the apples", "--finish", "61"], [64, "sealed", "count the apples", "--image", "big"],
      [64, "sealed", "count the apples", "--disk"], [64, "sealed", "count the apples", "--disk", "0"], [64, "sealed", "count the apples", "--disk", "2.5"], [64, "sealed", "count the apples", "--internet", "--no-internet"],
      [64, "sealed", "count the apples", "--internet", "--reach", "Packages"], [64, "sealed", "room", "disk"], [64, "sealed", "room", "disk", "much"], [64, "sealed", "room", "disk", "5", "disk", "6"], [64, "sealed", "more-room", "s1"], [64, "sealed", "more-room", "s1", "much"],
      [1, "sealed", "tell", "s1"], [1, "sealed", "answer", "s1"], [1, "sealed", "follow"], [1, "sealed", "more"],
      [64, "isolated"], [64, "isolated", "run"], [64, "isolated", "run", "s1", "--ticket", "t"], [64, "isolated", "watch"], [64, "isolated", "report", "s1", "s2"],
      [64, "work"], [64, "work", "begin"], [64, "work", "say"], [64, "work", "say", "w1", "--done", "3"], [64, "work", "say", "w1", "--done", "4", "--of", "3"], [64, "work", "end", "w1", "--pid", "3"], [64, "work", "begin", "Build", "--pid", "0"],
      [64, "accounts", "use", "a", "b"], [64, "accounts", "rename", "Work"], [64, "accounts", "main"], [64, "accounts", "tidy"], [64, "accounts", "--agent", "pi"],
    ]
    for (const [code, ...args] of wrong) {
      const said = await run(w, args)
      assert.equal(said.code, code, `${args.join(" ")}: ${said.err}`)
      assert.equal(said.out, "", args.join(" "))
      assert.match(said.err, /^nebrio: [^]+\n$/, args.join(" "))
      const json = await run(w, [...args.filter((a) => a !== "--state"), ...(args.includes("--state") ? ["--what"] : []), "--json"])
      const line = parseCliLine(json.out)
      assert.deepEqual([json.code, line.cause, line.exitCode, json.err], [code, code === 64 ? "usage" : "other", code, ""], args.join(" "))
    }
    assert.deepEqual(parseCliLine((await run(w, ["sealed", "count the apples", "--minutes", "241", "--json"])).out), sample("cli.refused"))
    // A word for a state of its own beside it: `--state` needs its folder.
    assert.equal((await run(w, ["status", "--state", "--json"])).code, 64)
    assert.equal(fs.existsSync(w.state), false, "nothing was made for a slip of the hand")
  } finally {
    w.done()
  }
})

test("cli.refused~server-not-running: every command that needs the server says so in the one sentence, with 70; people hear how to start it too", async () => {
  const w = makeWorld()
  try {
    for (const args of NEEDS_SERVER) {
      const json = await run(w, [...args, "--json"])
      assert.deepEqual([json.code, parseCliLine(json.out)], [70, sample("cli.refused~server-not-running")], args.join(" "))
      const said = await run(w, args)
      assert.deepEqual([said.code, said.out], [70, ""], args.join(" "))
      assert.match(said.err, /^nebrio: The server isn't running\.\nnebrio: Start it with `nebrio setup`\./, args.join(" "))
    }
  } finally {
    w.done()
  }
})

test("CS-23: while it is still starting that is what is said, not that it doesn't run", async () => {
  const w = makeWorld()
  const lock = takeLock(w.state)
  try {
    assert.ok(lock.ok)
    for (const args of [["status"], ["pair"], ["sealed", "count the apples"], ["work", "begin", "Build"]]) {
      const json = await run(w, [...args, "--json"])
      assert.deepEqual([json.code, parseCliLine(json.out)], [70, { cause: "server_not_running", says: "Ask once more in a few seconds: the server has begun and doesn't answer yet.", exitCode: 70 }], args.join(" "))
    }
  } finally {
    if (lock.ok) lock.lock.release()
    w.done()
  }
})

test("cli.refused~other: a server that breaks off in the middle: 1, and where to look", async () => {
  await withOwner(() => null, async (x) => {
    for (const args of [["status"], ["devices"], ["hooks", "status"], ["sealed", "status"], ["accounts"]]) {
      const r = await x.run([...args, "--json"])
      assert.deepEqual([r.code, parseCliLine(r.out)], [1, sample("cli.refused~other")], args.join(" "))
    }
    const work = await x.run(["work", "begin", "Build"])
    assert.deepEqual([work.code, work.err], [70, "nebrio: The server didn't answer in time. The script can go on without it.\n"], "a script's row has no 1")
  })
})

test("cli.refused: each sample of the contract word for word, from the command that says it, with its number; people get the sentence alone", async () => {
  const says: Record<string, string[]> = {
    "answer-in-app": ["sealed", "count the apples"], "folder-not-trusted": ["sealed", "count the apples"], "internet-off": ["sealed", "count the apples"], "internet-off-here": ["sealed", "count the apples", "--internet"], "more-disk-from-an-agent": ["sealed", "count the apples", "--disk", "50"],
    "no-memory": ["sealed", "count the apples", "--no-wait"], "no-room": ["sealed", "count the apples"], "line-full": ["sealed", "count the apples", "--wait"],
    "not-shut": ["sealed", "count the apples"], "not-yours": ["sealed", "count the apples"], "turned-off": ["sealed", "count the apples"], "try-again": ["sealed", "count the apples"],
    "from-an-agent": ["accounts", "main", "Work"], "in-use": ["accounts", "remove", "Work", "--yes"], "needs-yes": ["accounts", "use", "Work"], "not-found": ["accounts", "main", "Wrok"],
    "no-session": ["work", "begin", "Build"], "not-found-work": ["work", "end", "w9"], "too-many-announced": ["work", "begin", "Build"],
    "not-your-ticket": ["isolated", "run", "--ticket", "t"], "ticket-lapsed": ["isolated", "run", "--ticket", "t"],
  }
  const files = fs.readdirSync(SAMPLES).flatMap((f) => /^cli\.refused~(.+)\.json$/.exec(f)?.[1] ?? [])
  assert.deepEqual([...Object.keys(says), "other", "server-not-running", "unknown-cause"].sort(), files.sort(), "every sample is in a test")
  let now: any
  await withOwner((cmd) => (cmd.cmd === "accounts" && cmd.do === "list" ? undefined : { ok: false, ...now }), async (x) => {
    for (const [name, args] of Object.entries(says)) {
      now = sample(`cli.refused~${name}`)
      const json = await x.run([...args, "--json"])
      assert.deepEqual([json.code, parseCliLine(json.out), json.err], [now.exitCode, now, ""], name)
      const said = await x.run(args)
      assert.deepEqual([said.code, said.out], [now.exitCode, ""], name)
      assert.ok(said.err.startsWith(`nebrio: ${now.says}\n`), `${name}: ${said.err}`)
    }
  })
})

test("NS-8, TS-16, cli.refused~from-an-agent: inside an agent's session, its marks unset, nothing that gives a phone or an agent more is even asked of the server; what takes away is", async () => {
  await withOwner((c) => (c.cmd === "hooks" ? { ok: true, removed: 1 } : { ok: true, wayIn: { kind: "off" } }), async (x) => {
    const gives = [["pair"], ["devices", "rename", "d1", "Mine"], ["devices", "remove", "d1", "--yes"], ["way-in", "on"], ["way-in", "address", "vpn.example:7000"], ["hooks", "on", "--yes"], ["reset-pairing", "--yes"]]
    for (const args of gives) {
      const r = await x.run([...args, "--json"], inAgent)
      const line = parseCliLine(r.out)
      assert.deepEqual([r.code, line.cause, line.exitCode], [77, "from_an_agent", 77], args.join(" "))
      assert.match(line.says, / from inside an agent's session\. Do it in a shell of your own\.$/)
    }
    assert.deepEqual(x.heard, [])
    for (const args of [["way-in", "off"], ["hooks", "off"]]) assert.equal((await x.run([...args, "--json"], inAgent)).code, 0)
    // By a mark of its own environment alone, too.
    const marked = await x.run(["pair", "--json"], { env: { ...x.w.env, CLAUDECODE: "1" } })
    assert.equal(marked.code, 77)
  })
})

test("NS-27: a yes is asked for where somebody is there, and only there; without one it is 64 and nothing is sent", async () => {
  await withOwner(() => ({ ok: true, checklist: ["Look over your sign-ins."] }), async (x) => {
    const no = await x.run(["reset-pairing"], { answers: [false] })
    assert.deepEqual([no.code, no.asked.length], [64, 1])
    assert.match(no.err, /^nebrio: Everything is as it was\. It needs your approval: nebrio reset-pairing --yes\n$/)
    for (const more of [{}, { answers: [], input: "" }]) {
      const args = "answers" in more ? ["reset-pairing", "--no-input"] : ["reset-pairing"]
      const r = await x.run([...args, "--json"], more)
      assert.deepEqual([r.code, parseCliLine(r.out).cause, r.asked], [64, "needs_yes", []])
    }
    assert.deepEqual(x.heard, [])
    const yes = await x.run(["reset-pairing"], { answers: [true] })
    assert.equal(yes.code, 0)
    assert.match(yes.out, /every device is unpaired\. `nebrio pair` pairs one again\.\nnebrio: Look over your sign-ins\.\n$/)
    assert.deepEqual(x.heard, [{ at: "way_in", cmd: "reset_pairing", confirm: true }])
  })
})

test("the commands of a running server: what each sends, what it says to people, and the answer itself to a script", async () => {
  const answers: Record<string, object> = {
    devices: { ok: true, devices: [{ deviceId: "d1", name: "Attic\u001b[2J Phone", model: "Larkspur L2", platform: "android", pairedAt: Date.UTC(2026, 11, 1), connectedNow: true }] },
    folders: { ok: true, folders: [{ folder: "/home/priya/songs", since: Date.UTC(2026, 11, 1), deviceName: "Attic\u001b[2J Phone" }], already: false },
    rename: { ok: true }, remove: { ok: true, checklist: ["Change what it knew."] }, way_in: { ok: true, wayIn: { kind: "off" } }, stated_address: { ok: true },
    self_update: { ok: true, already: true }, debug: { ok: true, debugLog: { on: true, endsAt: Date.UTC(2026, 11, 25) } }, debug_state: { ok: true, debugLog: { on: false } }, stop: { ok: true },
    notices: { ok: true, notices: [{ at: Date.UTC(2026, 11, 24), words: "A device was removed." }], cleared: 0 },
  }
  await withOwner((c) => answers[c.cmd], async (x) => {
    const table: [string[], object, RegExp][] = [
      [["devices"], { at: "way_in", cmd: "devices" }, /^d1 {2}Attic⟨U\+001B⟩\[2J Phone \(Larkspur L2, android\) {2}paired .*2026.* {2}connected now\n$/],
      [["devices", "rename", "d1", "Attic", "Phone"], { at: "way_in", cmd: "rename", deviceId: "d1", name: "Attic Phone" }, /^nebrio: d1 is renamed\.\n$/],
      [["devices", "remove", "d1", "--yes"], { at: "way_in", cmd: "remove", deviceId: "d1" }, /d1 is removed; its connections are closed\.\nnebrio: Change what it knew\.\n$/],
      [["folders"], { at: "owner", cmd: "folders" }, /^\/home\/priya\/songs {2}since .*2026.*, asked for on Attic⟨U\+001B⟩\[2J Phone\n$/],
      [["folders", "take-back", "/home/priya/songs/"], { at: "owner", cmd: "folders", takeBack: "/home/priya/songs" }, /songs\/ is closed to your devices again\.\n$/],
      [["way-in", "off"], { at: "way_in", cmd: "way_in", on: false }, /^nebrio: the way in is off/],
      [["way-in", "address", "[2001:db8::1]:6327"], { at: "way_in", cmd: "stated_address", host: "2001:db8::1", port: 6327 }, /phones are given \[2001:db8::1\]:6327 as well/],
      [["way-in", "address", "--clear"], { at: "way_in", cmd: "stated_address", clear: true }, /own addresses only/],
      [["self-update", "on"], { at: "owner", cmd: "self_update", on: true }, /updating by itself is on already\./],
      [["debug", "on"], { at: "owner", cmd: "debug", on: true }, /the detailed log is on until 25 Dec 2026/],
      [["debug"], { at: "owner", cmd: "debug_state" }, /the detailed log is off\./],
      [["notices"], { at: "owner", cmd: "notices", clear: false }, /A device was removed\.\n$/],
      [["stop"], { at: "owner", cmd: "stop" }, /the server is stopping; sessions keep running\./],
    ]
    for (const [args, sent, says] of table) {
      x.heard.length = 0
      const r = await x.run(args)
      assert.deepEqual([r.code, r.err], [0, ""], args.join(" "))
      assert.match(r.out, says)
      assert.doesNotMatch(r.out, /\x1b/)
      assert.deepEqual(x.heard, [sent])
      const json = await x.run([...args, "--json"])
      assert.deepEqual(JSON.parse(json.out), JSON.parse(JSON.stringify(answers[x.heard[0]!.cmd])), args.join(" "))
    }
  })
})

test("`nebrio pair`: the code, then that a device is paired; each way in which a code is over is said, with 1; Ctrl+C ends it and that is no fault", async () => {
  const code = { kind: "code", qr: "█▀\n", link: `https://192.168.214.10:6327/join#speaks=1&proof=${"5e".repeat(32)}&code=4BMVB-TFYY2-7C5YQ-VSUPY-IDWFI&at=192.168.214.10:6327&name=attic`, code: "4BMVB-TFYY2-7C5YQ-VSUPY-IDWFI", expiresAt: 5, minutes: 12, appSha256: "ab", says: ["One device can use it, within 12 minutes."] }
  let then: object[] = []
  await withOwner((c) => (c.cmd === "pair" ? [code, ...then] : { ok: true }), async (x) => {
    then = [{ kind: "paired", name: "Orchard Phone", model: "Larkspur L2", replaced: "dev-1", replacedName: "Old Phone" }]
    const r = await x.run(["pair"])
    assert.equal(r.code, 0)
    assert.equal(r.out, `█▀\n\n${code.link}\n\nnebrio: One device can use it, within 12 minutes.\nnebrio: Ctrl+C ends the code now.\nnebrio: paired: Orchard Phone (Larkspur L2). It takes the place of Old Phone.\n`)
    assert.match((await x.run(["pair", "--light"])).out, /^ ▄\n|^ {2}\n|^ ▀\n/, "drawn the other way round")
    const json = (await x.run(["pair", "--json"])).out.trim().split("\n").map((l) => JSON.parse(l))
    assert.deepEqual(json.map((l) => l.kind), ["code", "paired"])
    then = [{ kind: "code_over", because: "expired", says: "No device came within the 12 minutes this code had. Run the command again for a new one." }]
    const over = await x.run(["pair"])
    assert.equal(over.code, 1)
    assert.match(over.out, /No device came within the 12 minutes this code had\. Run the command again for a new one\.\n$/)
    then = []
    const b = x.begin(["pair"])
    while (!b.io.out().includes("Ctrl+C")) await new Promise((r) => setTimeout(r, 5))
    b.io.end()
    assert.equal(await b.done, 0)
    assert.match(b.io.out(), /the code is ended\.\n$/)
  })
})

test("`--state` names another folder for every command, and the sockets go with it", async () => {
  const w = makeWorld()
  try {
    const other = path.join(w.dir, "other")
    const lock = takeLock(other)
    assert.ok(lock.ok)
    assert.match((await run(w, ["status", "--state", other])).err, /doesn't answer yet/)
    assert.match((await run(w, ["status"])).err, /isn't running/)
    if (lock.ok) lock.lock.release()
  } finally {
    w.done()
  }
})
