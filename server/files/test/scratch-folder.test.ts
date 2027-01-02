/** CS-40, CS-43: in a session's scratch folder pictures can be looked at and nothing else, whatever it is called (PROTOCOL §6.7). */
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { makeWorld, sample, type World, type LiveClient } from "./helpers/world.ts"

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
const SID = "5e1f-scratch"

describe("a scratch folder shows its pictures", { timeout: 60_000 }, () => {
  let w: World
  let app: LiveClient
  let tmp: string
  const ask = (name: string) => app.ask("files.view_private", { kind: "scratch_picture", agent: "claude_code", name, sessionId: SID })

  before(async () => {
    w = await makeWorld()
    app = await w.live()
    const project = path.join(w.projects, "ledger")
    await fsp.mkdir(project, { recursive: true })
    await fsp.writeFile(path.join(project, "outside.png"), PNG)
    w.sessions.set(SID, { folder: project, jobId: "job-text" })
    tmp = path.join(w.claude, "jobs", "job-text", "tmp")
    await fsp.mkdir(path.join(tmp, "a-folder"), { recursive: true })
    await fsp.symlink(path.join(project, "outside.png"), path.join(tmp, "linked.png"))
  })
  after(() => w.close())

  test("a picture is one by its first bytes, whatever its name: it comes with a ticket", async () => {
    const picture = Buffer.concat([PNG, Buffer.alloc(500, 3)])
    await fsp.writeFile(path.join(tmp, "shot.txt"), picture)
    const a = await ask("shot.txt")
    assert.deepEqual([a.ok.view.kind, a.ok.view.mime], ["picture", "image/png"])
    assert.deepEqual((await w.http("GET", `/v1/view/${a.ok.ticket}`)).body, picture)
  })

  test("text, bytes, a page, a folder and a key with a picture's name stay shut, and nothing of them leaves", async () => {
    const refused = sample("files.view_private.answer~not-a-picture").refused
    const files: Record<string, string | Buffer> = {
      "LOGBOOK": "wind from the west", "blob.bin": Buffer.from([0, 1, 2, 0xff, 0xfe, 0]), "empty.txt": "", "holiday.jpg": "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk=\n",
      "report.pdf": "%PDF-1.4\n1 0 obj\n", "tide-table.md": "# High water\n",
    }
    for (const [name, what] of Object.entries(files)) await fsp.writeFile(path.join(tmp, name), what)
    for (const name of [...Object.keys(files), "a-folder"]) assert.deepEqual((await ask(name)).refused, refused, name)
  })

  test("a secret's name stays shut even over a picture, and a link that leads out isn't followed", async () => {
    for (const name of [".ENV", ".env", "id_rsa"]) await fsp.writeFile(path.join(tmp, name), PNG)
    for (const name of [".ENV", ".env", "id_rsa", "linked.png"]) {
      const a = await ask(name)
      assert.deepEqual([a.refused?.cause, a.refused?.file.why], ["file_refused", "kept_shut"], name)
    }
    assert.equal((await ask("../../../.claude.json")).refused?.cause, "invalid")
  })

  test("the folder is never listed, and its files don't open or download as ordinary ones", async () => {
    const file = path.join(tmp, "shot.txt")
    for (const a of [await app.ask("files.list", { path: tmp, hidden: true, foldersOnly: false }), await app.ask("files.open", { path: file })]) assert.equal(a.refused.file.why, "kept_shut")
    assert.equal((await w.http("GET", `/v1/files/content?path=${encodeURIComponent(file)}`)).status, 403)
  })
})
