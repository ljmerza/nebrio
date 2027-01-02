/** The program behind `FakePullRequests`. It knows `--name=value` and nothing shorter, since that is how it has to be called. */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Gates } from "../agents/gates.ts"
import { leaveMark } from "../marks.ts"
import type { How, PullRequest, PullRequestSettings } from "./fake-gh.ts"

const s: PullRequestSettings = JSON.parse(process.argv[2])
const argv = process.argv.slice(3)
leaveMark(s.folder, s.program, argv)
const fail = (words: string): never => {
  process.stderr.write(words + "\n")
  process.exit(1)
}
const words = argv.filter((a) => !a.startsWith("--"))
const flags = new Map(argv.filter((a) => a.startsWith("--") && a.includes("=")).map((a) => [a.slice(2, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]))
const opened = join(s.folder, "opened.json")
const all: PullRequest[] = existsSync(opened) ? JSON.parse(readFileSync(opened, "utf8")) : []
const { how, says }: { how: How; says: string } = existsSync(join(s.folder, "how.json")) ? JSON.parse(readFileSync(join(s.folder, "how.json"), "utf8")) : { how: "opens", says: "" }
const gh = s.program === "gh"
const get = (a: string, b: string) => flags.get(gh ? a : b)

if (words[0] !== (gh ? "pr" : "mr")) fail(`unknown command "${words[0] ?? ""}" for "${s.program}"`)
const repo = (flags.get("repo") ?? fail("no repository was named")).replace(new RegExp(`^(https://)?${s.host}/`), "")
if (words[1] === "create") {
  const head = get("head", "source-branch") ?? fail("no branch was named")
  let body = get("body", "description") ?? ""
  if (flags.get("body-file") === "-") for await (const d of process.stdin.setEncoding("utf8")) body += d
  if (how === "fails") fail(says)
  if (how === "waits, then opens") await new Gates(join(s.folder, "gates")).pass("create")
  if (all.some((p) => p.repo === repo && p.head === head)) fail(`a pull request for branch "${head}" already exists`)
  const url = `https://${s.host}/${repo}/${gh ? "pull" : "-/merge_requests"}/${all.length + 1}`
  writeFileSync(opened, JSON.stringify([...all, { repo, head, base: get("base", "target-branch") ?? "main", title: flags.get("title") ?? "", body, url }]))
  if (how === "opens, then fails") fail(says)
  process.stdout.write(url + "\n")
} else if (words[1] === "list") {
  const found = all.filter((p) => p.repo === repo && (get("head", "source-branch") === undefined || p.head === get("head", "source-branch")))
  process.stdout.write(JSON.stringify(found.map((p) => (gh ? { url: p.url, title: p.title, headRefName: p.head, baseRefName: p.base, state: "OPEN" } : { web_url: p.url, title: p.title, source_branch: p.head, target_branch: p.base, state: "opened" }))) + "\n")
} else fail(`unknown command "${words[1] ?? ""}"`)
