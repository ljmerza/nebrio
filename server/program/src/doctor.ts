/**
 * `nebrio doctor` (PROTOCOL §10.7 `cli.doctor`): looks at everything that can be wrong, says what is so, why it matters and the one command that
 * mends it, and changes nothing. It works with or without the server: what a running one knows is asked over the owner's sockets, the rest is read
 * from files. What couldn't be looked at is "not checked", never "fine". Everything it prints goes through the log's masking (SAFETY NS-27).
 *
 * What the owner never chose (hooks, the shell line, isolated sessions) isn't wrong when it is absent, and is said.
 */
import { X509Certificate } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fromHome } from "../../codec/src/index.ts"
import type { DoctorCheck, DoctorReport } from "../../../contract/ts/cli.ts"
import { compareVersions } from "../../upkeep/src/versions.ts"
import { OUTSIDE_TOKEN, setOutside } from "./agent-programs.ts"
import { foundWords, type Found } from "./agents-found.ts"
import { keptRow } from "./port-row.ts"
import { readInstalled } from "./installed.ts"
import { hostName } from "./names.ts"
import { ASK_PROGRAM_MS, CLOCK_OFF_MS, EXIT, GATE_FROM_VERSION, LOW_DISK_BYTES, OWNER_ANSWER_MS, SUCCESSOR_DAYS, COMMAND_CHARS } from "./numbers.ts"
import { lookForOlder, toTakeOut } from "./older-program.ts"
import { HOOKS_ARE_THE_OTHERS, ownInSettings } from "./own-settings.ts"
import { command, type Answer } from "./owner-client.ts"
import { whatToLaunch } from "./whereabouts.ts"
import { safeLine } from "./safe-line.ts"
import { managerOf, service, servicePath } from "./service.ts"
import { claudeFolder, heldBy, olderInputs, type Where } from "./setup.ts"
import { shellState, sourcedFile } from "./shell-line.ts"

type Id = DoctorCheck["id"]
type Check = Omit<DoctorCheck, "id">
const SECOND = 1_000
const DAY = 24 * 60 * 60 * SECOND
const GB = 1_000_000_000

/** Something wrong is 2; else a warning 1, whatever couldn't be checked beside it; else what couldn't be checked 3; else 0. */
export function doctorExit(checks: Pick<DoctorCheck, "state">[]): number {
  const has = (s: string): boolean => checks.some((c) => c.state === s)
  return has("wrong") ? EXIT.found : has("warning") ? EXIT.failed : has("not_checked") ? EXIT.incomplete : EXIT.ok
}

const fine = (says: string): Check => ({ state: "fine", says })
const notChecked = (says: string): Check => ({ state: "not_checked", says })
const warning = (says: string, why: string, fix?: string): Check => ({ state: "warning", says, why, ...(fix ? { fix } : {}) })
const wrong = (says: string, why: string, fix?: string): Check => ({ state: "wrong", says, why, ...(fix ? { fix } : {}) })

export async function doctor(o: Where): Promise<DoctorReport> {
  const { lies, host } = o
  const state = lies.state
  const home = fromHome(o.home)
  const read = (rel: string): string | null => {
    try {
      return fs.readFileSync(path.join(state, rel), "utf8")
    } catch {
      return null
    }
  }
  const own = await command(lies.commandSocket, { cmd: "status" }, OWNER_ANSWER_MS)
  const way = await command(lies.wayInSocket, { cmd: "status" }, OWNER_ANSWER_MS)
  const running = own.kind === "answer" && own.answer.ok === true
  const st = (own.kind === "answer" ? own.answer.status : undefined) as Record<string, any> | undefined
  const w: Answer | undefined = way.kind === "answer" ? way.answer : undefined
  const installed = readInstalled(state)
  const items = installed.state === "ok" ? installed.items : []
  const claudeSettings = path.join(claudeFolder(o), "settings.json")
  const asked = running ? await command(lies.commandSocket, { cmd: "for_doctor" }, OWNER_ANSWER_MS) : null
  const known = (asked?.kind === "answer" && asked.answer.ok === true ? asked.answer : null) as { always: boolean; claudeVersion: string | null; isolated: boolean; outside: { elsewhere: string[]; usual: string[] }; speech: string; unlisted: string | null; ownMemory?: { sessions: number; bytes: number | null } | null } | null
  const unit = host.service([whatToLaunch(host.programFolder, host.version)])
  const manager = await managerOf(unit)
  const called = hostName(lies.beside)
  const name = typeof st?.name === "string" ? st.name : os.hostname()

  const looks: Record<Exclude<DoctorCheck["id"], `${string} `>, () => Promise<Check> | Check> = {
    service: async () => {
      const start = manager === "systemd" ? `systemctl --user start ${called}` : manager === "launchd" ? "nebrio service start" : manager === "container" ? "nebrio run" : "nebrio setup"
      if (own.kind === "broken") return wrong(`${called} is there and doesn't answer.`, "No device can reach this computer.", manager === "systemd" || manager === "launchd" ? "nebrio service restart" : undefined)
      if (manager === "container" || manager === "none") return running ? fine(`${called} is running. There is no service here.`) : wrong(`${called} isn't running.`, "No device can reach this computer.", start)
      const installed = fs.existsSync(servicePath(unit))
      if (!running) return wrong(installed ? `${called} isn't running.` : `${called} isn't running, and isn't installed as a service.`, "No device can reach this computer.", installed ? start : "nebrio setup")
      const c = installed ? await service("status", unit) : null
      if (!c?.ok || !c.running) return warning(`${called} is running, but not as a service.`, "It won't start again after a crash or a restart of the computer.", installed ? "nebrio service restart" : "nebrio setup")
      return fine(`${called} is running, since ${new Date(st!.startedAt as number).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}.`)
    },
    ports: async () => {
      const row = keptRow(state, lies.beside ? null : claudeFolder(o))
      if (row === null) return wrong("Which ports the server has isn't written down.", "It listens on none: no phone reaches it, and no hooks are heard.", "nebrio setup")
      const names: [number, string][] = [[row.apps, "the apps"], [row.webLinks, "web links"], [row.hooks, "the hooks"]]
      const listed = (n: (string | number)[]): string => (n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`)
      if (running) {
        const bad = (["way_in", "web", "hooks"] as const).flatMap((p, i) => (st?.parts?.[p]?.state === "failed" ? [names[i]!] : []))
        if (bad.length > 0) {
          const held = await Promise.all(bad.map(async ([p, n]) => {
            const by = await heldBy(host, p)
            return `${p} for ${n} ${by === "" ? "can't be opened" : `is in use${by}`}`
          }))
          return wrong(`No port could be opened for ${listed(bad.map(([, n]) => n))}: ${held.join("; ")}.`, "What needs it doesn't work until the port is free: the server tries it again by itself. `nebrio setup --port <first>` takes three others.")
        }
        const open = [st?.wayIn?.kind === "on" ? st.wayIn.port : null, st?.webPort, st?.hooksPort].filter((n): n is number => typeof n === "number")
        return fine(open.length === 0 ? "No port is needed now." : `${listed(open)} ${open.length === 1 ? "is" : "are"} open.`)
      }
      const taken: string[] = []
      for (const [p, n] of names) if (!(await host.portFree(p))) taken.push(`${p} (${n})${await heldBy(host, p)}`)
      return taken.length > 0
        ? wrong(`The server is stopped, and somebody else uses ${listed(taken)}.`, "What needs them won't work when the server starts, until they are free. `nebrio setup --port <first>` takes three others.")
        : fine(`The server is stopped; its ports are free: ${listed(names.map(([p]) => p))}.`)
    },
    addresses: () => {
      const wi = w?.wayIn as { kind?: string; because?: string } | undefined
      if (wi?.kind === "off") return warning("The way in for phones is off.", "No phone can connect.", "nebrio way-in on")
      const at = w ? (w.addresses as string[]) : host.addresses()
      if (at.length === 0) return warning("This computer has no address a phone could use.", "Phones can only connect over a network they share with it.")
      return fine(`Its door for phones is open at ${at.slice(0, 6).join(", ")}${w?.statedAddress ? ` and ${String(w.statedAddress)}` : ""}.`)
    },
    certificate: () => {
      const pem = read("identity/server.crt")
      if (pem === null) return fs.existsSync(path.join(state, "identity", "server.key")) ? wrong("The server's certificate is missing.", "Paired phones know the server by it.", "nebrio service restart") : running ? notChecked("The server's certificate can't be read.") : warning("The server has no certificate yet; it makes one when it first starts.", "Phones know the server by it.", "nebrio setup")
      let ends: number
      try {
        ends = Date.parse(new X509Certificate(pem).validTo)
      } catch {
        return wrong("The server's certificate can't be read.", "Paired phones know the server by it.", "nebrio service restart")
      }
      const days = Math.floor((ends - host.now()) / DAY)
      if (days < 0) return wrong(`The certificate ended ${-days} days ago.`, "Paired phones don't trust the server any more.", "nebrio reset-pairing")
      const next = fs.existsSync(path.join(state, "identity", "next.crt"))
      return days < SUCCESSOR_DAYS && !next ? warning(`The certificate ends in ${days} days and its successor isn't made yet.`, "Phones trust the successor only if they hear of it before the end; the server makes it when it starts.", "nebrio service restart") : fine(`The certificate is good for ${days} more days${next ? "; its successor is made" : ""}.`)
    },
    key_permissions: () => {
      const secret = ["agent-folders/index.json", "awaited.json", "devices.json", "devices.json.prev", "identity/next.key", "identity/server.key", "identity/settings.key", "installed.json", "isolated-answers.json", "isolated-choices.json", "older-program.json", "providers.json", "schedules.json", "sealed-line.json", "settings.json", "turned-calls.json"]
      const open: string[] = []
      let seen = 0
      for (const rel of secret) {
        try {
          const s = fs.lstatSync(path.join(state, rel))
          seen++
          if ((s.mode & 0o077) !== 0) open.push(rel)
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") return notChecked(`${rel} can't be looked at.`)
        }
      }
      if (open.length > 0) return wrong(`${open.join(", ")} can be read by others.`, `Whoever reads ${open.length === 1 ? "it" : "them"} can pass for ${name}.`, `chmod 600 ${open.map((r) => home.typed(path.join(state, r))).join(" ")}`)
      return seen === 0 ? fine("No keys are made yet.") : fine("Only you can read the server's keys.")
    },
    state_folder: () => {
      let s: fs.Stats
      try {
        s = fs.lstatSync(state)
      } catch {
        return warning(`${home.read(state)} isn't there yet.`, "The server keeps its pairings and settings there.", "nebrio setup")
      }
      if (!s.isDirectory()) return wrong(`${home.read(state)} isn't a folder.`, "The server keeps its pairings and settings there, and doesn't follow links to them.")
      if (process.getuid && s.uid !== process.getuid()) return wrong(`${home.read(state)} belongs to another user.`, "The server can't trust what is in it, and doesn't start.")
      if ((s.mode & 0o077) !== 0) return wrong(`${home.read(state)} can be opened by other users.`, "Pairings and keys are in it.", `chmod 700 ${home.typed(state)}`)
      try {
        fs.accessSync(state, fs.constants.W_OK | fs.constants.R_OK | fs.constants.X_OK)
      } catch {
        return wrong(`${home.read(state)} can't be written.`, "Pairings and settings can't be kept.")
      }
      const aside = fs.readdirSync(state).filter((n) => n.includes(".damaged-"))
      return aside.length > 0 ? warning(`${aside.length} damaged ${aside.length === 1 ? "file was" : "files were"} set aside in ${home.read(state)}.`, "What was in them is lost to the server; the names say what it was.") : fine(`${home.read(state)} is yours alone.`)
    },
    agents: async () => {
      const a = host.agents()
      const words = [describe("claude", a.claude), describe("codex", a.codex)].join("; ")
      if (!a.claude.found && !a.codex.found) return wrong(`Install Claude Code or Codex, or say in NEBRIO_CLAUDE or NEBRIO_CODEX where one lies: the server looked and found none (${words}).`, "It starts and follows agents, and is none itself.")
      if (running && a.claude.found && !st?.agents?.claude) return warning(`${words}. The running server didn't find Claude Code when it started.`, "It can't start sessions of it.", "nebrio service restart")
      return fine(`${words}.`)
    },
    hooks: async () => {
      if (lies.beside) return fine(HOOKS_ARE_THE_OTHERS)
      const h = await ownInSettings(claudeSettings)
      const put = items.some((i) => i.kind === "hook")
      const file = home.read(claudeSettings)
      if (h === null) return notChecked(`${file} can't be read as settings.`)
      // The gate stops every helper whose start nobody answers for: it may stand there only while "always" is on and the server lives.
      if (h.gate && !running) return wrong(`The gate for sub-agents is in ${file}, and the server isn't running.`, "Sessions of Claude Code can't start sub-agents until it runs again.", "nebrio setup")
      if (h.gate && known && !known.always) return wrong(`The gate for sub-agents is in ${file}, though isolated sessions aren't set to "always".`, "Sessions of Claude Code may not be able to start sub-agents.", "nebrio sealed note may-offer")
      if (known?.always && known.claudeVersion !== null && compareVersions(known.claudeVersion, GATE_FROM_VERSION) < 0) {
        return wrong(`Isolated sessions are set to "always", which needs Claude Code ${GATE_FROM_VERSION}; this is ${known.claudeVersion}.`, "Its sub-agents may start on this computer instead of in an isolated session.", "claude update")
      }
      if (known?.always && !h.gate) return wrong(`Isolated sessions are set to "always", and the gate for sub-agents isn't in ${file}.`, "Sub-agents of sessions you start in your own shell start on this computer.", "nebrio hooks on")
      if (h.hooks === 0) return put ? warning(`Nebrio's hooks were put into ${file} and aren't there any more.`, "Sessions you start at the computer don't ask through your devices.", "nebrio hooks on") : fine("Nebrio's hooks aren't in Claude Code's settings: sessions you start at the computer don't ask through your devices. `nebrio hooks on` puts them in.")
      if (running && st?.hooksPort === null) return wrong(`Nebrio's hooks are in ${file}, but the server doesn't listen for them.`, "Sessions don't ask through your devices.", "nebrio service restart")
      if (running && !fs.readFileSync(claudeSettings, "utf8").includes(`http://127.0.0.1:${st?.hooksPort}/`)) return wrong(`Nebrio's hooks in ${file} name another port than the server's.`, "Sessions you start at the computer don't reach it.", "nebrio hooks on")
      return fine("Nebrio's hooks are in Claude Code's settings.")
    },
    shell_line: () => {
      if (lies.beside) return fine("The shell's start files are the other Nebrio's to change; this server stands beside it.")
      const files = shellState(o)
      const named = (s: string): string => files.filter((f) => f.state === s).map((f) => home.read(f.file)).join(" and ")
      if (files.some((f) => f.state === "unreadable")) return notChecked(`${named("unreadable")} can't be read.`)
      if (files.some((f) => f.state === "edited")) return warning(`The block of Nebrio's in ${named("edited")} was changed by hand.`, "It is left as it is; `nebrio shell off` won't take it out. Remove it yourself, marks included, to have it put in anew.")
      const on = files.filter((f) => f.state === "on")
      if (on.length === 0) return items.some((i) => i.kind === "shell_line") ? warning("The shell line was put in and isn't there any more.", "Sessions you start in your own shell can only be watched from your devices.", "nebrio shell on") : fine("The shell line isn't on: sessions you start in your own shell can only be watched from your devices. `nebrio shell on` puts it in.")
      if (!fs.existsSync(sourcedFile(state))) return wrong(`${named("on")} names a file that isn't there.`, "claude and codex start as without Nebrio.", "nebrio shell on")
      if (running && !fs.existsSync(lies.berthSocket)) return warning("The shell line is on, but the running server doesn't answer it.", "claude and codex start as without Nebrio.", "nebrio service restart")
      const missing = files.filter((f) => f.state === "off" && items.some((i) => i.kind === "shell_line" && i.path === f.file))
      if (missing.length > 0) return warning(`The shell line isn't in ${missing.map((f) => home.read(f.file)).join(" and ")} any more.`, "Sessions started there can only be watched from your devices.", "nebrio shell on")
      return fine(`${named("on")} ${on.length === 1 ? "starts" : "start"} claude and codex in Nebrio's berth.`)
    },
    docker: async () => {
      if (o.platform !== "linux") return fine("Isolated sessions need Linux; nothing else uses Docker.")
      if (manager === "container") return fine("Isolated sessions aren't there for a server in a container; nothing else uses Docker.")
      const d = await host.docker().catch(() => ({ state: "no_answer" as const }))
      const on = known?.isolated === true
      const unlisted = known?.unlisted
      if (d.state === "ok" && unlisted) return warning(`Docker ${d.version} answers. ${unlisted}`, "The way out of isolated sessions lets only what it knows through, so something in them may not work as outside.")
      const its = known?.ownMemory
      const took = !its || its.sessions === 0 ? "" : its.bytes === null ? " What Nebrio's own parts take beside those that run can't be seen from here." : ` Nebrio's own parts take ${Math.ceil(its.bytes / 1024 ** 2)} MB beside ${its.sessions === 1 ? "the one that runs" : `the ${its.sessions} that run`}.`
      if (d.state === "ok") return fine(`Docker ${d.version} answers${on ? "; isolated sessions are on" : ""}.${took}`)
      if (d.state === "no_answer") return notChecked(`Docker didn't answer within ${ASK_PROGRAM_MS / SECOND} seconds.`)
      const says = d.state === "missing" ? "Docker isn't installed" : "Docker doesn't let you use it, or isn't started"
      if (on) return wrong(`${says}, and isolated sessions are on.`, "None can start.", d.state === "refused" ? "systemctl start docker" : undefined)
      return fine(`${says}. Only isolated sessions need it, and they aren't on.`)
    },
    disk: () => {
      const free = host.freeBytes(state)
      if (free === null) return notChecked("The free room on the disk can't be read.")
      const says = `${free < GB ? `${Math.floor(free / (GB / 1000))} MB` : `${(free / GB).toFixed(free < 10 * GB ? 1 : 0)} GB`} are free where the server keeps its files.`
      return free < LOW_DISK_BYTES ? warning(says, "An update of the server and its logs may not fit any more.") : fine(says)
    },
    clock: async () => {
      const c = await host.clock().catch(() => null)
      if (c === null) return notChecked("The clock couldn't be compared with another.")
      const fix = o.platform === "darwin" ? "sudo sntp -sS time.apple.com" : "timedatectl set-ntp true"
      const why = "Certificates may look not yet valid."
      if ("kept" in c) return c.kept ? fine("The system keeps the clock right.") : warning("The system doesn't keep the clock right.", why, fix)
      const s = Math.round(Math.abs(c.offMs) / SECOND)
      return Math.abs(c.offMs) < CLOCK_OFF_MS ? fine("The clock is right.") : warning(`The clock is ${s < 120 ? `${s} seconds` : `${Math.round(s / 60)} minutes`} ${c.offMs > 0 ? "ahead" : "behind"}.`, why, fix)
    },
    newest_version: async () => {
      const n = await host.newest().catch(() => ({ kind: "not_reached" as const }))
      if (n.kind === "version") return compareVersions(n.version, host.version) > 0 ? warning(`${n.version} is out; this is ${host.version}.`, "Newer versions mend faults and know newer agents.", "nebrio self-update on") : fine(`${host.version} is the newest.`)
      return notChecked(n.kind === "not_published" ? `This is ${host.version}. Where newer versions are published isn't set yet.` : n.kind === "none" ? `This is ${host.version}. No release is published.` : `The newest version couldn't be asked for; this is ${host.version}.`)
    },
    older_program: async () => {
      if (lies.beside) return fine("This server was set up beside another Nebrio, which stays as it is.")
      const l = await lookForOlder(olderInputs(o), true)
      const why = "Both would answer for the same session."
      const says = l.pieces.map((p) => {
        const at = home.read(p.path)
        switch (p.kind) {
          case "service":
            return `The older Nebrio's service is still in ${at}.`
          case "hooks":
            return p.at.length === 1 ? `A hook of the older Nebrio is still in ${at}.` : `${p.at.length} hooks of the older Nebrio are still in ${at}.`
          case "status_line":
            return `The older Nebrio's status line is still in ${at}.`
          case "block":
            return `The older Nebrio's block is still in ${at}.`
          default:
            return `${at} is still the older Nebrio's command.`
        }
      })
      if (toTakeOut(l)) return warning(says.join(" "), why, "nebrio setup")
      const changed = l.left.filter((x) => /take it out yourself/i.test(x))
      return changed.length > 0 ? warning(changed.join(" "), why) : fine("Nothing of an older Nebrio is in the way.")
    },
    accounts: async () => {
      const server = known?.outside ?? { elsewhere: [], usual: [] }
      const mine = setOutside(o.env, o.home)
      const here = mine.elsewhere.filter((v) => !server.elsewhere.includes(v))
      const plain = [...new Set([...server.usual, ...mine.usual])]
      const are = (l: string[]): string => `${l.join(" and ")} ${l.length === 1 ? "is" : "are"} set`
      const why = "Sessions would run with it, whichever account you chose."
      if (server.elsewhere.length > 0) return warning(`${are(server.elsewhere)} in the server's environment. ${server.elsewhere.includes(OUTSIDE_TOKEN) ? `Nebrio passes ${server.elsewhere.length === 1 ? "it" : OUTSIDE_TOKEN} to no agent.` : "While it is, no account can be added or chosen."}`, why, "nebrio setup")
      if (here.length > 0) return warning(`${are(here)} in this shell's environment.`, `${why} Take it out of your shell's start files.`)
      // The folders by their names and rights only; nothing in them is looked at.
      const root = path.join(state, "agent-folders")
      const open: string[] = []
      let added = 0
      const look = (p: string): boolean => {
        const s = lstatOr(p)
        if (!s) return false
        if (!s.isSymbolicLink() && s.isDirectory() && (s.mode & 0o077) !== 0) open.push(p)
        return s.isDirectory()
      }
      if (look(root)) {
        for (const agent of fs.readdirSync(root)) {
          const dir = path.join(root, agent)
          if (!look(dir)) continue
          for (const id of fs.readdirSync(dir)) if (look(path.join(dir, id))) added++
        }
      }
      if (open.length > 0) {
        const fix = `chmod 700 ${open.map((p) => home.typed(p)).join(" ")}`
        return wrong(`${open.length} of the accounts' folders can be opened by other users of this computer.`, "An agent keeps its sign-in there.", fix.length < COMMAND_CHARS ? fix : `chmod 700 ${home.typed(root)}`)
      }
      const usual = plain.length === 0 ? "" : ` ${are(plain)} to the default folder: while ${plain.length === 1 ? "it is" : "they are"}, no account can be added or chosen.`
      return fine(added === 0 ? `Each agent has its default folder and no other.${usual}` : `${added} added ${added === 1 ? "account has a folder of its own" : "accounts have folders of their own"}, which only you can open.${usual}`)
    },
    speech: () => {
      if (!running) return notChecked("The server isn't running, so listening wasn't tried.")
      switch (known?.speech) {
        case "ready":
          return fine("This computer can listen: what you say to an app is written down here.")
        case "can_fetch":
          return fine("This computer can listen once its model is fetched; the app offers that.")
        case "fetching":
          return fine("What listening needs is being fetched.")
        case "cannot":
          return fine("This computer can't listen; the phone's own listening is used.")
        case "failed":
          return warning("What listening needs couldn't be fetched.", "The phone's own listening is used until then; the app can try again.")
        default:
          return notChecked("The server didn't say whether it can listen.")
      }
    },
    processes: async () => {
      const { state, says, why } = await host.processes()
      return { state, says, ...(why ? { why } : {}) }
    },
  }

  const checks: DoctorCheck[] = []
  for (const [id, look] of Object.entries(looks)) {
    const c = await Promise.resolve().then(look).catch(() => notChecked("This couldn't be looked at."))
    checks.push({ id: id as Id, state: c.state, says: safeLine(c.says), ...(c.why ? { why: safeLine(c.why) } : {}), ...(c.fix ? { fix: safeLine(c.fix) } : {}) })
  }
  return { version: host.version, at: host.now(), serverRunning: running, checks, exitCode: doctorExit(checks) }
}

function lstatOr(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null
    throw e
  }
}

/** "claude 2.1.3 at /…", its version read from where it lies: an agent's program is never run for it. */
function describe(which: "claude" | "codex", f: Found): string {
  if (!f.found) return foundWords(which, f)
  const v = versionAt(f.path)
  return `${foundWords(which, f)}${v ? `, version ${v}` : ", version not known"}`
}

export function versionAt(program: string): string | null {
  let real: string
  try {
    real = fs.realpathSync(program)
  } catch {
    return null
  }
  const named = /^\d+\.\d+\.\d+[\w.-]*$/.exec(path.basename(real))
  if (named) return named[0]
  let dir = path.dirname(real)
  for (let i = 0; i < 4 && dir !== path.dirname(dir); i++, dir = path.dirname(dir)) {
    try {
      const v = (JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as { version?: unknown }).version
      return typeof v === "string" && /^\d+\.\d+\.\d+[\w.-]*$/.test(v) ? v : null
    } catch {
      /* further up */
    }
  }
  return null
}


const MARK: Record<string, string> = { fine: "fine       ", warning: "warning    ", wrong: "wrong      ", not_checked: "not checked" }

export function doctorWords(r: DoctorReport): string {
  const lines = [`Nebrio ${r.version}. The server is ${r.serverRunning ? "running" : "not running"}.`, ""]
  for (const c of r.checks) {
    lines.push(`${MARK[c.state as string] ?? c.state}  ${String(c.id).replaceAll("_", " ")}: ${c.says}`)
    if (c.why) lines.push(`             ${c.why}`)
    if (c.fix) lines.push(`             To mend it: ${c.fix}`)
  }
  const titles = (s: string): string => r.checks.filter((c) => c.state === s).map((c) => String(c.id).replaceAll("_", " ")).join(", ")
  const [wrong, warning, unseen] = [titles("wrong"), titles("warning"), titles("not_checked")]
  const order = [...(wrong ? [wrong] : []), ...(warning ? [warning] : [])].map((t, i) => `${i === 0 ? "See to this first" : "Then to this"}: ${t}.`)
  if (unseen) order.push(`Not looked at: ${unseen}.`)
  lines.push("", order.join(" ") || "Nothing needs doing on this computer.")
  return `${lines.join("\n")}\n`
}
