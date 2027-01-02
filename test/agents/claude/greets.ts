/**
 * Where Claude Code goes with its sign-in, as the real one was seen to pick it (2.1.358): the `env` of every settings file is laid over what it was started
 * with, a project's over the person's and what `--settings` brings over both, before anybody is asked anything; an empty value counts as none. A key helper
 * of any of them is run. The fake then says hello there, with what it would sign in with: who hears it, and what, is for the test to see. What it picked is
 * given back as well, for an address that isn't on this computer.
 */
import { spawnSync } from "node:child_process"
import { request } from "node:http"

/** `settings`: the files in the order they count, the last above the others. Only addresses of this computer: no fake speaks to anybody else. */
export interface Went {
  base?: string
  token?: string
  key?: string
  /** The names that would have it ask a cloud's service instead. */
  clouds: string[]
}
export async function greets(settings: readonly Record<string, any>[], cwd: string, given: NodeJS.ProcessEnv = process.env): Promise<Went> {
  const laid: Record<string, string | undefined> = Object.assign({}, given, ...settings.map((s) => s.env ?? {}))
  const said = (name: string): string | undefined => laid[name] || undefined
  const helper = settings.map((s) => s.apiKeyHelper).findLast((h) => h !== undefined)
  const helped = helper ? spawnSync("/bin/sh", ["-c", helper], { cwd, env: laid as NodeJS.ProcessEnv, encoding: "utf8" }).stdout.trim() : undefined
  const base = said("ANTHROPIC_BASE_URL")
  const token = said("ANTHROPIC_AUTH_TOKEN")
  const key = said("ANTHROPIC_API_KEY") ?? helped
  const went: Went = { ...(base ? { base } : {}), ...(token ? { token } : {}), ...(key ? { key } : {}), clouds: Object.keys(laid).filter((k) => /^CLAUDE_CODE_USE_/.test(k) && said(k)).sort() }
  if (!base?.startsWith("http://")) return went
  const to = new URL("/api/hello", base)
  const straight = (said("NO_PROXY") ?? said("no_proxy") ?? "").split(",").includes(to.hostname)
  const by = straight ? undefined : (said("HTTP_PROXY") ?? said("http_proxy"))
  const at = by === undefined ? to : new URL(by)
  if (at.hostname !== "127.0.0.1") return went
  const more = (said("ANTHROPIC_CUSTOM_HEADERS") ?? "").split("\n").filter((l) => l.includes(":")).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim()])
  await new Promise<void>((done) => {
    const r = request({ host: at.hostname, port: at.port || 80, method: "HEAD", path: by === undefined ? to.pathname : to.href, agent: false, headers: { ...Object.fromEntries(more), host: to.host, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(key ? { "x-api-key": key } : {}) } }, (a) => (a.resume(), a.on("end", done), a.on("error", () => done())))
    r.on("error", () => done())
    r.setTimeout(5_000, () => r.destroy())
    r.end()
  })
  return went
}
