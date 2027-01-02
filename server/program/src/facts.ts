/**
 * `ServerFacts`: what the server says of itself. Identity and addresses come from the way in, the battery from the upkeep piece, isolated
 * sessions from what their piece publishes; the features are worked out by the live core.
 */
import os from "node:os"
import { limits, type MachineCan, type SealedStatus, type ServerFacts, type ServerSettings } from "../../codec/src/index.ts"
import type { ServerEntry } from "../../live/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import type { WayInFacts } from "../../way-in/src/index.ts"
import type { Machine } from "./machine.ts"
import { SERVER_NAME_CHARS } from "./numbers.ts"

/** The name devices know the server by: the computer's own. */
export function serverName(hostname: string = os.hostname()): string {
  return hostname.replace(/\.local$/i, "").replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim().slice(0, SERVER_NAME_CHARS) || "Nebrio"
}

/** Whether isolated sessions are possible here, or why not, by the switch and by what their piece says of Docker. Undefined: it wasn't asked yet. */
export function sealedCan(platform: NodeJS.Platform, machine: Machine["kind"], on: boolean, status: SealedStatus | null): MachineCan["sealed"] {
  if (platform !== "linux") return { possible: false, why: "not_linux" }
  if (machine === "container") return { possible: false, why: "container" }
  if (!status) return undefined
  if (status.container.state !== "ready") return { possible: false, why: "no_container_tool" }
  return on ? { possible: true, homeNetworkPossible: true } : { possible: false, why: "turned_off" }
}

export interface FactsParts {
  serverId: string
  name: string
  machine: Machine
  platform: NodeJS.Platform
  version: string
  wayIn: WayInFacts
  /** As it was read at the start: the way in has it only once it runs. */
  identity: WayInFacts["identity"]
  settings: ServerStorage["settings"]
  battery: ServerFacts["battery"] | undefined
  sealed: SealedStatus | null
  startedAt: number
}

export function buildFacts(p: FactsParts): ServerEntry {
  const { addresses, statedAddress } = p.wayIn
  // Without an identity the way in stays shut and no device reads this; the server runs on for the computer itself.
  const identity = p.wayIn.identity ?? p.identity ?? { fingerprint: "0".repeat(64), notAfter: 0 }
  const k = p.machine.kind
  const maySleep = p.machine.battery && k !== "container" && k !== "cloud_machine" ? true : k === "container" || k === "cloud_machine" ? false : undefined
  const sealed = sealedCan(p.platform, k, p.settings.isOn("sealed"), p.sealed)
  return {
    serverId: p.serverId,
    name: p.name,
    machine: k,
    version: p.version,
    speaks: [limits.PROTOCOL_VERSION],
    identity,
    addresses,
    ...(statedAddress ? { statedAddress } : {}),
    ...(p.battery ? { battery: p.battery } : {}),
    can: { signInOnScreen: p.platform === "darwin", ...(maySleep !== undefined ? { maySleep } : {}), ...(sealed ? { sealed } : {}) },
    projectsFolder: p.settings.get().projectsFolder,
    startedAt: p.startedAt,
  }
}

/** The switches as every device sees them. */
export function publicSettings(s: ServerStorage["settings"], memoryBytes: number = os.totalmem()): ServerSettings {
  const { continueAfterSignIn, withCodex } = s.get()
  const workflows = s.workflows()
  return {
    allowedFolders: s.allowedFolders().slice(0, 100).map((f) => ({ ...f })), continueAfterSignIn, withCodex,
    sealed: s.isOn("sealed"), sealedHomeNetwork: s.isOn("sealedHomeNetwork"), sealedCommand: s.isOn("sealedCommand"), sealedLimit: s.limit(),
    isolatedNote: s.note(), ...(workflows ? { isolatedWorkflows: workflows } : {}), newestModel: s.isOn("newestModel"), agentsNoInternet: s.agentsNoInternet(),
    isolatedInternet: s.isolatedInternet(), isolatedRoom: s.isolatedRoom(memoryBytes),
  }
}
