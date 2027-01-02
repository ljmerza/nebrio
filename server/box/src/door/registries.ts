/**
 * Places the door only fetches from (DESIGN §10.15 "`fetch_only` places are readable"): the session's tools are
 * pointed at a plain address on the porch, one for each place, and the door speaks to the place itself. Here is what each
 * has: which paths, what the door asks with, and how addresses in what comes back are turned to the porch's.
 */

/** The porch's plain address for the first place; each has the next port. */
export const FETCH_PORT = 63280
/** A package's name with its scope, version and file has 200 letters at most. */
export const PATH_MAX = 300
/** What `git fetch` says it wants, at most: 20,000 lines of 50 letters. */
export const WANTS_MAX = 1024 * 1024

export interface Registry {
  kind: "npm" | "pypi" | "files" | "crates_index" | "crates" | "go" | "go_sums" | "git"
  host: string
}
const REGISTRIES: Registry[] = [
  { kind: "npm", host: "registry.npmjs.org" },
  { kind: "pypi", host: "pypi.org" },
  { kind: "files", host: "files.pythonhosted.org" },
  { kind: "crates_index", host: "index.crates.io" },
  { kind: "crates", host: "static.crates.io" },
  { kind: "go", host: "proxy.golang.org" },
  { kind: "go_sums", host: "sum.golang.org" },
  { kind: "git", host: "github.com" },
  { kind: "git", host: "gitlab.com" },
  { kind: "git", host: "codeberg.org" },
]
export const registryOf = (host: string): Registry | null => REGISTRIES.find((r) => r.host === host) ?? null

/** The one repository of `project_code`, as the real folder's settings name it. */
export interface ProjectCode {
  host: string
  /** `owner/name`, without `.git`. */
  path: string
}
export const goodProjectPath = (p: string): boolean => p.length <= 200 && /^[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*)+$/.test(p) && !p.endsWith(".git") && !p.split("/").some((x) => x === "." || x === "..")

const NAME = "[A-Za-z0-9_][A-Za-z0-9._-]{0,127}"
const VERSION = "[A-Za-z0-9][A-Za-z0-9.+!_-]{0,99}"
const NPM = `(?:@${NAME}(?:/|%2[fF]))?${NAME}`
const PATHS: Record<Exclude<Registry["kind"], "git">, RegExp> = {
  npm: new RegExp(`^/(?:${NPM}(?:/${VERSION})?|(?:@${NAME}/)?${NAME}/-/${NAME}\\.tgz|-/npm/v1/keys|-/ping)$`),
  pypi: new RegExp(`^/(?:simple/${NAME}/?|pypi/${NAME}/(?:${VERSION}/)?json)$`),
  files: /^\/packages\/(?:[0-9a-z.]{1,64}\/){1,5}[A-Za-z0-9][A-Za-z0-9.+!_-]{0,199}$/,
  crates_index: new RegExp(`^/(?:config\\.json|[123]/${NAME}|[a-z0-9_-]{1,2}/[a-z0-9_-]{1,2}/${NAME})$`),
  crates: new RegExp(`^/crates/${NAME}/(?:${VERSION}/download|${NAME}\\.crate)$`),
  go: /^\/(?:(?:[a-z0-9.!~_-]+\/)+@(?:latest|v\/(?:list|v[0-9][0-9A-Za-z.!+-]{0,99}\.(?:info|mod|zip)))|sumdb\/sum\.golang\.org\/(?:supported|latest|lookup\/[A-Za-z0-9.!~_\/-]+@v[0-9][0-9A-Za-z.!+-]{0,99}(?:\/go\.mod)?|tile\/[0-9a-z\/.]{1,60}))$/,
  go_sums: /^\/(?:latest|lookup\/[A-Za-z0-9.!~_\/-]+@v[0-9][0-9A-Za-z.!+-]{0,99}(?:\/go\.mod)?|tile\/[0-9a-z\/.]{1,60})$/,
}

export interface FetchAsk {
  method: "GET" | "HEAD" | "POST"
  path: string
  headers: Record<string, string>
  /** What git wants, checked; only with POST. */
  body?: Buffer
}

/** A request of the session's to one of these places, as the door will make it; null: it isn't only fetching. */
export function fetchAsk(reg: Registry, code: ProjectCode | null, req: { method: string; url: string; accept: string; gitProtocol: string }): FetchAsk | null {
  const { method, url } = req
  if (method !== "GET" && method !== "HEAD" && method !== "POST") return null
  if (url.length > PATH_MAX || /(^|\/)\.{1,2}(\/|$)|\/\/|%2e|[\\#]/i.test(url)) return null
  const ours = { "user-agent": "nebrio", "accept-encoding": "identity" }
  if (reg.kind === "git") {
    if (!code || code.host !== reg.host) return null
    const at = [`/${code.path}`, `/${code.path}.git`].find((p) => url.toLowerCase().startsWith(`${p.toLowerCase()}/`))
    if (at === undefined) return null
    const what = url.slice(at.length)
    const v2: Record<string, string> = /^version=2$/.test(req.gitProtocol) ? { "git-protocol": "version=2" } : {}
    const base = `/${code.path}.git`
    if (method === "GET" && what === "/info/refs?service=git-upload-pack") return { method, path: `${base}${what}`, headers: { ...ours, accept: "*/*", ...v2 } }
    if (method === "POST" && what === "/git-upload-pack") return { method, path: `${base}${what}`, headers: { ...ours, accept: "application/x-git-upload-pack-result", "content-type": "application/x-git-upload-pack-request", ...v2 } }
    return null
  }
  if (method === "POST" || !PATHS[reg.kind].test(url)) return null
  return { method, path: url, headers: { ...ours, accept: acceptOf(reg.kind, req.accept) } }
}

/** One of the door's own words for what it takes back, chosen by what the tool asked for. */
function acceptOf(kind: Registry["kind"], asked: string): string {
  if (kind === "npm" && asked.includes("application/vnd.npm.install-v1+json")) return "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*"
  if (kind === "pypi" && asked.includes("application/vnd.pypi.simple.v1+json")) return "application/vnd.pypi.simple.v1+json, application/vnd.pypi.simple.v1+html; q=0.1, text/html; q=0.01"
  return "*/*"
}

const LINES: RegExp[] = [
  /^want [0-9a-f]{40,64}(?: [A-Za-z0-9._:=+\/ -]{0,400})?$/,
  /^have [0-9a-f]{40,64}$/,
  /^done$/,
  /^command=(?:ls-refs|fetch)$/,
  /^agent=git\/[A-Za-z0-9._+()-]{1,60}$/,
  /^session-id=[A-Za-z0-9.-]{1,80}$/,
  /^object-format=sha(?:1|256)$/,
  /^(?:peel|symrefs|unborn|thin-pack|no-progress|include-tag|ofs-delta|sideband-all|wait-for-done|deepen-relative)$/,
  /^ref-prefix (?:HEAD|refs\/[A-Za-z0-9._\/+-]{0,200})$/,
  /^shallow [0-9a-f]{40,64}$/,
  /^deepen [0-9]{1,10}$/,
  /^deepen-since [0-9]{1,12}$/,
  /^want-ref refs\/[A-Za-z0-9._\/+-]{1,200}$/,
  /^filter (?:blob:none|blob:limit=[0-9]{1,12}[kmg]?|tree:[0-9]{1,3})$/,
]
/** Whether this is nothing but `git fetch` saying which commits it wants and has. */
export function onlyWants(body: Buffer): boolean {
  let at = 0
  while (at < body.length) {
    const head = body.subarray(at, at + 4).toString("latin1")
    if (!/^[0-9a-f]{4}$/.test(head)) return false
    const n = Number.parseInt(head, 16)
    if (n < 4) {
      if (n === 3) return false
      at += 4
      continue
    }
    if (n === 4 || at + n > body.length) return false
    const line = body.subarray(at + 4, at + n).toString("latin1").replace(/\n$/, "")
    if (!LINES.some((re) => re.test(line))) return false
    at += n
  }
  return body.length > 0
}

/** The most of an answer that is held whole to turn its addresses: npm's longest list of versions has about 40 MB. */
export const TURNED_MAX = 64 * 1024 * 1024
/** Which of these places' answers hold addresses to turn. */
export const hasAddresses = (kind: Registry["kind"], path: string): boolean => kind === "npm" ? !path.endsWith(".tgz") : kind === "pypi" || (kind === "crates_index" && path === "/config.json")

/** Every address of a place in `text`, turned to the porch's plain one. `ports`: host → port. */
export function turnAddresses(text: string, ports: ReadonlyMap<string, number>): string {
  let out = text
  for (const [host, port] of ports) out = out.replaceAll(`https://${host}/`, `http://127.0.0.1:${port}/`).replaceAll(`"https://${host}"`, `"http://127.0.0.1:${port}"`)
  return out
}

/** The variables that point the session's tools at the porch. */
export function toolEnv(ports: ReadonlyMap<string, number>, code: ProjectCode | null): Record<string, string> {
  const env: Record<string, string> = {}
  const at = (host: string): string | null => (ports.has(host) ? `http://127.0.0.1:${ports.get(host)}` : null)
  const npm = at("registry.npmjs.org")
  if (npm) Object.assign(env, { npm_config_registry: `${npm}/`, npm_config_replace_registry_host: "npmjs", npm_config_audit: "false", npm_config_fund: "false", npm_config_update_notifier: "false", YARN_REGISTRY: npm, YARN_NPM_REGISTRY_SERVER: npm, YARN_UNSAFE_HTTP_WHITELIST: "127.0.0.1", COREPACK_NPM_REGISTRY: npm })
  const pypi = at("pypi.org")
  if (pypi) Object.assign(env, { PIP_INDEX_URL: `${pypi}/simple/`, PIP_TRUSTED_HOST: "127.0.0.1", PIP_DISABLE_PIP_VERSION_CHECK: "1", UV_INDEX_URL: `${pypi}/simple/`, UV_DEFAULT_INDEX: `${pypi}/simple/` })
  const go = at("proxy.golang.org")
  if (go) Object.assign(env, { GOPROXY: go })
  // Go compares with the same signed sums wherever it fetches them.
  const sums = at("sum.golang.org")
  if (sums) Object.assign(env, { GOSUMDB: `sum.golang.org ${sums}` })
  const index = at("index.crates.io")
  // Cargo takes another source from a file only: setup.py writes it.
  if (index) env.NEBRIO_BOX_CARGO = `sparse+${index}/`
  if (code) {
    const git = at(code.host)
    if (git) Object.assign(env, { GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: `url.${git}/.insteadOf`, GIT_CONFIG_VALUE_0: `https://${code.host}/`, GIT_CONFIG_KEY_1: `url.${git}/.insteadOf`, GIT_CONFIG_VALUE_1: `git@${code.host}:`, GIT_CONFIG_KEY_2: `url.${git}/.insteadOf`, GIT_CONFIG_VALUE_2: `ssh://git@${code.host}/` })
  }
  return env
}

