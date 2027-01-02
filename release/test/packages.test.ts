/** The whole action when something can't be made, or doesn't pass its try. */
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { releaseFiles } from "../src/files.ts"
import { ofRelease, RUN, told, world } from "./world.ts"

const V = "1.0.0"
const PAIR = { concurrency: 2, timeout: 20 * RUN.timeout }
const MOST = 2
/** What can be left out and is made by itself. */
const OPTIONAL = releaseFiles(V).filter((f) => !f.needed && !f.madeLast).map((f) => f.name)
const LINE = "install-desktop.sh"
/** It is what the one line for the desktop app is tried with. */
const FOR_LINE = `nebrio-desktop-${V}-linux-x86_64.AppImage`
const title = (name: string): string => releaseFiles(V).find((f) => f.name === name)!.title

describe("what a person can do without", PAIR, () => {
  test("there are twelve such files, and the one line for the desktop app", () => assert.equal(OPTIONAL.length, 12))
  // Each of them once as what can't be made and once as what doesn't pass, two of both in a run: a run is long, and what is left out must be exactly those four.
  const at = (n: number): string => OPTIONAL[n % OPTIONAL.length]!
  for (let n = 0; n < OPTIONAL.length; n += 2) {
    const made = [at(n), at(n + 1)]
    const tried = [at(n + 5), at(n + 6)]
    test(`left out, and only they: ${made.join(", ")} (couldn't be made), ${tried.join(", ")} (didn't pass)`, RUN, async (t) => {
      const w = await world(t)
      w.fails(...made.map((m) => `made-${m}`), ...tried.map((m) => `tried-${m}`))
      const r = await w.run({ most: MOST })
      assert.equal(r.publishedNow, 1, told(r))
      const { manifest, names, notes } = ofRelease(w)
      const why = new Map<string, string>([...made.map((m) => [m, `${title(m)} couldn't be made.`] as const), ...tried.map((m) => [m, `${title(m)} didn't pass its install test.`] as const)])
      if (why.has(FOR_LINE)) why.set(LINE, `${title(LINE)} is tried with ${FOR_LINE}, which is missing too.`)
      assert.deepEqual(new Map(manifest.leftOut.map((l) => [l.name, l.why])), why)
      for (const [name, says] of why) {
        assert.ok(!names.includes(name))
        assert.ok(!manifest.files.some((f) => f.name === name))
        assert.ok(notes.includes(`\`${name}\`: ${says}`))
      }
      assert.equal(names.length, 19 - why.size)
    })
  }
  test("the one line for the desktop app doesn't pass: it is left out, and the app stays", RUN, async (t) => {
    const w = await world(t)
    w.fails("desktop-line")
    const r = await w.run({ most: MOST })
    assert.equal(r.publishedNow, 1, told(r))
    assert.deepEqual(ofRelease(w).manifest.leftOut, [{ name: LINE, why: `${title(LINE)} didn't pass its install test.` }])
  })
  test("the server's package for Macs passes on one of the two processors only: left out", RUN, async (t) => {
    const w = await world(t)
    w.fails(`tried-nebrio-host-${V}-mac.pkg@mac-x86_64`)
    const r = await w.run({ most: MOST })
    assert.equal(r.publishedNow, 1, told(r))
    assert.deepEqual(ofRelease(w).manifest.leftOut.map((l) => l.name), [`nebrio-host-${V}-mac.pkg`])
  })
  test("none of them can be made: the release still goes out, with what is needed", RUN, async (t) => {
    const w = await world(t)
    w.fails(...OPTIONAL.map((o) => `made-${o}`))
    const r = await w.run({ most: MOST })
    assert.equal(r.publishedNow, 1, told(r))
    const { manifest, names } = ofRelease(w)
    assert.deepEqual(names, [`NOTICES-${V}.tar.gz`, "SHA256SUMS", "install-host.sh", `nebrio-host-${V}.tar.gz`, `nebrio-phone-${V}.apk`, "nebrio-release.json"].sort())
    assert.deepEqual(manifest.leftOut.map((l) => l.name).sort(), [...OPTIONAL, LINE].sort())
  })
})

describe("what nobody can do without", PAIR, () => {
  for (const [what, fails, job] of [
    ["the checks don't pass", "checks", "check-server"],
    ["the terminals' part can't be built for arm64", "made-terminals-arm64", "terminals"],
    ["the phone app can't be built", "made-phone", "phone"],
    ["the phone refuses the app", "tried-phone", "try-phone"],
    ["the phone app falls over at its start", "phone-starts", "try-phone"],
    ["the one line for the server doesn't pass", "tried-install-host.sh", "whole"],
  ] as const) test(`${what}: nothing goes out, not even a draft`, RUN, async (t) => {
    const w = await world(t)
    w.fails(fails)
    const r = await w.run({ most: MOST })
    assert.equal(r.outcome(job), "failure")
    assert.equal(r.outcome("publish"), "skipped")
    assert.equal(w.host.releases.length, 0)
    assert.ok(w.host.asked.every((a) => a.startsWith("GET ")))
  })
})
