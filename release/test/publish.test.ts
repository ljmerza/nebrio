/** The last job: it trusts nothing that is handed to it, and what breaks off leaves nothing behind that anybody sees. */
import assert from "node:assert/strict"
import { appendFileSync, cpSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, before, beforeEach, describe, test } from "node:test"
import { tagOf } from "../src/files.ts"
import { gather, sumOf } from "../src/gather.ts"
import { Host } from "../src/host.ts"
import { NOTES_MOST } from "../src/numbers.ts"
import { judge, publish } from "../src/publish.ts"
import { NUMBER } from "./code-host.ts"
import { ofRelease, put, RUN, SHA, told, world, type World } from "./world.ts"

const V = "1.0.0"

describe("the last job", { timeout: RUN.timeout }, () => {
  let w: World
  let kept = ""
  let folder = ""
  const ends: (() => void)[] = []
  const env = (o: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ GITHUB_REF: "refs/heads/main", GITHUB_SHA: SHA, GITHUB_API_URL: w.host.url, GITHUB_TOKEN: "made-up-token-that-writes", ...o })
  const go = (o?: NodeJS.ProcessEnv): Promise<void> => publish(w.repository, folder, () => {}, env(o))
  before(async () => {
    w = await world({ after: (f: () => void) => void ends.push(f) } as never)
    kept = join(w.at, "kept")
    const r = await w.run({ keep: kept })
    assert.equal(r.publishedNow, 1, told(r))
  }, { timeout: RUN.timeout })
  after(() => ends.reverse().forEach((f) => f()))
  let n = 0
  beforeEach(() => {
    folder = join(w.at, `whole-${++n}`)
    cpSync(join(kept, "whole"), folder, { recursive: true })
    w.host.releases.length = 0
    w.host.tags.clear()
    w.host.asked.length = 0
    w.host.spoils = w.host.breaksAt = undefined
  })
  const untouched = (): void => {
    assert.equal(w.host.releases.length, 0)
    assert.deepEqual(w.host.asked.filter((a) => !a.startsWith("GET ")), [])
  }

  test("what was put together is right as it is, and goes out", async () => {
    assert.deepEqual(judge(folder, V), [])
    await go()
    assert.equal(w.host.published.length, 1)
  })

  test("TS-120: a file that no test has installed doesn't go out: no mark, or the mark of another file", async () => {
    const mark = `nebrio-phone-${V}.apk@android`
    rmSync(join(folder, "tried", mark))
    await assert.rejects(go(), /nebrio-phone-1\.0\.0\.apk was never installed on android/)
    writeFileSync(join(folder, "tried", mark), "0".repeat(64))
    await assert.rejects(go(), /was never installed on android/)
    rmSync(join(folder, "tried", `nebrio-host-${V}-mac.pkg@mac-arm64`))
    await assert.rejects(go(), /nebrio-host-1\.0\.0-mac\.pkg was never installed on mac-arm64/)
    untouched()
  })

  test("CS-51: a file that was changed on the way, one more or one less doesn't go out", async () => {
    const files = join(folder, "files")
    const phone = join(files, `nebrio-phone-${V}.apk`)
    const was = readFileSync(phone)
    // Longer, and of the same length with one bit another.
    const other = Buffer.from(was)
    other[other.length >> 1]! ^= 1
    for (const is of [Buffer.concat([was, Buffer.from("x")]), other]) {
      writeFileSync(phone, is)
      await assert.rejects(go(), /nebrio-phone-1\.0\.0\.apk isn't the file/)
    }
    writeFileSync(phone, was)
    put(join(files, "extra.txt"), "x")
    await assert.rejects(go(), /the files aren't those/)
    rmSync(join(files, "extra.txt"))
    renameSync(join(files, "install-host.sh"), join(folder, "elsewhere"))
    await assert.rejects(go(), /Nothing was published/)
    renameSync(join(folder, "elsewhere"), join(files, "install-host.sh"))
    appendFileSync(join(files, "SHA256SUMS"), "\n")
    await assert.rejects(go(), /SHA256SUMS doesn't say/)
    untouched()
  })

  test("a list that keeps quiet about what is missing doesn't go out, nor one without what is needed", async () => {
    const files = join(folder, "files")
    const at = join(files, "nebrio-release.json")
    const without = (name: string): void => {
      const m = JSON.parse(readFileSync(at, "utf8")) as { files: { name: string; sha256: string }[]; unsigned: string[] }
      m.files = m.files.filter((f) => f.name !== name)
      m.unsigned = m.unsigned.filter((u) => u !== name)
      writeFileSync(at, JSON.stringify(m))
      writeFileSync(join(files, "SHA256SUMS"), m.files.map((f) => `${f.sha256}  ${f.name}\n`).join(""))
      rmSync(join(files, name))
    }
    without(`nebrio-desktop-${V}-windows-x86_64.msi`)
    await assert.rejects(go(), /windows-x86_64\.msi is missing, and nebrio-release\.json doesn't say why/)
    without("install-host.sh")
    await assert.rejects(go(), /install-host\.sh is missing, and without it there is no release/)
    untouched()
  })

  test("a list of another version, another branch, or no commit: nothing goes out", async () => {
    await assert.rejects(go({ GITHUB_REF: "refs/heads/pears" }), /published from the main branch only/)
    await assert.rejects(go({ GITHUB_SHA: "main" }), /names no commit/)
    assert.match(judge(folder, "1.0.1").join("\n"), /is of 1\.0\.0, and version\.json says 1\.0\.1/)
    untouched()
  })

  test("CS-52: a number that was published meanwhile isn't used a second time, and what lies there stays as it is", async () => {
    w.host.was(tagOf(V), { "nebrio-release.json": Buffer.from("{}") })
    const was = w.host.picture()
    await assert.rejects(go(), /1\.0\.0 is published already/)
    w.host.releases[0]!.tag = "v1.0.7"
    const then = w.host.picture()
    await assert.rejects(go(), /1\.0\.7 is published already/)
    assert.notEqual(then, was)
    assert.equal(w.host.picture(), then)
  })

  test("a run that breaks off leaves a draft, which nobody sees; the next one takes it away and publishes", async () => {
    w.host.breaksAt = `nebrio-host-${V}.tar.gz`
    await assert.rejects(go())
    assert.deepEqual(w.host.releases.map((r) => r.draft), [true])
    assert.equal(w.host.tags.size, 0)
    w.host.breaksAt = undefined
    await go()
    assert.deepEqual(w.host.releases.map((r) => r.draft), [false])
    assert.equal(ofRelease(w).names.length, readdirSync(join(folder, "files")).length)
  })

  test("what arrives otherwise than it was sent stays a draft", async () => {
    w.host.spoils = `nebrio-phone-${V}.apk`
    await assert.rejects(go(), /holds something else than was sent \(nebrio-phone-1\.0\.0\.apk\)/)
    assert.equal(w.host.published.length, 0)
  })

  test("without the right to write nothing is there afterwards", async () => {
    await assert.rejects(go({ GITHUB_TOKEN: "made-up-token-that-reads" }), /403/)
    assert.equal(w.host.releases.length, 0)
  })

  test("what is published can't be changed, deleted or added to with what this has, even by mistake", async () => {
    const was = w.host.was("v2.9.4", { "x.txt": Buffer.from("x") })
    const picture = w.host.picture()
    const host = new Host({ api: w.host.url, number: NUMBER, token: "made-up-token-that-writes" })
    await assert.rejects(host.deleteDraft(was.id), /nothing published is ever changed/)
    await assert.rejects(host.publish(was.id), /nothing published is ever changed/)
    await assert.rejects(host.upload({ id: was.id, tag_name: "v2.9.4", draft: true, prerelease: false, body: "", upload_url: `${w.host.url}/uploads/${was.id}/assets` }, "y.txt", join(folder, "notes.md")), /nothing published is ever changed/)
    assert.equal(w.host.picture(), picture)
  })

  test("TS-124: the code host is asked by the repository's number, and a redirect isn't followed", async () => {
    await go()
    assert.ok(w.host.asked.every((a) => new RegExp(`^\\w+ (/repositories/${NUMBER}(/|$)|/uploads/)`).test(a)), w.host.asked.join("\n"))
    const { createServer } = await import("node:http")
    const leads = createServer((_, r) => void r.writeHead(301, { location: `${w.host.url}/repositories/${NUMBER}` }).end())
    await new Promise<void>((d) => leads.listen(0, "127.0.0.1", d))
    try {
      const { port } = leads.address() as { port: number }
      await assert.rejects(new Host({ api: `http://127.0.0.1:${port}`, number: NUMBER, token: "" }).name(), /redirect/)
    } finally {
      leads.close()
    }
  })

  // ---- Put together ----------------------------------------------------------------------------------------------------

  /** What the jobs before handed over. */
  function handed(): { made: string; tried: string } {
    const made = join(w.at, `made-${n}`)
    cpSync(join(kept, "made"), made, { recursive: true })
    return { made, tried: join(folder, "tried") }
  }
  const together = (h: { made: string; tried: string }): ReturnType<typeof gather> => gather({ root: w.repository, ...h, out: join(w.at, `out-${n}`), final: true, now: 1_797_152_400_000 })

  test("a file of a name that is none of a release's ends it, and so does one without its notices", () => {
    const h = handed()
    put(join(h.made, `nebrio-v${V}.apk`), "x")
    assert.throws(() => together(h), /no files of a release, by their names: nebrio-v1\.0\.0\.apk/)
    rmSync(join(h.made, `nebrio-v${V}.apk`))
    rmSync(join(h.made, "notices/nebrio-phone"), { recursive: true })
    assert.throws(() => together(h), /came without its notices \(notices\/nebrio-phone\/\)/)
  })

  test("what nobody says was signed counts as not signed", () => {
    const h = handed()
    const name = `nebrio-desktop-${V}-mac-arm64.dmg`
    put(join(h.made, "signed", name), "")
    const m = together(h)
    assert.ok(!m.unsigned.includes(name))
    assert.ok(m.unsigned.includes(`nebrio-desktop-${V}-mac-x86_64.dmg`))
    assert.equal(m.files.find((f) => f.name === name)!.sha256, sumOf(join(h.made, name)))
  })

  test("NS-26: notes longer than a server shows are refused before anything goes out", () => {
    const h = handed()
    const at = join(w.repository, `release/notes/${V}.md`)
    const was = readFileSync(at)
    try {
      writeFileSync(at, "o".repeat(NOTES_MOST + 1))
      assert.throws(() => together(h), /servers show 20000; shorten/)
    } finally {
      writeFileSync(at, was)
    }
  })
})
