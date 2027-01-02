/**
 * What the container's programs share: asking the server by its own command, as the owner would, and the few names. Of the server's inside they use
 * one thing, its row of ports (`port-row.ts`): `nebrio setup` writes it elsewhere, and in a container `prepare.ts` stands in for that.
 */
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

/** The variables the image sets (Dockerfile) or the owner gives. */
export const STATE_VARIABLE = "NEBRIO_STATE"
export const PHONE_ADDRESS_VARIABLE = "NEBRIO_PHONE_ADDRESS"
/** Where a folder of the computer is mounted for the projects, if one is (DESIGN §11.6). */
export const PROJECTS_MOUNT = "/projects"
/** The two ports that are published, as `6330-6331`: a row of its own for a second container on one computer (PROTOCOL §11.10). */
export const PORTS_VARIABLE = "NEBRIO_PORTS"
/** The program's own command, beside this folder. */
export const COMMAND = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "nebrio")

/** `nebrio status` asks two sockets one after the other and gives each 10 s: a little more than both. */
export const STATUS_MS = 22_000

export interface Told {
  out: string
  err: string
  /** Null: it took too long, or couldn't be started. */
  code: number | null
}
/** Runs `nebrio <words>`. */
export type Nebrio = (words: string[], ms?: number) => Promise<Told>

export const nebrio: Nebrio = (words, ms = STATUS_MS) =>
  new Promise((done) => {
    const child = spawn(COMMAND, words, { stdio: ["ignore", "pipe", "pipe"], timeout: ms, killSignal: "SIGKILL" })
    let out = ""
    let err = ""
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d))
    child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d))
    child.once("error", () => done({ code: null, out, err }))
    child.once("close", (code) => done({ code, out, err }))
  })

/** What `nebrio status --json` says, as far as it is of use here. */
export interface Standing {
  version: string
  pid: number
  state: string
  wayIn: "failed" | "off" | "on"
  /** The address phones are given, `host:port`. */
  statedAddress: string | null
}

/** Null: the server, or one of its two doors, doesn't answer. */
export async function standing(run: Nebrio = nebrio): Promise<Standing | null> {
  const r = await run(["status", "--json"])
  if (r.code !== 0) return null
  try {
    const o = JSON.parse(r.out) as { server: { status: Record<string, unknown> }; wayIn: { wayIn: { kind: unknown }; statedAddress?: unknown } }
    const { version, pid, state } = o.server.status
    const kind = o.wayIn.wayIn.kind
    if (typeof version !== "string" || typeof pid !== "number" || typeof state !== "string") return null
    return { version, pid, state, wayIn: kind === "on" || kind === "failed" ? kind : "off", statedAddress: typeof o.wayIn.statedAddress === "string" ? o.wayIn.statedAddress : null }
  } catch {
    return null
  }
}

export const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
/** For the container's log. */
export const say = (words: string): void => void process.stderr.write(`nebrio container: ${words}\n`)

// ---- the volume
export const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? "error"

/** Null: it can be written. */
export function tryWriting(folder: string): string | null {
  const file = path.join(folder, ".nebrio-container-try")
  try {
    fs.rmSync(file, { force: true })
    // An empty file fits on a full disk; a block doesn't.
    fs.writeFileSync(file, Buffer.alloc(4096), { flag: "wx", mode: 0o600 })
    return null
  } catch (e) {
    return codeOf(e)
  } finally {
    fs.rmSync(file, { force: true })
  }
}
export const isFull = (code: string): boolean => code === "ENOSPC" || code === "EDQUOT"
