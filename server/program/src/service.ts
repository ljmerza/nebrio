/**
 * What keeps the server running when nobody looks (DESIGN §11.1): on Linux a unit of the user's own systemd, on a Mac a launch agent. Either starts it at
 * login and once more after it crashed. Where neither is to be had, in a container or on a Linux whose users have no systemd, there is none, and
 * `nebrio setup` starts the server by itself.
 *
 * Both would end everything that the server started along with it, and the sessions have to stay. So the unit says `KillMode=process` and the
 * agent `AbandonProcessGroup`: only the server itself is ended.
 */
import fs from "node:fs"
import path from "node:path"
import { writeWhole } from "./installed.ts"
import { hostName, LABEL_ON_MAC, LABEL_ON_MAC_BESIDE, SYSTEMD_UNIT, SYSTEMD_UNIT_BESIDE } from "./names.ts"
import { END_MS, RESTART_AFTER_S, ERROR_CHARS } from "./numbers.ts"

export type ServiceRun = (program: string, args: string[]) => Promise<{ code: number | null; out: string }>

export interface ServiceInputs {
  platform: NodeJS.Platform
  home: string
  /** What the service runs, `run` left out. */
  program: string[]
  /** The person's at the time, so that the agents are found as in their shell. */
  pathVar: string
  /** Kept for the service: the state folder when it isn't the usual one. */
  env?: Record<string, string>
  uid?: number
  inContainer: boolean
  /** The server beside another Nebrio: a service of its own name. */
  beside?: boolean
  run: ServiceRun
}
type Which = Pick<ServiceInputs, "beside">
const unitName = (i: Which): string => (i.beside ? SYSTEMD_UNIT_BESIDE : SYSTEMD_UNIT)
const labelOnMac = (i: Which): string => (i.beside ? LABEL_ON_MAC_BESIDE : LABEL_ON_MAC)

export type ServiceWhat = "install" | "remove" | "restart" | "start" | "status" | "stop"
export type ServiceAnswer =
  | { ok: true; says: string; file?: string; running?: boolean }
  | { ok: false; says: string; code: "container" | "failed" | "no_manager" | "not_installed" }

const sdWord = (s: string): string => (/^[A-Za-z0-9_@+=:,./-]+$/.test(s) ? s : `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`)
const sdEnv = (k: string, v: string): string => `Environment="${`${k}=${v}`.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%")}"`

export const systemdUnitPath = (home: string, i: Which = {}): string => path.join(home, ".config", "systemd", "user", unitName(i))
export const launchAgentPath = (home: string, i: Which = {}): string => path.join(home, "Library", "LaunchAgents", `${labelOnMac(i)}.plist`)
export const servicePath = (i: Pick<ServiceInputs, "beside" | "home" | "platform">): string => (i.platform === "darwin" ? launchAgentPath(i.home, i) : systemdUnitPath(i.home, i))

/** What only a file of ours says. */
const DESCRIPTION = "Nebrio server"

/**
 * Nothing in it waits for the network: `network-online.target` belongs to the system's own manager, and a user's has none to order after (systemd.special(7),
 * "Units managed by the user service manager"). The server listens on all addresses anyway and looks for new ones by itself.
 */
export function systemdUnit(i: Pick<ServiceInputs, "env" | "pathVar" | "program">): string {
  return [
    "[Unit]",
    `Description=${DESCRIPTION}`,
    "",
    "[Service]",
    "Type=simple",
    `ExecStart=${[...i.program, "run"].map(sdWord).join(" ")}`,
    ...Object.entries({ PATH: i.pathVar, ...i.env }).map(([k, v]) => sdEnv(k, v)),
    "Restart=always",
    `RestartSec=${RESTART_AFTER_S}`,
    "KillMode=process",
    `TimeoutStopSec=${(2 * END_MS) / 1000}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n")
}

const xml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/**
 * `ProcessType`, by launchd.plist(5): a job without one, or a `Standard` one, is held back in processor and disk, and what it starts with it. Here that is every
 * agent and all that these build and test. `Interactive` alone has "the same resource limitations as apps, that is to say, none"; `Adaptive` wants XPC, which Node hasn't got.
 */
export function plistFor(i: Pick<ServiceInputs, "beside" | "env" | "pathVar" | "program">): string {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<plist version="1.0">`,
    `<dict>`,
    `  <key>Label</key><string>${labelOnMac(i)}</string>`,
    `  <key>ProgramArguments</key>`,
    `  <array>`,
    ...[...i.program, "run"].map((a) => `    <string>${xml(a)}</string>`),
    `  </array>`,
    `  <key>EnvironmentVariables</key>`,
    `  <dict>`,
    ...Object.entries({ PATH: i.pathVar, ...i.env }).map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`),
    `  </dict>`,
    `  <key>RunAtLoad</key><true/>`,
    `  <key>KeepAlive</key><true/>`,
    `  <key>ThrottleInterval</key><integer>${RESTART_AFTER_S}</integer>`,
    `  <key>AbandonProcessGroup</key><true/>`,
    `  <key>ProcessType</key><string>Interactive</string>`,
    `</dict>`,
    `</plist>`,
    ``,
  ].join("\n")
}

export const serviceText = (i: ServiceInputs): string => (i.platform === "darwin" ? plistFor(i) : systemdUnit(i))

/** Whether a service's file is ours, by what only ours says. */
export const isOurs = (i: Pick<ServiceInputs, "beside" | "platform">, text: string): boolean =>
  i.platform === "darwin" ? text.includes(`<key>Label</key><string>${labelOnMac(i)}</string>`) : text.split("\n").includes(`Description=${DESCRIPTION}`)

/** Without its PATH, which differs from shell to shell and is no reason to change a service that works. */
export const withoutPath = (text: string): string => text.replace(/^Environment="PATH=.*$/m, "").replace(/<key>PATH<\/key><string>[^<]*<\/string>/, "")

export type Manager = "container" | "launchd" | "none" | "systemd"

/** Who runs services for this user. Of systemd its own version is asked, which only a running manager tells (systemctl(1), `show`): its files can be there while nothing runs them. */
export async function managerOf(i: ServiceInputs): Promise<Manager> {
  if (i.inContainer) return "container"
  if (i.platform === "darwin") return "launchd"
  if (i.platform !== "linux") return "none"
  const r = await i.run("systemctl", ["--user", "show", "--property=Version"])
  return r.code === 0 ? "systemd" : "none"
}

/**
 * Whether the server goes on when the person signs out: whether their user may linger (loginctl(1), `show-user`). Null: it can't be told, and nothing is
 * claimed. The number and not the name, which `loginctl` takes as well: a home needn't be called after its user.
 */
export async function lingers(i: ServiceInputs): Promise<boolean | null> {
  if (i.uid === undefined) return null
  const r = await i.run("loginctl", ["show-user", String(i.uid), "--property=Linger"])
  const said = r.code === 0 ? /^Linger=(yes|no)$/m.exec(r.out)?.[1] : undefined
  return said === undefined ? null : said === "yes"
}
const LINGERS = {
  yes: "It goes on when you sign out.",
  no: "It ends when you sign out. So that it goes on: loginctl enable-linger",
  unknown: "It ends when you sign out, unless your user may linger: loginctl enable-linger",
} as const
export const afterSignOut = async (i: ServiceInputs): Promise<string> => {
  const is = await lingers(i)
  return is === null ? LINGERS.unknown : is ? LINGERS.yes : LINGERS.no
}

export const NO_SERVICE = {
  container: "In a container there is no service: `nebrio run` is its main process, and the container starts it again.",
  none: "There is no service manager for your user here: `nebrio setup` starts the server, once after each start of the computer.",
} as const

function failed(what: string, r: { code: number | null; out: string }): ServiceAnswer {
  const detail = r.out.trim().split("\n").slice(-2).join(" ").slice(0, ERROR_CHARS)
  return { ok: false, code: "failed", says: `${what} failed${r.code !== null ? ` (exit ${r.code})` : ""}${detail ? `: ${detail}` : "."}` }
}

/** What the server's own update runs to start itself anew: whole paths, as nobody's PATH may lead it elsewhere. */
export function restartArgv(platform: NodeJS.Platform, uid: number, i: Which = {}): string[] {
  return platform === "darwin" ? ["/bin/launchctl", "kickstart", "-k", `gui/${uid}/${labelOnMac(i)}`] : ["/usr/bin/systemctl", "--user", "restart", unitName(i)]
}

/** `text`: the service's file as it was before, to be put back. */
export async function service(what: ServiceWhat, i: ServiceInputs, text?: string): Promise<ServiceAnswer> {
  const m = await managerOf(i)
  if (m === "container") return { ok: false, code: "container", says: NO_SERVICE.container }
  if (m === "none") return { ok: false, code: "no_manager", says: NO_SERVICE.none }
  const file = servicePath(i)
  const domain = `gui/${i.uid ?? process.getuid?.() ?? 0}`
  const target = `${domain}/${labelOnMac(i)}`
  const unit = unitName(i)
  const name = hostName(i.beside)
  const sd = (...a: string[]) => i.run("systemctl", ["--user", ...a])

  if (what === "install") {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    writeWhole(file, text ?? serviceText(i), 0o644)
    if (m === "systemd") {
      for (const a of [["daemon-reload"], ["enable", "--now", unit]]) {
        const r = await sd(...a)
        if (r.code !== 0) return failed(`systemctl --user ${a.join(" ")}`, r)
      }
    } else {
      await i.run("launchctl", ["bootout", target]) // one that is loaded; without one this fails, and that says nothing
      const r = await i.run("launchctl", ["bootstrap", domain, file])
      if (r.code !== 0) return failed("launchctl bootstrap", r)
    }
    return { ok: true, file, says: `${name} is a service now: it starts at each login, and again after a crash.` }
  }
  if (!fs.existsSync(file)) return { ok: false, code: "not_installed", says: "The service isn't installed. `nebrio setup` installs it." }
  if (what === "remove") {
    const r = await (m === "systemd" ? sd("disable", "--now", unit) : i.run("launchctl", ["bootout", target]))
    fs.rmSync(file, { force: true })
    if (m === "systemd") await sd("daemon-reload")
    return r.code === 0 ? { ok: true, file, says: "The service is removed and the server stopped. Sessions in its terminals go on." } : failed(m === "systemd" ? "systemctl --user disable --now" : "launchctl bootout", r)
  }
  if (what === "status") {
    const r = await (m === "systemd" ? sd("is-active", unit) : i.run("launchctl", ["print", target]))
    const running = m === "systemd" ? r.out.trim() === "active" : /state = running/.test(r.out)
    return { ok: true, running, says: running ? `${name} is running.` : `${name} isn't running.` }
  }
  if (m === "systemd") {
    const r = await sd(what, unit)
    if (r.code !== 0) return failed(`systemctl --user ${what}`, r)
  } else {
    // With KeepAlive a stopped one would start again at once: stopping takes it out, starting puts it in again.
    if (what === "start") await i.run("launchctl", ["bootstrap", domain, file])
    const args = what === "stop" ? ["bootout", target] : what === "restart" ? ["kickstart", "-k", target] : ["kickstart", target]
    const r = await i.run("launchctl", args)
    if (r.code !== 0) return failed(`launchctl ${args[0]}`, r)
  }
  return { ok: true, says: { start: "The server is started.", restart: "The server is started again. Sessions go on.", stop: "The server is stopped, until it is started or you log in again. Sessions go on." }[what] }
}
