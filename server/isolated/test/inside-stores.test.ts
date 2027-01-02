/** The stores of the package tools lie on the session's own disk, under its limit, not in the home of 512 MB. */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { SCRATCH, WORK } from "../../box/test/helpers/work.ts"
import { until, World } from "./helpers/world.ts"

const HOME = "/home/sealed"
/** Where each tool keeps what it fetches: by its own variable, else by the usual place in the home. */
const placesOf = (args: string[]): Record<string, string> => {
  const env = Object.fromEntries(args.flatMap((a, i) => (args[i - 1] === "-e" && a.includes("=") ? [[a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]] : [])))
  const cache = env.XDG_CACHE_HOME ?? `${HOME}/.cache`
  return {
    cargo: env.CARGO_HOME ?? `${HOME}/.cargo`, go: env.GOMODCACHE ?? `${env.GOPATH ?? `${HOME}/go`}/pkg/mod`, "go build": env.GOCACHE ?? `${cache}/go-build`, pip: env.PIP_CACHE_DIR ?? `${cache}/pip`,
    uv: env.UV_CACHE_DIR ?? `${cache}/uv`, pnpm: `${env.PNPM_HOME ?? `${HOME}/.local/share/pnpm`}/store`, yarn: `${cache}/yarn`, "yarn 2+": `${env.YARN_GLOBAL_FOLDER ?? `${HOME}/.yarn/berry`}/cache`,
  }
}

test("each tool's store is on the session's own disk, writable, not beside the agent's files, and gone with the session", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const { terminal } = await w.begin()
  const { x } = w.box()
  for (const [tool, at] of Object.entries(placesOf(terminal.args))) {
    const f = x.at(`${at}/thing`)
    assert.ok(f && !f.ro && f.file.startsWith(path.join(w.state, "sealed", ".runs")), `${tool}: ${at}`)
    assert.ok(!f.file.includes("/claude/"), tool)
    assert.ok(x.write(`${at}/thing`, "x"))
  }
  // Go makes its folders read-only: they go all the same.
  const mod = x.at(`${placesOf(terminal.args).go}/example.org`)!.file
  fs.mkdirSync(path.join(mod, "a"), { recursive: true })
  fs.writeFileSync(path.join(mod, "a", "a.go"), "package a", { mode: 0o444 })
  fs.chmodSync(path.join(mod, "a"), 0o555)
  fs.chmodSync(mod, 0o555)
  await w.end()
  assert.deepEqual(fs.readdirSync(path.join(w.state, "sealed", ".runs")).filter((n) => n.startsWith("0b8f")), [])
})

test("what they fetch counts for the session's disk: past its limit it is stopped, as for its other files", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { extra: { room: { gb: 100 * 1024 } } })
  const { terminal } = await w.begin()
  assert.ok(w.box().x.write(`${placesOf(terminal.args).cargo}/registry/big`, "x".repeat(2 * 1024 * 1024)))
  await until(() => {
    w.h.move(1000)
    return w.docker.names().length === 0 && w.record().look?.kind !== "looking"
  })
  assert.equal(w.record().overBecause, "room_used_up")
})

test("cargo's source from the door is written where cargo looks for it", () => {
  const dir = path.join(SCRATCH, `r${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(path.join(dir, "stores"), { recursive: true })
  try {
    fs.writeFileSync(path.join(dir, "handed.json"), "{}")
    const env = { PATH: "/usr/bin:/bin", NEBRIO_BOX_HOME: dir, NEBRIO_BOX_CWD: "/w", NEBRIO_BOX_UID: String(process.getuid!()), NEBRIO_BOX_GID: String(process.getgid!()), NEBRIO_BOX_HANDED: path.join(dir, "handed.json"), NEBRIO_BOX_CARGO: "sparse+http://127.0.0.1:63282/", CARGO_HOME: path.join(dir, "stores", "cargo") }
    assert.equal(spawnSync("python3", ["-I", path.join(WORK, "src", "image", "setup.py")], { env }).status, 0)
    assert.match(fs.readFileSync(path.join(dir, "stores", "cargo", "config.toml"), "utf8"), /registry = "sparse/)
    assert.ok(!fs.existsSync(path.join(dir, ".cargo")))
  } finally {
    fs.rmSync(dir, { recursive: true })
  }
})
