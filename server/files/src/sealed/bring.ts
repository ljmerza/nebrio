/** `sealed.work.bring` and `sealed.work.discard` (PROTOCOL §11.2): the work into the real folder after a yes that names it, or thrown away after one that says what is lost. */
import type { RealFolderNow, Refusal, Reply, RequestOf } from "../../../codec/src/index.ts"
import { sealedPatch } from "../../../storage/src/index.ts"
import type { RequestContext } from "../ports.ts"
import { SEALED, WORK } from "../values.ts"
import { busy, counted, invalid, serverBroke, stale } from "../words.ts"
import { HOOK_MANAGER } from "../names.ts"
import { goodBranch } from "../work/gitwrite.ts"
import type { Bringing, BroughtTime, BroughtWork, NotDone, WorkBack, WorkRead } from "../work/types.ts"
import { canGo, GOING, IN_THE_FOLDER, markedNames, nameOf, names, placeWords, threadsBusy, type Found, type Lies, type SealedHost } from "./host.ts"

type BringReply = Reply<"sealed.work.bring">

const CHANGED = "The work has changed since you looked. Read it again."
const ANOTHER = "Another session's work is being brought into this folder."
export const badBranch = (name: string, field: string): Refusal & { cause: "invalid" } => invalid(`A branch can't be called ${JSON.stringify(placeWords(name).slice(0, SEALED.branchSaid))}.`, field)

export async function bring(h: SealedHost, req: RequestOf<"sealed.work.bring">, ctx: RequestContext): Promise<BringReply> {
  const f = await h.withCopy(req.sessionId)
  if ("refused" in f) return f as BringReply
  if (f.session?.state === "working") return { refused: busy("It is still working. Its changes can be brought when it waits or has ended.", "later") }
  const { how } = req
  if (how.kind !== "on_top" && how.kind !== "branch") return { refused: invalid("Changes are brought on top or as a branch. This asked for something else.", "how") }
  if (how.kind === "branch" && !goodBranch(how.name)) return { refused: badBranch(how.name, "how.name") }
  const done = await h.alone(f.lies, "bring", async (): Promise<BringReply> => {
    // What a stop cut off comes first, also when it was this very bringing.
    if (!(await h.recover(f.lies))) return { refused: serverBroke("An earlier bringing was cut off and couldn't be put back yet. Nothing was brought.") }
    const before = h.seen(f.id, req.digest, req.realMark)
    // Looked at when it is asked about, and by the writer itself once more when the yes comes.
    let w = before
    if (!before || !req.confirmed?.length) {
      const now = await h.read(f)
      if (now.r === "gone") return h.gone(f) as BringReply
      if (now.r === "busy") return { refused: threadsBusy() }
      if (now.digest !== req.digest) return { refused: stale(CHANGED) }
      if (now.real.mark !== req.realMark) return { refused: changed(now.real, before?.real) }
      w = now
    }
    if (!w) return { refused: stale(CHANGED) }
    if (how.kind === "on_top") {
      if (w.filesTotal > WORK.files) return { refused: moreThanFits(w.filesTotal) }
      if (w.real.state !== "as_it_was" && w.real.state !== "moved_on") return { refused: changed(w.real, w.real) }
      const missing = how.leaveOut.find((n) => !w.files.some((r) => r.path === n))
      if (missing !== undefined) return { refused: invalid("One of the files to leave out isn't among its work.", "how.leaveOut") }
    }
    if (w.incomplete && !(how.kind === "branch" && w.filesTotal > WORK.files)) return { refused: serverBroke(w.incomplete.says) }
    const asked = h.d.yeses.ask(ctx.deviceId, req, [how.kind === "on_top" ? onTopQuestion(f, w, how.leaveOut) : branchQuestion(f, w, how.name)])
    if (asked) return { refused: asked }

    const r = await h.d.work.bring({ at: f.lies.at, keep: f.lies.keep, digest: req.digest, mark: req.realMark, how })
    if (r.r !== "brought" && r.r !== "brought_untold") return refusedOf(h, f, w, how, r)
    const told = r.r === "brought" ? r : untold(w, how, r.time)
    const as = { how: told.how, ...(told.branch !== undefined ? { branch: told.branch } : {}), files: told.files, at: told.at }
    await h.brought(f, f.lies, { ...as, digest: req.digest })
    h.forget(f.id)
    return { ok: { ...as, commits: told.commits, notBrought: told.notBrought } }
  })
  return done ?? { refused: busy(h.under(f.lies) === "push" ? BEING_PUSHED : ANOTHER, WORK.busySeconds) }
}
/** What the writer would have told of what it laid on top: it was this very work, by its digest. */
function untold(w: WorkRead, how: RequestOf<"sealed.work.bring">["how"], t: BroughtTime): BroughtTime & Pick<BroughtWork, "commits" | "notBrought"> {
  const out = new Set(how.kind === "on_top" ? (how.leaveOut as string[]) : [])
  const stay = w.files.filter((r) => !canGo(r) && !out.has(r.path)).map((r) => r.path)
  return { ...t, files: w.files.filter((r) => canGo(r) && !out.has(r.path)).length, commits: w.commitsTotal, notBrought: [...out, ...stay].slice(0, WORK.listed) }
}
export const BEING_PUSHED = "It is being pushed at this moment."

// ---- the questions ----

/** What of the work goes nowhere, said whenever there is any: nobody should take it for brought. */
const stays = (w: WorkRead): string => (w.closed.length > 0 ? ` Closed, so it stays in the copy: ${names(w.closed)}.` : "")

function onTopQuestion(f: Found, w: WorkRead, leaveOut: readonly string[]) {
  const out = new Set(leaveOut)
  const goes = w.files.filter((r) => canGo(r) && !out.has(r.path))
  const marked = markedNames(goes)
  return {
    kind: "bring_work" as const,
    says: `The changes of "${nameOf(f)}" (${counted(goes.length, "file")}) are laid on top of ${placeWords(w.real.folder)}, as changes nobody has committed.`
      + (marked.length > 0 ? ` Among them ${names(marked)}.` : "") + (out.size > 0 ? ` Left out: ${names([...out])}.` : "") + stays(w),
  }
}

function branchQuestion(f: Found, w: WorkRead, name: string) {
  const open = w.files.some((r) => !r.committed) || w.filesTotal > w.files.length
  const one = `one ${w.commitsTotal > 0 ? "more " : "commit "}for what wasn't committed`
  const what = w.commitsTotal === 0 ? one : `${counted(w.commitsTotal, "commit")}${open ? ` and ${one}` : ""}`
  const git = w.files.filter((r) => !r.closed && r.marks.some((m) => m.says === HOOK_MANAGER)).map((r) => r.path)
  const others = w.marked.filter((n) => !git.includes(n))
  const warnings = [
    ...(git.length > 0 ? [`Among the files ${git.length === 1 ? "is" : "are"} ${names(git)}, which git would run on your next commit once you check the branch out.`] : []),
    ...(others.length > 0 ? [`${git.length > 0 ? "Marked too" : "Marked among the files"}: ${names(others)}. Read them before you check the branch out.`] : []),
  ]
  return {
    kind: "bring_work" as const,
    says: `A new branch ${name} is made in ${placeWords(f.copy.real)} at the commit the copy began at, with ${what}. Nothing is checked out, and your own changes stay as they are.${stays(w)}`,
    ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
  }
}

// ---- why not ----

const moreThanFits = (size: number): Refusal & { cause: "too_large" } => ({
  cause: "too_large", says: `Work of more than ${counted(WORK.files, "file")} can't be laid on top. It can be brought as a branch.`, retry: "no", limit: WORK.files, limitUnit: "files", size,
})

/** How the real folder stands now, against how the person saw it. */
export function changed(now: RealFolderNow, then: RealFolderNow | undefined): Refusal & { cause: "folder_changed" } {
  const files = now.sameFiles.slice(0, SEALED.sameFiles)
  const state = now.state === "as_it_was" ? "moved_on" : now.state
  const since = (now.commitsSince ?? 0) - (then?.commitsSince ?? 0)
  const says =
    now.state === "same_files" && files.length > 0
      ? `Your folder has changes in ${names(files.slice(0, SEALED.sameFilesSaid))}${now.sameFilesTotal > SEALED.sameFilesSaid ? ` and ${counted(now.sameFilesTotal - SEALED.sameFilesSaid, "other file")}` : ""} too. Nothing was brought. It can be brought as a branch.`
    : now.state === "gone" ? "Your folder isn't there any more. Nothing was brought."
    : now.state === "cannot_tell" ? "How your folder stands couldn't be told. Nothing was brought. It can be brought as a branch."
    : now.state === "moved_on" && then?.commitsSince !== undefined && since > 0 ? `Your folder has ${counted(since, "commit")} since you looked. Nothing was brought.`
    : "Your folder isn't as you saw it. Nothing was brought."
  return { cause: "folder_changed", says, retry: "no", realFolder: { state: state as "moved_on", files } }
}

const FAILED: Record<NotDone, string> = {
  disk_full: "There is no room left on the disk. Nothing was brought.",
  no_permission: "Your user may not write there. Nothing was brought.",
  stopped: "The server is stopping. Nothing was brought.",
  time: "It took too long and was put back. Nothing was brought.",
  too_large: "There is too much here to bring. Nothing was brought.",
  unreadable: "The copy or your folder couldn't be read. Nothing was brought.",
  unsound: "One of its commits isn't sound. Nothing was brought.",
  other: "A fault in the server stopped this. Nothing was brought.",
}

function refusedOf(h: SealedHost, f: Found, w: WorkRead, how: RequestOf<"sealed.work.bring">["how"], r: Exclude<Bringing, { r: "brought" | "brought_untold" }>): BringReply {
  switch (r.r) {
    case "gone":
      return h.gone(f) as BringReply
    case "stale":
      return { refused: stale(CHANGED) }
    case "incomplete":
      return { refused: serverBroke("Not everything could be compared. Nothing was brought.") }
    case "too_many":
      return { refused: moreThanFits(r.files) }
    case "folder_changed":
      return { refused: changed(r.real, w.real) }
    case "nothing":
      return { refused: invalid("With all that left out, nothing is left to bring.", how.kind === "on_top" ? "how.leaveOut" : "how") }
    case "cant_leave_out":
      return { refused: invalid(`${r.path} can't be left out without the files that need its place. Nothing was brought.`, "how.leaveOut") }
    case "name_taken":
      return { refused: invalid("There is a branch of that name already.", "how.name") }
    case "bad_name":
      return { refused: badBranch(how.kind === "branch" ? how.name : "", "how.name") }
    case "busy":
      return { refused: busy(ANOTHER, WORK.busySeconds) }
    case "failed":
      if (r.notPutBack?.length) return { refused: serverBroke(`It broke off and was put back, but for ${names(r.notPutBack)}: somebody changed that meanwhile.`) }
      return { refused: serverBroke(FAILED[r.why]) }
  }
}

// =====================================================================================================================

type DiscardReply = Reply<"sealed.work.discard">

export async function discard(h: SealedHost, req: RequestOf<"sealed.work.discard">, ctx: RequestContext): Promise<DiscardReply> {
  const f = await h.find(req.sessionId, { says: IN_THE_FOLDER, field: "sessionId" })
  if ("refused" in f) return f as DiscardReply
  if (f.session?.state === "working") return { refused: busy("The session still runs. Stop it first.") }
  // Not known where it lies: what isn't seen isn't said to be thrown away by this.
  const { lies } = f
  if (!lies) return h.gone(f) as DiscardReply
  const done = await h.alone(lies, "discard", async (): Promise<DiscardReply> => {
    if (!lies.there) {
      // Its last pieces, if a stop left any.
      await away(h, f, lies)
      return { ok: { done: true, already: true } }
    }
    if (!(await h.recover(lies))) return { refused: serverBroke("An earlier bringing was cut off and couldn't be put back yet. The copy was kept.") }
    const back = await h.d.work.back(lies.at)
    const asked = h.d.yeses.ask(ctx.deviceId, req, [{ kind: "discard_work", says: `Delete the copy of ${placeWords(f.copy.real)} that "${nameOf(f)}" worked on, ${lost(back)}. This can't be undone.` }])
    if (asked) return { refused: asked }
    await away(h, f, lies)
    const at = h.d.clock.now()
    await h.note(f, (c) => {
      c.keptUntil = at
    })
    await f.store.update((r) => {
      if (r.leftWork?.kind === "kept") r.leftWork.keptUntil = Math.min(r.leftWork.keptUntil, at)
    })
    h.forget(f.id)
    return { ok: { done: true, already: false } }
  })
  return done ?? { refused: busy(h.under(lies) === "push" ? BEING_PUSHED : "Its work is being brought at this moment.", "later") }
}

/** What goes with the copy, counted by contents: a file whose change is in the project isn't lost. */
function lost(b: WorkBack): string {
  switch (b.r) {
    case "nothing_changed":
      return "in which nothing was changed"
    case "back":
      return "all of whose changes are in your folder"
    case "not_back": {
      const parts = [...(b.commits > 0 ? [counted(b.commits, "commit")] : []), ...(b.files > 0 ? [counted(b.files, "changed file")] : [])]
      return `with ${parts.join(" and ") || "changes"} that were not brought back`
    }
    default:
      return "whose changes couldn't be compared with your folder: whatever wasn't brought back is lost"
  }
}

/**
 * The copy, the patch of it and what a push was to be made from. The copy is moved out of reach first, so that it is there whole or not
 * at all; taking it away can last, and nobody waits for that.
 */
async function away(h: SealedHost, f: Found, lies: Lies): Promise<void> {
  const { folder } = h.d.storage
  const going = `${lies.rel}/${GOING}`
  if (lies.there && !(await folder.info(going))) await folder.move(`${lies.rel}/copy`, going)
  await folder.remove(sealedPatch(f.id))
  h.clear(lies, f.id)
}
