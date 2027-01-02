/** What is at stake in a folder for a session that doesn't ask (PROTOCOL §4.4): only what was found out, what wasn't is named, and never a path or a secret. */
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { test, type TestContext } from "node:test"
import { SIGN_INS } from "../src/sign-ins.ts"
import { LOOK } from "../src/values.ts"
import { GitMaker } from "./changes/git-maker.ts"
import { makeWorld, type World, type WorldOptions } from "./helpers/world.ts"

const LIMIT = { timeout: 60_000 }
async function world(t: TestContext, o: WorldOptions = {}): Promise<World & { repo(name: string, config?: string): GitMaker }> {
  const w = await makeWorld(o)
  t.after(() => w.close())
  return Object.assign(w, { repo: (name: string, config?: string) => GitMaker.init(path.join(w.projects, name), config === undefined ? {} : { config }) })
}
const put = (w: World, file: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(w.home, file)), { recursive: true })
  fs.writeFileSync(path.join(w.home, file), text)
}

test("a repository: changed and new files, commits no other place has, and where it pushes", LIMIT, async (t) => {
  const w = await world(t)
  const g = w.repo("orchard", '[remote "home"]\n\turl = git@git.example.org:pears/orchard.git\n[remote "copy"]\n\turl = https://example.net/old/orchard.git\n\tpushurl = https://someone:thimble-19thimble-19@example.com/pears/orchard.git\n')
  const first = g.begin({ "a.txt": "a\n", "b.txt": "b\n" })
  g.ref("refs/remotes/home/main", first)
  assert.deepEqual(await w.piece.atStake(g.root), { uncommittedFiles: 0, unpushedCommits: 0, pushesTo: ["example.com", "git.example.org/pears/orchard"], signedIn: [], notKnown: [] })
  g.commit({ "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" }, "One more")
  // On a branch nobody stands on: it is only here too.
  g.commit({ "a.txt": "x\n" }, "On the side", { parents: [first], ref: "refs/heads/side" })
  fs.writeFileSync(path.join(g.root, "a.txt"), "another\n")
  fs.writeFileSync(path.join(g.root, "new.txt"), "new\n")
  const s = await w.piece.atStake(g.root)
  assert.equal(s.unpushedCommits, 2)
  assert.ok(s.uncommittedFiles! >= 2, JSON.stringify(s))
  assert.ok(!JSON.stringify(s).includes("thimble-19"))
  // From a folder inside, the whole repository is what the session reaches.
  fs.mkdirSync(path.join(g.root, "deep"))
  assert.deepEqual(await w.piece.atStake(path.join(g.root, "deep")), s)
})

test("no repository at all is known; one that can't be read isn't", LIMIT, async (t) => {
  const w = await world(t)
  const plain = path.join(w.projects, "plain")
  fs.mkdirSync(plain)
  assert.deepEqual(await w.piece.atStake(plain), { noRepository: true, pushesTo: [], signedIn: [], notKnown: [] })
  const odd = w.repo("odd", "[extensions]\n\tobjectformat = sha256\n[core]\n\trepositoryformatversion = 1\n")
  assert.deepEqual(await w.piece.atStake(odd.root), { pushesTo: [], signedIn: [], notKnown: ["pushes", "repository"] })
})

test("which sign-ins lie open: programs by name and the alphabet, a file without one doesn't count, and a tool that was led elsewhere is looked for there", LIMIT, async (t) => {
  const w = await world(t, { environment: { DOCKER_CONFIG: "" } })
  const plain = path.join(w.projects, "plain")
  fs.mkdirSync(plain)
  const signedIn = async (): Promise<string[]> => (await w.piece.atStake(plain)).signedIn
  put(w, ".docker/config.json", '{"auths":{}}')
  put(w, ".npmrc", "fund=false\n")
  put(w, ".ssh/id_ed25519.pub", "ssh-ed25519 AAAA\n")
  put(w, ".aws/credentials", "")
  put(w, ".config/gh/hosts.yml", "github.com:\n    git_protocol: ssh\n")
  assert.deepEqual(await signedIn(), [])
  put(w, ".npmrc", "//registry.example.org/:_authToken=made-up\n")
  put(w, ".ssh/id_ed25519", "made up\n")
  put(w, ".aws/sso/cache/0f.json", "{}")
  put(w, ".config/gh/hosts.yml", "github.com:\n    user: pears\n")
  assert.deepEqual(await signedIn(), ["AWS", "GitHub", "npm", "SSH"])
  const away = path.join(w.root, "away")
  fs.mkdirSync(away)
  fs.writeFileSync(path.join(away, "config.json"), '{"auths":{"registry.example.org":{"auth":"bWFkZSB1cA=="}}}')
  const moved = await world(t, { environment: { DOCKER_CONFIG: away } })
  fs.mkdirSync(path.join(moved.projects, "plain"))
  assert.deepEqual((await moved.piece.atStake(path.join(moved.projects, "plain"))).signedIn, ["Docker"])
})

test("the list of programs: by the alphabet, each once, no more than the contract takes", () => {
  const names = SIGN_INS.map((r) => r.program)
  assert.deepEqual(names, [...new Set(names)].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase(), "en")))
  assert.ok(names.length <= 20 && names.every((n) => n.length <= 40))
})

test("a disk that doesn't answer: after two seconds it is told what isn't known", LIMIT, async (t) => {
  const w = await world(t, { threads: { changes: new URL("./changes/silent.ts", import.meta.url) } })
  const g = w.repo("orchard")
  g.begin({ "a.txt": "a\n" })
  const from = performance.now()
  assert.deepEqual((await w.piece.atStake(g.root)).notKnown, ["pushes", "repository"])
  assert.ok(performance.now() - from < LOOK.stakeMs + 1_000)
})
