/**
 * The way out of a container a person signs in to a box in (DESIGN §10.21): a porch with a door that leads to the maker's own pages for signing
 * in and to nothing else. The same for every agent; which names those are is said by whoever calls (`SignInAt`, maker.ts).
 */
import path from "node:path"
import type { Clock, DockerResult, DockerStep, Timer } from "../ports.ts"
import { isObj } from "../util.ts"
import type { Own } from "./addresses.ts"
import { porchArgs, porchName, porchProblems, type DoorSpec } from "./containers.ts"
import { Counter } from "./counter.ts"
import { openDoor, type Door, type DoorNet } from "./door.ts"
import { madeUpWord } from "./isolated.ts"
import type { SignInAt } from "./maker.ts"
import { ReadyLines } from "./ready.ts"
import type { SignInTurn } from "./turn.ts"
import type { Unlisted } from "./unlisted.ts"

export interface WayOut {
  docker(args: string[], timeoutMs: number): Promise<DockerResult>
  failed(step: DockerStep): void
  tag: string
  clock: Clock
  timer: Timer
  net?: DoorNet
  turn?: SignInTurn
  unlisted?: Unlisted
  own: () => Own
}

/** Docker makes and starts a container in 2 to 5 s on a small computer, and describes one at once. */
const RUN_MS = 30_000
const LOOK_MS = 10_000

/** Makes it; when it throws the door is shut, and the containers are the caller's to remove. */
export async function openWay(o: WayOut, spec: DoorSpec, how: { readyMs: number; signInAt?: SignInAt }): Promise<{ door: Door; porchId: string }> {
  const fault = (step: DockerStep): Error => {
    o.failed(step)
    return new Error(step)
  }
  const door = await openDoor({
    path: path.join(spec.sockDir, "door.sock"), kind: "maker_only", way: "signing_in", reach: [], code: null, word: madeUpWord(), maker: spec.maker, signIn: () => null, own: o.own,
    ...(o.turn ? { turn: o.turn } : {}), ...(o.unlisted ? { unlisted: o.unlisted } : {}), ...(o.net ? { net: o.net } : {}), ...(how.signInAt ? { signInAt: how.signInAt } : {}),
    counter: new Counter({ odd: () => false, before: () => true }),
  })
  let ready: ReadyLines | null = null
  try {
    ready = await ReadyLines.open(spec.sockDir)
    const porch = await o.docker(porchArgs(spec, o.tag), RUN_MS)
    const id = porch.stdout.trim()
    if (porch.code !== 0 || !/^[0-9a-f]{12,64}$/.test(id)) throw fault("run")
    if (!(await ready.of("porch", o.clock.now() + how.readyMs, o))) throw fault("ready")
    const seen = await o.docker(["container", "inspect", porchName(spec.name)], LOOK_MS)
    const c: unknown = seen.code === 0 ? JSON.parse(seen.stdout) : null
    if (!Array.isArray(c) || !isObj(c[0]) || c[0].Id !== id || porchProblems(spec, c[0]).length > 0) throw fault("inspect")
    door.open()
    return { door, porchId: id }
  } catch (e) {
    await door.close()
    throw e
  } finally {
    await ready?.close()
  }
}
