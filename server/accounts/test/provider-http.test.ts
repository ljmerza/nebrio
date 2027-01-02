/** The request that carries a key (SAFETY AS-2): one answer taken as it is, and none where there is no whole one. */
import { test } from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { PROVIDER_ANSWER } from "../src/limits.ts"
import { realHttp } from "../src/providers/http.ts"

const NONE = { kind: "no_answer" }

async function answering(answer: http.RequestListener, ask: (url: string) => Promise<void>): Promise<void> {
  const server = http.createServer(answer)
  await new Promise<void>((there) => server.listen(0, "127.0.0.1", there))
  try {
    await ask(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/key`)
  } finally {
    server.closeAllConnections()
    await new Promise((gone) => server.close(gone))
  }
}

test("an answer is given as it came: its number, its headers by small letters, its words whole", async () => {
  const heard: http.IncomingHttpHeaders[] = []
  await answering((req, res) => {
    heard.push(req.headers)
    res.writeHead(429, { "Retry-After": "120" })
    // The two bytes of one letter, apart.
    const words = Buffer.from("später", "utf8")
    res.write(words.subarray(0, 3))
    setTimeout(() => res.end(words.subarray(3)), 50)
  }, async (url) => {
    const a = await realHttp.get(url, { "x-api-key": "sk-pear" }, 5_000)
    assert.ok(a.kind === "answer")
    assert.deepEqual([a.status, a.headers["retry-after"], a.body], [429, "120", "später"])
  })
  assert.deepEqual([heard.length, heard[0]!["x-api-key"], heard[0]!["user-agent"]], [1, "sk-pear", "nebrio-host"])
})

test("AS-2: a redirect is the answer, and nobody goes where it leads", async () => {
  const asked: string[] = []
  await answering((req, res) => {
    asked.push(req.url!)
    res.writeHead(302, { location: "/elsewhere" }).end()
  }, async (url) => {
    const a = await realHttp.get(url, {}, 5_000)
    assert.equal(a.kind === "answer" && a.status, 302)
  })
  assert.deepEqual(asked, ["/v1/key"])
})

test("no answer: one cut short, one too long, one that never ends, one that never begins, nobody there, and what isn't an address", async () => {
  await answering((_req, res) => {
    res.writeHead(200, { "content-length": "100" })
    res.write("half")
    setTimeout(() => res.destroy(), 50)
  }, async (url) => assert.deepEqual(await realHttp.get(url, {}, 5_000), NONE))
  await answering((_req, res) => void res.end(Buffer.alloc(PROVIDER_ANSWER + 1, "a")), async (url) => assert.deepEqual(await realHttp.get(url, {}, 5_000), NONE))
  await answering((_req, res) => void res.end(Buffer.alloc(PROVIDER_ANSWER, "a")), async (url) => assert.equal((await realHttp.get(url, {}, 5_000)).kind, "answer", "just as long as it may be"))
  await answering((_req, res) => void res.write("half"), async (url) => assert.deepEqual(await realHttp.get(url, {}, 300), NONE))
  let gone = ""
  await answering(() => {}, async (url) => {
    gone = url
    assert.deepEqual(await realHttp.get(url, {}, 300), NONE)
  })
  for (const url of [gone, "quincegate", "ftp://quincegate.example/"]) assert.deepEqual(await realHttp.get(url, {}, 5_000), NONE, url)
})
