/**
 * PUT and HEAD /v1/uploads/<uploadId> (PROTOCOL §2.4, STORAGE §2.6, CS-46): whole, cut and resumed, repeated, too big,
 * too often, empty, names, other devices; the `Uploads` part other parts read; kept 90 days.
 */
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import * as fsp from "node:fs/promises"
import * as http from "node:http"
import * as path from "node:path"
import { UPLOADS } from "../src/values.ts"
import { cleanUploadName, nameInPath } from "../src/uploads.ts"
import { makeWorld, type World, type Device } from "./helpers/world.ts"

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46])

describe("cleanUploadName (CS-46)", { timeout: 120_000 }, () => {
  test("CS-46: folders, control and direction characters go; of a long name the middle goes", () => {
    assert.equal(cleanUploadName("..%2F..%2Fx"), "x")
    assert.equal(cleanUploadName("../../x"), "x")
    assert.equal(cleanUploadName("a\\b\\c.txt"), "c.txt")
    assert.equal(cleanUploadName("lighthouse.7.jpg"), "lighthouse.7.jpg")
    assert.equal(cleanUploadName("evil‮gnp.exe"), "evilgnp.exe")
    assert.equal(cleanUploadName("line\nbreak.txt"), "linebreak.txt")
    assert.equal(cleanUploadName("caf%C3%A9.txt"), "café.txt")
    const long = cleanUploadName(`${"tide tables of the northern harbours ".repeat(4)}2031-03-04_0012.tar.gz.sha256`)!
    assert.equal(long, "tide tables of the northern harbours tide ta~31-03-04_0012.tar.gz.sha256")
    assert.equal([...long].length, 72)
    assert.equal(cleanUploadName("𝄞".repeat(73)), `${"𝄞".repeat(44)}~${"𝄞".repeat(27)}`, "whole signs, never half of one")
    assert.equal(cleanUploadName("b".repeat(72)), "b".repeat(72))
    for (const bad of [undefined, "", "..", ".", "%", "%E0%A4%A", "/"]) assert.equal(cleanUploadName(bad), null, String(bad))
  })
})

describe("uploads through the way in", { timeout: 120_000 }, () => {
  let w: World
  before(async () => {
    w = await makeWorld({ test: { uploadLimits: { newPerHour: 12, putsPerMinute: 1000 } } })
  })
  after(async () => {
    await w.close()
  })

  const put = (id: string, body: Buffer, headers: Record<string, string> = {}, device?: Device) =>
    w.http("PUT", `/v1/uploads/${id}`, { body, headers: { "x-file-name": "lighthouse.7.jpg", "content-type": "image/jpeg", ...headers }, ...(device ? { device } : {}) })
  const head = async (id: string, device?: Device) => Number((await w.http("HEAD", `/v1/uploads/${id}`, device ? { device } : {})).headers["x-received"])

  test("a whole upload: answer as the sample, stored as attachments/<uploadId>/data 0600, a picture by its bytes", async () => {
    const body = Buffer.concat([JPEG, randomBytes(5000)])
    const a = await put("up-whole", body)
    assert.equal(a.status, 200)
    const ans = a.json()
    assert.deepEqual(Object.keys(ans).sort(), ["keptUntil", "name", "picture", "size", "uploadId"])
    assert.equal(ans.uploadId, "up-whole")
    assert.equal(ans.size, body.length)
    assert.equal(ans.picture, true)
    assert.equal(ans.keptUntil, w.clock.now() + 90 * 86_400_000)
    const data = path.join(w.stateRoot, "attachments", "up-whole", "data")
    assert.deepEqual(await fsp.readFile(data), body)
    assert.equal((await fsp.stat(data)).mode & 0o777, 0o600)
    // An agent is told of it by its own name: by a path's ending it knows a picture.
    const named = path.join(w.stateRoot, "attachments", "up-whole", "named", "lighthouse.7.jpg")
    assert.deepEqual(w.piece.uploads.state("up-whole"), { kind: "complete", path: named })
    assert.deepEqual(await fsp.readFile(named), body)
    assert.equal(await head("up-whole"), body.length)
  })

  test("the name in a path has nothing that needs quoting, keeps its ending, and never leaves its folder", async () => {
    for (const [name, step] of [["a photo \"of\" me.jpg", "a-photo-of-me.jpg"], ["meta.json", "meta.json"], ["..hidden.txt", "hidden.txt"], ["\u{1f33a}".repeat(80) + ".png", "file.png"], [".jpg", "jpg"]] as const) assert.equal(nameInPath(name), step)
    const id = "up-again"
    await put(id, JPEG, { "x-file-name": "first%20one.jpg" })
    assert.ok((w.piece.uploads.state(id) as { path: string }).path.endsWith("/up-again/named/first-one.jpg"))
  })

  test("CS-46: a name like ../../x is stored under its id and shown as x", async () => {
    const a = await put("up-climb", Buffer.from("pears"), { "x-file-name": "..%2F..%2Fx" })
    assert.equal(a.status, 200)
    assert.equal(a.json().name, "x")
    assert.equal(a.json().picture, false)
    await fsp.access(path.join(w.stateRoot, "attachments", "up-climb", "data"))
    await assert.rejects(fsp.access(path.join(w.stateRoot, "x")))
    await assert.rejects(fsp.access(path.join(w.root, "x")))
  })

  test("an id that isn't one plain segment, an empty file and a missing name are refused", async () => {
    for (const id of [".dot", "a%20b", "x".repeat(65), "..%5cx", "a%2fb"]) assert.equal((await put(id, Buffer.from("x"))).status, 400, `the id names a folder: ${id}`)
    const empty = await put("up-empty", Buffer.alloc(0))
    assert.equal(empty.status, 400)
    assert.equal(empty.json().cause, "invalid")
    const noName = await w.http("PUT", "/v1/uploads/up-noname", { body: Buffer.from("x") })
    assert.equal(noName.status, 400)
  })

  test("the line breaks half-way through a file: HEAD tells how much is there, content-range brings the rest, and the two halves are the file", async () => {
    const body = randomBytes(2 * 1024 * 1024)
    const dev = w.devices[0]!
    // Send half, then cut the connection.
    await new Promise<void>((resolve) => {
      const req = http.request({
        host: "127.0.0.1", port: w.port, method: "PUT", path: "/v1/uploads/up-cut",
        agent: false,
        headers: { "x-device": dev.word, "x-file-name": "video.mp4", "content-length": String(body.length) },
      })
      req.on("error", () => resolve())
      req.on("response", () => resolve())
      req.write(body.subarray(0, 1024 * 1024), () => setTimeout(() => {
        req.destroy()
        resolve()
      }, 150))
    })
    let got = 0
    for (let i = 0; i < 100 && got === 0; i++) {
      got = await head("up-cut")
      if (got === 0) await new Promise((r) => setTimeout(r, 20))
    }
    assert.ok(got > 0 && got <= 1024 * 1024, String(got))
    assert.deepEqual(w.piece.uploads.state("up-cut"), { kind: "incomplete" })
    // Resuming from beyond what arrived is refused with how much did.
    // While the cut request is still being wound up on the server, a resume is told `busy` and tries again.
    let ahead = await put("up-cut", body.subarray(got + 10), { "content-range": `bytes ${got + 10}-${body.length - 1}/${body.length}`, "x-file-name": "video.mp4" })
    for (let i = 0; i < 100 && ahead.json().cause === "busy"; i++) {
      await new Promise((r) => setTimeout(r, 20))
      ahead = await put("up-cut", body.subarray(got + 10), { "content-range": `bytes ${got + 10}-${body.length - 1}/${body.length}`, "x-file-name": "video.mp4" })
    }
    got = await head("up-cut")
    assert.equal(ahead.status, 409)
    assert.equal(Number(ahead.headers["x-received"]), got)
    // In parts: the next part answers 202 with x-received, the last one the answer.
    const mid = Math.floor((got + body.length) / 2)
    const p1 = await put("up-cut", body.subarray(got, mid), { "content-range": `bytes ${got}-${mid - 1}/${body.length}`, "x-file-name": "video.mp4" })
    assert.equal(p1.status, 202)
    assert.equal(Number(p1.headers["x-received"]), mid, JSON.stringify(p1.headers))
    const p2 = await put("up-cut", body.subarray(mid), { "content-range": `bytes ${mid}-${body.length - 1}/${body.length}`, "x-file-name": "video.mp4" })
    assert.equal(p2.status, 200)
    assert.equal(p2.json().size, body.length)
    assert.deepEqual(await fsp.readFile(path.join(w.stateRoot, "attachments", "up-cut", "data")), body)
  })

  test("repeated: a finished upload answers the same again and writes nothing", async () => {
    const body = Buffer.from("same bytes")
    const a = await put("up-twice", body)
    const b = await put("up-twice", body)
    assert.equal(b.status, 200)
    assert.deepEqual(b.json(), a.json())
    // Overlapping a part already received is fine (the app resends from where it thinks).
    const c = await put("up-overlap", Buffer.from("abcdef"), { "content-range": "bytes 0-5/10" })
    assert.equal(c.status, 202)
    const d = await put("up-overlap", Buffer.from("defghij"), { "content-range": "bytes 3-9/10" })
    assert.equal(d.status, 200)
    assert.equal(await fsp.readFile(path.join(w.stateRoot, "attachments", "up-overlap", "data"), "utf8"), "abcdefghij")
  })

  test("one byte more than may be sent is refused (413), by what it says or by what comes, and no byte is kept", async () => {
    const a = await put("up-big", Buffer.from("x"), { "content-range": `bytes 0-0/${UPLOADS.bytes + 1}` })
    assert.equal(a.status, 413)
    assert.equal(a.json().cause, "too_large")
    assert.equal(w.piece.uploads.state("up-big").kind, "missing")
    const b = await put("up-big2", Buffer.alloc(UPLOADS.bytes + 1, 1))
    assert.equal(b.status, 413)
  })

  test("another device's id is not theirs: refused, and HEAD tells it nothing", async () => {
    const other = await w.addDevice("Tablet")
    const a = await put("up-whole", Buffer.from("mine now"), {}, other)
    assert.equal(a.status, 400)
    assert.equal(await head("up-whole", other), 0)
    assert.equal(await head("up-never"), 0)
  })

  test("too often: more new uploads in an hour than allowed answers 429 with Retry-After", async () => {
    const dev = await w.addDevice("Busy phone")
    let refused: Awaited<ReturnType<typeof put>> | undefined
    for (let i = 0; i < 20 && !refused; i++) {
      const a = await put(`up-many-${i}`, Buffer.from("x"), {}, dev)
      if (a.status === 429) refused = a
    }
    assert.ok(refused, "never refused")
    assert.equal(refused!.json().cause, "wait_first")
    assert.ok(Number(refused!.headers["retry-after"]) > 0)
  })

  test("incomplete while arriving, missing once swept after 90 days", async () => {
    await put("up-part", Buffer.from("abc"), { "content-range": "bytes 0-2/6" })
    assert.deepEqual(w.piece.uploads.state("up-part"), { kind: "incomplete" })
    assert.equal(w.piece.uploads.state("never-sent").kind, "missing")
    await put("up-old", Buffer.from("old file"))
    w.clock.advance(91 * 86_400_000)
    await w.piece.uploads.sweep()
    assert.equal(w.piece.uploads.state("up-old").kind, "missing")
    await assert.rejects(fsp.access(path.join(w.stateRoot, "attachments", "up-old")))
  })

  test("CS-55: nothing reported names a file or holds its bytes", () => {
    const text = JSON.stringify(w.problems)
    for (const word of ["lighthouse", "same bytes", "video.mp4"]) assert.ok(!text.includes(word))
  })
})
