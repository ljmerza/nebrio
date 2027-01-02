import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { request } from "node:https"
import { test, type TestContext } from "node:test"
import { deflateSync } from "node:zlib"
import { createHash, randomBytes } from "node:crypto"
import { folder } from "../folder.ts"
import { FakeCodeHost } from "./fake-code-host.ts"
import { FakePullRequests } from "./fake-gh.ts"
import { FLUSH, NONE, commit, idOf, line, lines, readPack, tree, writePack, type GitObject } from "./pack.ts"

const T = { timeout: 60_000 }

/** A push written out by hand, message by message, since no test may count on `git` being there. */
function hand(h: FakeCodeHost, sign?: string) {
  const ask = (method: string, path: string, body?: Buffer, type?: string) =>
    new Promise<{ status: number; body: Buffer; location?: string }>((done, fail) => {
      const q = request({ host: "127.0.0.1", port: h.port, servername: "github.com", ca: h.certificate.pem, method, path, agent: false, headers: { ...(type ? { "content-type": type } : {}), ...(sign ? { authorization: `Basic ${Buffer.from(sign).toString("base64")}` } : {}) } }, (r) => {
        const parts: Buffer[] = []
        r.on("data", (d) => parts.push(d)).on("end", () => done({ status: r.statusCode!, body: Buffer.concat(parts), ...(r.headers.location ? { location: r.headers.location } : {}) }))
      })
      q.on("error", fail).end(body)
    })
  return {
    ask,
    refs: async (service = "git-upload-pack") => {
      const { body } = await ask("GET", `/priya/choirbook.git/info/refs?service=${service}`)
      const first = lines(body)
      assert.equal(String(first.lines[0]), `# service=${service}\n`)
      return Object.fromEntries(lines(first.rest).lines.map((l) => String(l).trimEnd().split("\0")[0].split(" ").reverse()))
    },
    push: async (ref: string, to: string, objects: GitObject[], from = NONE, pack = writePack(objects)) => {
      const { body, status } = await ask("POST", "/priya/choirbook.git/git-receive-pack", Buffer.concat([line(`${from} ${to} ${ref}\0report-status agent=hand`), FLUSH, pack]), "application/x-git-receive-pack-request")
      return status === 200 ? lines(body).lines.map((l) => String(l).trimEnd()) : [String(status)]
    },
  }
}
function work(words = "one\n", parents: string[] = []) {
  const blob: GitObject = { kind: "blob", body: Buffer.from(words) }
  const inner = tree([{ mode: "100644", name: "refrain.txt", id: idOf(blob) }])
  const top = tree([{ mode: "40000", name: "songs", id: idOf(inner) }])
  const c = commit({ tree: idOf(top), parents, title: "One refrain" })
  return { objects: [c, top, inner, blob], id: idOf(c), blob }
}
async function start(t: TestContext) {
  const h = await FakeCodeHost.start()
  t.after(() => h.stop())
  h.repository("priya/choirbook").branch("main", "1".repeat(40))
  return h
}

test("ids are git's own", T, () => {
  // Known everywhere: the empty file, the empty tree.
  assert.equal(idOf({ kind: "blob", body: Buffer.alloc(0) }), "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391")
  assert.equal(idOf(tree([])), "4b825dc642cb6eb9a060e54bf8d69288fbee4904")
})

test("a push is taken, its files can be read, and the branch stands in the list", T, async (t) => {
  const h = await start(t)
  const me = hand(h)
  const w = work("one\n", ["1".repeat(40)])
  assert.deepEqual(await me.push("refs/heads/nebrio/one-refrain", w.id, w.objects), ["unpack ok", "ok refs/heads/nebrio/one-refrain"])
  assert.deepEqual(h.repository("priya/choirbook").files(w.id), { "songs/refrain.txt": "one\n" })
  assert.deepEqual(await me.refs(), { "refs/heads/main": "1".repeat(40), "refs/heads/nebrio/one-refrain": w.id })
  assert.equal(h.pushes[0].result, "ok")
})

test("a pack whose objects are told as changes of others", T, () => {
  const w = work("reed sedge and rush.\n")
  // "reed " kept from the base, then "mace\n" put in.
  const change = Buffer.from([21, 10, 0x90, 5, 5, ...Buffer.from("mace\n")])
  const size = (type: number, n: number) => Buffer.from([(type << 4) | n])
  const plain = writePack([w.blob])
  const byId = Buffer.concat([plain.subarray(0, -20), size(7, change.length), Buffer.from(idOf(w.blob), "hex"), deflateSync(change)])
  const byPlace = Buffer.concat([plain.subarray(0, -20), size(6, change.length), Buffer.from([plain.length - 20 - 12]), deflateSync(change)])
  for (const b of [byId, byPlace]) {
    b.writeUInt32BE(2, 8)
    const got = readPack(Buffer.concat([b, createHash("sha1").update(b).digest()]), () => undefined)
    assert.deepEqual([...got.values()].map((o) => String(o.body)), ["reed sedge and rush.\n", "reed mace\n"])
  }
  // Far back, so that the distance takes more than one byte.
  const between = writePack([w.blob, { kind: "blob", body: randomBytes(20_000) }])
  let back = between.length - 20 - 12
  const far = [back & 127]
  for (back = Math.floor(back / 128); back; back = Math.floor(back / 128)) far.unshift(128 | (--back & 127))
  const b = Buffer.concat([between.subarray(0, -20), size(6, change.length), Buffer.from(far), deflateSync(change)])
  b.writeUInt32BE(3, 8)
  assert.equal(String([...readPack(Buffer.concat([b, createHash("sha1").update(b).digest()]), () => undefined).values()].at(-1)!.body), "reed mace\n")
  assert.throws(() => readPack(plain.fill(0, 14, 15), () => undefined), /sum/)
})

test("refused: a branch that is there, a protected one, half the work, no sign-in, a fetch, an unknown place", T, async (t) => {
  const h = await start(t)
  const w = work()
  assert.deepEqual(await hand(h).push("refs/heads/main", w.id, w.objects), ["unpack ok", "ng refs/heads/main reference already exists"])
  assert.deepEqual(await hand(h).push("refs/heads/x", w.id, w.objects.slice(0, 2)), ["unpack ok", "ng refs/heads/x missing necessary objects"])
  h.refuses = { ref: /protected/, why: "protected branch hook declined" }
  assert.deepEqual(await hand(h).push("refs/heads/protected", w.id, w.objects), ["unpack ok", "ng refs/heads/protected protected branch hook declined"])
  assert.deepEqual((await hand(h).push("refs/heads/x", w.id, [], NONE, Buffer.from("PACKx".padEnd(40)))).at(-1), "ng refs/heads/x unpacker error")
  assert.equal((await hand(h).ask("POST", "/priya/choirbook.git/git-upload-pack", Buffer.from("0000"))).status, 403)
  assert.equal((await hand(h).ask("GET", "/priya/hymnal.git/info/refs?service=git-upload-pack")).status, 404)
  assert.equal(h.repository("priya/choirbook").refs.size, 1)
  h.signIn = { name: "priya", password: "made-up" }
  assert.deepEqual(await hand(h).push("refs/heads/x", w.id, w.objects), ["401"])
  assert.deepEqual((await hand(h, "priya:made-up").push("refs/heads/x", w.id, w.objects))[1], "ok refs/heads/x")
  assert.match(h.personalSettings("/made/up.pem"), /insteadOf = https:\/\/github\.com\/\n[\s\S]*sslCAInfo = \/made\/up\.pem\n[\s\S]*password=made-up/)
})

test("the answer is lost: only asking for the branch tells whether it was taken", T, async (t) => {
  const h = await start(t)
  const me = hand(h)
  const w = work()
  h.next = "answer lost"
  await assert.rejects(me.push("refs/heads/a", w.id, w.objects))
  assert.equal((await me.refs())["refs/heads/a"], w.id)
  h.next = "breaks before"
  await assert.rejects(me.push("refs/heads/b", w.id, w.objects))
  assert.equal((await me.refs())["refs/heads/b"], undefined)
  h.next = { status: 302, location: "https://elsewhere.example.com/" }
  assert.deepEqual(await me.push("refs/heads/b", w.id, w.objects), ["302"])
  let go!: () => void
  h.next = { waits: new Promise<void>((d) => (go = d)) }
  const slow = me.push("refs/heads/b", w.id, w.objects)
  while (h.pushes.length < 2) await new Promise((d) => setTimeout(d, 2))
  go()
  assert.equal((await slow)[1], "ok refs/heads/b")
})

const call = (path: string, args: string[], input = "") =>
  new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const p = spawn(path, args, { stdio: "pipe" })
    let out = ""
    let err = ""
    p.stdout.on("data", (d) => (out += d))
    p.stderr.on("data", (d) => (err += d))
    p.on("close", (code) => done({ code, out, err }))
    p.stdin.end(input)
  })

test("a pull request: its words by standard input, one for a branch, found again when the answer was lost", T, async (t) => {
  const gh = new FakePullRequests(folder(t))
  const args = ["pr", "create", "--repo=github.com/priya/choirbook", "--head=nebrio/one-refrain", "--base=main", "--title=--One refrain", "--body-file=-"]
  gh.does("fails", "HTTP 502")
  assert.deepEqual(await call(gh.path, args, "Words"), { code: 1, out: "", err: "HTTP 502\n" })
  assert.equal(gh.opened.length, 0)
  gh.does("opens, then fails", "timeout")
  assert.equal((await call(gh.path, args, "Words\nand more")).code, 1)
  const found = JSON.parse((await call(gh.path, ["pr", "list", "--repo=github.com/priya/choirbook", "--head=nebrio/one-refrain", "--json=url"])).out)
  assert.equal(found[0].url, "https://github.com/priya/choirbook/pull/1")
  assert.deepEqual(gh.opened, [{ repo: "priya/choirbook", head: "nebrio/one-refrain", base: "main", title: "--One refrain", body: "Words\nand more", url: found[0].url }])
  gh.does("opens")
  assert.match((await call(gh.path, args)).err, /already exists/)
  assert.equal(gh.marks.length, 4)
  const glab = new FakePullRequests(folder(t), "glab")
  assert.equal((await call(glab.path, ["mr", "create", "--repo=gitlab.com/priya/choirbook", "--source-branch=x", "--target-branch=main", "--title=T", "--description=D"])).out, "https://gitlab.com/priya/choirbook/-/merge_requests/1\n")
})
