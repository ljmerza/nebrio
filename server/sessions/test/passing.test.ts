/** TS-151: whatever a session, its repository or its agent puts into a card, one field that doesn't pass never keeps the rest of it from the phone, and that something is gone is said. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { listSamples, loadSample } from "../../codec/src/testing/index.ts"
import { writeEvent, type SessionActivity, type SessionSummary } from "../../codec/src/index.ts"
import { leftOutSays, passingActivity, passingSummary } from "../src/passing.ts"
import { sealedOf } from "../src/summary.ts"
import { guard, shownName } from "../src/guard.ts"
import { FakeApp, uuid, World } from "./helpers/world.ts"

type Json = Record<string, any>
/** The byte 0xFF of a file's name, as the server keeps it. */
const BYTE = "\udcff"
const NAME = `caf${BYTE}.sh`
const SEEN = "caf⟨U+DCFF⟩.sh"
const LIMIT = { timeout: 60_000 }

async function running(w: World, n = 1): Promise<string> {
  const id = uuid(n)
  const f = await w.makeFolder(`p${n}`)
  await w.claudeRunning(5000 + n, id, f, { status: "idle" })
  await w.claudeConvo(id, f, { turn: { kind: "closed", startedAt: w.time.now - 1000, endedAt: w.time.now, how: "done" } } as never)
  return id
}

test("a file name that is no UTF-8: the card has the look and the list of what was set aside, for a phone that is there and for one that comes anew", LIMIT, async () => {
  const w = await World.make()
  try {
    const id = await running(w)
    await mkdir(join(w.root, "state", "sealed"), { recursive: true, mode: 0o700 })
    // Its record is JSON, which carries the half as `\\udcff`.
    await writeFile(join(w.root, "state", "sealed", `${id}.json`), JSON.stringify({
      format: 1, sessionId: id, network: "internet_only", writeFolder: "/w", readFolders: [], overBecause: "finished",
      setAside: [{ id: "f1", originalPath: `/w/.git/hooks/${NAME}`, storedAs: "x-f1", why: "git_hook", at: 5 }, { id: "f2", originalPath: "/w/.envrc", storedAs: "x-f2", why: "git_hook", at: 5 }],
      look: { kind: "found", at: 6, findings: [{ path: NAME, kind: "runs_by_itself", says: `It would run ${NAME}.` }] },
    }), { mode: 0o600 })
    await w.start()
    const later = new FakeApp(w.core!, "dev-later")
    await w.settle()
    for (const app of [w.app!, later]) {
      const { sealed } = app.sessions.get(id) as Json
      assert.deepEqual(sealed.setAside.map((f: Json) => f.path), [`/w/.git/hooks/${SEEN}`, "/w/.envrc"])
      assert.deepEqual([sealed.look.kind, sealed.look.findings.map((f: Json) => [f.path, f.says])], ["found", [[SEEN, `It would run ${SEEN}.`]]])
    }
    assert.deepEqual([w.problems.filter((p) => p.kind === "summary_refused"), w.leftOut], [[], []])
  } finally {
    await w.close()
  }
})

test("every guarded text and name of a card shows a byte that is no letter by its number", () => {
  assert.deepEqual([shownName(NAME, 80), guard(NAME, 80).text], [SEEN, SEEN])
  assert.equal(shownName("\ud83d\ude80", 80), "\ud83d\ude80", "a whole pair is a letter")
  const all = sealedOf({
    network: "internet_only", setAside: [{ id: "a", path: NAME, why: "git_hook", at: 1 }], writeFolders: [`/${NAME}`], copy: { real: `/${NAME}`, beganAtCommit: "0".repeat(40), beganOnBranch: NAME, brought: { how: "branch", branch: NAME, at: 1 } }, preset: NAME,
    answeredAlone: [{ question: { text: NAME, cut: false, covered: false, cleaned: false }, choice: { text: NAME, cut: false, covered: false, cleaned: false }, at: 1, how: "beforehand" }],
    leftWork: { kind: "not_kept", says: NAME },
  } as never)
  assert.ok(JSON.stringify(all).isWellFormed() && !/\\ud[c-f]/i.test(JSON.stringify(all)), JSON.stringify(all))
  assert.ok(JSON.stringify(all).split(SEEN).length > 6)
})

test("one finding or one file on the list that can't be sent costs itself alone, and the look isn't said to be whole", () => {
  const finding = { path: "a", kind: "link_out", says: "Out." }
  const gone: string[] = []
  const one = sealedOf({ network: "internet_only", setAside: [], look: { kind: "found", at: 3, findings: [finding, { ...finding, kind: "nobody-knows" }] } } as never, (f) => gone.push(f))
  assert.deepEqual(one!.look, { kind: "incomplete", why: "unreadable", findings: [finding], at: 3 })
  const file = { id: "f", path: "a", why: "git_hook", at: 1 }
  const two = sealedOf({ network: "internet_only", setAside: [file, { ...file, why: 7 as never }, { ...file, id: "" }, { ...file, extra: 1 }], look: { kind: "nothing_found", at: 3 } } as never, (f) => gone.push(f))
  assert.deepEqual(two!.setAside[0], file)
  assert.deepEqual(two!.look, { kind: "incomplete", why: "unreadable", findings: [], at: 3 })
  assert.deepEqual([...new Set(gone)], ["look", "setAside"])
})

// ---- Every place there is, each way to be wrong

const bad: [string, unknown][] = [["half a character", `x${BYTE}`], ["nothing a message carries", () => 1], ["another kind of thing", { surprise: true }], ["far too long", "x".repeat(2_000_000)], ["no number", Number.NaN], ["not there", undefined]]
/** Each place of a value, by the steps to it. */
function* places(v: unknown, at: (string | number)[] = []): Generator<(string | number)[]> {
  if (at.length > 0) yield at
  if (Array.isArray(v)) for (const [i, x] of v.entries()) yield* places(x, [...at, i])
  else if (typeof v === "object" && v !== null) for (const [k, x] of Object.entries(v)) yield* places(x, [...at, k])
}
function put(v: unknown, at: (string | number)[], x: unknown): any {
  const out = structuredClone(v) as any
  let o = out
  for (const s of at.slice(0, -1)) o = o[s]
  o[at.at(-1)!] = x
  return out
}
const fields = (v: object): string[] => Object.keys(v)

test("whichever field of a card is wrong, and however: a card goes out, everything else in it as it was, and what went is named", LIMIT, () => {
  const names = listSamples("session_changed").map((s: any) => (typeof s === "string" ? s : s.name) as string).filter((n) => !n.includes("unknown"))
  assert.ok(names.length > 10)
  let n = 0
  for (const name of names) {
    const session = (loadSample(name).value as Json).session as SessionSummary
    writeEvent({ type: "session_changed", seq: 1, session })
    for (const at of places(session)) {
      // By its id and its agent a card is found; both are the server's own.
      if (["agent", "caution", "control", "id", "place", "provider", "shortId"].includes(String(at[0]))) continue
      const [, x] = bad[n++ % bad.length]!
      const wrong = put(session, at, x)
      const { value, left } = passingSummary(wrong)
      assert.doesNotThrow(() => writeEvent({ type: "session_changed", seq: 1, session: value }))
      // A question of the agent's own is only there for an isolated session, and some say what others stand on: those may go along.
      assert.ok(left.every((f) => f === String(at[0]) || at[0] === "sealed" || at[0] === "state"), `${name} ${at.join(".")}: ${left}`)
      assert.equal(value.sealed !== undefined, wrong.sealed !== undefined, "an isolated session is one")
      for (const f of fields(session)) if (f !== at[0] && !left.includes(f)) assert.deepEqual((value as Json)[f], (session as Json)[f], `${name}: ${f} stays when ${at.join(".")} is wrong`)
    }
  }
  assert.ok(n > 1000, String(n))
})

test("the same for what a session does; and of a list only the wrong entry goes", LIMIT, () => {
  const name = listSamples("session_activity").map((s: any) => (typeof s === "string" ? s : s.name) as string)[0]!
  const activity = (loadSample(name).value as Json).activity as SessionActivity
  let n = 0
  for (const at of places(activity)) for (const [, x] of bad) {
    const { value } = passingActivity("s1", put(activity, at, x))
    assert.doesNotThrow(() => writeEvent({ type: "session_activity", seq: 1, sessionId: "s1", activity: value }))
    for (const f of fields(activity)) if (f !== at[0]) assert.deepEqual((value as Json)[f], (activity as Json)[f])
    n++
  }
  assert.ok(n > 20)
  const flow = (runId: string, name: string) => ({ runId, name, stage: "s", running: 1, done: 0, failed: 0 })
  const some = passingActivity("s1", { helpers: [], workflows: [flow("1", "a"), flow("2", "x".repeat(500)), flow("3", "c"), flow("4", "x".repeat(500))] })
  assert.deepEqual([some.value.workflows.map((x) => x.name), some.left], [["a", "c"], ["workflows"]])
})

test("a card that lost something goes out, and it is said to the person once for each thing, and again for another", LIMIT, async () => {
  const w = await World.make()
  try {
    const id = await running(w)
    await w.start()
    const refused = { id: "q1", text: { text: "Which row first?", cut: false, covered: false, cleaned: false }, at: Number.NaN }
    w.watcher.part(id, "queue", [refused] as never)
    await w.look()
    const card = w.app!.sessions.get(id)!
    assert.deepEqual(card.queue, [])
    assert.equal(w.watcher.get(id)!.summary.queue.length, 1, "whoever decides something by it has it whole")
    assert.equal(w.leftOut.length, 1)
    assert.match(w.leftOut[0]!, /waiting message/)
    assert.ok(w.leftOut[0]!.length <= 500)
    w.watcher.part(id, "queue", [refused, refused] as never)
    await w.look()
    assert.equal(w.leftOut.length, 1)
    assert.ok(w.problems.some((p) => p.kind === "summary_refused"))
    // The world takes none for granted.
    w.problems.length = 0
  } finally {
    await w.close()
  }
  assert.equal(leftOutSays("Prune", ["sealed", "repo"]), "Something of the session “Prune” couldn't be sent to your devices and was left out: what is known of its isolation and its repository. The session itself goes on; at the computer you see all of it.")
  assert.ok(leftOutSays("x".repeat(400), ["a", "b", "name", "project", "state", "asks", "menu", "queue", "sealed", "lastWords", "pullRequests", "repo", "stop", "model"]).length <= 500)
})
