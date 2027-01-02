/**
 * What this part knows of each session it started or picked up: its folder, the folders it was given besides, its account, and which model was
 * chosen for it and by whom. One small file of the owner's each (0600), so it holds after the server was started anew.
 */
import fs from "node:fs"
import path from "node:path"
import type { Problem } from "./ports.ts"
import type { StartChoice } from "../../conversations/src/index.ts"

export interface StartRecord {
  folder: string
  /** Read and write folders of an isolated session; none otherwise. */
  added: string[]
  /** Whose folder it runs with. Absent: isolated. */
  accountId?: string
  /** Absent: the subscription. */
  providerId?: string
  /** `label`: the name of the model it was moved to as it started, which the agent says only with its first answer. */
  model?: StartChoice & { label?: string }
  /** The terminal it stood at a question in before the agent had written down whose that is: after a start of the server nothing else says it. */
  terminalId?: string
  /** The type of helper it was asked for as, where a helper became an isolated session. */
  helperType?: string
}

const FILE_ID = /^[0-9a-z@._-]{1,128}$/

export class Records {
  readonly #dir: string
  readonly #report: (p: Problem) => void

  constructor(dir: string, report: (p: Problem) => void) {
    this.#dir = dir
    this.#report = report
  }

  #file(id: string): string | undefined {
    const x = id.toLowerCase()
    return FILE_ID.test(x) && !x.startsWith(".") ? path.join(this.#dir, `${x}.json`) : undefined
  }

  get(id: string): StartRecord | undefined {
    const f = this.#file(id)
    if (!f) return undefined
    try {
      const r = JSON.parse(fs.readFileSync(f, "utf8")) as Partial<StartRecord> & { format?: unknown }
      if (r.format !== 1 || typeof r.folder !== "string" || !Array.isArray(r.added)) return undefined
      const m = r.model
      return {
        folder: r.folder, added: r.added.filter((x) => typeof x === "string"),
        ...(typeof r.accountId === "string" ? { accountId: r.accountId } : {}),
        ...(typeof r.providerId === "string" ? { providerId: r.providerId } : {}),
        ...(typeof r.terminalId === "string" ? { terminalId: r.terminalId } : {}),
        ...(typeof r.helperType === "string" ? { helperType: r.helperType } : {}),
        ...(m && (m.from === "standard" || m.from === "by_hand") && typeof m.at === "number" ? { model: { from: m.from, at: m.at, ...(typeof m.model === "string" ? { model: m.model } : {}), ...(typeof m.label === "string" ? { label: m.label } : {}) } } : {}),
      }
    } catch {
      return undefined
    }
  }

  /** The session that stood at a question in this terminal. */
  ofTerminal(terminalId: string): string | undefined {
    let names: string[] = []
    try {
      names = fs.readdirSync(this.#dir)
    } catch {
      /* nothing was started yet */
    }
    return names.filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).find((id) => this.get(id)?.terminalId === terminalId)
  }

  /** False means that nothing stands there now: the new word couldn't be written, and the old one was removed because it would be wrong. */
  keep(id: string, r: StartRecord): boolean {
    const f = this.#file(id)
    if (!f) return false
    try {
      writeWhole(f, JSON.stringify({ format: 1, ...r }))
      return true
    } catch {
      this.forget(id)
      this.#report({ kind: "store_failed", what: "start_record" })
      return false
    }
  }

  forget(id: string): void {
    const f = this.#file(id)
    try {
      if (f) fs.rmSync(f, { force: true })
    } catch {
      /* the same trouble */
    }
  }

  /** The same conversation, or what follows it in the same program, has a new id: it was given the same. */
  follow(from: string, to: string): void {
    const r = this.get(from)
    if (r && from !== to && !this.get(to)) this.keep(to, r)
  }
}

/** Whole or not at all, and the owner's alone. */
export function writeWhole(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, text, { mode: 0o600 })
  fs.renameSync(tmp, file)
}
