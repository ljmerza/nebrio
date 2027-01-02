/** The action begun where there may be no release: it ends in its first job, says everything that is wrong, and nothing was written anywhere. */
import assert from "node:assert/strict"
import { rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, before, describe, test } from "node:test"
import { OWNER, put, RUN, world, type World } from "./world.ts"

describe("no release may begin", { timeout: 2 * RUN.timeout }, () => {
  let w: World
  const ends: (() => void)[] = []
  before(async () => void (w = await world({ after: (f: () => void) => void ends.push(f) } as never)))
  after(() => ends.reverse().forEach((f) => f()))

  /** Runs, and holds that nothing but the first job ran and nothing was written. */
  async function refused(says: RegExp[], o: Parameters<World["run"]>[0] = {}): Promise<string> {
    const was = w.host.picture()
    const tags = [...w.host.tags]
    w.host.asked.length = 0
    const r = await w.run(o)
    assert.equal(r.outcome("begin"), "failure")
    assert.deepEqual(r.jobs.filter((j) => j.job !== "begin" && j.outcome !== "skipped"), [])
    assert.equal(w.host.picture(), was)
    assert.deepEqual([...w.host.tags], tags)
    assert.ok(w.host.asked.every((a) => a.startsWith("GET ")))
    for (const s of says) assert.match(r.log("begin"), s)
    assert.equal(/^- /gm[Symbol.match](r.log("begin"))?.length, says.length, r.log("begin"))
    return r.log("begin")
  }
  /** With a file of the repository changed for one run. */
  async function having(path: string, value: unknown, f: () => Promise<unknown>): Promise<void> {
    const { readFileSync } = await import("node:fs")
    const at = join(w.repository, path)
    const was = readFileSync(at)
    if (value === undefined) rmSync(at)
    else put(at, typeof value === "string" ? value : JSON.stringify(value))
    try {
      await f()
    } finally {
      writeFileSync(at, was)
    }
  }
  const owner = async (change: Record<string, unknown>, says: RegExp): Promise<void> => {
    const { readFileSync } = await import("node:fs")
    const is = JSON.parse(readFileSync(join(w.repository, "release/owner.json"), "utf8")) as object
    await having("release/owner.json", { ...is, ...change }, () => refused([says]))
  }

  test("on another branch, and on a tag", async () => {
    await refused([/this is refs\/heads\/pears; a release is made from the main branch only/], { ref: "refs/heads/pears" })
    await refused([/this is refs\/tags\/main; /], { ref: "refs/tags/main" })
  })
  test("while the owner hasn't named the repository, everything else that is missing is said in the same breath", async () => {
    await having("server/upkeep/releases.json", { repository: "", number: 0 }, () =>
      having("release/owner.json", { commitAddress: "", phoneCertificate: "" }, () =>
        refused([/"repository" is empty/, /"number" is empty/, /"commitAddress" is empty/, /"phoneCertificate" holds no SHA-256 of a certificate/])))
  })
  test("TS-124: in another repository than the one servers look into: by its name, and by its number", async () => {
    await refused([/this runs in somebody\/else, and servers look for releases in/], { repository: "somebody/else" })
    await refused([/this repository has the number 5, and servers take only releases of number/], { repositoryId: "5" })
  })
  test("with a number that is used, or one below, or a tag of that name", async () => {
    const r = w.host.was("v1.0.0", { "nebrio-release.json": Buffer.from("{}") })
    await refused([/1\.0\.0 is published already; the number only grows/, /there is a tag v1\.0\.0 already/])
    w.host.tags.delete("v1.0.0")
    r.tag = "v1.0.1"
    await refused([/version\.json says 1\.0\.0, and 1\.0\.1 is published already/])
    // The older Nebrio's, higher and in the same repository, is no release of this one: only the tag is in the way here.
    r.assets.length = 0
    r.tag = "v2.9.4"
    w.host.tags.add("v1.0.0")
    await refused([/there is a tag v1\.0\.0 already; a version is released once/])
    w.host.releases.length = 0
    w.host.tags.clear()
    w.host.tags.add("v1.0.0")
    await refused([/there is a tag v1\.0\.0 already; a version is released once/])
    w.host.tags.clear()
  })
  test("with a certificate that is none, and without who looks after the packages, a pinned Node, a licence, or notes", async () => {
    await owner({ phoneCertificate: "AB" }, /"phoneCertificate" holds no SHA-256 of a certificate/)
    await having("package/maker.json", { maintainer: "" }, () => refused([/names nobody who looks after the packages/]))
    await having("package/node.json", { version: "", sums: {} }, () => refused([/names no Node/]))
    await having("notices/own-licence.json", {}, () => refused([/names no licence/]))
    await having("release/notes/1.0.0.md", undefined, () => refused([/release\/notes\/1\.0\.0\.md isn't there/]))
    await having("release/notes/1.0.0.md", " \n", () => refused([/release\/notes\/1\.0\.0\.md is empty/]))
  })
  test("with commits of another address, which isn't written into the log", async () => {
    await having("../addresses", `${OWNER}\nsomebody@home.example\nnoreply@github.com\n`, async () => {
      assert.ok(!(await refused([/commits carry 1 other address than the owner's/])).includes("somebody@home.example"))
    })
  })
})
