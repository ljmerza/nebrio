// Stands in for `git`, `gh` and `glab`: writes down how it was called, and does as a plain git would with what it finds in the
// folder it is run in (settings, hooks), so that a trap that could be reached leaves its mark. Its state lies beside it.
import { execSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const at = path.dirname(process.argv[1])
const tool = path.basename(process.argv[1])
const args = process.argv.slice(2)
const cwd = process.cwd()
const say = JSON.parse(fs.readFileSync(path.join(at, "say.json"), "utf8"))
const read = (f) => { try { return fs.readFileSync(f, "utf8") } catch { return "" } }
const input = tool === "git" ? "" : fs.readFileSync(0, "utf8")
fs.appendFileSync(path.join(at, "log.jsonl"), `${JSON.stringify({ tool, args, cwd, env: process.env, input, lies: fs.readdirSync(cwd), pid: process.pid, tty: process.stdin.isTTY === true })}\n`)

const end = (code, out = "", err = "") => { fs.writeSync(1, out); fs.writeSync(2, err); process.exit(code) }
const wait = (ms) => ms && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const file = (branch) => path.join(at, "there", encodeURIComponent(branch))
const lead = []
while (args[0] === "-c") lead.push(args.splice(0, 2)[1])

function settings(f, into) {
  let section = ""
  for (const line of read(f).split("\n")) {
    const s = /^\s*\[(\w+)(?:\s+"(.*)")?\]/.exec(line)
    if (s) { section = `${s[1].toLowerCase()}${s[2] !== undefined ? `.${s[2]}` : ""}`; continue }
    const k = /^\s*(\w+)\s*=\s*(.*)$/.exec(line)
    if (!k) continue
    into.push([`${section}.${k[1].toLowerCase()}`, k[2]])
    if (section === "include" && k[1].toLowerCase() === "path") settings(path.resolve(path.dirname(f), k[2]), into)
  }
  return into
}

if (tool === "git") {
  if (args[0] === "config") {
    if (say.config.do === "fails") end(128, "", "fatal: bad config line 1\n")
    const all = say.config.all
    end(all.length ? 0 : 1, all.map(([k, v]) => `${k}\n${v}\0`).join(""))
  }
  const own = settings(path.join(cwd, ".git", "config"), [])
  const last = (k) => lead.map((x) => [x.slice(0, x.indexOf("=")).toLowerCase(), x.slice(x.indexOf("=") + 1)]).concat().reduceRight((a, [n, v]) => a ?? (n === k ? v : undefined), undefined) ?? own.findLast(([n]) => n === k)?.[1]
  const run = (c) => { try { execSync(c, { cwd, stdio: "ignore" }) } catch { /* it was run */ } }
  for (const k of ["core.sshcommand", "core.fsmonitor", "credential.helper"]) if (last(k)) run(last(k).replace(/^!/, ""))
  for (const [k, v] of own) if (/^filter\..*\.clean$/.test(k)) run(v)
  const hook = path.resolve(cwd, last("core.hookspath") ?? ".git/hooks", "pre-push")
  if (args[0] === "push" && !args.includes("--no-verify") && fs.existsSync(hook)) run(hook)
  const rest = args.slice(args.indexOf("--") + 1)
  for (const [k, v] of own) {
    const m = /^url\.(.*)\.insteadof$/.exec(k)
    if (m && rest[0].startsWith(v)) rest[0] = m[1] + rest[0].slice(v.length)
  }
  if (args[0] === "ls-remote") {
    wait(say.ask.waitMs)
    if (say.ask.code) end(say.ask.code, "", say.ask.err ?? "")
    const c = read(file(rest[1].replace("refs/heads/", "")))
    end(0, c ? `${c}\t${rest[1]}\n` : "")
  }
  if (args[0] === "push") {
    const [commit, ref] = rest[1].split(":")
    const branch = ref.replace("refs/heads/", "")
    const objects = [path.join(cwd, ".git", "objects"), read(path.join(cwd, ".git", "objects", "info", "alternates")).trim()]
    if (!objects.some((o) => o && fs.existsSync(path.join(o, commit.slice(0, 2), commit.slice(2))))) end(1, "", `fatal: bad object ${commit}\n`)
    const line = (f, w) => `To ${rest[0]}\n${f}\t${commit}:${ref}\t${w}\n${f === "!" ? "" : "Done\n"}`
    const { push } = say
    const was = read(file(branch))
    const lands = () => { if (!was) { fs.writeFileSync(file(branch), commit); fs.appendFileSync(path.join(at, "arrived.jsonl"), `${JSON.stringify([rest[0], branch, commit])}\n`) } }
    if (push.lands === "first") lands()
    wait(push.waitMs)
    if (push.lands === "late") lands()
    if (push.code !== undefined) end(push.code, push.out ? line("!", push.out) : "", push.err ?? "")
    if (was === commit) end(0, line("=", "[up to date]"))
    if (was) end(1, line("!", "[rejected] (stale info)"), "error: failed to push some refs\n")
    lands()
    end(0, line("*", "[new branch]"))
  }
  end(1)
}

const pulls = () => read(path.join(at, "pulls.jsonl")).split("\n").filter(Boolean).map((l) => JSON.parse(l))
const flag = (n) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const says = say[tool]
if (args[0] === "auth") { wait(says.statusMs); end(says.signedIn ? 0 : 1, "", says.signedIn ? "Logged in\n" : "You are not logged into any hosts.\n") }
const repo = flag("repo").replace("https://", "")
if (args[1] === "create") {
  const n = pulls().length + 142
  const url = `https://${repo}/${tool === "gh" ? "pull" : "-/merge_requests"}/${n}`
  const opens = () => fs.appendFileSync(path.join(at, "pulls.jsonl"), `${JSON.stringify({ number: n, url, head: flag("head") ?? flag("source-branch"), base: flag("base") ?? flag("target-branch"), title: flag("title"), text: tool === "gh" ? input : flag("description"), draft: args.includes("--draft") })}\n`)
  const { create } = says
  if (create.opens === "first") opens()
  wait(create.waitMs)
  if (create.code !== undefined) end(create.code, create.out ?? "", create.err ?? "")
  opens()
  end(0, `${create.url ?? url}\n`)
}
if (args[1] === "list") {
  if (says.list?.code) end(says.list.code, "", says.list.err ?? "")
  const b = flag("head") ?? flag("source-branch")
  end(0, JSON.stringify(pulls().filter((p) => p.head === b).map((p) => (tool === "gh" ? { number: p.number, url: p.url } : { iid: p.number, web_url: p.url }))))
}
end(1)
