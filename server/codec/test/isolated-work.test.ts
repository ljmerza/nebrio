/**
 * The work of a session on a copy: starting one, reading what it did, and bringing it (PROTOCOL.md §11.2; SAFETY.md TS-7, TS-8, TS-10, TS-11).
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readAppFrame } from "../src/index.ts"
import { answer, digestOf, type Obj, refusedAt, sample, unsent } from "./helpers.ts"

const reads = (v: unknown) => { const r = readAppFrame(JSON.stringify(v)); assert.equal(r.kind, "request", JSON.stringify(r)) }
const invalid = (v: unknown, field: string) => refusedAt(v, "invalid", field)

describe("TS-8: a session on a copy has no way into real folders", () => {
  for (const [name, at] of [["session.start.request~sealed-on-copy", "sealed.onCopy"], ["schedule.put.request~start-on-copy", "what.sealed.onCopy"]] as const) {
    test(`${name}: with write folders → invalid`, () => {
      const v = sample(name)
      reads(v)
      const sealed = v.sealed ?? v.what.sealed
      sealed.writeFolders = ["/home/priya/code/choirbook"]
      invalid(v, at)
      sealed.onCopy = false
      reads(v)
      sealed.onCopy = true
      sealed.writeFolders = []
      reads(v)
      sealed.onCopy = "yes"
      invalid(v, at)
    })
  }
})

describe("TS-7, TS-11: what a copy's work says of its marked files", () => {
  const work = (change: (w: Obj) => void, name = "sealed.work.read.answer") => {
    const a = sample(name)
    change(a.ok)
    return answer(a)
  }
  test("a marked file after one without a mark → error", () => {
    unsent(work((w) => { w.files.push(w.files.shift()) }), "$.ok.files[5]")
  })
  test("the project's list changed and not marked protected → error, also when it was moved away", () => {
    const list = { path: ".nebrio/protected", how: "removed", binary: false, closed: false, committed: true, marks: [] }
    unsent(work((w) => { w.files.push(list) }), "$.ok.files[6].marks")
    unsent(work((w) => { w.files.push({ ...list, path: "x", from: ".nebrio/protected", how: "moved" }) }), "$.ok.files[6].marks")
    unsent(work((w) => { w.files.unshift({ ...list, marks: [{ kind: "agents_read", says: "x" }] }) }), "$.ok.files[0].marks")
    assert.ok(work((w) => { w.files.unshift({ ...list, marks: [{ kind: "protected", says: "x" }] }); w.filesTotal++ })())
  })
  test("a list that couldn't be read marks every file", () => {
    unsent(work((w) => { w.protectedList = { kind: "unreadable", says: "x" } }), "$.ok.files[3].marks")
    assert.ok(work(() => {}, "sealed.work.read.answer~cut-short")())
  })
  test("a closed file has no counts", () => {
    unsent(work((w) => { w.files[4].added = 1 }), "$.ok.files[4].added")
  })
  test("totals smaller than what is listed → error", () => {
    unsent(work((w) => { w.filesTotal = 2 }), "$.ok.filesTotal")
    unsent(work((w) => { w.commitsTotal = 0 }), "$.ok.commitsTotal")
  })
  test("TS-10: a real folder with changes in the same files is never said to be fit to lay on", () => {
    for (const state of ["as_it_was", "moved_on"]) {
      unsent(work((w) => { w.real.state = state }, "sealed.work.read.answer~same-files"), "$.ok.real.state")
    }
    unsent(work((w) => { w.real.state = "as_it_was" }, "sealed.work.read.answer~moved-on"), "$.ok.real.state")
    unsent(work((w) => { w.real.sameFilesTotal = 0 }, "sealed.work.read.answer~same-files"), "$.ok.real.sameFilesTotal")
  })
  test("TS-10: folder_changed says how the folder stands; no other refusal does", () => {
    const a = sample("sealed.work.bring.answer~same-files")
    const real = a.refused.realFolder
    delete a.refused.realFolder
    unsent(answer(a), "$.refused.realFolder")
    const b = sample("sealed.work.bring.answer~stale")
    b.refused.realFolder = real
    unsent(answer(b), "$.refused.realFolder")
  })
})

describe("TS-10: bringing names exactly what was seen", () => {
  test("without the digest or the real folder's mark, or with a short digest → invalid", () => {
    for (const k of ["digest", "how", "realMark"]) {
      const v = sample("sealed.work.bring.request")
      delete v[k]
      invalid(v, k)
    }
    invalid({ ...sample("sealed.work.bring.request"), digest: "ede70a" }, "digest")
    invalid({ ...sample("sealed.work.bring.request"), realMark: "" }, "realMark")
  })
  test("another way, another leaveOut, another digest → another request digest, so a yes given before doesn't fit", () => {
    const digest = (change: (v: Obj) => void) => { const v = sample("sealed.work.bring.request"); change(v); return digestOf(v) }
    const same = digest(() => {})
    assert.equal(digest((v) => { v.requestId = "other"; v.confirmed = ["cf-bring-1"] }), same)
    const others = [
      digest((v) => { v.how.leaveOut = [] }), digest((v) => { v.how = { kind: "branch", name: "b" } }),
      digest((v) => { v.realMark = "rm-other" }), digest((v) => { v.digest = "0".repeat(64) }),
    ]
    assert.equal(new Set([same, ...others]).size, 5)
  })
  test("a branch name git couldn't take, or that could pass for something else → invalid", () => {
    const branch = (name: string) => ({ ...sample("sealed.work.bring.request~branch"), how: { kind: "branch", name } })
    for (const good of ["@x", "a.b", "fix-1", "isolated/sort-photos", "v1.0", "ünï/日本"]) reads(branch(good))
    for (const bad of ["-D", ".a", "/a", "@", "a b", "a*", "a.", "a..b", "a.lock", "a.lock/b", "a/", "a/.b", "a//b", "a:b", "a?", "a@{1}", "a[b", "a\\b", "a\nb", "a\u0007", "a\u007F", "a\u202Eb", "a^", "a~1", "HEAD"]) {
      invalid(branch(bad), "how.name")
    }
    invalid(branch(""), "how.name")
    invalid(branch("b".repeat(201)), "how.name")
  })
})
