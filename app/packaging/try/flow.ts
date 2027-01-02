/**
 * What is tried with every package on its own system, beside the older app: install, start, a link, update, remove; and the person's keys and settings the
 * same before and after. The steps are the same everywhere; `linux.ts`, `mac.ts` and `windows.ts` say how each is done there.
 */
import { spawn, spawnSync } from "node:child_process"
import { lstatSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { everything, sumOf, write } from "../src/files.ts"
import type { Eyes } from "./eyes.ts"

/** Nobody listens there, and nothing is to be sent. */
export const LINK = `nebrio://join#speaks=1&proof=${"a".repeat(64)}&code=2VJHQ-BRCNH-BJSSB-YXATZ-QYOHY&at=127.0.0.1:6327&name=attic-box`
/** What only the older app is to get. */
export const OLDER_LINK = "nebrio://join#older"
/** How long nothing has to happen, before it counts as not happening: longer than the question holds its yes back. */
export const QUIET_MS = 2500
/** A system may take a moment until it has noticed that a program came or went. */
export const NOTICED_SECONDS = 30
/** A package of 160 MB on a slow machine. */
const PROGRAM_MS = 15 * 60_000

/** The programs of the computer, as the tries call them; a test has its own. */
export interface Hands {
  run: (program: string, args: string[], env?: Record<string, string>) => { code: number | null; out: string }
  /** Starts it and doesn't wait. */
  start: (program: string, args: string[], env?: Record<string, string>) => void
}
export const hands: Hands = {
  run: (program, args, env = {}) => {
    const r = spawnSync(program, args, { encoding: "utf8", timeout: PROGRAM_MS, env: { ...process.env, ...env }, windowsHide: true })
    return { code: r.status, out: r.error ? String(r.error) : `${r.stdout}${r.stderr}` }
  },
  start: (program, args, env = {}) => {
    const p = spawn(program, args, { stdio: "ignore", detached: true, env: { ...process.env, ...env } })
    p.on("error", (e) => console.error(String(e)))
    p.unref()
  },
}
/** Runs it, and what doesn't end well ends the try. */
export function well(h: Hands, program: string, args: string[], env?: Record<string, string>): string {
  const r = h.run(program, args, env)
  if (r.code !== 0) throw new Error(`${program} ${args.join(" ")} ended with ${r.code}: ${r.out.trim().slice(-4000)}`)
  return r.out
}

export type Whose = "ours" | "older" | "nobody"
export interface Place {
  /** Puts an app beside that takes the same links, as the older one does, and makes it theirs. It writes down that it was opened. */
  older: () => void
  olderOpened: () => boolean
  /** Whose the links are now, asked of the system. */
  links: () => Whose
  install: (file: string) => void
  remove: () => void
  /** Whether installing alone gives the app the links; elsewhere its first start does. */
  installTakesLinks: boolean
  /** As from the menu. */
  start: () => void
  press: (link: string) => void
  /** Ends the app, and waits until it has ended. */
  end: () => Promise<void>
  /** The app's .cfg, which names its version, while it is installed. */
  installed: () => string | undefined
  /** The person's folder of the app, and what the system's keychain says of a made-up key in it ("" where there is none). */
  data: string
  keychain: () => string
}

/** Everything a person has of the app, to the byte. */
function kept(p: Place): string {
  const files = everything(p.data).map((f) => `${f.slice(p.data.length)} ${lstatSync(f).isFile() ? sumOf(readFileSync(f)) : ""}`)
  return [...files, `keychain ${p.keychain()}`].join("\n")
}

export async function flow(p: Place, eyes: Eyes, first: string, newer: string, say: (line: string) => void): Promise<void> {
  const holds = (what: string, is: boolean): void => {
    if (!is) throw new Error(`not so: ${what}`)
    say(`holds: ${what}`)
  }
  const soon = async (what: string, cond: () => boolean): Promise<void> => {
    await eyes.until(what, cond, NOTICED_SECONDS)
    say(`holds: ${what}`)
  }
  const version = (): string => /nebrio\.version=(\S+)/.exec(readFileSync(p.installed()!, "utf8"))![1]!

  p.older()
  await soon("the older app has the links", () => p.links() === "older")
  write(join(p.data, "keys/made-up"), "a key, made up\n")
  const before = kept(p)

  p.install(first)
  holds("installed", p.installed() !== undefined)
  const old = version()
  holds("installing leaves keys and settings as they were", kept(p) === before)
  if (p.installTakesLinks) await soon("installing gives it the links", () => p.links() === "ours")
  p.start()
  await eyes.shows("The link from that computer")
  say("holds: it starts")
  await soon("once started, links are its own", () => p.links() === "ours")

  p.press(LINK)
  await eyes.shows("Did you ask for this pairing?")
  await eyes.shows("127.0.0.1:6327")
  say("holds: TS-30 a link is asked about")
  await sleep(QUIET_MS)
  await eyes.act("enter")
  await sleep(QUIET_MS)
  holds("TS-31 Enter alone answers nothing", eyes.seen().includes("Did you ask for this pairing?"))
  holds("the older app didn't get it", !p.olderOpened())
  await p.end()

  const middle = kept(p)
  holds("the key is where it was", middle.split("\n").some((l) => before.split("\n").includes(l) && l.includes("made-up")))
  p.install(newer)
  holds(`updated from ${old} to ${version()}`, version() !== old)
  holds("CS-6 TS-123 an update leaves keys and settings as they were", kept(p) === middle)
  holds("and the links", p.links() === "ours")
  eyes.forget()
  p.press(LINK)
  await eyes.shows("Did you ask for this pairing?")
  say("holds: a link starts it")
  await p.end()

  const last = kept(p)
  p.remove()
  holds("removed", p.installed() === undefined)
  holds("CS-6 TS-123 removing leaves keys and settings as they were", kept(p) === last)
  await soon("the older app has the links again", () => p.links() === "older")
  p.press(OLDER_LINK)
  await soon("and they open it", () => p.olderOpened())
}
