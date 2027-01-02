/**
 * The server started: what still runs is found again and goes on behind the same door, once the whole check was passed anew; what
 * was cut off is ended, or taken away where nothing of it ever ran; what nobody knows is swept away. Only what bears this server's own mark is touched.
 */
import fs from "node:fs"
import path from "node:path"
import type { LockedPackage } from "../../files/src/work/types.ts"
import type { SealedFile } from "../../../contract/ts/storage.ts"
import { isTimeUp, type Cards } from "./card.ts"
import { containerName } from "./container.ts"
import { countName, porchName, lookName } from "./door/containers.ts"
import { ownKeys } from "./door/keys.ts"
import { madeUpWord, NotShut } from "./door/isolated.ts"
import { ANTHROPIC, kindOfReach, makerAt, narrow } from "./door/maker.ts"
import type { Ends } from "./end.ts"
import type { OverBecause } from "./halves.ts"
import { Leftovers } from "./left.ts"
import { Rights, RIGHTS } from "./rights.ts"
import { nowId, type Run } from "./run.ts"
import type { Side } from "./side.ts"
import { exists } from "./small-files.ts"
import { neverBegan } from "./start.ts"
import { removeAll } from "./stores.ts"
import { readJsonSmall } from "./util.ts"
import { CHECK_MS } from "./values.ts"
import type { Watching } from "./watch.ts"
import { SAYS } from "./words.ts"

/** Docker removes a container in a moment, or its disk is busy; nobody waits for it, and what stays is looked for again at the next start. */
const REMOVE_MS = 60_000
/** One that a Docker that answers can't say anything of, so often: it isn't known to be shut, and is ended. */
const TRIES = 3
const hasConversation = (dir: string): boolean => ["projects", "sessions"].some((d) => exists(path.join(dir, d)))
/** The names of the packages of the longest lock file that is read. */
const LOCKED_BYTES = 32 * 1024 * 1024

export class Again {
  readonly #s: Side
  readonly #ends: Ends
  readonly #watching: Watching
  readonly #cards: Cards
  /** The volumes of sessions being made now are known by `Side`; those of the closed box by the box itself. */
  constructor(s: Side, ends: Ends, watching: Watching, cards: Cards) {
    this.#s = s
    this.#ends = ends
    this.#watching = watching
    this.#cards = cards
  }

  /** What may still run and couldn't be looked at: Docker was away. Each goes on by itself meanwhile, without a door. */
  readonly #unsure = new Set<Run>()
  /** How often one was looked at in vain by a Docker that is there. */
  readonly #tries = new WeakMap<Run, number>()
  #toSweep = false

  /** Once, after Docker was asked and before anything is started. What it finds is told to `places` as it ends. */
  find(): Promise<void> {
    return (this.#ends.findingOut ??= this.#find().finally(() => (this.#ends.findingOut = null)))
  }

  async #find(): Promise<void> {
    const { m, runs, records, copies, packages } = this.#s
    m.box.tidy()
    Leftovers.tidy(m.stateDir)
    const names = m.away ? null : await m.containers()
    const alive = new Set(names ?? [])
    const toEnd: { r: Run; by: OverBecause; says?: string }[] = []
    const stillThere: Run[] = []
    for (const id of runs.names()) {
      if (runs.of(id)) continue
      const r = runs.read(id)
      if (!r) {
        // What it held can't be read: ended below by its record alone, as one whose folder is gone.
        try {
          new Rights(path.join(runs.dirOf(id), RIGHTS)).back()
          removeAll(runs.dirOf(id))
        } catch {
          m.report({ kind: "end_check_failed", step: "remove" })
        }
        continue
      }
      if (r.st.phase === "preparing") {
        await this.#ends.takeDown(r)
        continue
      }
      runs.takeCount(r)
      runs.hold(r)
      const over = isTimeUp(runs.record(r), m.o.clock.now())
      // Codex's own server spoke with the one that is gone: nobody can speak with it any more.
      const may = r.st.phase === "running" && !over && !r.st.codex && r.st.ids.some((x) => m.o.terminalThere(x))
      if (may && names === null) this.#unsure.add(r)
      else if (may && alive.has(containerName(id))) stillThere.push(r)
      else {
        if (r.st.phase === "running" && !over) r.st.lost = true
        toEnd.push({ r, by: r.st.overBecause ?? (over ? "time_up" : "broke") })
      }
    }
    for (const r of this.#withoutFolder(alive)) toEnd.push({ r, by: "broke" })
    await this.#takeUp(stillThere)
    for (const { r, by } of toEnd) await this.#ends.end(r, by)

    // Cleared before a word was said: what it left stands with the id it went on under, and its copy lies here.
    const wentOn = new Set(records.ids().map((id) => records.get(id)!).filter((r) => r.keptWith !== r.sessionId).map((r) => r.keptWith))
    for (const id of records.ids()) {
      if (runs.of(id)) continue
      const rec = records.get(id)!
      if (rec.look?.kind === "looking") {
        // Cut off in its end look, with nothing left to look again from.
        await records.update(id, (d) => void (d.look = { kind: "incomplete", why: "server_stopped", findings: [], at: m.o.clock.now() }))
        this.#cards.changed(id)
      } else if (neverBegan(rec) && !hasConversation(runs.conversationsOf(id)) && !wentOn.has(id)) await this.#neverWas(id, rec)
    }
    await this.#sweep()
    packages.keepOnly(runs.all().map((r) => r.st.sessionId))
    await copies.settle()
    fs.rmSync(path.join(m.stateDir, "sealed", ".build"), { recursive: true, force: true })
  }

  async #takeUp(proceedWith: readonly Run[]): Promise<void> {
    let taken = 0
    for (const r of proceedWith) if (await this.#proceedWith(r)) taken++
    if (taken > 0) this.#s.m.report({ kind: "taken_back", runs: taken })
  }

  /** The rest of it, once Docker answers: at every turn of the watch, nothing where all was found. */
  async later(): Promise<void> {
    const { m, runs } = this.#s
    if (this.#ends.findingOut || (this.#unsure.size === 0 && !this.#toSweep)) return
    for (const r of [...this.#unsure]) {
      const over = isTimeUp(runs.record(r), m.o.clock.now())
      if (r.ending || r.st.phase !== "running" || !runs.holds(r)) this.#unsure.delete(r)
      else if (over || !r.st.ids.some((x) => m.o.terminalThere(x))) {
        this.#unsure.delete(r)
        if (!over) r.st.lost = true
        this.#watching.ends(r, over ? "time_up" : "broke")
      }
    }
    // Where there is no Docker, or none that lets us in, there is nothing to ask at every turn: when it is asked again how it stands, that changes.
    if (m.away || (m.facts && m.facts.container.state !== "ready")) return
    const names = await m.containers()
    if (names === null) return
    const unfinished: Run[] = []
    for (const r of [...this.#unsure]) {
      this.#unsure.delete(r)
      if (r.ending || r.st.phase !== "running") continue
      if (names.includes(containerName(r.st.sessionId))) unfinished.push(r)
      else {
        r.st.lost = true
        this.#watching.ends(r, "broke")
      }
    }
    await this.#takeUp(unfinished)
    if (this.#toSweep) await this.#sweep()
  }

  /** Those that ran, by their records and their containers, and of which `.runs/` has nothing any more: they are ended, and that is said (STORAGE §2.9). */
  #withoutFolder(alive: ReadonlySet<string>): Run[] {
    const { m, runs, records, copies } = this.#s
    const groups = new Map<string, string[]>()
    for (const id of records.ids()) {
      const root = records.get(id)!.keptWith ?? id
      groups.set(root, [...(groups.get(root) ?? []), id])
    }
    const out: Run[] = []
    for (const [root, ids] of groups) {
      const recs = ids.map((id) => records.get(id)!)
      if (ids.some((id) => runs.of(id)) || recs.some((r) => r.overBecause !== undefined || r.look !== undefined)) continue
      const began = alive.has(containerName(root)) || recs.some((r) => !neverBegan(r) || hasConversation(runs.conversationsOf(r.sessionId)))
      if (!began) continue
      // The one it goes by now is the one that went on to no other.
      const now = ids.filter((id) => id !== root && !m.o.sessions.movedTo(id)).at(-1) ?? ids.find((id) => id !== root) ?? root
      const rec = records.get(now)!
      if (!path.isAbsolute(rec.writeFolder)) continue
      const keep = copies.keepOf(rec)
      const r = runs.make({
        format: 1, sessionId: root, ids: [...new Set([root, ...ids.filter((id) => id !== now), now])], folder: keep !== undefined ? copies.rootOf(keep) : rec.writeFolder, cwd: rec.writeFolder, readFolders: [...rec.readFolders],
        writeFolders: [...(rec.writeFolders ?? [])], ...(keep !== undefined ? { copyOf: keep } : {}), door: { kind: kindOfReach(rec), word: madeUpWord(), mayReach: [...(rec.mayReach ?? [])], onLists: [], maker: ANTHROPIC, signIn: rec.signIn ?? "box" },
        secret: "", phase: "running", startedAt: m.o.clock.now(), volumeOf: root, bare: true, says: SAYS.runLost,
      })
      runs.hold(r)
      out.push(r)
    }
    return out
  }

  /** Written down and never begun: whoever asked for it asks again, or the line begins it anew. */
  async #neverWas(id: string, rec: Readonly<SealedFile>): Promise<void> {
    const { m, records, copies } = this.#s
    const keep = copies.keepOf(rec)
    records.forget(id)
    try {
      await m.o.storage.files.removeFolder(`less-reach/${id}`)
      await m.o.storage.folder.remove(path.join("sealed", `${id}.json`))
      if (keep !== undefined) await copies.drop(keep)
    } catch {
      await records.know(id).catch(() => undefined)
    }
  }

  /** The same door again, shut until the whole check was passed anew. False: it was ended. */
  async #proceedWith(r: Run): Promise<boolean> {
    const { m, packages } = this.#s
    const { o } = m
    const { door } = r.st
    let says: string = SAYS.door.notSureAgain
    try {
      const env = door.signIn === "box" ? {} : o.providerEnv(nowId(r.st)) ?? {}
      const key = ownKeys(env)[0]
      const maker = env.ANTHROPIC_BASE_URL ? makerAt(env.ANTHROPIC_BASE_URL) : ANTHROPIC
      // A key goes to the maker it belongs to and to no other, in the line its word stands in. The box needs none.
      if (door.signIn !== "box" && (!key || (key.name === "ANTHROPIC_API_KEY") !== (door.keyName !== undefined) || JSON.stringify(maker) !== JSON.stringify(door.maker))) {
        says = SAYS.door.noSignInAgain
        throw new NotShut("door")
      }
      if (!r.st.made) throw new NotShut("no_answer")
      if (door.kind !== "maker_only" && (await m.homes.learn()) === null && !narrow(door.kind)) throw new NotShut("network")
      if (door.packages) {
        const list = readJsonSmall(path.join(r.dir, "packages.json"), LOCKED_BYTES)?.packages
        r.packages = packages.session(r.st.sessionId, Array.isArray(list) ? (list as LockedPackage[]) : [], this.#watching.mayFetchFrom(door))
      }
      await this.#watching.openSocket(r)
      const iso = r.isolated = this.#watching.isolate(r, () => key ?? null, true)
      r.counted = null
      await iso.listen()
      await iso.check(o.clock.now() + CHECK_MS)
      if (r.st.phase !== "running" || r.ending) return false
      iso.open()
      this.#watching.begin(r, false)
      return true
    } catch (e) {
      if (e instanceof NotShut && e.silent && !r.ending && r.st.phase === "running") {
        await m.askNow()
        const tries = (this.#tries.get(r) ?? 0) + (m.away ? 0 : 1)
        if (tries < TRIES) {
          // Its door is closed until then, and what stands in its folder is as it was.
          this.#tries.set(r, tries)
          await r.isolated?.leave()
          r.isolated = null
          await this.#ends.closeSocket(r)
          this.#ends.leave(r)
          this.#unsure.add(r)
          return false
        }
      }
      if (e instanceof NotShut) m.report({ kind: "not_shut", wrong: e.wrong })
      await r.isolated?.shut()
      this.#watching.broke(r, says)
      await r.ending
      return false
    }
  }

  /** Containers and volumes of this server that nothing here knows: what a stop between two steps left. */
  async #sweep(): Promise<void> {
    const { m, runs, records, codexBox, volumes } = this.#s
    const names = m.away ? null : await m.containers()
    this.#toSweep = names === null
    if (names === null) return
    const mine = [...runs.all().map((r) => r.st.sessionId), ...[...runs.preparing].map((p) => p.sessionId)].map(containerName)
    const known = new Set([...mine, ...mine.map(porchName), ...mine.map(lookName), ...mine.map(countName), ...m.box.names(), ...(codexBox?.names() ?? []), ...(m.askingIn !== null ? [m.askingIn] : [])])
    let gone = 0
    for (const n of names) if (!known.has(n) && n.startsWith("nebrio-box-") && (await m.removed([n], REMOVE_MS))) gone++
    if (gone > 0) m.report({ kind: "swept", containers: gone, runs: 0, volumes: 0 })
    // The agent's folder of a session goes with its record, and only then.
    await volumes.sweep(new Set([...[...runs.preparing].map((p) => p.sessionId), ...records.ids().flatMap((id) => [id, records.get(id)?.keptWith ?? id]), ...runs.all().flatMap((r) => [r.st.volumeOf])]))
  }
}

