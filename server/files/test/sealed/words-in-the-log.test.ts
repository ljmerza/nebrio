/** Nothing of the person's, the project's or a session's gets into the owner's log: words are planted everywhere, and looked for. */
import { afterEach, test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { commit } from "../work/kit.ts"
import { desk, ID, type Desk } from "./kit.ts"

let d: Desk
afterEach(() => d.close())
const MARK = "PLANTED"

test("reports hold kinds, counts and ids: words from names, files, commits, settings, programs and requests are in none", { timeout: 60_000 }, async () => {
  d = await desk({
    config: `[remote "origin"]\n\turl = https://github.com/${MARK}/${MARK}.git\n`,
    work: (copy) => {
      commit(copy, { "LICENSE": `${MARK}\n` }, `${MARK} commit`)
      fs.writeFileSync(path.join(copy.root, `${MARK}.txt`), `${MARK}\n`)
    },
  })
  const { w, forge } = d
  w.isolated.set(ID, { name: `${MARK} name`, state: "ended", lastWords: `${MARK} last` })
  forge.words = `${MARK} said`
  forge.settings = [["user.name", MARK], ["user.email", `${MARK}@example.org`]]
  const go = async (branch: string) => {
    const p = (await d.ask("sealed.work.proposal")).ok
    const f = { digest: p.digest, placeMark: p.place.mark, branch, commits: "one", title: MARK, text: MARK, leaveOut: [], pull: { base: "main", draft: false } }
    return (await d.yes("sealed.work.push", f)).a
  }
  for (const [push, pull] of [["rejected", "none"], ["no_sign_in", "none"], ["broken_before", "none"], ["none", "rejected"], ["none", "over_time"]] as const) {
    Object.assign(forge, { push, pull })
    await go(`nebrio/${MARK}-${push}-${pull}`)
  }
  // Damage everywhere: the copy, the project's settings, the patch, a list of a bringing nobody can read.
  fs.writeFileSync(path.join(w.stateRoot, "sealed", `${ID}.patch`), MARK)
  await d.change((r) => {
    r.patchSha256 = "0".repeat(64)
    r.leftWork = { kind: "kept", files: 1, bytes: 1, keptUntil: w.clock.now() + 1e6 } as never
  })
  await d.ask("sealed.patch.open")
  fs.writeFileSync(path.join(d.keep, "bringing.json"), `{"${MARK}":`)
  const r = await d.read()
  const cut = await d.ask("sealed.work.bring", { digest: r.digest, realMark: r.real.mark, how: { kind: "branch", name: `nebrio/${MARK}` } })
  assert.equal(cut.refused.cause, "server_broke")
  fs.rmSync(path.join(d.keep, "bringing.json"))
  fs.writeFileSync(path.join(d.copy.git, "HEAD"), MARK)
  for (const [t, f] of [["sealed.work.read", {}], ["sealed.work.diff", { digest: r.digest, path: `${MARK}.txt` }], ["files.open", { path: `/${MARK}` }], ["files.list", { root: "folder", path: `/${MARK}`, hidden: false, foldersOnly: false }]] as const) await d.ask(t, f)
  await d.w.restart()
  assert.ok(w.problems.length >= 6, "there was something to report")
  assert.ok(!JSON.stringify(w.problems).toUpperCase().includes(MARK), JSON.stringify(w.problems))
  assert.ok(!JSON.stringify(w.problems).includes(w.root))
})
