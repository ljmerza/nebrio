/**
 * Isolated sessions: a session in a container of its own, with one watched way out (14a), and what stands above it: the line, commands,
 * old copies and helpers turned into isolated sessions (14b). `createSealed` makes the parts once, joins them and says what the host joins
 * to the other parts (NOTES.md has the calls).
 */
import { containerName } from "../../box/src/container.ts"
import { countName, porchName } from "../../box/src/door/containers.ts"
import { ownMemory, type Parts } from "../../box/src/own-memory.ts"
import type { CodexBoxOptions } from "../../box/src/codex-box.ts"
import { refuse, type SealedWaiting, type StartedBy } from "../../codec/src/index.ts"
import { FILES } from "../../storage/src/index.ts"
import type { IsolatedBox } from "../../accounts/src/index.ts"
import type { Turned } from "../../asks/src/ports.ts"
import type { BoxContainers } from "../../codex/src/index.ts"
import type { IsolatedSessions } from "../../files/src/index.ts"
import type { Handlers } from "../../live/src/index.ts"
import type { Always, Runner } from "../../start/src/ports.ts"
import { Again } from "../../box/src/again.ts"
import type { AgentName } from "../../box/src/ports.ts"
import type { TakenAway } from "../../box/src/box.ts"
import { boxMessages } from "../../box/src/box-messages.ts"
import { Cards } from "../../box/src/card.ts"
import { choicesHandler, type ChangeDeps } from "./choices-change.ts"
import { Choosing } from "./choosing.ts"
import { CodexBoxContainers } from "../../box/src/codex-box.ts"
import { isNamed } from "../../box/src/codex-copy.ts"
import { Commands, type SealedCommand } from "./command.ts"
import { doorExecArgs } from "../../box/src/door/containers.ts"
import { systemNet } from "../../box/src/door/door.ts"
import { Copies } from "./copies.ts"
import { Ends } from "../../box/src/end.ts"
import { Entries, type Over } from "./entries.ts"
import { causeOf, weighFolder } from "../../box/src/folders.ts"
import { Finish } from "./finish.ts"
import { Choices } from "./isolated-choices.ts"
import { Kept, type KeptHandlers } from "./kept.ts"
import { Line } from "./line.ts"
import { lineMessages } from "./line-messages.ts"
import { Leftovers } from "../../box/src/left.ts"
import { Machine } from "../../box/src/machine.ts"
import type { SealedOptions } from "./ports.ts"
import { PackageStore } from "./packages.ts"
import { Placing } from "./placing.ts"
import { Records } from "../../box/src/records.ts"
import { limitOf } from "../../box/src/room.ts"
import { MemoryRoom } from "./room.ts"
import { Sizes } from "./sizes.ts"
import { nowId, Runs } from "../../box/src/run.ts"
import { SessionVolumes } from "../../box/src/session-volumes.ts"
import type { Side } from "../../box/src/side.ts"
import { Starting } from "../../box/src/start.ts"
import { Turning, type IsolatedCommand } from "./turned.ts"
import { CHORES_MS } from "../../box/src/values.ts"
import { Watching, type MoreTime } from "../../box/src/watch.ts"
import { SAYS } from "../../box/src/words.ts"

/** Whether the computer still has the memory it keeps for itself. */
const MEMORY_LOOK_MS = 5_000
/** The doctor asks only for what is there at once. */
const OWN_MEMORY_MS = 3_000

export type { SealedOptions, CommandNews, Did, Talk, PictureHere, StorageHere } from "./ports.ts"
export type { SessionsHere } from "../../box/src/options.ts"
export type { SealedCommand } from "./command.ts"
export { GUIDE_LESS_REACH, GUIDE_PLACES } from "../../box/src/choice-words.ts"
export type { Caller, Followed, IsolatedCommand } from "./turned.ts"
export type { Follower } from "./entries.ts"
export type { No } from "../../box/src/refused.ts"
export type { Clock, DockerPort, DockerResult, Report, SealedProblem, Timer } from "../../box/src/ports.ts"

type Mine = keyof ReturnType<typeof boxMessages> | keyof ReturnType<typeof lineMessages> | keyof KeptHandlers | "isolated_choices.change"

export interface Sealed {
  /** Why none can ever run where this server runs, in a sentence; null: they could. */
  never: string | null
  /** For `core.serve`. */
  handlers: Required<Pick<Handlers, Mine>>
  /** For the starting piece: `isolated: { runner }` and `always`. */
  runner: Runner
  always: Always
  /** For the accounts, Codex's piece, the files piece and the asks. */
  isolatedBox: IsolatedBox & {
    /** For `nebrio uninstall`, before it takes Docker's things away: only the agent can sign itself out. */
    takeAway(agent: AgentName): Promise<TakenAway>
  }
  /** For the accounts: going on after a limit or a sign-in with one whose container is over; what it can't be held to is their `not_shut`. */
  /** Null: Codex can't be started isolated on this computer. */
  codexBox: BoxContainers | null
  isolatedSessions: IsolatedSessions
  turned: Turned
  /** For the command service: `nebrio sealed …` and `nebrio isolated …`. */
  command: SealedCommand
  isolated: IsolatedCommand

  /** For the watcher: those of the line that have no session yet. */
  waiting(): readonly SealedWaiting[]
  /** Whether this one has a container now. */
  runs(sessionId: string): boolean
  /** For `nebrio doctor`: how many run, and what Nebrio's own parts take beside them all, in bytes; null: it can't be seen from here. `berthOf`: the process that holds its terminal. */
  ownMemory(berthOf: (sessionId: string) => number): Promise<{ sessions: number; bytes: number | null }>
  /** For `nebrio doctor`: the names of what agents sent to their makers that this version doesn't know. Null: none. */
  unlisted(): string | null

  /** What sessions left that couldn't be dealt with, for `nebrio sealed left`. */
  left: Pick<Leftovers, "list" | "dealtWith">

  // ---- What the host tells
  /** A setting that isolated sessions stand on was changed, by whomever. */
  settingsChanged(): void
  /** A device was removed, and with it went whatever it had said: the storage did that, here everybody hears of it. */
  deviceRemoved(): void
  /**
   * A person writes words to this session, or answers it: told in the same moment and before they are typed, so that it isn't ended for
   * being done while they are on their way (TS-67). False: it is being ended or has ended, and they go back to the person whole.
   */
  personWrote(sessionId: string): boolean
  /** The sessions there are, now and then: what is remembered of others is forgotten. */
  sessionsAre(sessionIds: Iterable<string>): Promise<void>

  /** The server stops. What runs goes on in its container and is taken up again. */
  stop(): Promise<void>
}

/** Answers once what an earlier run of the server left was taken up again or ended: only then may anything be started. */
export async function createSealed(o: SealedOptions): Promise<Sealed> {
  const m = await Machine.open(o)
  const { storage, clock, timer } = o
  const records = new Records(storage.isolatedSessions)
  await records.load()
  const runs = new Runs(m, records)
  const cards = new Cards(m, runs, records)
  const copies = new Copies({
    files: o.files, storage, records, clock, report: m.report, limits: o.copyLimits, room: {
      most: (disk) => limitOf(disk ?? m.sizes().disk, m.room)?.bytes ?? null,
      spare: () => {
        const all = m.free()
        return all.length === 0 ? null : Math.max(0, Math.min(...all.map((f) => f.bytes - f.kept)))
      },
      noRoom: async () => {
        const says = await m.noRoom()
        return says === null ? null : refuse("no_room", `Nothing was started: ${says}`, "later")
      },
    }, changed: (id) => cards.changed(id), inUse: (keep) => runs.copyTaken(keep),
  })
  const packages = new PackageStore({
    stateDir: m.stateDir, index: await storage.files.open(FILES.packages), clock, report: m.report, net: o.net ?? systemNet, own: () => m.own(), low: () => m.low([m.stateDir]) !== null,
    ...(o.mostPackageBytes !== undefined ? { mostBytes: o.mostPackageBytes } : {}), ...(o.keptTimes ? { times: o.keptTimes } : {}),
  })
  const volumes = new SessionVolumes((args, ms) => m.ask(args, ms), m.tag)
  const choices = new Choices(storage.isolatedChoices)
  const choosing = new Choosing(m, choices, o.files.work)
  const placing = new Placing(() => copies)

  // ---- 14a: what makes, watches and ends a container
  let ends: Ends
  const othersToo = async (id: string, session: string): Promise<boolean> => {
    const rec = await records.know(id)
    return rec !== undefined && id !== session && rec.keptWith !== session
  }
  const howCodexSigns: CodexBoxOptions["session"] = (session) => {
    const r = runs.all().find((x) => x.st.codex && x.st.volumeOf === session)
    if (r?.st.phase !== "running" || !r.isolated || !r.copy) return null
    const { isolated, copy } = r
    const id = r.st.sessionId
    return {
      reach: r.st.door.kind,
      exec: (args, env, lay) => doorExecArgs(isolated.o.spec, { lay, env: { ...isolated.env().env, ...env, ...r.author }, byName: [], args: [...args] }),
      // What runs inside names itself: never as another isolated session, whose words it would write over.
      named: async (at) => isNamed(at) && (runs.of(at.sessionId) ?? r) === r && !(await othersToo(at.sessionId, session)) && copy.begin(at),
      end: () => ends.over(id),
    }
  }
  const codexBox = o.codexProgram && !m.never ? new CodexBoxContainers({ ...m.boxParts(), program: o.codexProgram, rules: () => m.codexRules(), session: howCodexSigns }) : null
  const side: Side = { m, records, runs, copies, packages, volumes, codexBox, choosing, places: placing, memory: () => ({
    // One of the line's has its memory with its place; anybody else comes after those that wait for it.
    has: () => !line.waitsForMemory() && memory.more() > 0,
    take: (id) => (placing.claimed ? { free: () => {} } : line.waitsForMemory() ? null : memory.take(id)), join: (w) => line.join(w), waitsAs: (id) => line.waitsAs(id),
  }), makeFinish: (x) => new Finish(x) }
  ends = new Ends(side)
  const watching = new Watching(side, ends, cards)
  const starting = new Starting(side, ends, watching)
  const memory = new MemoryRoom({ m, runs, ends: (r, by) => watching.ends(r, by) })

  // ---- 14b: what stands above it
  const entries = new Entries({
    file: await storage.files.open(FILES.commandSessions), records, talk: o.talk, clock,
    run: {
      works: (id) => runs.of(id)?.finish?.works(),
      spoke: (id) => {
        const f = runs.of(id)?.finish
        f?.spoke()
        return f?.at
      },
      finishesAt: (id) => runs.of(id)?.finish?.at,
      mayTell: (id) => watching.mayTell(id),
      firstOf: (id) => runs.of(id)?.first ?? [],
      notComing: (id) => runs.of(id)?.finish?.notComing(),
      end: (id, by) => starting.end(id, by),
      counted: (id) => starting.reached(id),
    },
  })
  const line = new Line({ o, records, entries, choosing, placing, box: starting, memory })
  const turned = new Turning({ o, records, entries, line, copies, most: () => choices.view().agentsMostMinutes, shown: (id) => cards.changed(id) })
  const kept = new Kept({
    work: o.files.work, looked: await storage.files.note(FILES.copiesLooked), copies, clock, report: m.report, runs: (keep) => runs.copyTaken(keep),
    nameOf: (id) => o.sessions.get(id)?.summary.name.text.text, tell: (says) => o.tellOwner(says), afterDays: () => choices.view().oldCopiesAfterDays, packages, times: o.keptTimes,
  })

  let oldCopiesAfter = choices.view().oldCopiesAfterDays
  const chores = (): void => {
    void line.tidy().catch(() => m.report({ kind: "not_written", what: "sealed_line" }))
    void kept.chores().then(() => copies.tidy()).catch(() => m.report({ kind: "copy_failed", step: "remove" }))
  }
  const tellChoices = (by?: string): void => o.picture.setIsolatedChoices(choices.view(), by)
  const tellAnswers = (by?: string): void => o.picture.setIsolatedAnswers(m.first.view(), by)
  const change: ChangeDeps = {
    choices, now: () => clock.now(), deviceName: (id) => o.deviceName(id),
    changed: (by) => {
      tellChoices(by.kind === "device" ? by.deviceName || undefined : o.serverName())
      line.pump()
      const days = choices.view().oldCopiesAfterDays
      if (days !== oldCopiesAfter && days !== undefined) kept.lookNow()
      oldCopiesAfter = days
      chores()
    },
    neverRead: async (folder) => {
      const v = await weighFolder(folder, false, m.places([]), o.judge)
      // One that isn't there now may be there later; it is judged again at every start.
      return v.ok || causeOf(v.why) === "folder_gone" ? null : SAYS.folderRefused(folder, v.why)
    },
    addresses: (name) => choosing.addresses(name), atHome: (names) => choosing.atHome(names), oldCopies: (days) => kept.wouldGo(days),
  }
  const sizes = new Sizes({
    m, records, runs, cards, copies, kept, memory, written: (id) => {
      const r = runs.of(id)
      return r && watching.room.last(r.st.sessionId)?.used.bytes
    },
    changed: async (deviceId) => {
      o.settingsChanged(deviceId)
      await settingsNow()
    },
  })
  const settingsNow = async (): Promise<void> => {
    m.statusChanged()
    await watching.sized()
    await line.switched()
  }
  const more = async (id: string, most: number, minutes: number, seen?: number): Promise<MoreTime> => {
    const got = await watching.more(id, most, minutes, seen)
    if (got.ok) entries.until(id)
    return got
  }
  const left = new Leftovers(side, (id) => cards.changed(id))
  const commands = new Commands({
    o, line, entries, choosing, change, sizes, left, standsForHelper: (e) => turned.inHelpersPlace(e), never: m.never?.says ?? null, personWrote: (id) => turned.personWrote(id), more, agentsMost: () => choices.view().agentsMostMinutes,
    changed: async () => {
      o.settingsChanged()
      await settingsNow()
    },
  })

  // ---- What each hears of the others
  m.could = () => kept.could()
  m.runs = () => runs.all().some((r) => r.st.phase === "running")
  m.running = () => runs.all().filter((r) => r.st.door.signIn === "box").length
  m.everSignedIn = () => records.ids().some((id) => records.get(id)?.signIn === "box" && o.sessions.get(id)?.summary.agent !== "codex")
  m.asksRules = () => runs.all().some((r) => r.asksRules && r.st.phase === "running")
  m.lineWaits = () => line.waitsForDocker
  m.onCan = () => line.woken()
  m.onAnswers = (by) => {
    tellAnswers(by)
    line.pump()
  }
  cards.inPlaceOf = (id) => turned.inPlaceOf(id)
  watching.moved = (ids) => entries.moved(ids)
  watching.begun = (id) => entries.again(id)
  watching.waitsChanged = (id) => {
    entries.until(id)
    line.freed()
  }
  watching.hears = (id) => entries.hears(id)
  watching.alsoOpen = (r) => entries.asks(nowId(r.st)) || line.hasOwn(r.st.ids)
  entries.changed = (e) => turned.changed(e)
  const over = (e: Over): void => {
    const its = entries.ended(e)
    if (its) void turned.ended(its, e.by, e.notThere).catch(() => m.report({ kind: "not_written", what: "turned_calls" }))
    line.freed()
  }
  entries.late = over
  placing.onEnded = (e) => {
    cards.ended(e.ids.at(-1)!, e.by, e.says)
    over(e)
  }
  line.onWaits = () => m.statusChanged()
  line.onNamed = (e, id) => turned.named(e.waitId, id)
  line.onSettled = (_waitId, e, failed, ticket) => turned.settled(ticket, failed, failed?.why === "removed", e?.ids.at(-1))

  // ---- What an earlier run of the server left
  await m.probe()
  const again = new Again(side, ends, watching, cards)
  await again.find()
  watching.stillToFind = () => again.later()
  cards.endedBefore()
  const isThere = (id: string): boolean => records.get(id) !== undefined
  await entries.anew(runs.all().flatMap((r) => {
    const sessionId = nowId(r.st)
    const by = o.sessions.get(sessionId)?.summary.startedBy as StartedBy | undefined
    // Those kinds are a command's; the person's own and a schedule's come from elsewhere.
    return by?.kind === "session" || by?.kind === "computer" ? [{ sessionId, startedBy: by, startedAt: r.st.startedAt }] : []
  }))
  await line.recover(isThere)
  entries.proceedWith((id) => runs.of(id) !== undefined)
  await turned.recover()

  const stopChores = timer.every(CHORES_MS, chores)
  const stopRoom = timer.every(MEMORY_LOOK_MS, () => memory.look())
  tellChoices()
  tellAnswers()
  m.statusChanged()
  line.freed()

  return {
    handlers: {
      ...boxMessages(side, left), ...kept.handlers, ...choicesHandler(change), ...sizes.handlers,
      ...lineMessages({
        o, line, more, cannot: () => m.never?.says ?? (m.facts?.container.state === "missing" ? SAYS.note.cannot : null),
        changed: async (deviceId) => {
          o.settingsChanged(deviceId)
          await settingsNow()
        },
      }),
    },
    runner: starting,
    always: { on: () => turned.on(), runner: () => SAYS.turned.runner },
    never: m.never?.says ?? null,
    isolatedBox: m.box, codexBox, turned, command: commands, isolated: turned, left,
    isolatedSessions: {
      get: (id) => {
        if (!records.get(id)) return undefined
        const s = o.sessions.get(id)?.summary
        const r = runs.of(id)
        return { name: s?.name.text.text ?? "", state: r ? (r.works ? "working" : "waiting") : "ended", ...(s?.lastWords ? { lastWords: s.lastWords.text } : {}) }
      },
      copyLiesWith: async (id) => {
        const rec = await records.know(id)
        return rec?.copy && (copies.keepOf(rec) ?? rec.keptWith ?? id)
      },
      // Its copy stands in its record, which the files piece has changed already.
      copyChanged: (id) => cards.changed(id),
    },
    settingsChanged: () => void settingsNow().catch(() => m.report({ kind: "not_written", what: "sealed_line" })),
    deviceRemoved: () => {
      tellChoices()
      tellAnswers()
      void settingsNow().catch(() => m.report({ kind: "not_written", what: "sealed_line" }))
    },
    ownMemory: async (berthOf) => {
      const here = runs.all().filter((r) => r.st.phase === "running")
      const sessions = await Promise.all(here.map(async (r) => {
        const agent = containerName(r.st.sessionId)
        const said = await m.ask(["container", "inspect", "--format", "{{.State.Pid}}", porchName(agent), countName(agent), agent], OWN_MEMORY_MS)
        const [net, count, its] = said.stdout.trim().split("\n").map(Number)
        return said.code === 0 && [net, count, its].every((p) => Number.isInteger(p) && p! > 1) ? { ours: [net!, count!], agent: its!, berth: berthOf(nowId(r.st)) } : null
      }))
      return { sessions: here.length, bytes: sessions.includes(null) ? null : ownMemory(sessions as Parts[], o.proc) }
    },
    runs: (id) => runs.of(id) !== undefined, waiting: () => line.state().waiting, unlisted: () => m.unlisted.says(),
    personWrote: (id) => {
      turned.personWrote(id)
      return watching.mayTell(id).ok
    },
    sessionsAre: (ids) => storage.turnedCalls.sessionsAre(ids),
    stop: async () => {
      stopChores()
      stopRoom()
      line.close()
      turned.close()
      entries.close()
      kept.stop()
      watching.stop()
      m.stop()
      codexBox?.stop()
      await Promise.allSettled([storage.sealedLine.idle(), storage.turnedCalls.idle()])
    },
  }
}
