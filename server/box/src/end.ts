/**
 * The end of an isolated session, whatever ended it (PROTOCOL §10.3, DESIGN §10.3): its containers go, the agent's first; then its folder is looked at,
 * what runs by itself is set aside, and its record says what was found. Each step is on disk before the next is done, so that a server
 * cut off between any two of them goes on from there. Nothing here is told of a line or a command: `places.ended` is.
 */
import fs from "node:fs"
import path from "node:path"
import type { SealedLook } from "../../codec/src/index.ts"
import type { SealedFile } from "../../../contract/ts/storage.ts"
import { applyEndCheck, ASIDE_CHARS, ASIDE_ID, planEndCheck, storedAs, type EndPlan } from "./endcheck.ts"
import { isStore, settingOf } from "./gitfolder.ts"
import type { OverBecause } from "./halves.ts"
import { countName, porchName, lookName } from "./door/containers.ts"
import { containerName } from "./container.ts"
import { Rights, RIGHTS } from "./rights.ts"
import { open } from "./opened.ts"
import { FINDINGS_MAX, leftSays, LOOK_LIMITS, lookAt, readBaseline, type LookLimits } from "./look.ts"
import { changes, emptyDir, nth, type Run } from "./run.ts"
import type { Side } from "./side.ts"
import { leftIn, setEndedSays, setLeft, type LeftKept } from "./records.ts"
import { exists, headOf, isDir, listUnder, repositoryOf } from "./small-files.ts"
import { removeAll } from "./stores.ts"
import { ensurePrivateDir, isObj, readJsonSmall, visible, writePrivate } from "./util.ts"
import { PATH_CHARS } from "./values.ts"
import { FOUND_IN_STORE, SAYS, WHY_SET_ASIDE } from "./words.ts"

type SetAsideEntry = SealedFile["setAside"][number]
type Left = Pick<SealedFile, "leftWork" | "patchSha256">

/** Docker stops and deletes a container in a moment, or its disk is busy; a person waits for a start that failed, and nobody for an end. */
const GONE_MS = 60_000
const GONE_START_MS = 3_000
/** A plan names each file it moves, and a baseline every file that was there. */
const PLAN_BYTES = 256 * 1024 * 1024
const BASELINE_BYTES = 64 * 1024 * 1024
/** Named one by one in a record: far more than anybody looks at, and the look says that it isn't whole beyond that. */
const LEFT_MAX = 1_000

export class Ends {
  readonly #s: Side
  readonly #limits: LookLimits
  /** What an end has done so far, while its server runs: also where it couldn't be written down. */
  readonly #plans = new WeakMap<Run, EndPlan[]>()
  /** Starts that came to nothing while Docker didn't answer: their containers may still be there. */
  readonly #toTakeDown = new Set<string>()
  /** Whether one whose program left by itself was ended by the kernel, for want of memory. */
  outOfMemory: (r: Run) => boolean = () => false
  /** Told when one is gone: nothing may be left to listen for. */
  onGone: (r: Run) => void = () => {}
  /** While this server finds what ran before it: whoever wants one ended waits until it is known. */
  findingOut: Promise<void> | null = null

  constructor(s: Side) {
    this.#s = s
    this.#limits = { ...LOOK_LIMITS, ...s.m.o.look }
  }

  // ---- Its containers

  /** What goes on beside a run stops; what it is on disk stays. */
  leave(r: Run): void {
    r.packages?.stop()
    r.word?.stop()
    r.finish?.stop()
    for (const t of r.tells.splice(0)) t.stop()
    r.word = r.finish = null
  }
  async closeSocket(r: Run): Promise<void> {
    const { socket } = r
    r.socket = null
    await socket?.close().catch(() => {})
  }
  /** Every container of a run goes; the agent's first, so that nothing runs while its way out is taken away. */
  async #removed(r: Run, timeoutMs: number): Promise<boolean> {
    const { m } = this.#s
    const name = containerName(r.st.sessionId)
    const first = await m.removed([name], timeoutMs)
    // The door goes, whatever becomes of the porch, and what went through it up to then is counted.
    r.isolated?.unwatch()
    await r.isolated?.shut()
    if (first && r.isolated) {
      r.isolated.last()
      r.counted = r.isolated.said()
      r.isolated = null
    }
    return (await m.removed([lookName(name), countName(name), porchName(name)], timeoutMs)) && first
  }

  /** A start that didn't finish: its containers and its folder go; nothing ran in there. */
  async takeDown(r: Run): Promise<void> {
    const { runs, m, packages } = this.#s
    const { sessionId } = r.st
    runs.dropRun(r)
    this.leave(r)
    await this.closeSocket(r)
    if (!(await this.#removed(r, GONE_START_MS))) {
      // Docker didn't answer: its folder stays, marked as being prepared, so that it is tried again.
      if (exists(r.dir)) runs.save(r)
      this.#toTakeDown.add(sessionId)
      return
    }
    this.#toTakeDown.delete(sessionId)
    m.socks.drop(sessionId)
    packages.over(sessionId)
    // Cut off in the look before it began.
    new Rights(path.join(r.dir, RIGHTS)).back()
    removeAll(r.dir)
    this.onGone(r)
  }
  /** Tries again what Docker didn't answer to. */
  async again(): Promise<void> {
    for (const id of this.#toTakeDown) {
      const r = this.#s.runs.of(id) ? null : this.#s.runs.read(id)
      if (r) await this.takeDown(r)
      else this.#toTakeDown.delete(id)
    }
    for (const r of this.#s.runs.all()) if (r.st.phase === "ending" && !r.ending) await this.end(r, r.st.overBecause ?? "stopped")
  }

  // ---- Its end

  end(r: Run, by: OverBecause): Promise<void> {
    return (r.ending ??= this.#end(r, by)
      .catch(() => this.#s.m.report({ kind: "end_check_failed", step: "check" }))
      .finally(() => (r.ending = null)))
  }

  /** By any id it had; one no run in memory holds is found on disk and ended as the server's start would have. */
  async over(sessionId: string, by: OverBecause = "stopped", person = false): Promise<void> {
    const { runs } = this.#s
    if (!runs.of(sessionId) && this.findingOut) await this.findingOut
    let r = runs.of(sessionId)
    if (!r) {
      if ([...runs.preparing].some((p) => p.sessionId === sessionId)) return
      r = runs.names().map((id) => runs.read(id)).find((x) => x?.st.ids.includes(sessionId)) ?? undefined
      if (!r) return
      runs.takeCount(r)
      // Nothing was waited for since it was looked for: a second one finds it there.
      if (r.st.phase !== "preparing") runs.hold(r)
    }
    if (person && r.st.phase !== "ending") r.st.byPerson = true
    if (r.st.phase !== "preparing") return this.end(r, by)
    // One that Docker didn't take away a moment ago is tried again by itself: the start that failed has its answer to give.
    if (!this.#toTakeDown.has(r.st.sessionId)) await this.takeDown(r)
  }

  /**
   * Every step stands alone: one that fails is reported, and what comes after it is done all the same. Only what mustn't be passed over ends it for now,
   * to be tried again: containers that may still run, and a record that can't be written.
   */
  async #end(r: Run, why: OverBecause): Promise<void> {
    const { m, runs, copies } = this.#s
    const { st } = r
    const failed = (step: "stop" | "patch" | "check" | "look" | "record" | "remove"): void => m.report({ kind: "end_check_failed", step })
    const tried = async (step: Parameters<typeof failed>[0], what: () => unknown): Promise<boolean> => {
      try {
        await what()
        return true
      } catch {
        failed(step)
        return false
      }
    }
    const now = (): number => m.o.clock.now()
    const by = why === "stopped" && !st.byPerson && st.phase === "running" && this.outOfMemory(r) ? "memory_used_up" : why
    this.leave(r)
    r.isolated?.unwatch()
    if (st.phase !== "ending") {
      st.phase = "ending"
      st.overBecause = by
      await tried("record", async () => {
        // One whose folder was lost has one again for its end, so that a server cut off goes on from there.
        if (st.bare) ensurePrivateDir(r.dir)
        runs.save(r)
      })
      await tried("record", () => runs.note(r, (d) => {
        d.look = { kind: "looking", since: now() }
        d.overBecause = by
        setEndedSays(d, st.says)
      }))
    }
    // What Codex said lies in its volume, which only its container reaches.
    await tried("record", () => r.copy?.sync())
    // Nothing runs in its folder any more before anything is looked at.
    if (!(await this.#removed(r, GONE_MS))) return failed("stop")
    // Whatever it put into the shared file in its last moment: whoever uses that next has it looked at first.
    const { box, codexBox } = { box: m.box, codexBox: this.#s.codexBox }
    if (st.door.signIn === "box") await tried("remove", () => (st.codex ? codexBox : box)?.readAnew(st.signInLarge === true))
    await this.closeSocket(r)
    runs.sync(r)
    await tried("record", () => runs.note(r, runs.countInto(r)))

    const rights = new Rights(path.join(r.dir, RIGHTS))
    try {
      // A copy is this server's own: what the session shut in it is opened for good, so that its work can be read, brought and thrown away.
      if (st.copyOf !== undefined) await tried("patch", () => open(st.folder))
      // What isn't committed is kept first, before anything else is done with it.
      let left: Left | undefined
      if (st.copyOf !== undefined) {
        const l = await copies.left(runs.recordId(st))
        if (!l) return failed("patch")
        left = l
      }
      await this.#looked(r, left, rights, failed)
    } finally {
      for (const _ of rights.back()) failed("check")
    }
  }

  async #looked(r: Run, leftWork: Left | undefined, rights: Rights, failed: (step: "check" | "look" | "record" | "remove") => void): Promise<void> {
    const { m, runs, copies, packages, places } = this.#s
    const { st } = r
    const now = (): number => m.o.clock.now()
    let left = leftWork
    const store = path.join(m.stateDir, "sealed", runs.recordId(st))
    const folders = changes(st)
    const plans = this.#plans.get(r) ?? []
    this.#plans.set(r, plans)
    let notChecked = false
    for (const [i, folder] of st.bare ? [] : folders.entries()) {
      try {
        plans[i] = await this.#checked(r, runs.recordId(st), store, folder, i, rights, plans[i])
      } catch {
        failed("check")
        notChecked = true
      }
    }
    const known = new Set(runs.record(r)?.setAside.map((e) => e.id))
    const entries = plans.flatMap((plan, i) => (plan ? setAsideEntries(plan, store, i === 0 ? "" : `${folders[i]}/`) : [])).filter((e) => !known.has(e.id))
    // Moved by an end of a server before this one that could write down neither its plan nor the record: the disk was full.
    const older = foundInStore(store, new Set([...known, ...entries.map((e) => e.id)]), folders, now())
    entries.push(...older)
    const kept = this.#leftOf(r, plans, folders)
    const fresh = kept.filter((l) => l.dealtAt === undefined && !leftIn(runs.record(r)!).some((x) => x.id === l.id))
    try {
      await runs.note(r, (d) => {
        d.setAside.push(...entries)
        setLeft(d, kept)
        Object.assign(d, left)
      })
    } catch {
      return failed("record")
    }
    m.report({ kind: "end_check", setAside: entries.length, stripped: plans.reduce((n, p) => n + (p?.stripped.length ?? 0), 0) })

    // The look at what stays: never "nothing found" unless everything was looked at.
    let look: SealedLook
    if (st.bare) look = { kind: "incomplete", why: "unreadable", findings: [], at: now() }
    else try {
      const setAside = runs.record(r)?.setAside ?? []
      const found = await lookAt({
        folders: folders.map((root, i) => ({
          root, ...(plans[i] ? { plan: plans[i] } : {}), first: (f) => setAside.findLast((e) => e.id === f.fileId || e.id.startsWith(`${f.fileId}-f`))?.id, ...(st.copyOf !== undefined ? { onCopy: true } : {}), shown: i === 0 ? (rel) => rel : (rel) => path.join(root, rel),
          before: readBaseline(readJsonSmall(path.join(r.dir, nth("before.json", i)), BASELINE_BYTES)),
        })),
        limits: this.#limits, now, rights,
      })
      found.findings.unshift(...older.slice(0, FINDINGS_MAX - Math.min(FINDINGS_MAX, found.findings.length)).map((e) => ({ kind: "set_aside" as const, path: visible(e.originalPath), says: FOUND_IN_STORE, fileId: e.id })))
      const why = found.why ?? (notChecked ? "unreadable" : undefined)
      look = why ? { kind: "incomplete", why, findings: found.findings, at: now() } : found.findings.length > 0 ? { kind: "found", findings: found.findings, at: now() } : { kind: "nothing_found", at: now() }
      m.report({ kind: "end_look", findings: found.findings.length, ended: why ?? "whole" })
    } catch {
      // What the check itself knows is told all the same.
      look = { kind: "incomplete", why: "unreadable", findings: kept.filter((l) => l.dealtAt === undefined).slice(0, FINDINGS_MAX).map((l) => ({ ...leftSays(l), path: visible(path.join(l.folder, l.rel)).slice(0, PATH_CHARS) })), at: now() }
      failed("look")
    }
    try {
      if (st.copyOf === undefined) left = await this.#leftInFolder(st.folder).catch(() => undefined)
      else await copies.ended(st.copyOf)
      await runs.note(r, (d) => {
        d.look = look
        d.overBecause = st.overBecause!
        Object.assign(d, left)
      })
    } catch {
      return failed("record")
    }
    if (fresh.length > 0) m.o.tellOwner(SAYS.leftThere.owner(fresh.length, visible(path.join(fresh[0]!.folder, fresh[0]!.rel)), runs.recordId(st)))
    // Before its folder goes, in which they are written down.
    for (const _ of rights.back()) failed("check")
    runs.dropRun(r)
    for (const what of [() => m.socks.drop(st.sessionId), () => packages.over(st.sessionId), () => emptyDir(path.join(runs.lessOf(st.sessionId), "door")), () => removeAll(r.dir)]) {
      try {
        what()
      } catch {
        failed("remove")
      }
    }
    this.onGone(r)
    places.ended({ ids: st.ids, by: st.lost ? undefined : st.overBecause, look, ...(st.byPerson ? { person: true as const } : {}), ...(st.says !== undefined ? { says: st.says } : {}), ...(st.notThere !== undefined ? { notThere: st.notThere } : {}) })
  }

  /** What still waits for the person: of this end, and of earlier ones of the same session where it is still there. An older one keeps its id. */
  #leftOf(r: Run, plans: readonly (EndPlan | undefined)[], folders: readonly string[]): LeftKept[] {
    const { runs, m } = this.#s
    const rec = runs.record(r)
    const had = rec ? leftIn(rec) : []
    const open = had.filter((l) => l.dealtAt === undefined)
    for (const [i, folder] of folders.entries()) {
      const plan = plans[i]
      if (!plan) continue
      const left = (plan.left ??= [])
      for (const old of open.filter((l) => l.folder === folder)) {
        const same = left.find((l) => l.rel === old.rel && !l.before)
        if (same) same.id = old.id
        else if (exists(path.join(folder, old.rel)) || old.how === "not_back") left.push({ id: old.id, rel: old.rel, how: old.how, why: old.why })
      }
    }
    const now = plans.flatMap((p, i) => (p?.left ?? []).filter((l) => !l.before).slice(0, LEFT_MAX).map((l) => ({ ...l, folder: folders[i]!, says: leftSays(l).says, at: p!.at })))
    return [...had.filter((l) => l.dealtAt !== undefined).slice(-LEFT_MAX), ...now.map((l) => ({ ...l, at: open.find((o) => o.id === l.id)?.at ?? m.o.clock.now() }))]
  }

  /** What runs by itself in one folder, set aside; the plan is on disk before the first file is moved. */
  async #checked(r: Run, sessionId: string, store: string, folder: string, i: number, rights: Rights, had: EndPlan | undefined): Promise<EndPlan> {
    const at = this.#s.m.o.clock.now()
    // Nothing is moved out of a copy: it is no folder of the person's, and all of it is the work they look at, marked.
    if (r.st.copyOf !== undefined) return { format: 1, sessionId, folder, at, findings: [], stripped: [], cut: false, left: [] }
    const planFile = path.join(r.dir, nth("endcheck.json", i))
    const snapDir = path.join(r.dir, nth("snap", i))
    const was = had ?? readJsonSmall(planFile, PLAN_BYTES)
    let told = false
    // Where it can't be written the moves are made all the same: this server knows them, and the next one plans anew from the snapshot.
    const save = (p: EndPlan): void => {
      try {
        writePrivate(planFile, JSON.stringify(p))
      } catch {
        if (!told) this.#s.m.report({ kind: "end_check_failed", step: "record" })
        told = true
      }
    }
    const plan = isObj(was) && was.format === 1 && Array.isArray(was.findings) ? (was as unknown as EndPlan) : await planEndCheck({ folder, snapDir, sessionId, at, startedAt: r.st.startedAt, rights })
    save(plan)
    await applyEndCheck(plan, { snapDir, store, save, rights })
    return plan
  }

  /** How much isn't committed in the real folder it worked in. Nothing is said when that can't be told. */
  async #leftInFolder(folder: string): Promise<Left | undefined> {
    const top = repositoryOf(folder)
    const head = top === undefined ? undefined : headOf(top)
    if (top === undefined || head === undefined) return undefined
    // The folder against its own last commit: what the reader finds is what isn't committed.
    const w = await this.#s.m.o.files.work.read({ copy: top, real: top, beganAtCommit: head }).catch(() => null)
    if (w?.r !== "read" || w.incomplete) return undefined
    const under = path.relative(top, folder)
    const files = under === "" ? w.filesTotal : w.files.filter((f) => f.path.startsWith(`${under}/`)).length
    return { leftWork: files > 0 ? { kind: "in_folder", files } : { kind: "nothing_left" } }
  }
}

/** What lies in the store and no record names: its place is its path in there. In the first folder that has the one it lay in, where there are more. */
export function foundInStore(store: string, known: ReadonlySet<string>, folders: readonly string[], at: number): SetAsideEntry[] {
  // By the length of an id, not by what follows it: its own ten signs may read like a file's number.
  const named = new Set([...known].map((id) => id.slice(0, ASIDE_CHARS)))
  const out: SetAsideEntry[] = []
  let all: string[] = []
  try {
    all = fs.readdirSync(store).filter((n) => ASIDE_ID.test(n) && !named.has(n)).sort()
  } catch {
    return out
  }
  for (const id of all) {
    const files = listUnder(path.join(store, id))
    for (const [n, stored] of files.entries()) {
      const rel = stored.startsWith(".way/") ? stored.slice(5) : stored
      const i = Math.max(0, folders.findIndex((f) => isDir(path.join(f, path.dirname(rel)))))
      out.push({ id: files.length === 1 ? id : `${id}-f${n + 1}`, originalPath: `${i === 0 ? "" : `${folders[i]}/`}${rel}`, storedAs: `${id}/${stored}`, why: FOUND_IN_STORE, at })
    }
  }
  return out
}

/** The record's entries for what a plan, carried out, set aside; `under` goes before each path. */
export function setAsideEntries(plan: EndPlan, store: string, under: string): SetAsideEntry[] {
  const out: SetAsideEntry[] = []
  const stores: SetAsideEntry[] = []
  const add = (id: string, rel: string, storedAs: string, why: string, to = out): void => void to.push({ id, originalPath: `${under}${rel}`, storedAs, why, at: plan.at })
  for (const f of plan.findings) {
    if (f.dropped) continue
    const as = storedAs(f)
    const stored = path.join(store, as)
    // Its files lie too deep to be named one by one: it goes back whole.
    if (f.why === "too_deep" && isDir(stored)) add(f.fileId, f.rel, as, WHY_SET_ASIDE.too_deep)
    else if (isDir(stored)) {
      // A folder stood where a file was: each file in it is listed (and put back) on its own.
      const git = f.why === "git_folder"
      const files = listUnder(stored)
      // The card shows the last ones: what makes git run something, not the store beside it.
      const last = (rel: string): number => (!git ? 0 : settingOf(rel) ? 2 : isStore(rel) ? 0 : 1)
      if (git) files.sort((a, b) => last(a) - last(b) || (a < b ? 1 : -1))
      const into = git && isStore(path.basename(f.rel)) ? stores : out
      for (const [n, rel] of files.entries()) add(`${f.fileId}-f${n + 1}`, `${f.rel}/${rel}`, `${as}/${rel}`, git ? WHY_SET_ASIDE.git_folder : WHY_SET_ASIDE.restored_away, git && last(rel) === 0 ? stores : into)
    } else if (exists(stored)) add(f.fileId, f.rel, as, WHY_SET_ASIDE[f.why])
    for (const [n, rel] of listUnder(path.join(store, f.fileId, ".way")).entries()) add(`${f.fileId}-w${n + 1}`, rel, `${f.fileId}/.way/${rel}`, WHY_SET_ASIDE.restored_away)
  }
  return [...stores, ...out]
}
