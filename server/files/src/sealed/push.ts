/**
 * `sealed.work.proposal` and `sealed.work.push` (PROTOCOL §11.13, DESIGN §10.17): what a push would send and where, and then sending
 * exactly that, once, after a yes. Where to is read from the real folder; what goes is made by the server's own writer in
 * `outgoing/<id>/`; and before anything leaves it is written down (`pushing.json`), so that after a stop the place itself is asked how
 * far it had come.
 */
import { isPushBranch, limits, requestDigest, type PushProposal, type Pushed, type PullRequest, type PushPlace, type Refusal, type Reply, type RequestOf } from "../../../codec/src/index.ts"
import { FILES, closedSide } from "../../../storage/src/index.ts"
import { clean, mask, shortText } from "../guard.ts"
import { obeyedBy } from "../names.ts"
import type { RequestContext } from "../ports.ts"
import { PUSH, WORK } from "../values.ts"
import { busy, counted, forbidden, invalid, serverBroke, stale } from "../words.ts"
import { ProtectedBy } from "../work/marks.ts"
import { canBeSaid } from "../work/gitwrite.ts"
import type { Leaving, NotAsTheyAre, OutgoingHow, OutgoingMade, PlaceFound, WorkRead } from "../work/types.ts"
import { badBranch, BEING_PUSHED } from "./bring.ts"
import { canGo, hasMark, markedNames, names, placeWords, protects, threadsBusy, type Found, type Here, type SealedHost } from "./host.ts"
import { nameFromTitle } from "./words.ts"
import { ledAway, plainHost, type OwnSettings, type Place, type PullTool, type Room, type Tools } from "./tools.ts"

type PushReply = Reply<"sealed.work.push">
type PushAsk = RequestOf<"sealed.work.push">
type Going = Extract<Leaving, { r: "leaving" }>

const PUSH_THERE = { says: "This session works in the folder itself; push from there." }
const STALE = "The work or the place isn't as you saw it. Refresh and try again."
/** No place says its main branch before it was ever fetched: git's own names for one are taken for it. */
const MAIN = ["main", "master"] as const
const MAKERS: Record<PullTool, string> = { gh: "GitHub", glab: "GitLab" }

/** Tests: called after each step, to stop the server there. */
export interface PushHook {
  at?(step: "asked_for_pull" | "left" | "noted" | "opened" | "pushed"): void | Promise<void>
}

const notPushed = (says: string, retry: "later" | "no" | "now", field?: string): { refused: Refusal & { cause: "not_pushed" } } => ({ refused: { cause: "not_pushed", says, retry, ...(field !== undefined ? { field } : {}) } })
const cantTell = (host: string) => notPushed(`The connection broke while it was pushed, and ${host} can't be asked now whether the branch is there. Look there before you try again.`, "later")

export class Pushing {
  readonly #h: SealedHost
  readonly #tools: Tools
  readonly #hook: PushHook
  /** What each device was shown last of each session. */
  readonly #shown = new Map<string, { digest: string; mark: string; at: number }>()
  /** How pushes ended that a stop cut off; told to the same request when it comes again. `sum` missing: nobody knows which it was. `told`: the request that heard it. */
  readonly #ended = new Map<string, { sum?: string; reply: PushReply; told?: string }>()
  readonly #looking = new Map<string, Promise<void>>()

  constructor(h: SealedHost, tools: Tools, hook: PushHook = {}) {
    this.#h = h
    this.#tools = tools
    this.#hook = hook
  }

  // ---- the proposal ----

  async proposal(req: RequestOf<"sealed.work.proposal">, ctx: RequestContext): Promise<Reply<"sealed.work.proposal">> {
    const h = this.#h
    const f = await h.withCopy(req.sessionId, PUSH_THERE)
    if ("refused" in f) return f
    if (f.session?.state === "working") return { refused: busy("It is working. Wait until it has said its last word.") }
    if (h.under(f.lies) === "push") return { refused: busy(BEING_PUSHED) }
    const [work, where] = await Promise.all([this.#work(f), this.#where(f)])
    if (work.r === "gone") return h.gone(f)
    if (work.r === "busy") return { refused: threadsBusy() }
    const { w, going } = work
    const title = shortText(f.session?.name ?? "", PUSH.title).text || "Work of an isolated session"
    const text = shortTextKeepingLines(f.session?.lastWords ?? "")
    const author = authorOf(where.place, where.own)
    const ok: PushProposal = {
      sessionId: f.id, digest: w.digest, place: going ? where.said : { kind: "cannot", why: "cannot_tell", says: "Its changes couldn't all be compared, so they can't be pushed." },
      branch: suggested(title, where.place?.branches ?? []), title, text,
      ...(author ? { author: placeWords(`${author.name} <${author.email}>`).slice(0, PUSH.author) } : {}),
      messages: (going?.messages ?? []).map((m) => ({ id: m.id, message: shortText(m.message, WORK.messageBytes) })),
      files: w.bringable, marked: w.marked.slice(0, PUSH.marked), closed: (going?.closed ?? w.closed).slice(0, WORK.listed),
    }
    if (going && where.place) this.#keepShown(ctx.deviceId, f.id, { digest: ok.digest, mark: where.place.mark, at: h.d.clock.now() })
    return { ok }
  }

  #keepShown(deviceId: string, id: string, s: { digest: string; mark: string; at: number }): void {
    for (const [k, x] of this.#shown) if (x.at + PUSH.proposalMs + limits.YES_LIFE_MS < s.at) this.#shown.delete(k)
    this.#shown.set(`${deviceId} ${id}`, s)
  }

  async #work(f: Here): Promise<{ r: "work"; w: WorkRead; going?: Going } | { r: "gone" } | { r: "busy" }> {
    const w = await this.#h.read(f)
    if (w.r !== "read") return w
    if (w.incomplete) return { r: "work", w }
    const l = await this.#h.d.work.leaving({ at: f.lies.at, digest: w.digest })
    if (l.r === "gone" || l.r === "busy") return l
    return l.r === "leaving" ? { r: "work", w, going: l } : { r: "work", w }
  }

  /** The place as the real folder has it now, and what the person's own settings make of it. */
  async #where(f: Found): Promise<{ said: PushPlace; place?: Place; own?: OwnSettings }> {
    const cannot = (why: "address_not_allowed" | "cannot_tell" | "no_git" | "no_place", says: string) => ({ said: { kind: "cannot" as const, why, says } })
    if (!this.#tools.has("git")) return cannot("no_git", "`git` isn't on this computer.")
    const p: PlaceFound | { r: "refused" } = await this.#h.d.work.place(f.copy.real)
    if (p.r === "cannot") return cannot(p.why, p.says)
    if (p.r === "refused") return cannot("cannot_tell", "The project's git settings couldn't be read.")
    const room = await this.#tools.room(f.id)
    try {
      const [own, pull] = await Promise.all([this.#tools.settings(room.repository), this.#tools.pullTool(p.host, room.empty)])
      if (!own) return cannot("cannot_tell", "Your own git settings couldn't be read.")
      if (ledAway(p, own)) return cannot("address_not_allowed", "Your own git settings lead its address to another place, so Nebrio doesn't push to it.")
      const then = closedSide(f.record, this.#h.d.clock.now()).pushPlaceThen
      const changedSince = then?.host !== p.host || then.path !== p.path
      return { said: { kind: "can", host: p.host, path: p.path, over: p.over, base: p.base ?? MAIN[0], changedSince, mark: p.mark, pull }, place: p, own }
    } finally {
      await room.leave()
    }
  }

  // ---- the push ----

  async push(req: PushAsk, ctx: RequestContext): Promise<PushReply> {
    const h = this.#h
    // One that was cut off is looked after first: this may be the same request again.
    await this.#looking.get(req.sessionId)
    const sum = requestDigest(req)
    const ended = this.#ended.get(req.sessionId)
    // The same request is answered the same, however often it comes. Whoever asks for the same in a new one has heard it, and wants it tried again.
    if (ended && (ended.told === undefined ? ended.sum === undefined || ended.sum === sum : ended.told === req.requestId)) {
      ended.told = req.requestId
      return ended.reply
    }
    const f = await h.withCopy(req.sessionId, PUSH_THERE)
    if ("refused" in f) return f as PushReply
    if (f.session?.state === "working") return { refused: busy("It is working. Wait until it has said its last word.") }
    const bad = badWords(req)
    if (bad) return { refused: bad }
    const done = await h.alone(f.lies, "push", () => this.#push(f, req, ctx, sum))
    return done ?? { refused: busy(h.under(f.lies) === "push" ? BEING_PUSHED : "Its work is being brought at this moment.") }
  }

  async #push(f: Here, req: PushAsk, ctx: RequestContext, sum: string): Promise<PushReply> {
    const h = this.#h
    const from = h.d.clock.now()
    const shown = this.#shown.get(`${ctx.deviceId} ${f.id}`)
    const good = PUSH.proposalMs + (req.confirmed?.length ? limits.YES_LIFE_MS : 0)
    if (!shown || shown.digest !== req.digest || shown.mark !== req.placeMark || shown.at + good < from) return { refused: stale(STALE) }

    // Everything is looked at anew, for the question and once more when the yes is here.
    const [work, where] = await Promise.all([this.#work(f), this.#where(f)])
    if (work.r === "gone") return h.gone(f) as PushReply
    if (work.r === "busy") return { refused: threadsBusy() }
    const { w, going } = work
    const place = where.said
    if (place.kind !== "can" || !where.place) return { refused: invalid(place.kind === "cannot" ? place.says : "There is no place to push to.") }
    if (!going || w.digest !== req.digest || place.mark !== req.placeMark) return { refused: stale(STALE) }
    if (req.branch === place.base || (MAIN as readonly string[]).includes(req.branch)) return { refused: badBranch(req.branch, "branch") }
    if (req.pull && (!isPushBranch(req.pull.base) || req.pull.base === req.branch)) return { refused: badBranch(req.pull.base, "pull.base") }
    const pull = place.pull as { kind: "can"; with: PullTool } | { kind: "cannot"; says: string }
    if (req.pull && pull.kind !== "can") return { refused: invalid(pull.says, "pull") }

    const whole = req.commits === "as_they_are"
    if (whole && !going.asTheyAre.can) return { refused: notAsTheyAre(going.asTheyAre) }
    if (whole && going.inCommitsTotal > going.inCommits.length) return { refused: notAsTheyAre({ why: "not_shown" }) }
    const missing = req.leaveOut.some((n) => !w.files.some((r) => r.path === n))
    if (missing) return { refused: invalid("One of the files to leave out isn't among its work.", "leaveOut") }
    const out = new Set(req.leaveOut)
    if (!whole && !w.files.some((r) => canGo(r) && !out.has(r.path)) && w.bringable <= out.size) return { refused: req.leaveOut.length > 0 ? invalid(NOTHING_LEFT, "leaveOut") : invalid(nothingThere(w), "commits") }
    const author = authorOf(where.place, where.own)
    const asked = h.d.yeses.ask(ctx.deviceId, req, [question(req, w, going, place, author !== undefined, protectedNames(f, h.d.clock.now(), going.inCommits))])
    if (asked) return { refused: asked }

    // ---- making it ----
    const { folder, files } = h.d.storage
    const rel = `outgoing/${f.id}`
    await files.removeFolder(rel)
    this.#ended.delete(f.id)
    await folder.ensureDir(rel)
    try {
      const how: OutgoingHow = whole ? { kind: "as_they_are" } : { kind: "one", leaveOut: req.leaveOut, title: req.title, text: req.text, ...(author ? { author } : {}) }
      const made = await h.d.work.outgoing({ at: f.lies.at, digest: req.digest, how, to: folder.abs(`${rel}/repository`) })
      if (made.r !== "made") return made.r === "gone" ? (h.gone(f) as PushReply) : { refused: notMade(made) }

      // ---- sending it ----
      const tool = req.pull && pull.kind === "can" ? pull.with : undefined
      const asking = await files.note(FILES.asked, f.id)
      await asking.put({ format: 1, url: where.place.address, requestSha256: sum, with: tool ?? "none", at: h.d.clock.now() })
      const pushing = await files.note(FILES.pushing, f.id)
      await pushing.put({ format: 1, host: place.host, path: place.path, branch: req.branch, commit: made.commit, step: "pushing", startedAt: h.d.clock.now() })
      await this.#hook.at?.("noted")
      const host = plainHost(place.host)
      const repository = folder.abs(`${rel}/repository`)
      const end = await this.#tools.push({ place: where.place, commit: made.commit, branch: req.branch, repository })
      await this.#hook.at?.("left")
      if (end.kind === "refused") {
        if (end.why === "taken") return notPushed(`${host} refused it: a branch of that name is there already. Nothing was changed there.`, "no", "branch")
        if (end.why === "sign_in") return notPushed(`Sign in to ${host} with \`git\` on the computer first: the sign-in it has there was turned down. Nothing was changed at ${host}.`, "no")
        return notPushed(`${host} refused it: ${end.words || "it didn't say why"}. Nothing was changed there.`, "no")
      }
      if (end.kind === "not_known") {
        const there = await this.#tools.branchThere({ address: where.place.address, branch: req.branch, at: repository })
        if (there === null) return cantTell(host)
        if (there !== made.commit) return notPushed(`The connection broke before it was pushed. Nothing was changed at ${host}.`, "now")
      }
      const at = h.d.clock.now()
      const ok: Pushed = { at, host: place.host, path: place.path, branch: req.branch, commit: made.commit }
      await pushing.update((p) => void (p.step = "pushed"))
      await this.#notePushed(f, ok)
      await this.#hook.at?.("pushed")

      // ---- and asking for it to be taken in ----
      if (tool && req.pull) {
        await pushing.update((p) => void (p.step = "opening_pull_request"))
        await this.#hook.at?.("asked_for_pull")
        const room = await this.#tools.room(f.id)
        const left = Math.max(PUSH.leastMs, Math.min(PUSH.pullMs, PUSH.wholeMs - (h.d.clock.now() - from)))
        const o = await this.#tools.openPull(tool, { host: place.host, path: place.path, branch: req.branch, empty: room.empty, ms: left, title: req.title, text: req.text, base: req.pull.base, draft: req.pull.draft })
        await this.#hook.at?.("opened")
        if (o.kind === "opened") {
          ok.pull = o.pull
          await this.#notePushed(f, ok)
        } else ok.pullFailed = o.kind === "refused" ? { why: "refused", says: `${MAKERS[tool]} said: ${o.words}. The branch is there.` } : pullFailed(o.kind, tool)
      }
      return { ok }
    } finally {
      await files.removeFolder(rel).catch(() => h.d.report({ kind: "work_failed", what: "remove", why: "outgoing" }))
    }
  }

  async #notePushed(f: Pick<Found, "id" | "store">, p: Pushed): Promise<void> {
    await this.#h.note(f, (c) => {
      c.pushed = { at: p.at, host: p.host, branch: p.branch, commit: p.commit, ...(p.pull ? { pull: p.pull } : {}) }
    })
  }

  // ---- after a stop ----

  /** At a start: looks after what a stop left in `outgoing/`, each in its own time; a push of the same session waits for it. */
  async start(): Promise<void> {
    const { folder } = this.#h.d.storage
    for (const id of await folder.list("outgoing")) {
      const p = this.#h.alone({ with: (await this.#h.whose(id)) ?? id }, "push", () => this.#after(id)).then(() => {}, () => this.#h.d.report({ kind: "push_not_told", sessionId: id, step: "start" }))
      this.#looking.set(id, p)
      void p.finally(() => this.#looking.delete(id))
    }
  }
  async idle(): Promise<void> {
    await Promise.all(this.#looking.values())
  }

  async #after(id: string): Promise<void> {
    const { folder, files, isolatedSessions } = this.#h.d.storage
    const rel = `outgoing/${id}`
    let room: Room | undefined
    try {
      if (!(await folder.info(`${rel}/pushing.json`))) return
      const p = (await files.note(FILES.pushing, id)).get()
      const a = (await files.note(FILES.asked, id)).get()
      if (!p || !a) {
        this.#h.d.report({ kind: "push_not_told", sessionId: id, step: p?.step ?? "unreadable" })
        this.#ended.set(id, { ...(a ? { sum: a.requestSha256 } : {}), reply: p ? cantTell(plainHost(p.host)) : notPushed("An earlier push was cut off, and it can't be told whether its branch is there. Look there before you try again.", "later") })
        return
      }
      const end = (reply: PushReply): void => void this.#ended.set(id, { sum: a.requestSha256, reply })
      room = await this.#tools.room(id)
      const host = plainHost(p.host)
      const there = p.step === "pushing" ? await this.#tools.branchThere({ address: a.url, branch: p.branch, at: room.repository }) : p.commit
      if (there === null) {
        this.#h.d.report({ kind: "push_not_told", sessionId: id, step: p.step })
        return end(cantTell(host))
      }
      if (there !== p.commit) return end(notPushed(`It was cut off before it was pushed. Nothing was changed at ${host}.`, "now"))
      const ok: Pushed = { at: this.#h.d.clock.now(), host: p.host, path: p.path, branch: p.branch, commit: p.commit }
      if (a.with === "gh" || a.with === "glab") {
        const pull: PullRequest | "none" | null = p.step === "opening_pull_request" ? await this.#tools.findPull(a.with, { host: p.host, path: p.path, branch: p.branch, empty: room.empty }) : "none"
        if (pull && pull !== "none") ok.pull = pull
        else ok.pullFailed = pullFailed(pull === null ? "no_answer" : "other", a.with)
      }
      const store = await isolatedSessions.open(id)
      if (store) await this.#notePushed({ id, store }, ok)
      end({ ok })
    } finally {
      await room?.leave().catch(() => {})
      await files.removeFolder(rel)
    }
  }
}

const pullFailed = (why: "no_answer" | "other", tool: PullTool): NonNullable<Pushed["pullFailed"]> => ({
  why, says: why === "no_answer" ? `${MAKERS[tool]} didn't answer in time. Look there before you ask again.` : "The pull request couldn't be opened. The branch is there.",
})

// ---- what it is made of ----

/** The person's own words come later; until then the session's, made plain. */
function shortTextKeepingLines(said: string): string {
  return clean(mask(said), "text").text.slice(0, PUSH.text).toWellFormed()
}

/** The project's own word on who commits there, else the person's. */
function authorOf(place: Place | undefined, own: OwnSettings | undefined): { name: string; email: string } | undefined {
  const name = (place?.user.name ?? own?.name ?? "").trim()
  return name === "" ? undefined : { name, email: (place?.user.email ?? own?.email ?? "").trim() }
}

/** A name that is free as far as is known here; the push itself makes sure. */
export function suggested(title: string, taken: readonly string[]): string {
  const there = new Set(taken.map((t) => t.toLowerCase()))
  // Where a branch is called `nebrio`, none can lie below it.
  const name = `${there.has("nebrio") ? "nebrio-" : "nebrio/"}${nameFromTitle(title) || "work"}`
  let free = name
  for (let n = 2; there.has(free.toLowerCase()); n++) free = `${name}-${n}`
  return free
}

function protectedNames(f: Found, now: number, inCommits: readonly string[]): string[] {
  const by = new ProtectedBy(protects(f.record, now))
  return inCommits.filter((n) => by.rule(n) !== undefined || obeyedBy(n).length > 0)
}

// ---- the question ----

function question(req: PushAsk, w: WorkRead, going: Going, place: { host: string; path: string; changedSince: boolean }, named: boolean, markedInCommits: readonly string[]) {
  const whole = req.commits === "as_they_are"
  const out = new Set(req.leaveOut)
  const rows = w.files.filter((r) => canGo(r) && !out.has(r.path))
  const count = whole ? going.inCommitsTotal : rows.length
  const marked = whole ? markedInCommits : markedNames(rows)
  const runs = whole ? going.inCommits.filter((n) => obeyedBy(n).some((o) => o.atThePlace)) : rows.filter((r) => hasMark(r, "runs_at_the_place")).map((r) => r.path)
  // Links that lead out, sub-repositories, names git keeps for itself, what is too large. That secrets never leave goes without saying each time.
  const never = whole ? [] : w.files.filter((r) => !canGo(r) && r.closedWhy !== "telling_name" && r.closedWhy !== "private_place" && !out.has(r.path)).map((r) => r.path)
  const host = placeWords(place.host)
  const says = [
    `Push ${counted(count, "file")} to ${host}, ${place.path}, as the new branch ${req.branch}${req.pull ? `, and open a ${req.pull.draft ? "draft " : ""}pull request into ${req.pull.base}` : ""}.`,
    ...(whole ? [`Its ${counted(going.commitsTotal, "commit")} ${going.commitsTotal === 1 ? "goes" : "go"} out as ${going.commitsTotal === 1 ? "it is" : "they are"}, with ${going.commitsTotal === 1 ? "its message" : "their messages"} and the names on ${going.commitsTotal === 1 ? "it" : "them"}, and with your own sign-in.`]
      : req.pull ? [named ? "It goes out with your own sign-in and under your name." : "It goes out with your own sign-in. Your git has no name for you, so Nebrio stands on the commit."] : []),
    ...(marked.length > 0 ? [`Among them ${names(marked)}.`] : []),
    ...(never.length > 0 ? [`Left out, since ${never.length === 1 ? "it" : "they"} can't be pushed: ${names(never)}.`] : []),
    ...(whole && going.uncommittedTotal > 0 ? [`Not committed, so it stays here: ${names(going.uncommitted)}.`] : []),
    ...(place.changedSince ? ["The project named another place, or none, when the session began."] : []),
    ...(going.runsThere ? ["Its tests may run there."] : []),
  ]
  const one = runs.length === 1
  return {
    kind: "push_work" as const,
    says: says.join(" "),
    ...(runs.length > 0 ? { warning: `${host} runs ${names(runs)} by ${one ? "itself" : "themselves"} as soon as ${one ? "it is" : "they are"} there, perhaps with the project's secrets.` } : {}),
  }
}

// ---- why not ----

const NOTHING_LEFT = "With all that left out, nothing is left to push."
const nothingThere = (w: WorkRead): string => (w.closed.length > 0 ? `There is nothing to push: ${names(w.closed)} can't leave the copy, and it changed nothing else.` : "There is nothing to push: it changed no file. An empty folder is nothing to git.")

function badWords(req: PushAsk): (Refusal & { cause: "invalid" }) | undefined {
  if (!isPushBranch(req.branch)) return badBranch(req.branch, "branch")
  if (!canBeSaid(req.title, req.text)) return invalid("The title has to be one line with something in it.", "title")
  if (req.commits === "as_they_are" && req.leaveOut.length > 0) return invalid("With its commits as they are, no file can be left out.", "leaveOut")
  if (req.commits !== "one" && req.commits !== "as_they_are") return invalid("Commits go as they are or as one. This asked for something else.", "commits")
  return undefined
}

function notAsTheyAre(n: NotAsTheyAre): Refusal & { cause: "forbidden" | "invalid" } {
  const file = n.path !== undefined ? n.path : "a file"
  switch (n.why) {
    case "closed":
      return forbidden(`One of its commits holds ${file}, which is closed. Send the work as one commit; ${file} stays out.`, "commits")
    case "no_commits":
      return invalid("It has made no commits. Send the work as one commit.", "commits")
    case "too_many":
      return invalid(`It has made more than ${counted(WORK.commits, "commit")}. Send the work as one commit.`, "commits")
    case "not_shown":
      return invalid("Its commits hold more than can be shown whole. Send the work as one commit.", "commits")
  }
}

function notMade(m: Exclude<OutgoingMade, { r: "gone" | "made" }>): Refusal & { cause: "forbidden" | "invalid" | "server_broke" | "stale" } {
  switch (m.r) {
    case "stale":
      return stale(STALE)
    case "incomplete":
      return serverBroke("Not everything could be compared. Nothing was pushed.")
    case "nothing":
      return invalid(NOTHING_LEFT, "leaveOut")
    case "cant_leave_out":
      return invalid(`${m.path} can't be left out without the files that need its place. Nothing was pushed.`, "leaveOut")
    case "not_as_they_are":
      return notAsTheyAre(m)
    case "bad_words":
      return invalid("The title has to be one line with something in it.", "title")
    case "failed":
      return serverBroke(m.why === "disk_full" ? "There is no room left on the disk. Nothing was pushed." : m.why === "unsound" ? "One of its commits isn't sound. Nothing was pushed." : "What was to be sent couldn't be made. Nothing was pushed.")
  }
}
