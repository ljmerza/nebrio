/**
 * What the parts of the way in share while it runs: put together by `way-in.ts`, used by the door.
 */
import type { ServerStorage } from "../../storage/src/index.ts"
import type { Connections } from "./connections.ts"
import type { DeviceList } from "./devices.ts"
import type { ServerIdentityNow } from "./identity.ts"
import type { WayInNotice } from "./notices.ts"
import type { Pairing } from "./pairing.ts"
import type { AppFile, OpenLive, ServerInfo, Timer } from "./ports.ts"
import type { RouteTable } from "./routes.ts"

export interface Core {
  now(): number
  timer: Timer
  tell(n: WayInNotice): void
  storage: ServerStorage
  pairing: Pairing
  connections: Connections
  devices: DeviceList
  routes: RouteTable
  identity(): ServerIdentityNow
  /** The server's name, cleaned: a name from outside, whoever gave it to the computer. */
  serverName(): string
  server: ServerInfo
  /** Whether this computer's own addresses are of use to a phone; a container's aren't (DESIGN §11.6). */
  ownAddressesReach: boolean
  appFile(): AppFile | null
  openLive: OpenLive
  androidPackage: string
  trialPackage?: string
  releasesPage: string
}
