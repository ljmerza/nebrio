/**
 * `nebrio sealed …` (PROTOCOL §10.3, §10.7, §11.1, §11.10; DESIGN §9.4). It talks to the running server and decides nothing: what may be started, by
 * whom and with what reach is the server's to say, all at once, and so is the exit code. Only `off`, `limit`, `note`
 * and `internet off`, which take away, work without it too.
 */
import path from "node:path"
import type { ChoicesReport, LeftReport, RoomReport, SealedLine, SealedQueued, SealedStarted } from "../../../contract/ts/cli.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"
import type { PresetWhat, SealedLess, SealedLimit, SealedLineState, SealedLook, SealedStatus } from "../../codec/src/index.ts"
import { SEALED_GUIDE } from "./agent-note.ts"
import { line, STILL_STARTING, type Ctx } from "./cli-io.ts"
import { BACK_MS, EXIT, MORE_MINUTES, NO_END, SEALED_START_MS, TASK_CHARS, BETWEEN_LOOKS_MS, SAID_BACK_CHARS } from "./numbers.ts"
import { isListening, open, type Answer } from "./owner-client.ts"
import type { RefusedCause } from "./refused.ts"
import { ours } from "./safe-line.ts"
import { alsoSaid, choicesWords, clockTime, HOW, leftWords, lessWords, timeWords, lineWords, lookWords, presetWords, queuedWhy, reachWords, roomWords, sealedWords, signInWords, theirs } from "./sealed-words.ts"
import { claudeFolder } from "./setup.ts"
import { wrongWords } from "./start-words.ts"
import { lowerHere, type Lower } from "./settings-here.ts"

/** What stands behind `nebrio sealed`; how many words may follow, more of them are a task that begins so. */
const SUBS: Record<string, number> = {
  answer: Infinity, choices: 0, follow: 1, guide: 0, internet: 1, left: 1, limit: 1, line: 2, more: 2, "more-room": 2, note: 1, off: 0, places: Infinity, preset: Infinity,
  room: 4, status: 1, stop: 1, tell: Infinity,
}
const KEPT: Record<string, string[]> = { internet: ["off", "on"], places: ["add", "list", "remove", "show"], preset: ["list", "remove", "set", "show"], room: ["disk", "memory"] }
/** What only a start or a preset has: with one of these the words are a task. */
const OF_A_TASK = ["--browser", "--clean", "--copy", "--disk", "--finish", "--follow", "--image", "--internet", "--minutes", "--no-follow", "--no-internet", "--no-wait", "--on", "--preset", "--reach", "--read", "--site", "--tools", "--wait"] as const

/** What these words are: one of the commands above, a task, or neither. */
export function whatIsSaid(words: string[], c: { task: boolean; taskly: boolean }): "none" | "sub" | "task" {
  const [a, b] = words
  if (c.task) return words.length > 0 ? "task" : "none"
  if (a !== undefined && Object.hasOwn(SUBS, a) && words.length - 1 <= SUBS[a]! && (!KEPT[a] || b === undefined || KEPT[a]!.includes(b)) && (a !== "more" || words.length < 3 || /^\d{1,6}$/.test(words[2]!))) return "sub"
  // One plain word that is no command is a slip of the hand: nothing is started for it.
  return words.length > 1 || a === "-" || /\s/.test(a ?? "") || (a !== undefined && c.taskly) ? "task" : "none"
}

const whole = (n: string): number | string => (/^\d{1,9}$/.test(n) ? Number(n) : n.slice(0, SAID_BACK_CHARS))

/** The choices of a start as the server takes them; what is wrong with one it says. */
function chosen({ said }: Ctx): Record<string, unknown> {
  const [clean, tools, preset, finish, image, minutes, disk] = (["--clean", "--tools", "--preset", "--finish", "--image", "--minutes", "--disk"] as const).map((o) => said.value(o))
  return {
    ...(said.has("--no-internet") ? { noInternet: true } : {}), ...(said.has("--internet") ? { internet: true } : {}), ...(disk !== undefined ? { disk: whole(disk) } : {}),
    ...(clean !== undefined ? { clean: clean === "" ? "own_left_out" : clean === "project-too" ? "project_left_out_too" : clean.slice(0, SAID_BACK_CHARS) } : {}),
    ...(said.has("--reach") ? { reach: said.values("--reach") } : {}), ...(said.has("--site") ? { sites: said.values("--site") } : {}),
    ...(tools !== undefined ? { tools: tools === "none" ? [] : tools.split(",").map((t) => t.trim()).filter((t) => t !== "") } : {}),
    ...(preset !== undefined ? { preset } : {}), ...(finish !== undefined ? { finish: whole(finish) } : {}), ...(minutes !== undefined ? { minutes: whole(minutes) } : {}),
    ...(said.has("--browser") ? { browser: true } : {}), ...(image !== undefined ? { image: image === "with-tools" ? "with_tools" : image.slice(0, SAID_BACK_CHARS) } : {}),
  }
}

/** These end with 0, 1, 69 and 77 only. */
const known = (n: number): number => (n === EXIT.off || n === EXIT.notYours ? n : EXIT.failed)

export async function runSealed(c: Ctx): Promise<number> {
  const words = c.said.words.slice(1)
  const is = whatIsSaid(words, { task: c.said.dashesAt === 1, taskly: OF_A_TASK.some((o) => c.said.has(o)) })
  if (is === "task") return start(c, words)
  if (is === "none") return c.usage("A task in words is missing, or one of these: follow, tell, answer, stop, status, guide, off, more, choices, preset, places, line, left, limit, note, internet, room, more-room. A task of one word needs -- before it.")
  const [sub, ...rest] = words
  const wrong = (says: string): number => c.usage(says, EXIT.failed)
  switch (sub) {
    case "guide":
      c.io.out(SEALED_GUIDE)
      return EXIT.ok
    case "follow":
      return rest.length === 1 ? follow(c, rest[0]!) : wrong("Following takes the id of one session; `nebrio sealed status` lists them: nebrio sealed follow <id>")
    case "tell": {
      const [id, ...w] = rest
      const text = w.length === 1 && w[0] === "-" ? await c.io.readAll(TASK_CHARS) : w.join(" ")
      if (!id || !text?.trim()) return wrong('Telling takes the id of a session and the words for it: nebrio sealed tell <id> "<words>"')
      const a = await c.owner({ cmd: "sealed_tell", id, words: text, ...(await c.from()) }, { code: known })
      return typeof a === "number" ? a : c.done(a, "told.")
    }
    case "answer": {
      const [id, ...w] = rest
      if (!id || w.length === 0) return wrong("An answer needs the id of the session and the number of a choice: nebrio sealed answer <id> <number…>, or your own words where the question allows them")
      const numbers = w.every((x) => /^\d{1,3}$/.test(x)) ? w.map(Number) : null
      const text = w.length === 1 && w[0] === "-" ? await c.io.readAll(TASK_CHARS) : w.join(" ")
      if (!numbers && !text?.trim()) return wrong("Give the answer on standard input: nebrio sealed answer <id> -")
      const a = await c.owner({ cmd: "sealed_answer", id, ...(numbers ? { numbers } : { words: text }), ...(await c.from()) }, { code: known })
      return typeof a === "number" ? a : c.done(a, "answered.")
    }
    case "stop": {
      if (rest.length !== 1) return wrong("Stopping takes one id: nebrio sealed stop <id>")
      const a = await c.owner({ cmd: "sealed_stop", id: rest[0], ...(await c.from()) }, { code: known })
      return typeof a === "number" ? a : c.done(a, a.already ? "it had ended already." : "it is stopped.")
    }
    case "status": {
      const a = await c.owner({ cmd: "sealed_status", ...(rest[0] !== undefined ? { id: rest[0] } : {}) }, { code: known })
      if (typeof a === "number") return a
      if (c.json) c.value(a)
      else c.io.out(statusWords(a, rest[0] !== undefined))
      return EXIT.ok
    }
    case "off":
      return lower(c, { kind: "off" }, { cmd: "sealed_off" })
    case "more": {
      if (rest.length === 0) return wrong(`Whose time is to be longer? nebrio sealed more <id> [<minutes>], ${MORE_MINUTES} minutes where none are given.`)
      const a = await c.owner({ cmd: "sealed_more", id: rest[0], ...(rest[1] !== undefined ? { minutes: Number(rest[1]) } : {}), ...(await c.from()) }, { code: known })
      if (typeof a === "number") return a
      const s = a.started as SealedStarted
      const left = Number(a.moreMinutes ?? 0)
      c.io.out(c.json ? line("cli.sealed.started", s) : ours(`${s.sessionId} is ended at ${clockTime(s.endsAt)} at the latest now${left > 0 ? `; it can be given ${left} ${left === 1 ? "minute" : "minutes"} more` : "; that is the most it can have"}.`))
      return EXIT.ok
    }
    case "choices": {
      const a = await c.owner({ cmd: "sealed_choices", folder: at(c, c.said.value("--folder") ?? "."), ...(await c.from()) })
      if (typeof a === "number") return a
      c.io.out(c.json ? line("cli.sealed.choices", a.report) : choicesWords(a.report as ChoicesReport))
      return EXIT.ok
    }
    case "preset":
    case "places":
      return kept(c, sub, rest)
    case "line": {
      if (rest.length === 0) {
        const a = await c.owner({ cmd: "sealed_line" }, { code: known })
        if (typeof a === "number") return a
        if (c.json) c.value(a)
        else for (const l of lineWords(a.line as SealedLineState)) c.io.out(ours(l))
        return EXIT.ok
      }
      if (rest[0] !== "remove" || rest.length !== 2) return wrong("`nebrio sealed line` shows what waits; one of them leaves it with: nebrio sealed line remove <id>")
      const a = await c.owner({ cmd: "sealed_line_remove", id: rest[1], ...(await c.from()) }, { code: known })
      return typeof a === "number" ? a : c.done(a, a.already ? "it was out of the line already." : "it is out of the line.")
    }
    case "left": {
      const list = await c.owner({ cmd: "sealed_left", ...(rest[0] !== undefined ? { id: rest[0] } : {}), ...(await c.from()) }, { code: asSaid })
      if (typeof list === "number") return list
      const report = list.report as LeftReport | undefined
      if (report) {
        c.io.out(c.json ? line("cli.sealed.left", report) : leftWords(report))
        return EXIT.ok
      }
      const ask = c.ask
      const cmd = { cmd: "sealed_left_done", id: rest[0], ...(await c.from()) }
      let a = await c.owner({ ...cmd, ...(c.yes ? { yes: true } : {}) }, { code: asSaid, back: (x) => ask !== undefined && x.cause === "needs_yes" })
      if (typeof a === "number") return a
      if (a.ok === false) {
        if (!(await ask!(`${String(a.says ?? "")}\nHave you dealt with it? [y/N] `))) return c.no(EXIT.usage, "Everything is as it was.", "needs_yes")
        a = await c.owner({ ...cmd, yes: true }, { code: asSaid })
        if (typeof a === "number") return a
      }
      return c.done(a, String(a.done ?? ""))
    }
    case "internet":
      return internet(c, rest[0] as "off" | "on" | undefined)
    case "room": {
      if (rest.length % 2 === 1) return c.usage(ROOM_USAGE)
      const sizes: { kind: string; size: RoomSize }[] = []
      for (let i = 0; i < rest.length; i += 2) {
        const size = sizeOf(rest[i + 1])
        if (!KEPT.room!.includes(rest[i]!) || size === null || sizes.some((s) => s.kind === rest[i])) return c.usage(ROOM_USAGE)
        sizes.push({ kind: rest[i]!, size })
      }
      const from = await c.from()
      let a: Answer | undefined
      let already = true
      for (const s of sizes.length === 0 ? [{}] : sizes) {
        const r = await c.owner({ cmd: "sealed_room", ...s, ...from }, { code: asSaid })
        if (typeof r === "number") return r
        a = r
        already &&= r.already === true
      }
      const room = a!.room as RoomReport
      if (c.json) c.io.out(line("cli.sealed.room", room))
      else for (const l of [...(sizes.length === 0 ? [] : [already ? "it was so already." : "it is kept; what runs keeps the memory it has."]), ...roomWords(room)]) c.io.out(ours(l))
      return EXIT.ok
    }
    case "more-room": {
      const size = sizeOf(rest[1])
      if (rest.length !== 2 || size === null) return c.usage("The id is needed, and all it may write, in GB: nebrio sealed more-room <id> <GB>|none")
      const a = await c.owner({ cmd: "sealed_more_room", id: rest[0], size, ...(await c.from()) }, { code: asSaid })
      return typeof a === "number" ? a : c.done({ ok: true, already: a.already }, `${a.already ? "it was so already" : `it may write ${size.kind === "no_limit" ? "as much as there is room for" : `${size.gb} GB in all`} now`}. If it has ended, go on with: nebrio sealed tell ${rest[0]} "<words>"`)
    }
    case "limit": {
      const w = rest[0]
      if (w === "no-limit") return c.no(EXIT.off, "That there is no limit is said in the app only, on a paired device. Everything is as it was.")
      if (w !== undefined && !/^\d{1,4}$/.test(w)) return c.usage("The limit is how many run at once, a number: nebrio sealed limit [1|3|5|10]")
      const count = w === undefined ? {} : { count: Number(w) }
      return lower(c, { kind: "limit", ...count }, { cmd: "sealed_limit", ...count })
    }
    default: {
      if (rest[0] === "always") return c.no(EXIT.off, "That every session is told to use isolated ones is said in the app only, on a paired device. Everything is as it was.")
      const note = ({ "may-offer": "may_offer", "not-told": "not_told" } as const)[rest[0] ?? ""]
      if (note === undefined) return c.usage("New sessions are told that they may offer it, or nothing: nebrio sealed note may-offer|not-told. More is a device's to give.")
      return lower(c, { kind: "note", note }, { cmd: "sealed_note", note })
    }
  }
}

const ROOM_USAGE = "`nebrio sealed room` shows it. A size to set is in whole GB, from 1 to 1000, or none: nebrio sealed room [disk <GB>|none] [memory <GB>|none]"
const sizeOf = (w: string | undefined): RoomSize | null => (w === "none" ? { kind: "no_limit" } : /^\d{1,4}$/.test(w ?? "") ? { kind: "up_to", gb: Number(w) } : null)
/** These end with 0, 1, 64, 70 and 77. */
const asSaid = (n: number): number => (n === EXIT.usage || n === EXIT.notYours || n === EXIT.noServer ? n : EXIT.failed)

/** The switch for their internet. `on` is a person's alone: the server looks who typed it, asks in its own words, and `--yes` answers nothing. */
async function internet(c: Ctx, to: "off" | "on" | undefined): Promise<number> {
  if (to === "off") return lower(c, { kind: "internet" }, { cmd: "sealed_internet", on: false })
  const cmd = { cmd: "sealed_internet", ...(to === "on" ? { on: true, pid: process.pid } : {}), ...(await c.from()) }
  const { ask } = c
  let a = await c.owner(cmd, { code: asSaid, back: (x) => x.cause === "needs_yes" })
  if (typeof a === "number") return a
  if (a.ok === false) {
    if (!ask) return c.no(EXIT.usage, `${String(a.says ?? "")} Nothing was changed: the yes is typed at the question, so leave out --yes and --json.`, "needs_yes")
    if (!(await ask(`${String(a.asks ?? "")}\n${String(a.warning ?? "")}\nTurn it on? [y/N] `))) return c.no(EXIT.usage, "Everything is as it was.", "needs_yes")
    a = await c.owner({ ...cmd, yes: a.asks }, { code: asSaid })
    if (typeof a === "number") return a
  }
  return c.done(a, internetWords(a, to === "on"))
}
function internetWords(a: { [k: string]: unknown }, changed: boolean): string {
  const have = (Array.isArray(a.running) ? a.running : []) as { sessionId: string; name: string }[]
  const now = a.on === true ? "isolated sessions may reach the internet; each start chooses." : "isolated sessions have no internet. `nebrio sealed internet on` turns it on, typed by you."
  if (have.length === 0) return changed && a.already ? `it was so already: ${now}` : now
  return [`${changed && a.already ? "it was so already: " : ""}${now}`, `${have.length === 1 ? "one runs that has it still" : `${have.length} run that have it still`}; nebrio sealed stop <id> ends one:`, ...have.map((s) => `  ${s.sessionId}  ${s.name}`)].join("\n")
}

const at = (c: Ctx, p: string): string => path.resolve(c.io.cwd(), p)

/** What only takes away: by the server, or in its files while none runs. */
async function lower(c: Ctx, x: Lower, cmd: Record<string, unknown>): Promise<number> {
  const claude = claudeFolder(c.io)
  const words = (a: { already?: unknown; limit?: SealedLimit; running?: unknown }, gateLeft?: string): string => {
    if (x.kind === "internet") return internetWords({ ...a, on: false }, true)
    const left = gateLeft === undefined ? "" : `\nIn ${gateLeft} the gate for sub-agents still stands, for the file couldn't be written. Delete the hook whose address ends in /gate.`
    if (x.kind === "off") return `isolated sessions are off; only a paired device can turn them on again.${left}`
    if (x.kind === "note") return `${x.note === "not_told" ? "new sessions aren't told of isolated sessions." : "new sessions are told that they may offer isolated sessions; none has to use them."}${left}`
    const n = a.running === undefined ? null : Number(a.running)
    const now = `${timeWords(a.limit!)}${n === null ? "" : `; ${n === 0 ? "none runs" : n === 1 ? "one runs" : `${n} run`} now`}.`
    return x.count === undefined ? `${now} More is a paired device's to give.` : `${a.already ? "it was so already: " : ""}${now}${n ? " What runs goes on." : ""}`
  }
  // Twice: a server may be starting just then.
  for (let tries = 0; ; tries++) {
    const a = await c.owner(cmd, { noServer: NOBODY, code: (n) => n, quiet: true })
    if (typeof a !== "number") {
      // The server takes the gate out itself where it can write the file.
      return c.done(a, words({ already: a.already, limit: a.limit as SealedLimit | undefined, running: a.running }))
    }
    if (a !== NOBODY) return a
    const r = await lowerHere(c.lies.state, claude, x, c.io.now)
    if (r.ok) return c.done(x.kind === "internet" ? { ...r, on: false } : r, words(r, r.gateLeft))
    if (!("busy" in r)) return c.no(r.exitCode, r.says, r.exitCode === EXIT.usage ? "usage" : "other")
    if (tries === 1) return c.no(EXIT.failed, STILL_STARTING, "other")
    // A server starts within a few seconds; whoever typed this looks on.
    await new Promise((d) => setTimeout(d, 1_000))
  }
}
/** No exit code: the server isn't there, and nothing has been said of it. */
const NOBODY = -1

type StatusLine = {
  sessionId: string; state: string; folder: string; startedAt: number; endsAt?: number; finishesAt?: number; waitingFor?: string; how?: string; look?: SealedLook; place?: number; says?: string
  less?: SealedLess; mayReach?: string[]; signIn?: unknown
}

function statusWords(a: Answer, one: boolean): string {
  const out: string[] = []
  const on = a.on as { sealed: boolean; command: boolean; homeNetwork: boolean; internet: boolean } | undefined
  if (on) {
    out.push(typeof a.never === "string" ? a.never : !on.sealed ? "isolated sessions are off. They are turned on in the app, on a paired device." : `isolated sessions are on; starting them with a command is ${on.command ? "on" : "off"}, and your home network is ${on.homeNetwork && on.internet ? "open to those you start so in the app" : "closed to them"}.`)
    if (typeof a.never !== "string" && on.sealed) out.push(on.internet ? "they may reach the internet; each start chooses." : "they have no internet.")
    const container = (a.status as SealedStatus | undefined)?.container
    if (typeof a.never !== "string" && on.sealed && container && container.state !== "ready") out.push(`none can start now: ${container.says}`)
  }
  const list = a.sessions as StatusLine[]
  if (list.length === 0 && !one) out.push("no isolated session was started by a command.")
  for (const s of list) {
    if (s.state === "waiting" || (s.state === "ended" && s.says !== undefined)) {
      const says = s.says?.replace(/\.$/, "")
      out.push(`${s.sessionId}  ${s.folder}  asked for ${clockTime(s.startedAt)}  ${s.state === "waiting" ? `it waits in the line${s.place !== undefined ? `, place ${s.place}` : ""}${says !== undefined ? `; ${says}` : ""}` : `it couldn't start: ${says}`}.`)
      continue
    }
    const now = s.state === "starting" ? "it is still starting" : s.state === "ended" ? `ended: ${HOW[s.how ?? ""] ?? "it ended"}${s.look ? `; ${lookWords(s.look)}` : ""}` : s.waitingFor === "answer" ? `it waits for an answer${s.endsAt === undefined ? ", and its time stands still until then" : ""}` : s.waitingFor === "limit" ? "it waits for the account's limit to lift" : "it works"
    out.push(`${s.sessionId}  ${s.folder}  started ${clockTime(s.startedAt)}${s.state !== "ended" && s.endsAt ? `, ends by ${clockTime(s.endsAt)}` : ""}  ${now}.`)
    const more = [...lessWords(s.less, s.mayReach), ...(s.state !== "ended" && s.finishesAt !== undefined ? [`it ends by itself at ${clockTime(s.finishesAt)}, unless more is asked of it`] : [])]
    if (more.length > 0) out.push(`  ${more.join("; ")}.`)
    if (s.state !== "ended" && signInWords(s.signIn)) out.push(`  ${signInWords(s.signIn, s.less)}`)
  }
  return out.map(ours).join("")
}

/** `nebrio sealed preset …` and `nebrio sealed places …`. */
async function kept(c: Ctx, which: "places" | "preset", rest: string[]): Promise<number> {
  const { said, io } = c
  const thing = which === "preset" ? "preset" : "list"
  const [doing, name, ...places] = rest
  if (doing === undefined) return c.usage(which === "preset" ? "A preset can be listed, shown, set or removed: nebrio sealed preset list|show|set|remove" : "A list of places can be listed, shown, added to or removed: nebrio sealed places list|show|add|remove")
  if (doing !== "list" && (name === undefined || name.trim() === "")) return c.usage(`The name is missing: nebrio sealed ${which} ${doing} <name>${doing === "add" ? " <place>…" : ""}`)
  if (doing === "add" && places.length === 0) return c.usage("Nothing to add was given: nebrio sealed places add <list> <place>…")
  if ((doing === "list" && name !== undefined) || (places.length > 0 && (which === "preset" || doing === "show"))) return c.usage("Those are too many words. A name of several words goes in quotes.")
  const changes = doing !== "list" && doing !== "show"
  const bad = doing !== "set" ? null : said.has("--disk") ? "A preset says nothing of the disk: say --disk at a start, or the size for all with nebrio sealed room." : wrongWords(chosen(c))
  if (bad !== null) return c.usage(bad)
  const from = await c.from()
  // Refused here already, before anybody is asked anything; and once more by the server.
  if (changes && from.agent !== undefined) return c.no(EXIT.notYours, "Presets and lists can only be changed in the owner's own shell, or in the app.", "from_an_agent")
  const folder = said.value("--folder")
  const cmd: Record<string, unknown> = {
    cmd: which === "preset" ? "sealed_preset" : "sealed_places", do: doing, ...(name !== undefined ? { name } : {}), ...(places.length > 0 ? { places } : {}), ...from,
    ...(changes ? (folder !== undefined ? { forFolder: at(c, folder) } : {}) : { folder: at(c, folder ?? ".") }),
    ...(doing === "set" ? { ...chosen(c), readFolders: said.values("--read").map((p) => at(c, p)), ...(said.has("--copy") ? { copy: true } : {}) } : {}),
  }
  const code = (n: number): number => (n === EXIT.usage || n === EXIT.notYours ? n : EXIT.failed)
  const ask = changes ? c.ask : undefined
  let a = await c.owner({ ...cmd, ...(c.yes ? { yes: true } : {}) }, { code, back: (x) => ask !== undefined && x.cause === "needs_yes" })
  if (typeof a === "number") return a
  const all = doing === "remove" && places.length === 0
  if (a.ok === false) {
    if (!(await ask!(`${all ? "Remove" : "Change"} the ${thing} "${name}"${all ? "" : " as you said"}? [y/N] `))) return c.no(EXIT.usage, "Everything is as it was.", "needs_yes")
    a = await c.owner({ ...cmd, yes: true }, { code })
    if (typeof a === "number") return a
  }
  if (changes || c.json) return c.done(a, a.already ? "it was so already." : all ? `the ${thing} "${name}" is gone.` : `the ${thing} "${name}" is kept. Whether agents may use it is said in the app only.`)
  type Shown = { name: string; forFolder?: string; what?: PresetWhat; places?: string[]; agentsMay?: boolean; broken?: string }
  const list = (doing === "show" ? [a[thing]] : a[which === "preset" ? "presets" : "lists"]) as Shown[]
  if (list.length === 0) io.out(ours(`there is no ${thing} to use here.`))
  for (const x of list) {
    io.out(theirs(`${x.name}: ${x.what ? presetWords(x.what) : (x.places ?? []).join(", ")}${x.forFolder !== undefined ? ` (only for ${x.forFolder})` : ""}`))
    if (x.broken !== undefined) io.out(ours(`it can't be used: ${x.broken}`))
    if (x.agentsMay !== undefined) io.out(ours(x.agentsMay ? "agents may use it." : "only you may use it."))
  }
  return EXIT.ok
}

async function start(c: Ctx, words: string[]): Promise<number> {
  const { io, said } = c
  const task = words.length === 1 && words[0] === "-" ? await io.readAll(TASK_CHARS) : words.join(" ")
  if (task === null) return c.usage(`The task is longer than ${TASK_CHARS.toLocaleString("en-US")} characters.`)
  // A server names everything that is wrong at once, the folders too (SAFETY NS-9); without one this much can be said.
  const bad = wrongWords(chosen(c))
  if (bad !== null && !(await isListening(c.lies.commandSocket))) return c.usage(bad)
  const cmd: Record<string, unknown> = {
    cmd: "sealed_start", task, folder: at(c, said.value("--folder") ?? "."), readFolders: said.values("--read").map((p) => at(c, p)),
    ...(said.has("--wait") ? { wait: true } : {}), ...(said.has("--no-wait") ? { noWait: true } : {}), ...(said.has("--copy") ? { onCopy: true } : {}), ...(said.value("--on") !== undefined ? { on: said.value("--on") } : {}), ...chosen(c), ...(await c.from()),
  }
  const { ask } = c
  let a = await c.owner({ ...cmd, ...(c.yes ? { yes: true } : {}) }, { ms: SEALED_START_MS, code: (n) => n, back: (x) => ask !== undefined && x.cause === "needs_yes" })
  if (typeof a === "number") return a
  if (a.ok === false) {
    // What this one start would get that no list gives: a yes typed here is for this one only.
    if (!(await ask!(`${String(a.says ?? "")}\nStart it? [y/N] `))) return c.no(EXIT.usage, "Nothing was started.", "needs_yes")
    a = await c.owner({ ...cmd, yes: true }, { ms: SEALED_START_MS, code: (n) => n })
    if (typeof a === "number") return a
  }
  // With `--wait` it is followed also without a terminal: whoever waits for its place waits for its end.
  const followed = !said.has("--no-follow") && (said.has("--follow") || io.tty || said.has("--wait"))
  const q = a.queued as SealedQueued | undefined
  const started = a.started as SealedStarted
  if (c.json) io.out(q ? line("cli.sealed.queued", q) : line("cli.sealed.started", started))
  else if (q) {
    io.out(ours(`${queuedWhy(q)}; ${q.waitId} waits in the line, place ${q.place}, and starts by itself.`))
    if (q.less) io.out(ours(`what will hold: ${lessWords(q.less).join("; ")}.`))
  } else io.out(ours(`started ${started.sessionId}; it is ended at ${clockTime(started.endsAt)} at the latest; ${[...reachWords(started.less), ...lessWords(started.less, started.mayReach)].join("; ")}.`) + alsoSaid(started).map(ours).join(""))
  const id = q ? q.waitId : started.sessionId
  if (followed) return follow(c, id)
  if (!c.json) io.out(ours(`follow it with: nebrio sealed follow ${id}`))
  return EXIT.ok
}

/** Prints everything it did and does until it ends; the exit code is the one the server gives with the last line. */
async function follow(c: Ctx, id: string): Promise<number> {
  const { io } = c
  const say = (s: string): void => (c.json ? io.err : io.out)(ours(s))
  let stopped = false
  let wake = (): void => {}
  let close = (): void => {}
  const off = io.onEnd(() => {
    stopped = true
    close()
    wake()
  })
  let begun = false
  let lostAt = 0
  try {
    while (!stopped) {
      const conv = await open(c.lies.commandSocket)
      if ("kind" in conv) {
        if (!begun) return c.unreachable(conv)
        if (io.now() - lostAt > BACK_MS) {
          say(`the server went away. The session may go on; follow it again with: nebrio sealed follow ${id}`)
          return EXIT.failed
        }
        await new Promise<void>((r) => {
          wake = r
          setTimeout(r, BETWEEN_LOOKS_MS)
        })
        continue
      }
      close = () => conv.close()
      conv.send({ cmd: "sealed_follow", id })
      for (let l = await conv.next(NO_END); l; l = await conv.next(NO_END)) {
        if (l.ok === false) {
          conv.close()
          return c.no(known(Number(l.exitCode)), l.says, l.cause as RefusedCause)
        }
        if (!l.line) {
          if (begun) say("the server is back; what it did, and what it does from here on:")
          begun = true
          continue
        }
        const x = l.line as SealedLine
        if (typeof l.says === "string") say(`it couldn't start: ${l.says}`)
        io.out(c.json ? line("cli.sealed.line", x) : sealedWords(x, id, io.tty ? io.columns() : undefined))
        if (x.kind === "ended") {
          conv.close()
          return x.exitCode
        }
      }
      conv.close()
      lostAt = io.now()
      if (!begun && !stopped) return c.no(EXIT.failed, "The server broke while doing this; see `nebrio logs`.")
    }
    say(`it goes on without you. Follow it again with: nebrio sealed follow ${id}`)
    // Not 0: that says it ended and nothing was found.
    return EXIT.failed
  } finally {
    off()
  }
}
