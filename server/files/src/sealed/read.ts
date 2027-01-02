/** `sealed.work.read`, `sealed.work.diff` and `sealed.patch.open` (PROTOCOL §11.2): what a session on a copy did, and what it left. */
import type { Reply, RequestOf, SealedCopy, SealedWork, WorkFile } from "../../../codec/src/index.ts"
import { sealedPatch } from "../../../storage/src/index.ts"
import type { RequestContext } from "../ports.ts"
import { busy, gone, serverBroke, stale } from "../words.ts"
import { cannotTell } from "../work/says.ts"
import type { WorkRow } from "../work/types.ts"
import { listOf, nameOf, thrownAway, threadsBusy, type SealedHost } from "./host.ts"
import { nameFromTitle } from "./words.ts"

/** The person's words for it, for a session that is at work. */
const STILL = "It is still working. Its changes can be read when it waits or has ended."
export const CHANGED = "It has changed since you looked. Read it again."

export async function read(h: SealedHost, req: RequestOf<"sealed.work.read">): Promise<Reply<"sealed.work.read">> {
  const f = await h.withCopy(req.sessionId)
  if ("refused" in f) return f
  if (f.session?.state === "working") return { refused: busy(STILL, "later") }
  const w = await h.read(f)
  if (w.r === "gone") return h.gone(f)
  if (w.r === "busy") return { refused: threadsBusy() }
  const now = h.d.clock.now()
  const ok: SealedWork = {
    sessionId: f.id, readAt: now, copy: structuredClone(f.copy) as SealedCopy,
    commits: w.commits, commitsTotal: w.commitsTotal, files: w.files.map(fileOf), filesTotal: w.filesTotal,
    protectedList: listOf(f.record, now), real: w.real, digest: w.digest, ...(w.incomplete ? { incomplete: w.incomplete } : {}),
  }
  return { ok }
}

const fileOf = (r: WorkRow): WorkFile => ({
  path: r.path, how: r.how, ...(r.from !== undefined ? { from: r.from } : {}), ...(r.added !== undefined ? { added: r.added } : {}), ...(r.removed !== undefined ? { removed: r.removed } : {}),
  binary: r.binary, closed: r.closed, committed: r.committed, marks: r.marks,
})

export async function diff(h: SealedHost, req: RequestOf<"sealed.work.diff">, ctx: RequestContext): Promise<Reply<"sealed.work.diff">> {
  const f = await h.withCopy(req.sessionId)
  if ("refused" in f) return f as Reply<"sealed.work.diff">
  const d = await h.d.work.diff({ at: f.lies.at, digest: req.digest, path: req.path, ...(req.commit !== undefined ? { commit: req.commit } : {}), deviceId: ctx.deviceId })
  switch (d.r) {
    case "view":
      return { ok: d.view }
    case "stale":
      return { refused: stale(CHANGED) }
    case "no_copy":
      return h.gone(f) as Reply<"sealed.work.diff">
    case "gone":
      return { refused: gone("That commit isn't there any more.") }
    default:
      return { refused: serverBroke(cannotTell(d.why === "other" ? "unreadable" : d.why).says) }
  }
}

export async function openPatch(h: SealedHost, req: RequestOf<"sealed.patch.open">, ctx: RequestContext): Promise<Reply<"sealed.patch.open">> {
  const f = await h.find(req.sessionId)
  if ("refused" in f) return (f.refused.cause === "moved" ? f : { refused: gone(NO_PATCH) }) as Reply<"sealed.patch.open">
  const left = f.record.leftWork
  if (left?.kind !== "kept" || f.record.patchSha256 === undefined) return { refused: gone(NO_PATCH) }
  if (left.keptUntil <= h.d.clock.now()) return { refused: gone(thrownAway("patch", left.keptUntil)) }
  const rel = sealedPatch(f.id)
  const t = await h.d.work.openPatch({ file: h.d.storage.folder.abs(rel), sha256: f.record.patchSha256, name: `${nameFromTitle(nameOf(f)) || "work"}.patch`, deviceId: ctx.deviceId })
  if (t) return { ok: t }
  // There, but not what was kept.
  if (await h.d.storage.folder.info(rel)) h.patchDamaged(f)
  return { refused: gone(thrownAway("patch")) }
}
const NO_PATCH = "There is no patch of its work."
