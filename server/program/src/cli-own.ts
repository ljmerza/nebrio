/**
 * The commands that look after the installation (PROTOCOL §10.7): `setup`, `doctor`, `uninstall`, `logs`, `shell`, `agents`, `attach`, `licences`; and
 * `nb` (§11.10). Each works when the server doesn't run, and asks only when somebody is there (SAFETY NS-27).
 */
import fs from "node:fs"
import path from "node:path"
import { writeCli } from "../../codec/src/index.ts"
import { listHeld } from "../../terminals/src/index.ts"
import { NOT_THE_MAKERS } from "../../way-in/src/index.ts"
import type { Ctx } from "./cli-io.ts"
import { runPair } from "./cli-server.ts"
import { doctor, doctorWords } from "./doctor.ts"
import type { Host } from "./host.ts"
import { deviceLogs, followLog, serverLog, sinceWhen } from "./logs-shown.ts"
import { NOTICES_FILE, STATE_VARIABLE } from "./names.ts"
import { EXIT, LOG_LINES, OWNER_ANSWER_MS } from "./numbers.ts"
import { lookForOlder, olderWords } from "./older-program.ts"
import { HOOKS_ARE_THE_OTHERS } from "./own-settings.ts"
import { command } from "./owner-client.ts"
import { stateFor, whatToLaunch } from "./whereabouts.ts"
import { rowFrom } from "./port-row.ts"
import { ours, safeLine } from "./safe-line.ts"
import { service, type ServiceAnswer, type ServiceWhat } from "./service.ts"
import { besideWords, chooseRow, olderInputs, setup, shellPlaces, type Step, type Where } from "./setup.ts"
import { shellOff, shellOn, shellState } from "./shell-line.ts"
import { uninstall } from "./uninstall.ts"

/** What these commands know of this computer. A state folder named with `--state` is the service's too. */
export function where(c: Ctx): Where {
  const { io, lies } = c
  const real = io.host
  const usual = stateFor({ platform: io.platform, home: io.home, env: { ...io.env, [STATE_VARIABLE]: undefined } })
  const host: Host = path.resolve(lies.state) === path.resolve(usual) ? real : Object.assign(Object.create(real) as Host, {
    service(program: string[]) {
      const i = real.service(program)
      return { ...i, ...(lies.beside ? { beside: true } : {}), env: { ...i.env, [STATE_VARIABLE]: path.resolve(lies.state) } }
    },
    startAlone: (program: string[]) => real.startAlone(program, { [STATE_VARIABLE]: path.resolve(lies.state) }),
  })
  return { home: io.home, env: io.env, platform: io.platform, lies, host }
}
export function serviceFor(c: Ctx, what: ServiceWhat): Promise<ServiceAnswer> {
  const { host } = where(c)
  return service(what, host.service([whatToLaunch(host.programFolder, host.version)]))
}

const names = async (c: Ctx): Promise<Map<string, { sessionId: string; name?: string }>> => {
  const r = await command(c.lies.commandSocket, { cmd: "held_names" }, OWNER_ANSWER_MS)
  const list = r.kind === "answer" && Array.isArray(r.answer.names) ? (r.answer.names as { id: string; sessionId: string; name?: string }[]) : []
  return new Map(list.map((n) => [n.id, n]))
}
const agentName = (a: string): string => (a === "codex" ? "Codex" : "Claude Code")
const NO_TERMINAL = "Putting a session on this screen needs a terminal."

/** `nb` alone, and `nb <id or name>`: the sessions held for the owner's own shell, and one of them on this screen. */
export async function runShort(c: Ctx): Promise<number> {
  const which = c.said.words[0]
  const held = (await listHeld(c.lies.terminals)).filter((h) => !h.ended && h.origin === "owner_shell")
  const called = await names(c)
  if (which === undefined) {
    if (c.json) c.value({ ok: true, agents: held.map((h) => ({ id: h.id, ...(called.get(h.id)?.name ? { name: called.get(h.id)!.name } : {}), agent: h.agent, folder: h.folder, startedAt: h.startedAt, watching: h.watching })) })
    else {
      for (const h of held) c.io.out(`${h.id}  ${safeLine(called.get(h.id)?.name ?? "(no name)")}  ${agentName(h.agent)}  ${safeLine(h.folder)}${(h.shells ?? 0) > 0 ? "  on a screen here now" : ""}\n`)
      c.done(null, held.length === 0 ? "no session is held for your shell now. `nebrio shell on` holds those you start there." : "put one on this screen with: nb <id or name>")
    }
    return EXIT.ok
  }
  const fold = (t: string): string => t.trim().toLowerCase()
  const byId = held.filter((h) => h.id === which || called.get(h.id)?.sessionId === which)
  const fits = byId.length > 0 ? byId : held.filter((h) => fold(called.get(h.id)?.name ?? "") === fold(which))
  if (fits.length === 0) return c.no(EXIT.failed, `'${which}' is neither a command nor a session held for your shell. \`nb\` lists them, \`nebrio help\` the commands.`, "not_found")
  if (fits.length > 1) return c.no(EXIT.failed, `${fits.length} sessions are called '${which}'. Their ids tell them apart, so use one of these: ${fits.map((h) => h.id).join(", ")}.`, "not_found")
  if (!c.io.tty || !c.io.attach || c.json) return c.no(EXIT.failed, NO_TERMINAL, "usage")
  return c.io.attach(c.lies.terminals, fits[0]!.id)
}

/** Every line a step says; what failed goes where failures go. */
const steps = (c: Ctx) => (s: Step): void => {
  if (!c.json) (s.did === "failed" ? c.io.err : c.io.out)(ours(safeLine(s.says)))
}
const tell = (c: Ctx) => (l: string): void => {
  if (!c.json) c.io.out(ours(l))
}

export async function runSetup(c: Ctx): Promise<number> {
  const { io, said } = c
  if (said.words.length > 1) return c.usage("`nebrio setup` takes no words; see `nebrio help setup`.")
  const at = where(c)
  if (at.lies.beside && said.has("--leave-older-sessions")) return c.usage("Beside the older Nebrio nothing of it is left behind: `--beside` goes without `--leave-older-sessions`.")
  const first = said.value("--port")
  const port = first === undefined ? undefined : Number(first)
  if (port !== undefined && (!/^\d{1,5}$/.test(first!) || rowFrom(port) === null)) return c.usage("Three ports in a row are taken, and the first lies between 1024 and 65533: nebrio setup --port <first>")
  if (said.has("--look")) {
    const l = await lookForOlder(olderInputs(at))
    const chosen = await chooseRow({ ...at, ...(port !== undefined ? { port } : {}) })
    const row = "row" in chosen ? chosen.row : null
    if (at.lies.beside && !c.json) {
      for (const x of [NOT_THE_MAKERS, ...besideWords(at, l, row)]) c.io.out(ours(x))
      return EXIT.ok
    }
    if (c.json) {
      io.out(`${writeCli("cli.setup.older", l.report).trimEnd()}\n`)
      // The object has no room for what stays.
      for (const x of l.left) io.err(ours(safeLine(x)))
    } else for (const x of [NOT_THE_MAKERS, ...olderWords(l, at, row)]) io.out(ours(x))
    return EXIT.ok
  }
  const inAgent = (await c.from()).agent !== undefined
  const somebody = io.tty && io.ask !== undefined && !c.json && !said.has("--no-input") && !inAgent
  const { ask } = c
  const r = await setup({
    ...at, step: steps(c), tell: tell(c), yes: c.yes, leaveOlderSessions: said.has("--leave-older-sessions"), ...(port !== undefined ? { port } : {}),
    ...(ask && !inAgent ? { ask } : {}), ...(somebody ? { pair: () => runPair(c) } : {}),
  })
  if (r.refused) return c.no(r.exitCode, r.refused.says, r.refused.cause)
  if (c.json) c.value(r)
  else if (r.ok) io.out(ours("Nebrio is set up."))
  return r.exitCode
}

export async function runUninstall(c: Ctx): Promise<number> {
  if (c.said.words.length > 1) return c.usage("`nebrio uninstall` takes no words; see `nebrio help uninstall`.")
  const r = await uninstall({ ...where(c), step: steps(c), tell: tell(c), forgetEverything: c.said.has("--forget-everything"), from: { ...(await c.from()) } })
  if (c.json) c.value(r)
  return r.exitCode
}

export async function runDoctor(c: Ctx): Promise<number> {
  if (c.said.words.length > 1) return c.usage("`nebrio doctor` takes no words; see `nebrio help doctor`.", EXIT.incomplete)
  const r = await doctor(where(c))
  c.io.out(c.json ? `${writeCli("cli.doctor", r).trimEnd()}\n` : doctorWords(r))
  return r.exitCode
}

export async function runLogs(c: Ctx): Promise<number> {
  const { io, said, lies } = c
  const wrong = (says: string): number => c.usage(says, EXIT.failed)
  if (said.words.length > 1) return wrong("`nebrio logs` takes no words; see `nebrio help logs`.")
  const [sinceSaid, device, linesSaid] = [said.value("--since"), said.value("--device"), said.value("--lines")]
  const since = sinceSaid === undefined ? undefined : sinceWhen(sinceSaid, io.now())
  if (since === null) return wrong("--since takes a time: 30m, 2h, 3d, 2026-12-24 or 2026-12-24T09:30.")
  if (linesSaid !== undefined && !/^[1-9]\d{0,6}$/.test(linesSaid)) return wrong("--lines takes a whole number.")
  const follow = said.has("--follow")
  if (device !== undefined) {
    if (follow || linesSaid !== undefined) return wrong("What a device sent comes whole: --device goes with --since only.")
    const r = deviceLogs(lies.state, device, since)
    if (!r.ok) return c.no(EXIT.failed, r.says, "not_found")
    if (c.json) c.value(r)
    else {
      for (const l of r.logs) io.out(`${ours(`${r.name} sent this ${new Date(l.receivedAt).toISOString()}:`)}${l.lines.join("\n")}\n`)
      if (r.logs.length === 0) c.done(null, `${r.name} has sent no log${since === undefined ? " yet" : " since then"}.`)
    }
    return EXIT.ok
  }
  const say = (l: string): void => (c.json && follow ? c.value({ line: l }) : io.out(`${l}\n`))
  // Read along first, so that no line falls between.
  const waiting: string[] = []
  let begun = false
  const following = follow ? followLog(lies.state, (l) => (begun ? say(l) : void waiting.push(l))) : null
  const lines = serverLog(lies.state, { ...(since !== undefined ? { since } : {}), ...(linesSaid !== undefined ? { lines: Number(linesSaid) } : since === undefined ? { lines: LOG_LINES } : {}) })
  if (c.json && !follow) c.value({ ok: true, lines: lines ?? [] })
  else {
    // For people, and beside the lines: a script that reads the log gets the log.
    if (lines === null) io.err(ours(`no server has written a log on this computer so far${follow ? ". Its lines come up here once one does; Ctrl+C stops waiting" : ""}.`))
    else if (lines.length === 0 && !c.json) io.err(ours(`the log has nothing${since !== undefined ? " since then" : ""} yet.`))
    for (const l of [...(lines ?? []), ...waiting]) say(l)
  }
  if (following) {
    begun = true
    await new Promise<void>((done) => {
      const off = io.onEnd(() => {
        off()
        done()
      })
    })
    following.stop()
  }
  return EXIT.ok
}

const SHELL_IS = { edited: "the block was changed by hand", off: "the shell line isn't in", on: "the shell line is in", unreadable: "it can't be read" } as const
const SHELL_DID: Record<string, string> = {
  already: "the shell line is in already",
  failed: "it couldn't be changed",
  left: "the block was changed by hand, so it stays as it is; take it out yourself, its first and last line included",
  none: "the shell line isn't in",
  put: "the shell line is in; it counts for shells opened from now on",
  taken: "the shell line is out",
}

export async function runShell(c: Ctx): Promise<number> {
  const [, sub = "status", ...more] = c.said.words
  if (more.length > 0 || !["off", "on", "status"].includes(sub)) return c.usage("`nebrio shell` is followed by on, off or status.", EXIT.failed)
  const at = shellPlaces(where(c))
  if (sub === "status") {
    const files = shellState(at)
    return c.done({ ok: true, on: files.some((x) => x.state === "on"), files }, files.map((x) => `${x.file}: ${SHELL_IS[x.state]}.`).join("\n"))
  }
  if (sub === "on" && at.lies.beside) return c.no(EXIT.failed, HOOKS_ARE_THE_OTHERS)
  if (sub === "on" && !at.agents.claude && !at.agents.codex) return c.no(EXIT.failed, "This is for sessions of Claude Code and Codex, and neither is on this computer. If one is, `nebrio doctor` shows in which places it was looked for.", "not_found")
  const r = sub === "on" ? shellOn(at) : shellOff(at)
  const bad = r.files.filter((x) => x.did === "failed" || x.did === "left")
  const words = (l: readonly { file: string; did: string }[]): string => l.map((x) => `${x.file}: ${SHELL_DID[x.did]}.`).join("\n")
  if (bad.length === 0) return c.done({ ok: true, ...r }, r.files.length === 0 ? "there was no shell line." : words(r.files))
  if (!c.json && bad.length < r.files.length) c.done(null, words(r.files.filter((x) => !bad.includes(x))))
  return c.no(EXIT.failed, words(bad).replaceAll("\n", " "))
}

export async function runAgents(c: Ctx): Promise<number> {
  if (c.said.words.length > 1) return c.usage("`nebrio agents` takes no words; see `nebrio help agents`.", EXIT.failed)
  // A look-up that the server makes for itself, in a folder of its own, is nobody's session.
  const own = `${whole(path.join(c.lies.state, "own"))}/`
  const held = (await listHeld(c.lies.terminals)).filter((h) => !h.ended && !`${whole(h.folder)}/`.startsWith(own))
  if (c.json) c.value({ ok: true, agents: held.map((h) => ({ id: h.id, agent: h.agent, folder: h.folder, startedAt: h.startedAt, watching: h.watching, from: h.origin === "owner_shell" ? "shell" : "device" })) })
  else {
    for (const h of held) c.io.out(`${h.id}  ${agentName(h.agent)}  ${safeLine(h.folder)}  since ${new Date(h.startedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}  ${h.origin === "owner_shell" ? "from your shell" : "started by a device"}${(h.shells ?? 0) > 0 ? "  on a screen here now" : ""}\n`)
    c.done(null, held.length === 0 ? "no agent session is held here now." : "put one on this screen with: nebrio attach <id>")
  }
  return EXIT.ok
}

export async function runAttach(c: Ctx): Promise<number> {
  const [, id, ...more] = c.said.words
  if (id === undefined || more.length > 0) return c.usage("Attaching takes the id of one session, and `nebrio agents` lists those: nebrio attach <id>", EXIT.failed)
  if (!c.io.tty || !c.io.attach || c.json) return c.usage(NO_TERMINAL, EXIT.failed)
  if (!(await listHeld(c.lies.terminals)).some((h) => h.id === id)) return c.no(EXIT.failed, `No session '${id}' is held here. \`nebrio agents\` lists them.`, "not_found")
  return c.io.attach(c.lies.terminals, id)
}

/** The notices of what others made, as the release brings them. */
export async function runLicences(c: Ctx): Promise<number> {
  if (c.said.words.length > 1) return c.usage("`nebrio licences` takes no words.", EXIT.failed)
  const file = path.join(c.io.host.programFolder, NOTICES_FILE)
  let text: string
  try {
    text = fs.readFileSync(file, "utf8")
  } catch {
    return c.no(EXIT.failed, `This copy came without its notices: there is no ${file}. Every release has them, as a file of its own too.`, "not_found")
  }
  if (c.json) c.value({ ok: true, file, text })
  else c.io.out(text.endsWith("\n") ? text : `${text}\n`)
  return EXIT.ok
}

function whole(p: string): string {
  try {
    return fs.realpathSync(p)
  } catch {
    return p
  }
}
