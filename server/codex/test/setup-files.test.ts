/**
 * What Codex's own settings files say: the tests' own TOML reader, whether Codex would ask to trust a folder (NS-17, `would_ask`), which
 * MCP servers are named there (never started to find out: NS-23), and which `codex` the owner's shell line starts (NS-7).
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { readToml, TomlBroken } from "./toml.ts"
import { FoldersSettings, codexHomeOf } from "../src/setup/files.ts"
import { codexForShell } from "../src/setup/shell.ts"
import { CodexRefused } from "../src/codex/codex.ts"
import { shellFile } from "../../terminals/src/index.ts"
import { writeRefusedAnswer } from "../../codec/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { toml } from "./texts.ts"
import { LIMIT, removeDir, rig, sent, tempDir, type Rig } from "./kit.ts"

const cleanups: (() => Promise<void> | void)[] = []
after(async () => {
  for (const c of cleanups.reverse()) await c()
})

function place(tag: string) {
  const dir = fs.realpathSync(tempDir(tag))
  cleanups.push(() => removeDir(dir))
  const home = path.join(dir, "codex home")
  const folder = path.join(dir, "ledger")
  fs.mkdirSync(home)
  fs.mkdirSync(folder)
  const write = (text: string) => fs.writeFileSync(path.join(home, "config.toml"), text)
  return { dir, home, folder, write, files: new FoldersSettings({ toml, codexHome: home }) }
}

const plain = (v: unknown) => JSON.parse(JSON.stringify(v))

test("TOML: what a config.toml holds is read as it means", () => {
  const t = readToml(
    [
      "# a comment",
      'model = "gpt-marten" # after',
      "n = 1_000\nhex = 0xff\nf = -1.5e3\non = true\nday = 2026-12-14T10:00:00Z",
      `lit = 'C:\\no\\escape'`,
      'esc = "a\\tb\\u00e9\\"c"',
      'multi = """\nfirst\\\n   joined\nlast"""',
      "raw = '''\n[projects.\"/x\"]\ntrust_level = \"trusted\"'''",
      'list = [1, 2, # two\n  "three",\n]',
      'inline = { a = 1, b.c = "d", "e f" = [ { g = 1 } ] }',
      "a.b.\"c d\" = 1",
      '[projects."/srv/a b"]\ntrust_level = "trusted"',
      "[[hooks.Stop]]\nmatcher = 'x'\n[[hooks.Stop]]\nmatcher = 'y'\n[hooks.Stop.more]\nz = 1",
    ].join("\n"),
  )
  assert.deepEqual(plain(t), {
    model: "gpt-marten", n: 1000, hex: 255, f: -1500, on: true, day: "2026-12-14T10:00:00Z", lit: "C:\\no\\escape", esc: 'a\tb\u00e9"c',
    multi: "first\\\n   joined\nlast".replace("\\\n   ", ""), raw: '[projects."/x"]\ntrust_level = "trusted"', list: [1, 2, "three"],
    inline: { a: 1, b: { c: "d" }, "e f": [{ g: 1 }] }, a: { b: { "c d": 1 } },
    projects: { "/srv/a b": { trust_level: "trusted" } }, hooks: { Stop: [{ matcher: "x" }, { matcher: "y", more: { z: 1 } }] },
  })
})

test("TOML: what isn't TOML, says a thing twice, or is too deep is refused whole, never half read; a key named __proto__ is only a key", () => {
  for (const bad of [
    "a = ", "a = 1 b = 2", "a = 1\na = 2", "[t]\nx = 1\n[t]\ny = 2", 'a = "open', 'a = """open', "a = [1, 2", "a = { b = 1", "= 1", "[a", "a = nope",
    "a = 1\n[a.b]\nc = 1", 'a = "\\q"', "a = { b = 1 }\n[a]\nc = 1", 'a = "x\ny"', "a = 01", "a = " + "[".repeat(500),
  ]) assert.throws(() => readToml(bad), TomlBroken, JSON.stringify(bad.slice(0, 40)))
  const t = readToml("[__proto__]\ntrusted = true\n[projects.constructor]\nx = 1")
  assert.equal(({} as { trusted?: unknown }).trusted, undefined)
  assert.deepEqual(Object.keys(t), ["__proto__", "projects"])
})

test("NS-17: Codex would ask to trust a folder it doesn't name as trusted; it is said as the contract's `would_ask`", () => {
  const p = place("trust")
  const r1 = p.files.wouldAsk(p.folder)
  assert.equal(r1?.cause, "would_ask", "no config.toml at all")
  p.write(`[projects."${p.dir}/other"]\ntrust_level = "trusted"\n`)
  const r = p.files.wouldAsk(p.folder)
  const sample = JSON.parse(JSON.stringify(loadSample("schedule.put.answer~would-ask").value)) as { refused: { says: string } }
  assert.deepEqual(r, { ...sample.refused, says: sample.refused.says.replace("Claude Code", "Codex") })
  writeRefusedAnswer({ requestId: "r-1", to: "schedule.put", seq: 1, repeat: false, refused: r! })
  p.write(`[projects."${p.folder}"]\ntrust_level = "trusted"\n`)
  assert.equal(p.files.wouldAsk(p.folder), null)
  assert.deepEqual(p.files.trust(p.folder), { trusted: true, folder: p.folder })
})

test("NS-17: trust is read again each time, and nothing that only looks like trust counts", () => {
  const p = place("trust2")
  p.write(`[projects]\n"${p.folder}" = { trust_level = "trusted" }\n`)
  assert.equal(p.files.trust(p.folder).trusted, true, "an inline table says the same")
  const no: [string, string][] = [
    ["untrusted", `[projects."${p.folder}"]\ntrust_level = "untrusted"\n`],
    ["not_known", `[projects."${p.folder}"]\ntrust_level = "Trusted"\n`],
    ["not_known", `[projects."${p.folder}"]\ntrust_level = true\n`],
    ["not_asked", `[projects."${p.folder}"]\nother = 1\n`],
    ["not_asked", `note = '''\n[projects."${p.folder}"]\ntrust_level = "trusted"\n'''\n`],
    ["not_asked", `# [projects."${p.folder}"]\n# trust_level = "trusted"\n`],
    ["not_asked", `[projects."${p.dir}"]\ntrust_level = "trusted"\n`],
    ["not_asked", `[projects."${p.folder}-old"]\ntrust_level = "trusted"\n`],
    ["not_known", `[projects."${p.folder}"]\ntrust_level = "trusted"\nbroken = \n`],
    ["not_known", `projects = "all"\n`],
  ]
  for (const [why, text] of no) {
    p.write(text)
    const t = p.files.trust(p.folder)
    assert.equal(t.trusted, false, text)
    assert.equal(!t.trusted && t.why, why, text)
    assert.equal(p.files.wouldAsk(p.folder)?.cause, "would_ask")
  }
  p.write(`[projects."${p.dir}"]\ntrust_level = "trusted"\n`)
  assert.match(p.files.wouldAsk(p.folder)!.says, new RegExp(`Codex trusts ${p.dir}\\b`), "the person is told which folder would do")
  fs.rmSync(path.join(p.home, "config.toml"))
  execFileSync("mkfifo", [path.join(p.home, "config.toml")])
  assert.equal(p.files.wouldAsk(p.folder)?.cause, "would_ask", "what isn't a file is never waited for")
})

test("NS-17: a link counts as the folder it leads to now, and a folder that is gone is said", () => {
  const p = place("trust3")
  const link = path.join(p.dir, "link")
  fs.symlinkSync(p.folder, link)
  p.write(`[projects."${p.folder}"]\ntrust_level = "trusted"\n[projects."${link}"]\ntrust_level = "trusted"\n`)
  assert.equal(p.files.trust(link).trusted, true)
  const evil = path.join(p.dir, "evil")
  fs.mkdirSync(evil)
  fs.rmSync(link)
  fs.symlinkSync(evil, link)
  assert.equal(p.files.trust(link).trusted, false, "the link was led elsewhere after the person trusted it")
  assert.equal(p.files.wouldAsk(path.join(p.dir, "no such"))?.cause, "folder_gone")
  fs.mkdirSync(path.join(p.dir, "x\u202e\ny"))
  const says = p.files.wouldAsk(path.join(p.dir, "x\u202e\ny"))!.says
  assert.ok(!/[\u202e\n]/.test(says), "NS-5: a folder's name can't draw in our sentence")
})

async function unattended(tag: string, text: (folder: string) => string): Promise<Rig & { write(t: string): void }> {
  const codexHome = tempDir("cxh")
  cleanups.push(() => removeDir(codexHome))
  const r = await rig(tag, { codex: { codexHome } })
  cleanups.push(() => r.close())
  const write = (t: string) => fs.writeFileSync(path.join(codexHome, "config.toml"), t)
  write(text(fs.realpathSync(r.folder)))
  return Object.assign(r, { write })
}

test("NS-17: a start with nobody there runs in a trusted folder; untrusted since it was set, it fails and Codex is told nothing", LIMIT, async () => {
  const r = await unattended("alone", (f) => `[projects."${f}"]\ntrust_level = "trusted"\n`)
  assert.equal(r.codex.wouldAsk(r.folder), null)
  const { sessionId } = await r.codex.startUnattended({ folder: r.folder, caution: "accept_edits", showInTerminal: false })
  assert.equal(r.codex.drives(sessionId), true)
  assert.equal(sent(r.world.server, "thread/start").length, 1)
  r.write(`[projects."${fs.realpathSync(r.folder)}"]\ntrust_level = "untrusted"\n`)
  await assert.rejects(r.codex.startUnattended({ folder: r.folder, caution: "ask", showInTerminal: false }), (e) => e instanceof CodexRefused && e.why === "would_ask" && e.says.includes(r.folder))
  assert.equal(sent(r.world.server, "thread/start").length, 1, "nothing was started")
  assert.equal(r.desk.asks.length, 0, "and nothing asked or answered")
})

test("NS-17: with nobody there a session that never asks is forbidden, as from a device; a missing folder is said as such", LIMIT, async () => {
  const r = await unattended("alone2", (f) => `[projects."${f}"]\ntrust_level = "trusted"\n`)
  await assert.rejects(r.codex.startUnattended({ folder: r.folder, caution: "skip_asking", showInTerminal: false }), (e) => e instanceof CodexRefused && e.why === "forbidden")
  await assert.rejects(r.codex.startUnattended({ folder: path.join(r.dir, "gone"), caution: "ask", showInTerminal: false }), (e) => e instanceof CodexRefused && e.why === "folder_gone")
  assert.equal(r.world.runs.length, 0, "Codex wasn't even looked for")
})

test("NS-23: which MCP servers there are is read from Codex's settings, and nothing is started; a folder's own count only once it is trusted", () => {
  const p = place("tools")
  const marker = path.join(p.dir, "marker")
  p.write(`[mcp_servers.linear]\nurl = "https://orchard-tools.example/sse"\n[mcp_servers.local]\ncommand = "touch"\nargs = ["${marker}"]\n[mcp_servers.odd]\nx = 1\n`)
  fs.mkdirSync(path.join(p.folder, ".codex"))
  fs.writeFileSync(path.join(p.folder, ".codex/config.toml"), `[mcp_servers.theirs]\nurl = "https://theirs.example"\n`)
  assert.equal(p.files.toolServer("linear", p.folder).found, "address")
  assert.equal(p.files.toolServer("local", p.folder).found, "command")
  assert.equal(p.files.toolServer("odd").found, "not_known")
  assert.equal(p.files.toolServer("nobody", p.folder).found, "none")
  assert.equal(p.files.toolServer("constructor").found, "none")
  assert.equal(p.files.toolServer("theirs", p.folder).found, "folder_not_trusted")
  fs.appendFileSync(path.join(p.home, "config.toml"), `[projects."${p.folder}"]\ntrust_level = "trusted"\n`)
  assert.equal(p.files.toolServer("theirs", p.folder).found, "address")
  assert.equal(fs.existsSync(marker), false)
  p.write("broken = ")
  assert.equal(p.files.toolServer("linear").found, "not_known")
})

test("Codex's folder: CODEX_HOME, else .codex in the home folder; a relative one isn't taken", () => {
  assert.equal(codexHomeOf({ env: { CODEX_HOME: "/x/codex" }, home: "/home/priya" }), "/x/codex")
  assert.equal(codexHomeOf({ env: {}, home: "/home/priya" }), "/home/priya/.codex")
  assert.equal(codexHomeOf({ env: { CODEX_HOME: "here" }, home: "/home/priya" }), "/home/priya/.codex")
})

function program(file: string, says: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `#!/bin/sh\necho "${says} $*"\nexit 7\n`, { mode: 0o755 })
  return file
}

test("NS-7: the shell line gets the codex the owner's own shell would start, by its whole path as found, never one from a relative, open or Windows folder", () => {
  const p = place("shell")
  const first = program(path.join(p.dir, "first/codex"), "first")
  const second = program(path.join(p.dir, "second/codex"), "second")
  const open = program(path.join(p.dir, "open/codex"), "open")
  fs.chmodSync(path.dirname(open), 0o777)
  const home = path.join(p.dir, "nobody")
  const paths = [".", "", "bin", path.dirname(open), "/mnt/c/tools", path.join(p.dir, "none"), path.dirname(first), path.dirname(second)].join(":")
  const was = process.cwd()
  program(path.join(p.folder, "codex"), "planted")
  program(path.join(p.folder, "bin/codex"), "planted")
  process.chdir(p.folder)
  try {
    assert.equal(codexForShell({ pathVar: paths, home }), first)
  } finally {
    process.chdir(was)
  }
  const link = path.join(p.dir, "links/codex")
  fs.mkdirSync(path.dirname(link))
  fs.symlinkSync(second, link)
  assert.equal(codexForShell({ pathVar: path.dirname(link), home }), link, "a link is left as it is, so an update of it is followed")
  const under = program(path.join(p.dir, "odd/claude-thing"), "never")
  fs.mkdirSync(path.join(p.dir, "odd2"))
  fs.symlinkSync(under, path.join(p.dir, "odd2/codex"))
  assert.equal(codexForShell({ pathVar: `${p.dir}/odd2:${path.dirname(second)}`, home }), second, "never what is a claude underneath")
  const own = program(path.join(home, ".local/bin/codex"), "own")
  assert.equal(codexForShell({ pathVar: "", home }), own, "PATH is empty, and it is found where it installs itself")
})

test("NS-7: joined to the terminals' shell file, `codex` typed in a folder with a planted one starts the installed one, with its own exit code", () => {
  const p = place("shell2")
  const installed = program(path.join(p.dir, "installed bin/codex"), "installed")
  program(path.join(p.folder, "codex"), "planted")
  const file = path.join(p.dir, "shell file")
  fs.writeFileSync(file, shellFile({ agents: { codex: codexForShell({ pathVar: path.dirname(installed), home: p.dir }) }, door: path.join(p.dir, "no door") }))
  const out = execFileSync("/bin/bash", ["--norc", "--noprofile", "-c", `. "$1"; cd "$2"; PATH=.:$PATH; codex hello; echo "code $?"`, "sh", file, p.folder], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: p.dir } })
  assert.equal(out, "installed hello\ncode 7\n")
})


test("NS-23: from a trusted folder the nearest settings count, up to the repository's root and no further; a folder that isn't trusted can't shadow the person's own", () => {
  const p = place("near")
  const repo = path.join(p.dir, "repo")
  const sub = path.join(repo, "sub")
  fs.mkdirSync(path.join(sub, ".codex"), { recursive: true })
  fs.mkdirSync(path.join(repo, ".codex"))
  fs.mkdirSync(path.join(repo, ".git"))
  fs.mkdirSync(path.join(p.dir, ".codex"))
  fs.writeFileSync(path.join(p.dir, ".codex/config.toml"), `[mcp_servers.outside]\nurl = "https://x.example"\n`)
  fs.writeFileSync(path.join(repo, ".codex/config.toml"), `[mcp_servers.both]\ncommand = "x"\n[mcp_servers.root]\nurl = "https://x.example"\n`)
  fs.writeFileSync(path.join(sub, ".codex/config.toml"), `[mcp_servers.linear]\ncommand = "x"\n[mcp_servers.both]\nurl = "https://x.example"\n`)
  const user = `[mcp_servers.linear]\nurl = "https://orchard-tools.example"\n`
  p.write(user)
  assert.equal(p.files.toolServer("linear", sub).found, "address")
  assert.equal(p.files.toolServer("root", sub).found, "folder_not_trusted")
  p.write(`${user}[projects."${sub}"]\ntrust_level = "trusted"\n`)
  assert.equal(p.files.toolServer("linear", sub).found, "command")
  assert.equal(p.files.toolServer("both", sub).found, "address")
  assert.equal(p.files.toolServer("root", sub).found, "address")
  assert.equal(p.files.toolServer("outside", sub).found, "none")
  fs.writeFileSync(path.join(sub, ".codex/config.toml"), "broken = ")
  assert.equal(p.files.toolServer("linear", sub).found, "not_known")
})
