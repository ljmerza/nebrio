import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { isCode } from "../rules.ts"
import { ROOT, serverTree } from "../tree.ts"
import { checkout, place, plainEnvironment, write } from "./made-up.ts"

/** Each program here takes well under a second; one that hangs ends after half a minute. */
const STARTED = { timeout: 30_000 }

const gitWorks = spawnSync("git", ["--version"]).status === 0

test("R-3: every script of the tree is told to keep Unix line ends", () => {
  const rules = readFileSync(join(ROOT, ".gitattributes"), "utf8").split("\n").filter((line) => line && !line.startsWith("#")).map((line) => line.split(/\s+/))
  assert.deepEqual(rules[0], ["*", "-text"])
  const kept = new Set(rules.slice(1).filter(([, ...words]) => words.join() === "text,eol=lf").map(([name]) => name!.slice(1)))
  assert.equal(kept.size, rules.length - 1)
  for (const ending of [".js", ".json", ".mjs", ".sh", ".ts"]) assert.ok(kept.has(ending), ending)
  for (const path of serverTree().files.keys()) {
    if (isCode(path) || path.endsWith(".sh") || path.endsWith(".json")) assert.ok(kept.has(path.slice(path.lastIndexOf("."))), path)
  }
})

test("R-3: checked out with Windows line ends, the scripts still run and a recording is as it was", { ...STARTED, skip: gitWorks ? false : "git can't be run here" }, (t) => {
  const at = place(t)
  const recording = "one\r\ntwo\n"
  const from = write(checkout(join(at, "from"), false), { "server/codec/bin/tide.sh": "#!/bin/sh\necho high\n", "server/codec/bin/tide": "#!/bin/sh\necho low\n", "server/codec/test/screen.txt": recording })
  const git = (cwd: string, ...args: string[]): void => {
    const env = { ...plainEnvironment(), HOME: at, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(at, "gitconfig") }
    const { status, stderr } = spawnSync("git", ["-c", "core.autocrlf=true", "-c", "core.eol=crlf", "-c", "user.name=made up", "-c", "user.email=made-up@example.test", ...args], { cwd, env, encoding: "utf8" })
    assert.equal(status, 0, stderr)
  }
  git(from, "init", "--quiet")
  git(from, "add", ".")
  git(from, "commit", "--quiet", "-m", "made up")
  git(at, "clone", "--quiet", from, "to")
  const to = join(at, "to")
  assert.equal(spawnSync("sh", [join(to, "server/codec/bin/tide.sh")], { encoding: "utf8" }).stdout, "high\n")
  assert.equal(spawnSync("sh", [join(to, "server/codec/bin/tide")], { encoding: "utf8" }).stdout, "low\n")
  assert.equal(readFileSync(join(to, "server/codec/test/screen.txt"), "utf8"), recording)
  const checked = spawnSync(process.execPath, ["tools/check.ts"], { cwd: to, encoding: "utf8", env: plainEnvironment() })
  assert.match(checked.stdout, /nothing is installed; run npm ci first/, checked.stderr)
  for (const [path, read] of serverTree(to).files) if (isCode(path)) assert.ok(!read().includes("\r\n"), path)
})
