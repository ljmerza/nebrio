/**
 * GET /v1/files/content (PROTOCOL §2.4, C-43): strong ETag, every range form, If-Range, a file changed between parts and
 * in the middle of one, refusals; through the given way in.
 */
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { asAttachment, wanted } from "../src/download.ts"
import { makeWorld, type World } from "./helpers/world.ts"

describe("what is asked for, and what it is called", () => {
  test("every form of a range, of a file of 100 bytes", () => {
    const some = (from: number, to: number) => ({ from, to, all: false })
    const all = { from: 0, to: 100, all: true }
    const rows: [string | undefined, ReturnType<typeof wanted>][] = [
      [undefined, all], ["bytes=0-9", some(0, 10)], ["bytes=90-", some(90, 100)], ["bytes=-10", some(90, 100)], ["bytes=-500", some(0, 100)], ["bytes=50-5000", some(50, 100)], ["Bytes = 4 - 4", some(4, 5)],
      ["bytes=100-", "past_the_end"], ["bytes=100-200", "past_the_end"], ["bytes=-0", "past_the_end"], [`bytes=${"9".repeat(400)}-`, "past_the_end"],
      // Several, backwards ones and other units are answered with the whole file.
      ["bytes=0-1,5-6", all], ["bytes=9-3", all], ["items=0-3", all], ["bytes=abc", all], ["bytes=-", all],
    ]
    for (const [range, what] of rows) assert.deepEqual(wanted(range, 100), what, range)
    assert.equal(wanted("bytes=0-0", 0), "past_the_end")
  })

  test("a file's name goes in content-disposition safely", () => {
    assert.equal(asAttachment("Lied (alt) \"für zwei\"*'\r\n.pdf"), "attachment; filename=\"Lied__alt___f_r_zwei_____.pdf\"; filename*=UTF-8''Lied%20%28alt%29%20%22f%C3%BCr%20zwei%22%2A%27%0D%0A.pdf")
    assert.match(asAttachment("half \ud83c"), /%EF%BF%BD$/, "half a pair is no letter")
  })
})

describe("downloads through the way in", { timeout: 120_000 }, () => {
  let w: World
  let file: string
  let bytes: Buffer
  let midway: (() => Promise<void>) | null = null
  before(async () => {
    w = await makeWorld({ test: { afterChunk: async () => { if (midway) await midway() } } })
    const proj = path.join(w.projects, "orchard")
    await fsp.mkdir(proj, { recursive: true })
    file = path.join(proj, "build.zip")
    bytes = randomBytes(300 * 1024)
    await fsp.writeFile(file, bytes)
  })
  after(async () => {
    await w.close()
  })
  const url = (p: string) => `/v1/files/content?path=${encodeURIComponent(p)}`

  test("the whole file with a strong ETag and accept-ranges", async () => {
    const a = await w.http("GET", url(file))
    assert.equal(a.status, 200)
    assert.deepEqual(a.body, bytes)
    assert.match(String(a.headers["etag"]), /^"[0-9a-f]{40}"$/)
    assert.equal(a.headers["accept-ranges"], "bytes")
    assert.equal(a.headers["content-length"], String(bytes.length))
    assert.match(String(a.headers["content-disposition"]), /^attachment/)
  })

  test("every range answers 206 with the right bytes; If-Range with the same ETag goes on", async () => {
    const first = await w.http("GET", url(file))
    const etag = String(first.headers["etag"])
    const cases: [string, number, number][] = [
      ["bytes=0-99", 0, 99],
      ["bytes=100000-", 100000, bytes.length - 1],
      ["bytes=-1000", bytes.length - 1000, bytes.length - 1],
      ["bytes=200000-999999999", 200000, bytes.length - 1],
    ]
    for (const [range, start, end] of cases) {
      const a = await w.http("GET", url(file), { headers: { range, "if-range": etag } })
      assert.equal(a.status, 206, range)
      assert.equal(a.headers["content-range"], `bytes ${start}-${end}/${bytes.length}`)
      assert.deepEqual(a.body, bytes.subarray(start, end + 1), range)
      assert.equal(a.headers["etag"], etag)
    }
    const many = await w.http("GET", url(file), { headers: { range: "bytes=0-1,5-6" } })
    assert.equal(many.status, 200)
    assert.equal(many.body.length, bytes.length)
  })

  test("asked for bytes behind the end, it answers 416 and says how long the file is", async () => {
    const a = await w.http("GET", url(file), { headers: { range: `bytes=${bytes.length}-` } })
    assert.equal(a.status, 416)
    assert.equal(a.headers["content-range"], `bytes */${bytes.length}`)
    assert.equal(a.json().cause, "invalid")
  })

  test("rebuilt between parts — If-Range with the old ETag gets the whole new file (200), never half-and-half", async () => {
    const first = await w.http("GET", url(file), { headers: { range: "bytes=0-1023" } })
    assert.equal(first.status, 206)
    const old = String(first.headers["etag"])
    bytes = randomBytes(310 * 1024)
    await fsp.writeFile(file, bytes)
    const rest = await w.http("GET", url(file), { headers: { range: "bytes=1024-", "if-range": old } })
    assert.equal(rest.status, 200)
    assert.deepEqual(rest.body, bytes)
    assert.notEqual(rest.headers["etag"], old)
    // An If-Range date is never taken as a match.
    const dated = await w.http("GET", url(file), { headers: { range: "bytes=0-9", "if-range": "Wed, 21 Oct 2015 07:28:00 GMT" } })
    assert.equal(dated.status, 200)
  })

  test("a file changed in the middle of a part cuts the connection rather than send a mix", async () => {
    let n = 0
    midway = async () => {
      if (++n === 1) await fsp.appendFile(file, "more")
    }
    let short = false
    try {
      const a = await w.http("GET", url(file))
      short = a.body.length < bytes.length
    } catch {
      short = true
    }
    midway = null
    assert.equal(short, true)
    bytes = await fsp.readFile(file)
  })

  test("CS-42, CS-41: locked, outside and missing files are refused before any byte", async () => {
    const env = path.join(w.projects, "orchard", ".env")
    await fsp.writeFile(env, "PRESS_KEY=under the cider barrel")
    const a = await w.http("GET", url(env))
    assert.equal(a.status, 403)
    assert.equal(a.json().file.why, "kept_shut")
    const b = await w.http("GET", url("/etc/passwd"))
    assert.equal(b.status, 403)
    assert.equal(b.json().file.why, "kept_shut")
    const c = await w.http("GET", url(path.join(w.projects, "nothing")))
    assert.equal(c.json().file.why, "in_words")
    const d = await w.http("GET", "/v1/files/content?path=relative")
    assert.equal(d.status, 400)
    const e = await w.http("GET", `${url(file)}&path=${encodeURIComponent(file)}`)
    assert.equal(e.status, 400, "one path only")
    const link = path.join(w.projects, "orchard", "pw")
    await fsp.symlink("/etc/passwd", link)
    const f = await w.http("GET", url(link))
    assert.equal(f.status, 403)
  })

  test("a download needs the device's credential", async () => {
    const other = { ...w.devices[0]!, word: "wrong" }
    const a = await w.http("GET", url(file), { device: other })
    assert.equal(a.status, 401)
  })
})
