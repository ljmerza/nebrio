/**
 * The way in: how a phone or a desktop gets to the server and proves who it is. NOTES.md says how other parts use it.
 */
export { createWayIn, type PairingShown, type WayIn, type WayInFacts, type WayInHost, type WayInStatus } from "./way-in.ts"
export type { AppFile, Clock, LiveEnd, LiveSocket, OpenLive, ServerInfo, Timer, UseSpeechPass, WhichTerminal } from "./ports.ts"
export { CLOSE, closeWords } from "./close-codes.ts"
export type { Connections } from "./connections.ts"
export { cleanName, type DeviceChange, type DeviceList, type DeviceListingRead, type ListBrokenWhy } from "./devices.ts"
export type { DevicesChanged } from "./devices-changed.ts"
export { BodyTooLarge } from "./http.ts"
export { addressesToTell, hostPort, isAllowedSource, readAddress, type Interfaces } from "./net-ranges.ts"
export { networksHere, type Networks } from "./networks.ts"
export { wayInWords, type WayInNotice } from "./notices.ts"
export type { HttpRoute, JudgedRequest, Method, Reply, RequestDevice, SocketRoute, Takes } from "./routes.ts"
export { CODE_LASTS, NOT_THE_MAKERS, REMOVAL_CHECKLIST } from "./says.ts"
export { LOOPBACK_PORT, PASS_LIFE_MS, WAY_IN_PORT, WEB_LINKS_PORT } from "./values.ts"
