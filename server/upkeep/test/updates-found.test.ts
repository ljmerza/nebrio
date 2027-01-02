/** Finding the person's programs and what their makers publish, without running anything to find out. */
import assert from "node:assert/strict"
import { chmodSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { SHELL_ANSWERS_MS } from "../src/numbers.ts"
import { systemTimer } from "../src/ports.ts"
import { isInstalled, onPath, whatLies } from "../src/updates/installed.ts"
import { newestPublished } from "../src/updates/newest.ts"
import { askLoginShell, ASKED_VARIABLES } from "../src/updates/shell.ts"
import { systemPackages } from "../src/updates/system-packages.ts"
import { compareVersions, isPreview, versionIn } from "../src/versions.ts"
import { install } from "./agent-kit.ts"
import { FakeTime, settle, tempDir } from "./kit.ts"

const LIMIT = { timeout: 60_000 }

test("versions are read from the programs' own words and ordered with their previews", () => {
  assert.equal(versionIn("2.1.345 (Claude Code)"), "2.1.345")
  assert.equal(versionIn("codex-cli 0.163.0"), "0.163.0")
  assert.equal(versionIn("GitHub Copilot CLI 1.0.130-6."), "1.0.130-6")
  assert.equal(versionIn("nothing here"), null)
  assert.ok(compareVersions("0.39.0", "0.163.0") < 0 && compareVersions("1.0.130-6", "1.0.130") < 0 && compareVersions("1.0.130-10", "1.0.130-9") > 0)
  assert.equal(compareVersions("1.0.0", "1.0.0"), 0)
  assert.ok(isPreview("1.0.130-6"))
})

/** A made-up login shell: greets as a person's own may, sets what they set, and runs what it is given. */
function shell(root: string, body: string): string {
  const path = join(root, "shell")
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
  return path
}

test("G-7: the login shell is asked for the search path and the documented variables, and nothing else of it is taken along", LIMIT, async (t) => {
  const root = tempDir(t, "shell")
  const path = shell(root, `echo "Welcome back!"\nexport PATH=/mine/bin COPILOT_HOME=/mine/copilot ANTHROPIC_API_KEY=sk-secret MY_WORD=zanzibar\necho "$1 $2 $3" >&2\nexec /bin/sh -c "$4"`)
  const env = await askLoginShell({ timer: systemTimer, shell: path, env: { HOME: root } })
  assert.deepEqual(env, { PATH: "/mine/bin", COPILOT_HOME: "/mine/copilot", HOME: root })
  assert.deepEqual([...ASKED_VARIABLES], [...ASKED_VARIABLES].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0)), "by the alphabet")
  assert.ok(!ASKED_VARIABLES.some((v) => /KEY|TOKEN|SECRET/.test(v)))
})

test("G-7: a letter of a folder's name whose bytes come in two pieces is one letter", LIMIT, async (t) => {
  const root = tempDir(t, "shell")
  // The shell's answer, handed on byte by byte.
  const slowly = `process.stdin.on("data", (d) => all.push(d)).on("end", async () => { for (const b of Buffer.concat(all)) await new Promise((f) => process.stdout.write(Buffer.of(b), () => setTimeout(f, b > 127 ? 20 : 0))) })`
  const path = shell(root, `export PATH=/verger/bin COPILOT_HOME=/verger/poirés\n/bin/sh -c "$4" | ${process.execPath} -e 'const all = []; ${slowly}'`)
  assert.equal((await askLoginShell({ timer: systemTimer, shell: path, env: { HOME: root } }))?.COPILOT_HOME, "/verger/poirés")
})

test("G-7: a shell that hangs, fails or isn't there holds nothing up", LIMIT, async (t) => {
  const root = tempDir(t, "shell")
  const time = new FakeTime()
  const hangs = askLoginShell({ timer: time, shell: shell(root, "exec sleep 60"), env: {} })
  await settle()
  await time.advance(SHELL_ANSWERS_MS)
  assert.equal(await hangs, null)
  assert.equal(await askLoginShell({ timer: systemTimer, shell: shell(root, "exit 1"), env: {} }), null)
  assert.equal(await askLoginShell({ timer: systemTimer, shell: join(root, "nowhere"), env: {} }), null)
})

test("the search path is followed as a shell does, but for folders that aren't whole paths and Windows' programs", LIMIT, async (t) => {
  const root = tempDir(t, "path")
  for (const d of ["a", "b"]) {
    mkdirSync(join(root, d))
    writeFileSync(join(root, d, "codex"), "x")
  }
  chmodSync(join(root, "b/codex"), 0o755)
  assert.equal(onPath("codex", `.:relative:${root}/none:${root}/a:${root}/b`), join(root, "b/codex"), "the first that can be run")
  assert.equal(onPath("codex", undefined), null)
})

test("TS-121: how each was installed is told by its real path and its package, and none is run for it", LIMIT, async (t) => {
  const way = async (program: "claude_code" | "codex" | "copilot", at?: string, head?: string) => {
    const root = tempDir(t, "way")
    const fake = install(root, program, { version: "1.0.0", ...(at ? { at } : {}), ...(head ? { head } : {}) })
    if (at?.includes("node_modules")) {
      const dir = /^.*node_modules\/@[^/]+\/[^/]+/.exec(fake.file)![0]
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: dir.split("node_modules/").at(-1) }))
    }
    const x = await whatLies(program, fake.path)
    assert.deepEqual(fake.ran(), [])
    return isInstalled(x) ? [x.way, x.byHand] : [x.what]
  }
  assert.deepEqual(await way("claude_code"), ["npm", undefined])
  assert.deepEqual(await way("codex"), ["npm", undefined])
  assert.deepEqual(await way("copilot"), ["npm", undefined])
  assert.deepEqual(await way("claude_code", "x/claude/versions/2.1.340"), ["own_installer", undefined])
  assert.deepEqual(await way("codex", "x/pnpm/global/5/node_modules/@openai/codex/bin/codex.js"), ["other_node_manager", "pnpm add -g @openai/codex@latest"])
  assert.deepEqual(await way("codex", "x/.bun/install/global/node_modules/@openai/codex/bin/codex.js"), ["other_node_manager", "bun install -g @openai/codex@latest"])
  assert.deepEqual(await way("codex", "x/Caskroom/codex/0.164.0/codex"), ["homebrew", undefined])
  assert.deepEqual(await way("copilot", "x/Caskroom/copilot-cli/1.0.0/copilot"), ["homebrew", undefined])
  assert.deepEqual(await way("claude_code", "x/claude"), ["a script"])
  assert.deepEqual(await way("codex", "x/node_modules/@openai/codex-extra-tool/codex.js"), ["npm", undefined], "a build for a kind of computer")
  assert.deepEqual(await way("codex", "x/node_modules/@other/codex/codex.js"), ["a script"])
})

test("the system's own package tools are asked by what they keep on disk", LIMIT, async (t) => {
  const root = tempDir(t, "packages")
  const put = (rel: string, text: string) => (mkdirSync(dirname(join(root, rel)), { recursive: true }), writeFileSync(join(root, rel), text))
  put("var/lib/dpkg/info/claude-code.list", "/.\n/usr/bin/claude\n")
  put("var/lib/dpkg/info/coreutils.list", "/usr/bin/ls\n")
  put("lib/apk/db/installed", "P:codex\nV:1\nF:usr/bin\nR:codex\n\nP:other\nF:usr/lib\nR:x\n")
  const p = systemPackages(root)
  assert.deepEqual(await p.owner("/usr/bin/claude"), { by: "apt", name: "claude-code" })
  assert.deepEqual(await p.owner("/usr/bin/codex"), { by: "apk", name: "codex" })
  assert.equal(await p.owner("/usr/local/bin/claude"), null)
  assert.equal(await p.owner("/home/priya/bin/claude"), null)
})

test("G-5: a preview is offered only to whoever runs one, and what can't be learned is null", LIMIT, async () => {
  const asked: { url: string; headers: Record<string, string> }[] = []
  let answer = (): Response => new Response(JSON.stringify({ latest: "1.0.129", prerelease: "1.0.130-6", stable: "1.0.120" }))
  const newest = newestPublished({ fetch: (async (url: string, o: { headers: Record<string, string> }) => (asked.push({ url, headers: o.headers }), answer())) as never })
  const ask = (installed: string, stable = false) => newest("copilot", { installed, stable })
  assert.equal(await ask("1.0.128"), "1.0.129")
  assert.equal(await ask("1.0.129-1"), "1.0.130-6")
  assert.equal(await ask("1.0.100", true), "1.0.120")
  assert.equal(asked[0]!.url, "https://registry.npmjs.org/-/package/@github%2fcopilot/dist-tags")
  assert.deepEqual(asked[0]!.headers, { accept: "application/json", "user-agent": "nebrio-host" }, "nothing of this computer or its person is said")
  for (const a of [() => new Response("no", { status: 500 }), () => new Response("<html>"), () => new Response("[]"), () => new Response(`{"latest":"evil; rm"}`), () => new Response(`{"latest":"2.0.0-beta.1"}`), () => { throw new Error("offline") }]) {
    answer = a as () => Response
    assert.equal(await ask("1.0.128"), null)
  }
})
