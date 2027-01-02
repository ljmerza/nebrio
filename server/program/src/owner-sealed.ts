/**
 * What the owner's socket does for `nebrio sealed …` (PROTOCOL §10.3, §10.7, §11.10) and `nebrio isolated …` (§11.3). Only the isolated sessions'
 * own commands are behind it: nothing here can turn a switch on, confirm anything for a device, or answer a session that no command started
 * (SAFETY NS-8). Everything a session says goes out as that piece gives it: masked and cleaned.
 *
 * Whoever asks is told apart here and nowhere else; what they may is that piece's to judge. An agent sees only what agents may use, and isn't told
 * that there is more.
 */
import type { IsolatedPreset, PlaceList, PresetWhat, SealedImageWord, SealedLess, StartedBy } from "../../codec/src/index.ts"
import type { ChoicesReport, SealedLine } from "../../../contract/ts/cli.ts"
import type { ShellChange } from "../../isolated/src/choices-change.ts"
import type { CommandStart } from "../../isolated/src/asked.ts"
import type { AdminSession } from "../../way-in/src/admin.ts"
import { LEFT_ID } from "../../box/src/endcheck.ts"
import { SAYS } from "../../box/src/words.ts"
import { askerOf, knownProcesses, startedByAsker } from "./from-agent.ts"
import { EXIT, SAID_BACK_CHARS, HOST_NAME_CHARS } from "./numbers.ts"
import type { RunningServer } from "./server.ts"
import { runRoomCommand } from "./internet.ts"
import { wrongWords } from "./start-words.ts"

type Said = Record<string, unknown>

/**
 * Whose shell a command was typed in (`from-agent.ts`): a session's, by the processes it came from and then by
 * what its terminal or its agent's own variable names; an agent this server doesn't know; else the person at the computer.
 */
export function startedByOfCommand(server: Pick<RunningServer, "terminals" | "watcher">, cmd: Said): StartedBy {
  return startedByAsker(askerOf(knownProcesses(server), cmd))
}

/** What a preset is made of, from the same words a start has. A string: what is wrong with them. */
function presetWhat(cmd: Said, lists: readonly PlaceList[], internet: boolean): PresetWhat | string {
  const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])
  const reach = names(cmd.reach)
  const sites = names(cmd.sites)
  const { clean, finish, minutes } = cmd
  const bad = wrongWords(cmd)
  if (bad !== null) return bad
  const ids: string[] = []
  for (const n of reach) {
    const l = named(lists, n, (x) => x.listId)
    if (!l) return `There is no list "${n.slice(0, SAID_BACK_CHARS)}".`
    ids.push(l.listId)
  }
  const tools = cmd.tools === undefined ? undefined : names(cmd.tools)
  // Without a word it is what there is, as at a start: a preset made while the internet is off doesn't wait for it.
  const network = cmd.noInternet === true ? "maker_only" : ids.length + sites.length > 0 ? "places" : cmd.internet === true || internet ? "internet_only" : "maker_only"
  const less: SealedLess | undefined = network === "internet_only" && clean === undefined && tools === undefined ? undefined : {
    network, clean: (clean ?? "no") as SealedLess["clean"], ...(network === "places" ? { places: { lists: [...new Set(ids)], names: sites.map((s) => s.trim().toLowerCase()) } } : {}), ...(tools !== undefined ? { tools } : {}),
  }
  return {
    network: less ? "less" : "internet_only", readFolders: names(cmd.readFolders), ...(cmd.copy === true ? { onCopy: true } : {}), ...(less ? { less } : {}),
    ...(minutes !== undefined ? { minutes: minutes as number } : {}), ...(finish !== undefined ? { finish: finish === "never" ? { kind: "never" } : { kind: "after", minutes: finish as number } } : {}),
    ...(cmd.browser === true ? { browser: true } : {}), ...(cmd.image !== undefined ? { image: cmd.image as SealedImageWord } : {}),
  }
}

function named<T extends { name: string }>(all: readonly T[], name: string, id: (x: T) => string): T | undefined {
  return all.find((x) => id(x) === name) ?? all.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase())
}

/** `nebrio sealed preset …` and `nebrio sealed places …`: seen by anyone as far as they may use them, changed only in the owner's own shell. */
async function keptChoices(server: RunningServer, cmd: Said): Promise<Said> {
  const { command } = server.sealed
  const what = cmd.cmd === "sealed_places" ? "list" : "preset"
  const by = startedByOfCommand(server, cmd)
  const owner = by.kind === "computer"
  const name = typeof cmd.name === "string" ? cmd.name.trim() : ""
  const doing = cmd.do
  const all = server.storage.isolatedChoices.get()
  if (doing === "list" || doing === "show") {
    let found: Said[]
    if (owner) found = what === "preset" ? all.presets.map(presetSaid) : all.lists.map(listSaid)
    else {
      const folder = typeof cmd.folder === "string" ? cmd.folder : ""
      const r: ChoicesReport = await command.choices(by, folder)
      found = what === "preset" ? r.presets : r.lists
    }
    if (doing === "list") return { ok: true, [what === "preset" ? "presets" : "lists"]: found }
    const ids: { name: string; id: string }[] = !owner ? [] : what === "preset" ? all.presets.map((p) => ({ name: p.name, id: p.presetId })) : all.lists.map((l) => ({ name: l.name, id: l.listId }))
    const one = named(found as { name: string }[], ids.find((x) => x.id === name)?.name ?? name, (x) => x.name)
    return one ? { ok: true, [what]: one } : { ok: false, exitCode: EXIT.failed, cause: "not_found", says: owner ? `There is no ${what} "${name.slice(0, SAID_BACK_CHARS)}".` : `There is no ${what} "${name.slice(0, SAID_BACK_CHARS)}" that agents may use here.` }
  }
  if (!owner) return { ok: false, exitCode: EXIT.notYours, cause: "from_an_agent", says: "Presets and lists can only be changed in the owner's own shell, or in the app." }
  const usage = (says: string): Said => ({ ok: false, exitCode: EXIT.usage, cause: "usage", says })
  const forFolder = typeof cmd.forFolder === "string" ? cmd.forFolder : undefined
  let x: ShellChange
  if (what === "preset" && doing === "set") {
    const w = presetWhat(cmd, all.lists, server.storage.settings.isolatedInternet())
    if (typeof w === "string") return usage(w)
    // One that is for a folder stays so unless another is said: left out it would be for all of them.
    const old = named(all.presets, name, (p) => p.presetId)
    const folder = forFolder ?? old?.forFolder
    x = { kind: "put_preset", name, what: w, ...(folder !== undefined ? { forFolder: folder } : {}) }
  } else if (what === "preset" && doing === "remove") x = { kind: "remove_preset", name }
  else if (what === "list" && (doing === "add" || doing === "remove")) {
    const places = Array.isArray(cmd.places) ? cmd.places.filter((p): p is string => typeof p === "string").map((p) => p.trim().toLowerCase()) : []
    const old = named(all.lists, name, (l) => l.listId)
    if (doing === "remove" && places.length === 0) x = { kind: "remove_list", name }
    else {
      const had = old?.places.map((p) => p.name) ?? []
      if (doing === "remove") {
        if (!old) return { ok: false, exitCode: EXIT.failed, cause: "not_found", says: `There is no list "${name.slice(0, SAID_BACK_CHARS)}".` }
        const missing = places.find((p) => !had.includes(p))
        if (missing !== undefined) return { ok: false, exitCode: EXIT.failed, cause: "not_found", says: `${missing.slice(0, HOST_NAME_CHARS)} isn't on "${old.name}".` }
        if (had.every((p) => places.includes(p))) return usage(`Nothing would be left on "${old.name}". To remove the list itself: nebrio sealed places remove "${old.name}"`)
      }
      const folder = forFolder ?? old?.forFolder
      x = { kind: "put_list", name, places: doing === "add" ? [...new Set([...had, ...places])] : had.filter((p) => !places.includes(p)), ...(folder !== undefined ? { forFolder: folder } : {}) }
    }
  } else return usage(what === "preset" ? "Presets can be listed, shown, set or removed." : "Lists of places can be listed, shown, added to or removed.")
  return { ...(await command.change(x, by, cmd.yes === true)) }
}
const presetSaid = (p: IsolatedPreset): Said => ({ name: p.name, ...(p.forFolder !== undefined ? { forFolder: p.forFolder } : {}), what: p.what, agentsMay: p.agentsMay, ...(p.broken !== undefined ? { broken: p.broken } : {}) })
const listSaid = (l: PlaceList): Said => ({ name: l.name, ...(l.forFolder !== undefined ? { forFolder: l.forFolder } : {}), places: l.places.map((p) => p.name), agentsMay: l.agentsMay })

/** What the command may say of a start beside its task and folder; each is that piece's to read, word for word. */
const OF_A_START = ["browser", "clean", "disk", "finish", "image", "internet", "minutes", "noInternet", "noWait", "on", "onCopy", "preset", "reach", "readFolders", "sites", "tools", "wait"] as const

/** The answer, or null when the lines go out by themselves (`sealed_follow`). Undefined: not one of these commands. */
export async function runSealedCommand(server: RunningServer, cmd: Said, session?: AdminSession): Promise<Said | null | undefined> {
  if (typeof cmd.cmd !== "string" || !cmd.cmd.startsWith("sealed_")) return undefined
  const c = server.sealed.command
  const id = typeof cmd.id === "string" ? cmd.id : ""
  const by = startedByOfCommand(server, cmd)
  switch (cmd.cmd) {
    case "sealed_start":
      return {
        ...(await c.start({
          task: cmd.task as string, folder: cmd.folder as string, startedBy: by,
          ...(Object.fromEntries(OF_A_START.filter((k) => cmd[k] !== undefined).map((k) => [k, cmd[k]])) as Partial<CommandStart>),
          // A yes is the person's: with an agent's word it is nothing.
          ...(cmd.yes === true && by.kind === "computer" ? { yes: true } : {}),
        })),
      }
    case "sealed_more":
      return { ...(await c.more(id, by, cmd.minutes as number | undefined)) }
    case "sealed_choices":
      return { ok: true, report: await c.choices(by, typeof cmd.folder === "string" ? cmd.folder : "") }
    case "sealed_preset":
    case "sealed_places":
      return keptChoices(server, cmd)
    case "sealed_line":
      return { ok: true, line: c.line() }
    case "sealed_line_remove":
      return { ...(await c.remove(id, by)) }
    case "sealed_left": {
      // One of them: the answer says only that it is one, and the command goes on to ask what to do with it.
      const r = c.left(by, LEFT_ID.test(id) || id === "" ? undefined : id)
      return r.ok && LEFT_ID.test(id) ? { ok: true } : { ...r }
    }
    case "sealed_left_done": {
      // That something is dealt with is a person's word: an agent could otherwise quiet what it left itself.
      if (by.kind !== "computer") return { ok: false, exitCode: EXIT.notYours, cause: "from_an_agent", says: SAYS.leftThere.notAgents }
      const r = await server.sealed.left.dealtWith(id, cmd.yes === true)
      if (r.ok) return { ok: true, already: r.already, done: r.how === "aside" ? SAYS.leftThere.aside : r.how === "gone" ? SAYS.leftThere.gone : SAYS.leftThere.done }
      return { ok: false, exitCode: r.why === "ask" ? EXIT.usage : EXIT.failed, cause: r.why === "ask" ? "needs_yes" : r.why, says: r.why === "ask" ? `${r.says}${cmd.yes === true ? "" : ` ${SAYS.leftThere.sure}`}` : r.says }
    }
    case "sealed_limit":
      return { ...(await c.limit(cmd.count as number | undefined)), running: c.line().running }
    case "sealed_note":
      return { ...(await c.note(cmd.note as "may_offer" | "not_told")) }
    case "sealed_follow": {
      if (!session) return { ok: false, exitCode: EXIT.failed, says: "That needs a connection that stays." }
      let begun = false
      const early: SealedLine[] = []
      const send = (l: SealedLine): void => {
        // One that waited and couldn't start says why; the contract's line has no room for it.
        const why = l.kind === "ended" ? c.status(id) : undefined
        const says = why?.ok ? why.sessions[0]?.says : undefined
        session.send({ line: l, ...(says !== undefined ? { says } : {}) })
        if (l.kind === "ended") session.end()
      }
      const r = c.follow(id, (l) => (begun ? send(l) : void early.push(l)))
      if (!r.ok) return { ...r }
      session.onClose(r.stop)
      session.send({ ok: true, following: id })
      begun = true
      for (const l of early) send(l)
      return null
    }
    case "sealed_tell":
      return { ...(await c.tell(id, cmd.words as string, by)) }
    case "sealed_answer":
      return { ...(await c.answer(id, Array.isArray(cmd.numbers) ? { numbers: cmd.numbers as number[] } : { words: String(cmd.words ?? "") }, by)) }
    case "sealed_stop":
      return { ...(await c.stop(id, by)) }
    case "sealed_status": {
      const r = c.status(id === "" ? undefined : id)
      if (!r.ok) return { ...r }
      const status = server.sealedStatus()
      return {
        ok: true,
        // Whether what runs inside can use the sign-in, on its own page here too (TS-88).
        sessions: r.sessions.map((s) => {
          const signIn = s.state === "ended" ? undefined : server.watcher.get(s.sessionId)?.summary.sealed?.signIn
          return signIn === undefined ? s : { ...s, signIn }
        }),
        ...(id === "" ? { on: { sealed: server.storage.settings.isOn("sealed"), command: server.storage.settings.isOn("sealedCommand"), homeNetwork: server.storage.settings.isOn("sealedHomeNetwork"), internet: server.storage.settings.isolatedInternet() }, ...(status ? { status } : {}), ...(server.sealed.never !== null ? { never: server.sealed.never } : {}) } : {}),
      }
    }
    case "sealed_off":
      return { ...(await c.off()) }
    default:
      return (await runRoomCommand(server, cmd, by)) ?? { ok: false, says: "That isn't a command this server knows." }
  }
}

/**
 * `nebrio isolated run|watch|report`: one connection held open for as long as the command runs, so that the server sees it go (TS-129). `stopped` on
 * it says that whoever ran the command has ended it: the record is then given at once.
 */
const stops = new WeakMap<AdminSession, AbortController>()
export async function runIsolatedCommand(server: RunningServer, cmd: Said, session?: AdminSession): Promise<Said | null | undefined> {
  if (cmd.cmd === "isolated_stopped") {
    const c = session && stops.get(session)
    c?.abort()
    return null
  }
  if (cmd.cmd !== "isolated") return undefined
  if (!session) return { ok: false, exitCode: EXIT.noServer, cause: "other", says: "That needs a connection that stays." }
  const stop = new AbortController()
  stops.set(session, stop)
  session.onClose(() => stop.abort())
  const caller = { by: startedByOfCommand(server, cmd), signal: stop.signal }
  const what = typeof cmd.what === "string" ? cmd.what : ""
  const { isolated } = server.sealed
  void (async () => {
    const r = await (cmd.do === "run" ? isolated.run(what, caller) : cmd.do === "watch" ? isolated.watch(what, caller) : isolated.report(what, caller)).catch(() => ({ ok: false, exitCode: EXIT.noServer, cause: "other", says: "The server couldn't say how it stands." }))
    session.send({ ...r })
    session.end()
  })()
  return null
}
