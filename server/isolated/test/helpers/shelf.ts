/** A world with the registries in it, and sessions on copies of a project with lock files. */
import fs from "node:fs"
import path from "node:path"
import type { TestContext } from "node:test"
import type { SealedLess } from "../../../codec/src/index.ts"
import { FETCH_PORT } from "../../../box/src/door/registries.ts"
import type { SealedOptions } from "../../src/index.ts"
import { plainAsk, type Answer } from "../../../box/test/helpers/lab.ts"
import { HOSTS, openViews, registries, type Registries } from "../../../box/test/helpers/registries.ts"
import { repository, type Files } from "../../../box/test/helpers/repo.ts"
import { World } from "./world.ts"

export const NO_INTERNET: SealedLess = { network: "maker_only", clean: "no" }
export const NARROW = (...names: string[]): SealedLess => ({ network: "places", clean: "no", places: { lists: [], names } })

export interface Shelf {
  w: World
  repo: string
  reg: Registries
  /** Where the packages are kept. */
  store: string
  /** A session on a copy of `folder` (the repository when left out); `null`: with the whole internet. What it has set for its tools. */
  begin(name: string, less: SealedLess | null, o?: { folder?: string }): Promise<Record<string, string>>
  end(name: string): Promise<void>
  id(name: string): string
  sock(name: string): string
  view(name: string): string
}
export async function shelf(t: TestContext, files: Files, extra: Partial<SealedOptions> = {}): Promise<Shelf> {
  let reg!: Registries
  // Registered first, done last: the views are opened before the world is taken away.
  const w = await World.make(null, { sites: Object.values(HOSTS), extra })
  reg = await registries(w.lab)
  t.after(async () => {
    openViews(w.state)
    await w.close()
  })
  const repo = path.join(w.projects, "orchard")
  fs.mkdirSync(repo)
  repository(repo, files)
  const ids = new Map<string, string>()
  const s: Shelf = {
    w, repo, reg, store: path.join(w.state, "packages"),
    id(name) {
      if (!ids.has(name)) ids.set(name, `0b8f6a62-6a43-4f1e-9a43-${String(ids.size + 1).padStart(12, "0")}`)
      return ids.get(name)!
    },
    async begin(name, less, { folder = repo } = {}) {
      const sessionId = s.id(name)
      const ask = { folder, onCopy: true, ...(less ? { network: "less" as const, less } : {}) }
      const r = w.record(sessionId) ? await w.back(sessionId, ask) : await w.start({ sessionId, ...ask })
      if (!r.ok) throw new Error(JSON.stringify([r.refused, w.problems]))
      const run = [...w.box(sessionId).run, ...r.terminal.args]
      return Object.fromEntries(run.flatMap((x, i) => (run[i - 1] === "-e" && x.includes("=") ? [[x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)]] : [])))
    },
    end: (name) => w.end(s.id(name)),
    sock: (name) => w.sock(s.id(name)),
    view: (name) => path.join(w.state, "packages", "views", s.id(name)),
  }
  return s
}
/** What a tool of the session gets from the plain address `at` that a variable of it names. */
export const tool = (p: Shelf, name: string, at: string, url: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Answer> =>
  plainAsk(p.sock(name), { t: "fetch", i: Number(new URL(at.replace("sparse+", "")).port) - FETCH_PORT }, { path: url, ...o })
