/** What a run's two containers are made of: worked out from its state on disk alone, so that a server that starts again expects the very same. */
import path from "node:path"
import { boxVolume } from "../../storage/src/index.ts"
import { containerName, HOME_IN } from "./container.ts"
import type { DoorSpec } from "./door/containers.ts"
import { fetchPorts } from "./door/door.ts"
import { reachOf } from "./door/isolated.ts"
import { toolEnv } from "./door/registries.ts"
import { COUNT_FOLDER } from "./own-count.ts"
import { changes, type Run } from "./run.ts"
import { sessionVolume } from "./session-volumes.ts"
import type { Side } from "./side.ts"

export function makeSpec({ m, runs, packages }: Side, r: Run): DoorSpec {
  const { st } = r
  const { door } = st
  const made = st.made!
  const home = runs.homeOf(r)
  const cfg = path.join(home.dir, "cfg")
  const sockDir = runs.sockDir(r)
  if (sockDir === null) throw new Error("no folder for its sockets")
  const parent = m.facts?.group
  const rules = st.codex ? m.codexRules() : null
  const { NEBRIO_BOX_CARGO: cargo } = toolEnv(fetchPorts(reachOf(door.mayReach, door.onLists), door.packages), door.code ?? null)
  return {
    name: containerName(st.sessionId), image: made.image, sessionId: st.sessionId, kind: door.kind, uid: m.uid, gid: m.gid, home: HOME_IN, folder: st.cwd,
    folders: [...changes(st).map((f) => ({ path: f, writable: true })), ...st.readFolders.map((f) => ({ path: f, writable: false }))], gitGuards: made.gitGuards, program: made.program,
    ...(st.codex ? { agent: { kind: "codex", volume: sessionVolume(st.volumeOf), box: boxVolume("codex", m.tag), ...(rules !== null ? { rules } : {}), ...(st.codex.before !== undefined ? { before: path.join(runs.conversationsOf(st.codex.before), "sessions") } : {}) } } : {
      agent: {
        kind: "claude", volume: sessionVolume(st.volumeOf), projects: path.join(home.claude, "projects"), person: home.claude, put: made.put, toolsFile: path.join(cfg, "tools.json"), topFile: path.join(cfg, "top.json"),
        ...(door.signIn === "box" ? { box: m.box.volume } : {}),
      },
      handedFile: path.join(cfg, "handed.json"), org: made.org,
    }),
    over: made.over,
    storesDir: home.stores, countDir: path.join(r.dir, COUNT_FOLDER), counted: changes(st).map((f, i) => ({ path: f, since: i === 0 && st.copyOf !== undefined ? 0 : st.startedAt })), ...(st.memoryGb !== undefined ? { memoryGb: st.memoryGb } : {}), sockDir, resolvFile: home.resolv, ...(parent !== undefined ? { parent } : {}), ...(cargo !== undefined ? { cargo } : {}),
    ...(door.packages ? { packages: packages.viewOf(st.sessionId) } : {}), ...(st.browser ? { web: m.web } : {}), way: door.signIn, maker: door.maker,
  }
}
