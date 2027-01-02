/**
 * What Nebrio's own parts take beside the isolated sessions that run now (DESIGN §10.34), for `nebrio doctor`: the berth of the terminal with the
 * `docker exec` in it, what runs in the two containers of ours, and what keeps the three containers up. Only what is each program's own is counted:
 * the pages of a program that all of them share are there once. The agent and what it starts is not ours.
 */
import fs from "node:fs"
import path from "node:path"

/** One session: the first programs of its containers and its terminal's berth, as this computer numbers them. */
export interface Parts {
  ours: number[]
  agent: number
  /** 0: it has no terminal. */
  berth: number
}
interface Proc {
  parent: number
  own: number
}
const WHOLE = /^\d+$/

/** Bytes for all of them together; null: they can't be seen, as when Docker has a machine of its own. */
export function ownMemory(sessions: readonly Parts[], proc = "/proc"): number | null {
  const all = new Map<number, Proc>()
  let names: string[]
  try {
    names = fs.readdirSync(proc).filter((n) => WHOLE.test(n))
  } catch {
    return null
  }
  for (const n of names) {
    try {
      const s = fs.readFileSync(path.join(proc, n, "status"), "latin1")
      const kb = (k: string): number => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(s)?.[1] ?? 0)
      all.set(Number(n), { parent: kb("PPid"), own: (kb("RssAnon") + kb("RssShmem")) * 1024 })
    } catch {
      /* it ended */
    }
  }
  const below = new Map<number, number[]>()
  for (const [pid, p] of all) below.set(p.parent, [...(below.get(p.parent) ?? []), pid])
  // Each once, whatever leads to it.
  const counted = new Set<number>()
  const whole = (pid: number, but?: number): void => {
    if (pid <= 1 || pid === but || counted.has(pid) || !all.has(pid)) return
    counted.add(pid)
    for (const c of below.get(pid) ?? []) whole(c, but)
  }
  for (const { ours, agent, berth } of sessions) {
    if (![...ours, agent].every((p) => all.has(p))) return null
    ours.forEach((p) => whole(p))
    if (berth > 1) whole(berth)
    // What keeps a container up is its first program's parent; that has the programs that came by `docker exec` below it too.
    for (const p of [...ours, agent]) {
      const keeper = all.get(p)!.parent
      if (keeper > 1) counted.add(keeper)
    }
  }
  return [...counted].reduce((n, p) => n + (all.get(p)?.own ?? 0), 0)
}
