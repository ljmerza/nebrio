/** An upload is over before its answer is on the way: what comes in the same moment is never told `busy`. And what broke off, was left behind or found no room. */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { HttpReply, JudgedRequest } from "../src/ports.ts"
import * as fs from "node:fs/promises"
import * as path from "node:path"
import { makeWorld, type World } from "./helpers/world.ts"

test("PROTOCOL §2.4: repeated, continued or resumed in the very moment of the answer; and the first one's end doesn't free the second's mark", { timeout: 60_000 }, async () => {
  const w = await makeWorld()
  try {
    const put = w.piece.uploads.routes().find((r) => r.method === "PUT")!
    const said: string[] = []
    /** Handed to the route as the way in does; `then` is what the app does the moment its answer comes. */
    const send = async (id: string, range: string | undefined, body: string, name: string, then?: () => Promise<void>): Promise<void> => {
      const headers: Record<string, string> = { "x-file-name": "a.txt", "content-length": String(body.length), ...(range ? { "content-range": range } : {}) }
      const req = { param: id, device: { deviceId: w.devices[0]!.deviceId }, header: (h: string) => headers[h], stream: (async function* () { yield Buffer.from(body) })() }
      const reply = {
        sent: false,
        async send(status: number) {
          said.push(`${name} ${status}`)
          await then?.()
        },
        json(status: number) {
          return this.send(status)
        },
        refuse(r: { cause: string }) {
          said.push(`${name} ${r.cause}`)
        },
      }
      await put.handle(req as unknown as JudgedRequest, reply as unknown as HttpReply)
    }
    await send("up-1", undefined, "pears", "whole", () => send("up-1", undefined, "pears", "again", () => send("up-1", undefined, "pears", "third")))
    await send("up-2", "bytes 0-1/4", "ab", "part", () => send("up-2", "bytes 3-3/4", "d", "too far", () => send("up-2", "bytes 2-3/4", "cd", "rest")))
    assert.deepEqual(said, ["whole 200", "again 200", "third 200", "part 202", "too far 409", "rest 200"])
    // The first is still being answered while a second runs: a third is busy, also once the first is through.
    said.length = 0
    let answered!: () => void
    let go!: () => void
    const gate = new Promise<void>((r) => (go = r))
    const first = send("up-3", "bytes 0-1/6", "ab", "first", () => new Promise<void>((r) => (answered = r)))
    while (!said.length) await new Promise((r) => setTimeout(r, 1))
    const headers: Record<string, string> = { "x-file-name": "a.txt", "content-range": "bytes 2-3/6", "content-length": "2" }
    const second = put.handle(
      { param: "up-3", device: { deviceId: w.devices[0]!.deviceId }, header: (h: string) => headers[h], stream: (async function* () { await gate; yield Buffer.from("cd") })() } as unknown as JudgedRequest,
      { sent: false, send: async (s: number) => void said.push(`second ${s}`), json: async () => {}, refuse: (r: { cause: string }) => void said.push(`second ${r.cause}`) } as unknown as HttpReply,
    )
    answered()
    await first
    await send("up-3", "bytes 2-3/6", "cd", "third")
    go()
    await second
    assert.deepEqual(said, ["first 202", "third busy", "second 202"])
  } finally {
    await w.close()
  }
})

interface Heard {
  status: number | string
  received?: unknown
}

/** One `PUT` handed to the route as the way in does; `then` is what the app does the moment it hears the answer. */
async function put(w: World, id: string, body: AsyncIterable<Uint8Array>, headers: Record<string, string>, then?: () => Promise<void>): Promise<Heard | undefined> {
  let heard: Heard | undefined
  const hear = async (status: number | string, received?: unknown): Promise<void> => {
    heard = { status, ...(received !== undefined ? { received } : {}) }
    await then?.()
  }
  const reply = { sent: false, send: (s: number, h: Record<string, unknown>) => hear(s, h["x-received"]), json: (s: number) => hear(s), refuse: (r: { cause: string }) => hear(r.cause) }
  const all: Record<string, string> = { "x-file-name": "tide.txt", ...headers }
  const req = { param: id, device: { deviceId: w.devices[0]!.deviceId }, header: (h: string) => all[h], stream: body }
  await w.piece.uploads.routes().find((r) => r.method === "PUT")!.handle(req as unknown as JudgedRequest, reply as unknown as HttpReply)
  return heard
}
async function* bytes(text: string, broken?: Error): AsyncGenerator<Uint8Array> {
  yield Buffer.from(text)
  if (broken) throw broken
}

test("PROTOCOL §2.4: refused is over too: what comes in the moment of the refusal isn't told `busy`", { timeout: 60_000 }, async () => {
  const w = await makeWorld({ test: { uploadLimits: { newPerHour: 2 } } })
  try {
    const overTheMost = Object.assign(new Error("more than was allowed"), { name: "BodyTooLarge" })
    for (const id of ["", ".", "..", "a/b"]) assert.deepEqual(await put(w, id, bytes("tide"), {}), { status: "invalid" }, `CS-46: the id names a folder: ${id}`)
    const again: (Heard | undefined)[] = []
    const next = (id: string) => async () => void again.push(await put(w, id, bytes("tide"), { "content-length": "4" }))
    assert.deepEqual(await put(w, "up-1", bytes("tide", overTheMost), {}, next("up-1")), { status: "too_large" })
    assert.deepEqual(await put(w, "up-2", bytes("tide and time"), { "content-length": "4" }, next("up-2")), { status: "invalid" })
    assert.deepEqual(await put(w, "up-3", bytes("tide"), { "content-length": "4" }, next("up-3")), { status: "wait_first" })
    assert.deepEqual(again, [{ status: 200 }, { status: 200 }, { status: "wait_first" }])
  } finally {
    await w.close()
  }
})

test("STORAGE §2.6: what lies there without a sound note of whose it is goes, and nothing of it gets into a new upload of the same id", { timeout: 60_000 }, async () => {
  const w = await makeWorld()
  try {
    const at = path.join(w.stateRoot, "attachments")
    for (const [id, meta] of [["up-damaged", "{"], ["up-other", undefined]] as const) {
      await fs.mkdir(path.join(at, id), { recursive: true })
      await fs.writeFile(path.join(at, id, "data"), "the rest of an older file, much longer")
      if (meta) await fs.writeFile(path.join(at, id, "meta.json"), meta)
    }
    // One that came since, while the server runs.
    await w.restart()
    assert.deepEqual(await fs.readdir(at), [])
    await fs.mkdir(path.join(at, "up-new"))
    await fs.writeFile(path.join(at, "up-new", "data"), "the rest of an older file, much longer")
    assert.deepEqual(await put(w, "up-new", bytes("tide"), { "content-length": "4" }), { status: 200 })
    assert.equal(await fs.readFile(path.join(at, "up-new", "data"), "utf8"), "tide")
  } finally {
    await w.close()
  }
})

test("PROTOCOL §2.4: one of no stated size that broke off goes on from where `HEAD` says", { timeout: 60_000 }, async () => {
  const w = await makeWorld()
  try {
    assert.equal(await put(w, "up-1", bytes("tide", new Error("aborted")), {}), undefined, "nobody is there to be answered")
    assert.equal((await w.http("HEAD", "/v1/uploads/up-1")).headers["x-received"], "4")
    assert.deepEqual(await put(w, "up-1", bytes(" table"), { "content-range": "bytes 4-9/10" }), { status: 200 })
    assert.equal(await fs.readFile(path.join(w.stateRoot, "attachments/up-1/data"), "utf8"), "tide table")
  } finally {
    await w.close()
  }
})

test("a disk that takes no more isn't a broken connection: the app hears that the file couldn't be kept, and the log why", { timeout: 60_000 }, async () => {
  const w = await makeWorld()
  try {
    const { folder } = w.storage
    const open = folder.openPrivate.bind(folder)
    folder.openPrivate = async (rel, o) => Object.assign(await open(rel, o), { write: async () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }) } })
    assert.deepEqual(await put(w, "up-1", bytes("tide"), { "content-length": "4" }), { status: "server_broke" })
    assert.deepEqual(w.problems, [{ kind: "upload_store_failed", why: "ENOSPC" }])
  } finally {
    await w.close()
  }
})
