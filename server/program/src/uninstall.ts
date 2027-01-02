/**
 * `nebrio uninstall` (PROTOCOL §10.7; DESIGN §11.4; SAFETY TS-130): goes through `installed.json` and undoes each entry in the way its kind asks for.
 * Before that it says what it is about to do and what will be left, and where; there is no question. It works with the server dead: the hooks and
 * the gate come out of the agent's settings by their shape. Without `installed.json` it goes by Nebrio's own marks alone and says what it couldn't
 * be sure of.
 */
import fs from "node:fs"
import path from "node:path"
import { HOOK_PATH } from "../../asks/src/index.ts"
import { shellWord } from "../../codec/src/index.ts"
import { BOX_VOLUME_STEMS, boxVolume } from "../../storage/src/index.ts"
import { listHeld } from "../../terminals/src/index.ts"
import { forget, readInstalled } from "./installed.ts"
import { END_MS, EXIT, SLOW_MS } from "./numbers.ts"
import { ownInSettings, settingsFiles, takeOut } from "./own-settings.ts"
import { command, isListening } from "./owner-client.ts"
import { whatToLaunch, versionsFolder } from "./whereabouts.ts"
import { programFile } from "./port-row.ts"
import { isOurs, NO_SERVICE, service, servicePath } from "./service.ts"
import { claudeFolder, commandLinks, isRunning, lstat, ownLink, realOf, waitFor, why, type Outcome, type Say, type Step, type Where } from "./setup.ts"
import { shellOff, shellState, sourcedFile } from "./shell-line.ts"

export interface UninstallInputs extends Where {
  forgetEverything: boolean
  /** Where the command was typed (`typedIn`): an agent doesn't end the isolated sessions' sign-in. */
  from?: Record<string, unknown>
  tell?: (line: string) => void
  step?: (s: Step) => void
  waitMs?: number
}

/** How the volumes with the isolated sessions' own sign-ins (DESIGN §10.21) are deleted by hand: this server's, never another's on the same Docker. */
function byHand(state: string): string {
  const id = readOr(path.join(state, "identity", "server-id")).trim()
  const how = /^[A-Za-z0-9._-]{1,128}$/.test(id) ? `docker volume rm ${boxVolume("claude_code", id)} ${boxVolume("codex", id)}` : `find it with docker volume ls --filter name=${BOX_VOLUME_STEMS.claude_code.replace(/claude$/, "")}, and delete it with docker volume rm`
  return `To delete it yourself: ${how}; then end that sign-in on your account's page at the maker's.`
}
/** Signing out goes through a container. */
const SIGN_OUT_MS = 12 * SLOW_MS

export async function uninstall(o: UninstallInputs): Promise<Outcome> {
  const { lies, host } = o
  const { state } = lies
  const steps: Step[] = []
  const say: Say = (what, did, says) => {
    const s = { what, did, says }
    steps.push(s)
    o.step?.(s)
  }
  const installed = readInstalled(state)
  const items = installed.state === "ok" ? installed.items : []
  const { beside } = lies
  const root = versionsFolder(o, beside)
  const i = host.service([whatToLaunch(host.programFolder, host.version)])
  const unit = servicePath(i)
  // The usual settings and the shell's start files are the other Nebrio's where this one stands beside it: what is in them looks the same, and stays.
  const settings = [...new Set([...settingsFiles(claudeFolder(o), state).slice(beside ? 1 : 0), ...items.filter((x) => x.kind === "hook").map((x) => x.path)])]
  const added = accountFolders(state)
  const running = await isRunning(lies)

  // ---- first in words
  const inSettings: string[] = []
  for (const f of settings) {
    const now = await ownInSettings(f)
    if (now && now.hooks + (now.gate ? 1 : 0) > 0) inSettings.push(f)
  }
  const links = [...new Set([...commandLinks(o.home, beside), ...items.filter((x) => x.kind === "path_link").map((x) => x.path)])].filter((l) => lstat(l)?.isSymbolicLink() && ownLink(o, l))
  const shells = beside ? [] : shellState(o).filter((f) => f.state === "on").map((f) => f.file)
  const goes = [
    ...shells.map((f) => `the shell line in ${f}`), ...inSettings.map((f) => `Nebrio's hooks in ${f}`), ...(lstat(unit) ? [`the service, ${unit}`] : []), ...links.map((l) => `the command ${l}`),
    ...(items.some((x) => x.kind === "folder" && x.path === root) ? [`the program in ${root}`] : []), ...(running ? ["the isolated sessions' own sign-in, if there is one"] : []), ...(o.forgetEverything && lstat(state) ? [`pairings, settings and logs in ${state}`] : []),
  ]
  const stays = [
    "the agents, their settings and their conversations", ...(beside ? ["the other Nebrio, which this server only stood beside"] : []), ...(o.forgetEverything || !lstat(state) ? [] : [`pairings, settings and logs in ${state} (--forget-everything takes them away too)`]), ...added.map((f) => `the account in ${f}`),
  ]
  o.tell?.(goes.length === 0 ? "Nothing of Nebrio's is to be taken out." : "What goes:")
  for (const g of goes) o.tell?.(`  ${g}`)
  o.tell?.("What stays:")
  for (const s of stays) o.tell?.(`  ${s}`)

  if (installed.state !== "ok" && lstat(state)) say("state", "left", `${installed.state === "missing" ? "There is no list" : "The list can't be read"} of what was put in, so only what carries Nebrio's own marks is taken out.`)

  // ---- the shell line
  const rc = beside ? { files: [] } : shellOff(o)
  const at = (did: string): string => rc.files.filter((f) => f.did === did).map((f) => f.file).join(" and ")
  if (at("taken")) say("shell_line", "removed", `The shell line is out of ${at("taken")}.`)
  if (at("left")) say("shell_line", "left", `The block in ${at("left")} was changed by hand, so it stays; remove it yourself, marks included. ${sourcedFile(state)} stays with it.`)
  if (at("failed")) say("shell_line", "failed", `${at("failed")} still has Nebrio's lines, for it couldn't be written. Delete the marked block there.`)
  if (!beside && !at("taken") && !at("left") && !at("failed")) say("shell_line", "none", "The shell line wasn't in.")

  // ---- the hooks and the gate, of every account
  let went = 0
  for (const f of settings) {
    const n = await takeOut(f, "all").catch(() => null)
    if (n === null) say("hooks", "failed", `${f} can't be changed. If Nebrio's hooks are in it, open it and delete each hook whose address begins with http://127.0.0.1 and has ${HOOK_PATH}/ after the port. The one that ends in /gate keeps Claude Code from starting sub-agents.`)
    else {
      went += n
      forget(state, "hook", f)
    }
  }
  if (went > 0) say("hooks", "removed", "Nebrio's hooks are out of Claude Code's settings.")
  else if (!beside && !steps.some((s) => s.what === "hooks")) say("hooks", "none", "Nebrio's hooks weren't in Claude Code's settings.")

  // ---- the isolated sessions' own sign-in, while the server that can end it still runs
  if (running) {
    const r = await command(lies.commandSocket, { cmd: "take_box_away", ...o.from }, SIGN_OUT_MS)
    const a = r.kind === "answer" ? r.answer : null
    if (a?.ok === true) say("sign_in", a.already ? "none" : "removed", a.already ? "Isolated sessions had no sign-in of their own." : String(a.says ?? "The isolated sessions' own sign-in is gone."))
    else say("sign_in", "left", `The isolated sessions' own sign-in stays, in Docker${a?.says ? `: ${String(a.says)}` : "."} ${byHand(state)}`)
  } else if (isolatedSignedIn(state)) say("sign_in", "left", `The isolated sessions' own sign-in stays, in Docker, as the server doesn't run. ${byHand(state)}`)

  // ---- the service: the server stops with it
  if (!lstat(unit)) {
    forget(state, "service", unit)
    say("service", "none", "The service wasn't installed.")
  } else if (!isOurs(i, readOr(unit))) say("service", "left", `${unit} isn't Nebrio's, so it stays.`)
  else {
    const r = await service("remove", i)
    if (!r.ok && (r.code === "container" || r.code === "no_manager")) {
      fs.rmSync(unit, { force: true })
      say("service", "removed", `${unit} is gone. ${r.code === "container" ? NO_SERVICE.container : ""}`.trimEnd())
    } else say("service", r.ok ? "removed" : "failed", r.says)
    if (!lstat(unit)) forget(state, "service", unit)
  }
  // One that no service keeps is stopped too: its program goes.
  if (await isRunning(lies)) await stopServer(o, say)

  // ---- the commands
  for (const link of new Set([...commandLinks(o.home, beside), ...items.filter((x) => x.kind === "path_link").map((x) => x.path)])) {
    const s = lstat(link)
    if (!s) forget(state, "path_link", link)
    else if (s.isSymbolicLink() && ownLink(o, link)) {
      try {
        fs.rmSync(link)
        forget(state, "path_link", link)
        say("command", "removed", `${link} is gone.`)
      } catch (e) {
        say("command", "failed", `${link} couldn't be removed: ${why(e)}.`)
      }
    } else if (items.some((x) => x.path === link)) say("command", "left", `${link} isn't the link that was made any more, so it stays.`)
  }

  // ---- the program's own folder: only one that is written down
  const mine = items.filter((x) => x.kind === "folder").map((x) => x.path)
  if (mine.includes(root) && lstat(root)?.isDirectory()) {
    try {
      fs.rmSync(root, { recursive: true, force: true })
      forget(state, "folder", root)
      say("program", "removed", `The program is gone from ${root}. Sessions that still run go on.`)
    } catch (e) {
      say("program", "failed", `${root} couldn't be removed: ${why(e)}.`)
    }
  } else if (lstat(root)) say("program", "left", `${root} looks like Nebrio's, but nothing says that setup made it, so it stays.`)
  for (const d of mine.filter((x) => x !== root).sort((a, b) => b.length - a.length)) {
    if (realOf(d) === realOf(host.programFolder)) say("program", "left", `The program itself stays in ${d}: setup didn't put it there. Take it away the way it came, with the package or the folder it came in.`)
    else {
      try {
        if (lstat(d)) fs.rmdirSync(d)
      } catch {
        /* something else lives in it now: it is no longer only ours */
      }
    }
    forget(state, "folder", d)
  }
  // The row of ports stays with the settings, in `program.json`.
  forget(state, "file", programFile(state))
  const still = readInstalled(state)
  for (const f of still.state === "ok" ? still.items.filter((x) => x.kind === "file" && lstat(x.path)) : []) say("program", "left", `${f.path} isn't known to this version, so it stays.`)

  // ---- what stays, or goes too when told so
  if (o.forgetEverything) await forgetState(o, say)
  else if (lstat(state)) say("state", "left", `${state} still has your pairings, settings and logs.`)
  if (added.length > 0) say("state", "left", `The accounts you added stay, with their conversations and sign-ins, in ${added.join(", ")}. Sign out there first if you delete them.`)
  say("state", "left", "The agents and their own conversations weren't touched.")
  const ok = !steps.some((s) => s.did === "failed")
  return { ok, exitCode: ok ? EXIT.ok : EXIT.failed, steps }
}

const foldersIn = (dir: string): string[] => {
  if (!lstat(dir)?.isDirectory()) return []
  return fs.readdirSync(dir).filter((n) => lstat(path.join(dir, n))?.isDirectory()).map((n) => path.join(dir, n))
}
/** The folders of the accounts that were added: by their names, and nothing in them is looked at. */
const accountFolders = (state: string): string[] => foldersIn(path.join(state, "agent-folders")).flatMap(foldersIn)

/** Whether the list of accounts says that isolated sessions were signed in for. */
function isolatedSignedIn(state: string): boolean {
  try {
    const f = JSON.parse(readOr(path.join(state, "agent-folders", "index.json"))) as { agents?: { box?: unknown }[] }
    return Array.isArray(f.agents) && f.agents.some((a) => a?.box !== undefined)
  } catch {
    return false
  }
}

async function stopServer(o: UninstallInputs, say: Say): Promise<boolean> {
  await command(o.lies.commandSocket, { cmd: "stop" }, END_MS)
  const gone = await waitFor(async () => !(await isListening(o.lies.commandSocket)), o.waitMs ?? 2 * END_MS)
  say("server", gone ? "removed" : "failed", gone ? "The server is stopped. Sessions in its terminals go on." : "The server doesn't stop. End it, then run this again.")
  return gone
}

/** What only this program's own folder has. */
const KNOWN = ["agent-folders", "devices.json", "identity", "installed.json", "log", "older-program.json", "program.json", "sealed", "settings.json", "setup-notes.json"]

/** The state folder, after making sure that it is one and nothing uses it. What isolated sessions said and made, accounts, and what is held, stays. */
async function forgetState(o: UninstallInputs, say: Say): Promise<void> {
  const { lies } = o
  const { state } = lies
  const s = lstat(state)
  if (!s) return say("state", "none", "There were no pairings or settings.")
  const real = s.isDirectory() ? fs.realpathSync(state) : state
  const home = fs.existsSync(o.home) ? fs.realpathSync(o.home) : o.home
  const names = s.isDirectory() ? fs.readdirSync(state) : []
  if (!s.isDirectory() || `${home}/`.startsWith(`${real}/`) || (names.length > 0 && !names.some((n) => KNOWN.includes(n)))) {
    return say("state", "failed", `${state} doesn't look like Nebrio's own folder, so nothing in it was removed.`)
  }
  if ((await isListening(lies.commandSocket)) && !(await stopServer(o, say))) return
  const held = (await listHeld(lies.terminals)).filter((h) => !h.ended).length
  const full = (dirs: string[]): string[] => dirs.filter((d) => fs.readdirSync(d).length > 0)
  const said = full(foldersIn(path.join(state, "less-reach")).map((d) => path.join(d, "agent")).filter((d) => lstat(d)?.isDirectory()))
  const work = full(foldersIn(path.join(state, "copies")))
  const patches = lstat(path.join(state, "sealed"))?.isDirectory() ? fs.readdirSync(path.join(state, "sealed")).filter((n) => n.endsWith(".patch")).map((n) => path.join(state, "sealed", n)) : []
  const aside = full(foldersIn(path.join(state, "sealed")).filter((d) => !path.basename(d).startsWith(".")))
  const terminals = held > 0 && lies.terminals.startsWith(`${state}/`) ? [lies.terminals] : []
  const keep = [...terminals, ...said, ...work, ...patches, ...aside, ...accountFolders(state)]
  try {
    clear(state, keep)
  } catch (e) {
    return say("state", "failed", `Not everything in ${state} could be removed: ${why(e)}.`)
  }
  say("state", "removed", `Pairings, settings and logs are gone${keep.length === 0 ? `, and ${state} with them` : ""}.`)
  if (terminals.length > 0) say("state", "left", `${lies.terminals} stays while ${held === 1 ? "a session runs" : `${held} sessions run`} in it.`)
  if (said.length + work.length + patches.length + aside.length > 0) say("state", "left", `What isolated sessions said and made and nobody took over stays in ${state}. To delete it: rm -r ${shellWord(state)}`)
}

/** Removes a folder but for the places named, and the folders leading to them. Links are removed, never followed. */
function clear(dir: string, keep: string[]): void {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    if (keep.includes(p)) continue
    if (keep.some((k) => k.startsWith(`${p}/`)) && lstat(p)?.isDirectory()) clear(p, keep)
    else fs.rmSync(p, { recursive: true, force: true })
  }
  if (keep.length === 0) fs.rmdirSync(dir)
}

function readOr(file: string): string {
  try {
    return fs.readFileSync(file, "utf8")
  } catch {
    return ""
  }
}
