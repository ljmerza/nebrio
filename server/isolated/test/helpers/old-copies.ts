/** Copies in every state, in a world whose look at them (whether their work is back) can be held or answered otherwise at a chosen moment. */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import type { TestContext } from "node:test"
import type { SessionSummary } from "../../../codec/src/index.ts"
import type { Work } from "../../../files/src/work/work.ts"
import type { SealedOptions } from "../../src/index.ts"
import { resting } from "./commands.ts"
import { commit, lay, repository, type Files } from "../../../box/test/helpers/repo.ts"
import { settle, World } from "./world.ts"

const id = (n: number): string => `0b8f6a62-6a43-4f1e-9a43-0000000000${n}`
export const IDS = { sort: id(11), tidy: id(12), look: id(13), grid: id(14), gone: id(15), runs: id(16), young: id(17) }
export const NAMES: Record<string, string> = {
  [IDS.sort]: "Sort the apple photos by variety", [IDS.tidy]: "Tidy the importer", [IDS.look]: "Look for slow tests", [IDS.grid]: "Grid of varieties", [IDS.gone]: "Old experiment", [IDS.runs]: "Nightly fuzz",
}
export const PROJECT: Files = {
  ".nebrio/protected": "# not these\nLICENSE\n/db/\n", LICENSE: "MIT\n", "CLAUDE.md": "Be kind.\n", "db/schema.sql": "create table a;\n", "photos/sort.py": "print(1)\n", "photos/list.txt": "a\nb\n", "readme.txt": "Orchard\n",
}
type Back = Awaited<ReturnType<Work["back"]>>
export interface OldCopies {
  w: World
  repo: string
  copies: string
  before: { f: ((keep: string) => void | Promise<void>) | null }
  after: { f: ((keep: string, b: Back) => Back | Promise<Back>) | null }
  /** Which copies were looked at, in their order. */
  looks: string[]
  read(): Promise<any>
  works(): Promise<Record<string, any>>
  /** The request for these copies; `yes`: the person says yes to what is asked. */
  discard(sessionIds: string[], o?: { yes?: boolean; basedOn?: string }): Promise<any>
  begin(sessionId: string, folder?: string): Promise<string>
  /** A session on a copy that changes these files, perhaps commits them, and ends. Its copy's folder. */
  made(sessionId: string, files?: Files, o?: { commit?: string; folder?: string }): Promise<string>
  there(sessionId: string): boolean
  setDays(days: number | undefined): Promise<void>
  /** Goes on by so much, and what was due is under way. */
  later(ms: number): Promise<void>
}
export async function oldCopies(t: TestContext, o: { files?: Files; times?: SealedOptions["keptTimes"]; extra?: Partial<SealedOptions> } = {}): Promise<OldCopies> {
  const before: OldCopies["before"] = { f: null }
  const after: OldCopies["after"] = { f: null }
  const looks: string[] = []
  const w = await World.make(t, {
    extra: { keptTimes: { clearMs: 0, ...o.times }, ...o.extra },
    wrap: (on) => new Proxy(on, {
      get(real, k) {
        if (k === "back") {
          return async (at: { copy: string }) => {
            const keep = path.basename(path.dirname(at.copy))
            looks.push(keep)
            await before.f?.(keep)
            const b = await real.back(at as never)
            return after.f ? await after.f(keep, b) : b
          }
        }
        const v = (real as unknown as Record<PropertyKey, unknown>)[k]
        return typeof v === "function" ? v.bind(real) : v
      },
    }),
  })
  for (const [sessionId, text] of Object.entries(NAMES)) w.cards.set(sessionId, named(sessionId, text))
  const repo = path.join(w.projects, "orchard")
  fs.mkdirSync(repo)
  repository(repo, { ...PROJECT, ...o.files })
  const k: OldCopies = {
    w, repo, copies: path.join(w.state, "copies"), before, after, looks,
    read: () => w.ok("sealed.kept.read"),
    works: async () => Object.fromEntries((await k.read()).copies.map((c: any) => [c.sessionId, c.work])),
    discard: async (sessionIds, { yes = false, basedOn } = {}) =>
      w.ask("sealed.kept.discard", { basedOn: basedOn ?? (await k.read()).revision, what: { kind: "copies", sessionIds } }, { yes: yes ? ["discard_copies"] : [] }),
    async begin(sessionId, folder = repo) {
      const r = await w.begin({ sessionId, folder, onCopy: true })
      return r.folder
    },
    async made(sessionId, files = {}, m = {}) {
      const at = await k.begin(sessionId, m.folder)
      lay(at, files)
      if (m.commit !== undefined) commit(at, m.commit)
      await w.end(sessionId)
      return at
    },
    there: (sessionId) => fs.existsSync(path.join(k.copies, sessionId)),
    async setDays(days) {
      await w.change({ kind: "old_copies", ...(days !== undefined ? { days } : {}) })
    },
    async later(ms) {
      w.h.jump(ms)
      await settle()
    },
  }
  return k
}
export function named(sessionId: string, text: string): SessionSummary {
  const card = resting() as SessionSummary
  return { ...card, id: sessionId, name: { ...card.name, text: { ...card.name.text, text } } } as SessionSummary
}
/** What stands in the owner's log of one kind. */
export const logged = (k: OldCopies, kind: string): any[] => (k.w.problems as { kind: string }[]).filter((p) => p.kind === kind)
/** One copy in every state the contract's sample shows. */
export async function every(k: OldCopies): Promise<void> {
  const { sort, tidy, look, grid, gone, runs } = IDS
  await k.made(sort, { "photos/sort.py": "print(2)\n" }, { commit: "Sort them" })
  await k.made(tidy, { "readme.txt": "Tidied\n" })
  await k.made(look)
  await k.made(grid, { "grid.txt": "a grid\n", "photos/list.txt": null }, { commit: "Grid" })
  const other = path.join(k.w.projects, "experiment")
  fs.mkdirSync(other)
  repository(other, { "a.txt": "a\n" })
  await k.made(gone, { "b.txt": "b\n" }, { folder: other })
  fs.rmSync(other, { recursive: true })
  // The first two's work is in the project: one in a commit, one lying in the folder.
  lay(k.repo, { "photos/sort.py": "print(2)\n" })
  commit(k.repo, "Sorted")
  lay(k.repo, { "readme.txt": "Tidied\n" })
  await k.begin(runs)
  assert.ok(k.there(runs))
}
