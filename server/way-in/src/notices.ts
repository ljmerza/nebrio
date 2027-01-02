/**
 * What the owner is told, on the server's own screen and in its log: typed, with fixed words. A notice holds ids, ports, the addresses of sources
 * and counts, and never a code, a key, a device's name or anything a device sent (SAFETY CS-12, CS-15, CS-55, CS-58; DESIGN §6.6).
 */
import type { AdminOpen } from "./admin.ts"
import type { IdentityOutcome, IdentityStep } from "./identity.ts"
import type { RemovedBy } from "./devices.ts"
import type { ListenFailure } from "./listener.ts"
import { WAY_IN_PORT } from "./values.ts"

type WhyNot<T> = Extract<T, { ok: false }> extends { why: infer W } ? W : never

export type WayInNotice =
  | { kind: "way_in_on"; port: number }
  /** `setting`: why the settings have it off, a word (`phoneWayInOffBecause`). */
  | { kind: "way_in_off"; because: "no_port" | "owner" | "settings"; setting?: string }
  | { kind: "way_in_failed"; port: number; why: ListenFailure | "identity" }
  | { kind: "port_moved"; from: number; to: number }
  | { kind: "addresses_changed"; count: number }
  | { kind: "pairing_refused"; source: string; cause: string; notNotedBefore: number }
  | { kind: "device_paired"; deviceId: string; replaced?: string }
  | { kind: "all_devices_removed" }
  | { kind: "device_removed"; deviceId: string; by: RemovedBy }
  | { kind: "device_renamed"; deviceId: string }
  | { kind: "certificate_issued"; deviceId: string }
  | { kind: "identity_made"; what: IdentityStep }
  | { kind: "identity_broken"; why: WhyNot<IdentityOutcome> }
  | { kind: "device_list_unwritable"; deviceId: string }
  | { kind: "admin_socket_failed"; why: WhyNot<AdminOpen> }

type Of<K extends WayInNotice["kind"]> = Extract<WayInNotice, { kind: K }>

const REFUSED_FOR: Partial<Record<string, string>> = {
  code_spent: "a code that had run out or was used already",
  code_wrong: "a wrong code",
  no_code_showing: "no code on display",
  too_many_codes: "one wrong code after another",
}

const FAILED_FOR: Record<Of<"way_in_failed">["why"], (port: number) => string> = {
  identity: () => ": the server's certificate can't be read. Everything else runs.",
  no_permission: (port) => `: port ${port} isn't allowed. Everything else runs; \`nebrio setup --port <first>\` sets another.`,
  other: (port) => ` at port ${port}. Everything else runs.`,
  port_in_use: (port) => `: port ${port} is in use. Everything else runs, and it is tried again by itself; \`nebrio doctor\` says who has it.`,
}

const MADE: Record<IdentityStep, string> = {
  certificate: "This server made its certificate.",
  server_id: "This server has a new identity.",
  successor: "This server made the certificate that will follow its current one; connected devices are told.",
  switched: "This server moved to its next certificate.",
}

const NO_SOCKET: Record<Of<"admin_socket_failed">["why"], string> = {
  in_use: "The command socket wasn't opened: another server has it.",
  other: "The command socket couldn't be opened.",
  path_too_long: "The command socket wasn't opened: the path of its folder is too long for one.",
  unsafe_folder: "The command socket wasn't opened: its folder can be reached by other users.",
}

function offWords({ because, setting }: Of<"way_in_off">): string {
  if (because === "owner") return "The way in for phones is off."
  if (because === "no_port") return "The way in for phones is shut: which ports this server has isn't written down any more. `nebrio setup` mends that."
  return setting === "container"
    ? `The way in for phones is off, because this server runs in a container. Publish port ${WAY_IN_PORT} and name the address phones shall use, then turn it on.`
    : "The way in for phones is off, as the settings say. Turn it on when you want it."
}

const SAID: { [K in WayInNotice["kind"]]: (n: Of<K>) => string } = {
  addresses_changed: (n) => n.count === 0
    ? "No phone can reach this computer now: it is in no network that one could share with it."
    : "Phones reach this computer another way than before. Those that are connected know it already, and `nebrio status` names the addresses.",
  admin_socket_failed: (n) => NO_SOCKET[n.why],
  all_devices_removed: () => "Every device was unpaired.",
  certificate_issued: (n) => `Device ${n.deviceId} has a new certificate.`,
  device_list_unwritable: (n) => `The device list couldn't be written, so device ${n.deviceId} wasn't changed. Try again.`,
  device_paired: (n) => `Device ${n.deviceId} was paired${n.replaced ? `, replacing ${n.replaced}` : ""}.`,
  device_removed: (n) => n.by === "never_came"
    ? `Device ${n.deviceId} was paired more than a day ago and has never connected, so it was removed. Whoever has it can pair it again.`
    : `Device ${n.deviceId} ${n.by === "itself" ? "asked to be forgotten and " : ""}was removed.`,
  device_renamed: (n) => `Device ${n.deviceId} was renamed.`,
  identity_broken: () => "The server's identity (its key, certificate or id) can't be used. It was left as it is; the way in for phones stays off until it is repaired.",
  identity_made: (n) => MADE[n.what],
  pairing_refused: (n) => `A pairing attempt from ${n.source} was refused: ${REFUSED_FOR[n.cause] ?? "refused"}${n.notNotedBefore > 0 ? ` (${n.notNotedBefore} more not noted since the last line)` : ""}.`,
  port_moved: (n) => `The way in for phones moved from port ${n.from} to port ${n.to}.`,
  way_in_failed: (n) => `The way in for phones couldn't start${FAILED_FOR[n.why](n.port)}`,
  way_in_off: offWords,
  way_in_on: (n) => `The way in for phones is on, at port ${n.port}.`,
}

export const wayInWords = <K extends WayInNotice["kind"]>(n: Of<K>): string => (SAID[n.kind as K] as (n: Of<K>) => string)(n)
