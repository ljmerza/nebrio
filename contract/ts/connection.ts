/**
 * Connection part: what the app learns before trust (HTTP), pairing, the certificate, and the facts about a server
 * that every screen shares (PROTOCOL.md §2, §6.1). The app's side of the same facts is `nebrio.model.connection`.
 */
import { obj, str, int, bool, open, arr, nullable, lit, union, byFlag, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, type At, type ServerId, type DeviceId, type AppMark } from "./common.ts"
import { isolatedWorkflows, type IsolatedWorkflows } from "./turned.ts"
import { readSealedLimit, isolatedNotes, type SealedLimit, type IsolatedNote } from "./sealed-work.ts"
import { readRoomSettings, type RoomSettings } from "./room.ts"

/** The protocol version this design describes. */
export const PROTOCOL = 1

// ---------------------------------------------------------------------------------------------------------------------
// Before trust: GET /v1/hello (no client certificate needed; pinned server certificate).

/** The app on offer from this server, or null when it has none. */
export interface AppOffer {
  /** The person-facing version name, e.g. "1.0.0". */
  version: string
  /** Android's version code; the app compares this with its own. Higher means newer. */
  versionCode: number
  /** Size in bytes, when the server knows it. */
  size?: number
  /** The file's SHA-256 in small hex letters. The display with the pairing code shows it too, for whoever compares. */
  sha256: string
  /** Where the server got it: the project's releases, or a newer file the owner placed there. */
  source: "placed_by_owner" | "release" | Unlisted
  /** It is the build to try, which is an app of its own with an id of its own: only such an app takes it, and that one takes no other. */
  trial?: true
}
export const readAppOffer: Reader<AppOffer> = obj(
  { version: str({ max: 40 }), versionCode: int({ min: 1 }), sha256: str({ min: 64, max: 64 }), source: open(["placed_by_owner", "release"] as const) },
  { size: int({ min: 0 }), trial: lit(true) },
) as Reader<AppOffer>

/** Kinds of computer. Decides wording ("your Mac") and some offers. */
export type MachineKind = "cloud_machine" | "container" | "linux" | "linux_under_windows" | "mac" | "other"
const machineKinds = ["cloud_machine", "container", "linux", "linux_under_windows", "mac", "other"] as const

/** Answer to GET /v1/hello. Sent to anyone who reaches the phone listener and completes TLS. */
export interface HelloAnswer {
  product: "nebrio"
  /** Protocol versions this server speaks. The app speaks [1]. */
  speaks: number[]
  /** The server's own name for itself, as a claim for display. */
  name: string
  serverId: ServerId
  machine: MachineKind | Unlisted
  /** The server's release, e.g. "1.0.0". */
  version: string
  appOffer: AppOffer | null
  /** Whether a pairing code is on display right now. Tells the app to say "run the command again" before sending a code. */
  pairing: boolean
}
export const readHelloAnswer: Reader<HelloAnswer> = obj({
  product: lit("nebrio"),
  speaks: arr(int({ min: 1 }), { max: 16 }),
  name: str({ max: 200 }),
  serverId: str({ max: 64 }),
  machine: open(machineKinds),
  version: str({ max: 40 }),
  appOffer: nullable(readAppOffer),
  pairing: bool(),
}) as Reader<HelloAnswer>

// ---------------------------------------------------------------------------------------------------------------------
// Pairing: POST /v1/join (pinned TLS, opened with a certificate the app made itself for the device's key).

export type Platform = "android" | "desktop"

export interface PairRequest {
  protocol: 1
  /** The one-time code from the link. This body is the only place it ever travels; neither side logs it. */
  code: string
  /** What the device says of itself. Which device it is, its key has said already: the one the connection was opened with. */
  device: {
    /**
     * Read only when the key is new to the server: it then drops the entry on its list that came with this mark, whose key nobody has any more.
     * Always 20 characters, `app-` and 16 hexadecimal digits; drawn once and left alone until the app is taken off the device.
     */
    appMark: AppMark
    /** The device's name for itself, as its person set it. */
    name: string
    model: string
    platform: Platform | Unlisted
  }
}
export const readPairRequest: Reader<PairRequest> = obj({
  protocol: lit(1),
  code: str({ min: 16, max: 64 }),
  device: obj({ appMark: str({ min: 20, max: 20 }), name: str({ min: 1, max: 72 }), model: str({ max: 72 }), platform: open(["android", "desktop"] as const) }),
}) as Reader<PairRequest>

/** The device's certificate, for the key its connection was opened with: in the answer to a pairing, and whenever it asks for the next one. */
export interface DeviceCertificate {
  /** DER, in base64 with the standard letters. Issued by the server's own certificate; lasts 180 days. */
  certificate: string
  notAfter: At
  /** When the app should ask for the next one by itself (60 days before `notAfter`). */
  renewFrom: At
}

/** The device is in: everything it needs is here, and nothing has to follow. */
export interface PairAnswer extends DeviceCertificate {
  serverId: ServerId
  /** The server's current name for itself. */
  name: string
  /** What it had before, where the same key was listed already. */
  deviceId: DeviceId
  /** The entry that went, where this installation was listed with another key. */
  replaced?: DeviceId
}
const certificateFields = { certificate: str({ max: 4096 }), notAfter: readAt, renewFrom: readAt }
export const readPairAnswer: Reader<PairAnswer> = obj(
  { serverId: str({ max: 64 }), name: str({ max: 200 }), deviceId: str({ max: 64 }), ...certificateFields },
  { replaced: str({ max: 64 }) },
) as Reader<PairAnswer>

/** Answer to POST /v1/certificate, which has no body: whose certificate is wanted the connection has proved. */
export type CertificateAnswer = DeviceCertificate
export const readCertificateAnswer: Reader<CertificateAnswer> = obj(certificateFields) as Reader<CertificateAnswer>

// ---------------------------------------------------------------------------------------------------------------------
// Uploads and app logs (HTTP, binary bodies; JSON answers).

/** Answer to PUT /v1/uploads/{uploadId}. */
export interface UploadAnswer {
  uploadId: string
  /** The cleaned, shortened name the server will use when mentioning it. The sender's name never chooses where it goes. */
  name: string
  size: number
  /** Kept until then, or longer while a waiting message needs it. */
  keptUntil: At
  /** The server judged it a picture by its content. */
  picture: boolean
}
export const readUploadAnswer: Reader<UploadAnswer> = obj({ uploadId: str({ max: 64 }), name: str({ max: 72 }), size: int({ min: 1 }), keptUntil: readAt, picture: bool() }) as Reader<UploadAnswer>

/** Answer to POST /v1/app-logs. */
export interface AppLogAnswer {
  /** The full path on the server where the file now is, for the person to copy and give to an agent. */
  savedAt: string
  size: number
}
export const readAppLogAnswer: Reader<AppLogAnswer> = obj({ savedAt: str(), size: int({ min: 0 }) }) as Reader<AppLogAnswer>

// ---------------------------------------------------------------------------------------------------------------------
// Facts about the server, carried in the snapshot and in `server_changed`.

export interface Address {
  /** IPv4 dotted, IPv6 without brackets, or a host name (stated addresses only). */
  host: string
  port: number
}
export const readAddress: Reader<Address> = obj({ host: str({ max: 253 }), port: int({ min: 1, max: 65535 }) }) as Reader<Address>

/** The server's identity: the certificate a phone pins. */
export interface WhoServes {
  /** The certificate's fingerprint, by which this server is known: its DER hashed with SHA-256, in hex. */
  fingerprint: string
  notAfter: At
  /**
   * The certificate the server will move to before this one lapses (made ahead: 2 years before; switched to 30 days before). Learnt only over an
   * authenticated connection; the app adds it to its pins so that trust carries over without pairing again.
   */
  successor?: { fingerprint: string; notBefore: At; notAfter: At }
}
export const readWhoServes: Reader<WhoServes> = obj(
  { fingerprint: str({ min: 64, max: 64 }), notAfter: readAt },
  { successor: obj({ fingerprint: str({ min: 64, max: 64 }), notBefore: readAt, notAfter: readAt }) },
) as Reader<WhoServes>

/** The battery of a Mac or a Linux laptop. Absent from `ServerFacts` = not read yet; `none` = this machine has no battery to speak of. */
export type Battery =
  | { kind: "none" }
  | {
      kind: "reading"
      /** Whole percent. */
      percent: number
      power: "charging" | "on_battery" | "plugged_not_charging" | Unlisted
      /** The charge is enough for about this long, in minutes, steadied over a few; absent when the computer has no estimate yet. */
      enoughForMinutes?: number
      readAt: At
    }
export const readBattery: Reader<Battery | Unrecognised<string>> = union("kind", {
  none: obj({ kind: lit("none") }),
  reading: obj(
    { kind: lit("reading"), percent: int({ min: 0, max: 100 }), power: open(["charging", "on_battery", "plugged_not_charging"] as const), readAt: readAt },
    { enoughForMinutes: int({ min: 0 }) },
  ),
} as never)

/** Why sealed sessions can't run here. `container`: the server itself lives in one; a container program isn't missing, and none is advised (DESIGN.md §11.6). */
export type SealedImpossible = "cannot_isolate_network" | "container" | "no_container_tool" | "not_linux" | "turned_off" | Unlisted

/** What this machine can do, so that nothing is offered and then refused. */
export interface MachineCan {
  /** Whether `signin.on_computer` may be offered, the way in which no code is carried over: whoever is at the computer finishes the sign-in there. Only a Mac has it. */
  signInOnScreen: boolean
  /** The computer may go to sleep by itself (a laptop, or sleep settings on). Absent: not known. Lets an offline phone say "may be asleep". */
  maySleep?: boolean
  /** Sealed sessions: possible, or why not. */
  sealed?: { possible: true; homeNetworkPossible: boolean } | { possible: false; why: SealedImpossible }
}
export const readMachineCan: Reader<MachineCan> = obj(
  { signInOnScreen: bool() },
  {
    maySleep: bool(),
    sealed: byFlag(
      "possible",
      obj({ possible: lit(true), homeNetworkPossible: bool() }),
      obj({ possible: lit(false), why: open(["cannot_isolate_network", "container", "no_container_tool", "not_linux", "turned_off"] as const) }),
    ),
  },
) as Reader<MachineCan>

/** Named features a server supports. An app hides or explains what its server lacks (PROTOCOL.md §7). */
export type Feature =
  | "activity_report" | "agent_setup" | "agent_update" | "allowed_folders" | "app_logs" | "codex" | "continue_after_signin"
  | "edit_queued" | "go_back" | "health" | "move_agent" | "move_provider" | "providers"
  | "refused_calls" | "scheduled_messages" | "sealed" | "search" | "self_update" | "server_log" | "side_questions"
  | "terminal" | "web_pages"
  // A server's agent may offer a prompt after a turn; an isolated session may reach less, only the places named (with its
  // choices), push its work, keep old copies and packages, and have a browser of its own, where this computer can do it.
  | "after_turn_prompts" | "isolated_browser" | "isolated_by_itself" | "isolated_choices" | "isolated_kept" | "isolated_push" | "sealed_less"
  // The switch for the internet of isolated sessions; how much disk and memory one may take, and waiting for memory.
  | "isolated_internet" | "isolated_room"
  // one list of what Claude Code runs on
  | "runs_on"
  // A switch that keeps an agent current by itself; the same for GitHub's Copilot CLI.
  | "agent_upkeep" | "copilot"

/** One complete description of the server. Replaced whole on change. */
export interface ServerFacts {
  serverId: ServerId
  /** Its latest name for itself. */
  name: string
  machine: MachineKind | Unlisted
  /** Its release, e.g. "1.0.0". */
  version: string
  speaks: number[]
  identity: WhoServes
  /** Every address it can be reached at from its own network, minus loopback and those no phone could use. */
  addresses: Address[]
  /** The address the owner stated to give out, when the server sits behind something that hides its own. */
  statedAddress?: Address
  /** Absent: not read yet. */
  battery?: Battery
  features: (Feature | Unlisted)[]
  can: MachineCan
  /** Where the agents' work lies together: a project made from an app begins as a folder in here, and an app may look around in it without a yes. */
  projectsFolder: string
  /** When the server program started (bootId changes with it). */
  startedAt: At
  /** The server's time zone (IANA name, e.g. "Europe/London"): repeating times are kept in it. Absent: not known. */
  timeZone?: string
}
/** Every feature word this version knows, for check.ts and for writers. */
export const FEATURES = ["activity_report", "after_turn_prompts", "agent_setup", "agent_update", "agent_upkeep", "allowed_folders", "app_logs", "codex", "continue_after_signin", "copilot", "edit_queued", "go_back", "health", "isolated_browser", "isolated_by_itself", "isolated_choices", "isolated_internet", "isolated_kept", "isolated_push", "isolated_room", "move_agent", "move_provider", "providers", "refused_calls", "runs_on", "scheduled_messages", "sealed", "sealed_less", "search", "self_update", "server_log", "side_questions", "terminal", "web_pages"] as const

export const readServerFacts: Reader<ServerFacts> = obj(
  {
    serverId: str({ max: 64 }),
    name: str({ max: 200 }),
    machine: open(machineKinds),
    version: str({ max: 40 }),
    speaks: arr(int({ min: 1 }), { max: 16 }),
    identity: readWhoServes,
    addresses: arr(readAddress, { max: 64 }),
    features: arr(open(["activity_report", "after_turn_prompts", "agent_setup", "agent_update", "agent_upkeep", "allowed_folders", "app_logs", "codex", "continue_after_signin", "copilot", "edit_queued", "go_back", "health", "isolated_browser", "isolated_by_itself", "isolated_choices", "isolated_internet", "isolated_kept", "isolated_push", "isolated_room", "move_agent", "move_provider", "providers", "refused_calls", "runs_on", "scheduled_messages", "sealed", "sealed_less", "search", "self_update", "server_log", "side_questions", "terminal", "web_pages"] as const), { max: 200 }),
    can: readMachineCan,
    projectsFolder: str(),
    startedAt: readAt,
  },
  { statedAddress: readAddress, battery: readBattery, timeZone: str({ max: 64 }) },
) as Reader<ServerFacts>

/** One folder with a yes (PROTOCOL.md §6.7): it, and whatever lies in it that isn't closed. */
export interface AllowedFolder {
  /** Where it really is, every link followed. */
  folder: string
  since: At
  /** The device the yes came from, by the name it had then. */
  deviceName: string
}
export const readAllowedFolder: Reader<AllowedFolder> = obj({ folder: str(), since: readAt, deviceName: str({ max: 200 }) })

/** Server-wide switches that every device sees change. */
export interface ServerSettings {
  /** Folders beside the projects folder that every paired device may look into, by the alphabet of their paths; a yes for each. Empty at first. */
  allowedFolders: AllowedFolder[]
  /** Absent on servers without the feature. */
  continueAfterSignIn?: boolean
  /** Whether Nebrio uses Codex on this server. Absent on servers without the feature. */
  withCodex?: boolean
  /** Sealed sessions may be started on this server. Off at first; on only from a paired device with a yes. */
  sealed?: boolean
  /** Sealed sessions may be given the home network as well (each start still asks). */
  sealedHomeNetwork?: boolean
  /** A sealed session may be started by a command on the computer. On only from a paired device with a yes. */
  sealedCommand?: boolean
  /** How many isolated sessions started by a command may run at once. */
  sealedLimit?: SealedLimit | Unrecognised<string>
  /** What new sessions are told about isolated ones. */
  isolatedNote?: IsolatedNote | Unlisted
  /** With `isolatedNote` `always`: what becomes of the agent's own workflows, whose agents can't be turned into isolated sessions. Absent: a server without `isolated_by_itself`. */
  isolatedWorkflows?: IsolatedWorkflows | Unlisted
  /** A session on the agent's standard model moves to what that is now when it is restarted. Off at first. */
  newestModel?: boolean
  /** Every isolated session an agent starts has no internet. Off at first. Absent: a server without `sealed_less`. While `isolatedInternet` is `false` it changes nothing: none has it. */
  agentsNoInternet?: boolean
  /**
   * Isolated sessions may reach more than their agent's maker: the internet, places on a list, the home network. `false` at first; on only with a yes. While it
   * is `false` a start is `less` with `maker_only`, whoever makes it. Absent: a server without `isolated_internet`, where each start chooses.
   */
  isolatedInternet?: boolean
  /** How much disk and memory each may take. Absent: a server without `isolated_room`. */
  isolatedRoom?: RoomSettings
}
export const readServerSettings: Reader<ServerSettings> = obj(
  { allowedFolders: arr(readAllowedFolder, { max: 100 }) },
  { continueAfterSignIn: bool(), withCodex: bool(), sealed: bool(), sealedHomeNetwork: bool(), sealedCommand: bool(), sealedLimit: readSealedLimit, isolatedNote: open(isolatedNotes), isolatedWorkflows: open(isolatedWorkflows), newestModel: bool(), agentsNoInternet: bool(), isolatedInternet: bool(), isolatedRoom: readRoomSettings },
) as Reader<ServerSettings>

/** What the server found in one of its own files at its start, or while it ran (STORAGE.md §1, SAFETY NS-10). */
export interface ServerNotice {
  /** `changed_outside`: not by Nebrio; what it guards was put back to the narrower. `internet_off`: since the update to this version isolated sessions have no internet until it is turned on. `set_aside`: it couldn't be read. `newer_version`: a later Nebrio wrote it. `not_sent`: a part of something couldn't be sent to the devices, and the rest was. */
  kind: "changed_outside" | "internet_off" | "newer_version" | "not_sent" | "set_aside" | Unlisted
  /** The server's sentence, whole: what it was and what is off or gone because of it. */
  says: string
  at: At
}
export const readServerNotice: Reader<ServerNotice> = obj({ kind: open(["changed_outside", "internet_off", "newer_version", "not_sent", "set_aside"] as const), says: str({ max: 500 }), at: readAt }) as Reader<ServerNotice>

/** A paired device, as listed on the server and shown on every device's server page. */
export interface DeviceListing {
  deviceId: DeviceId
  name: string
  model: string
  platform: Platform | Unlisted
  pairedAt: At
  /** Absent: never connected since pairing. */
  lastConnectedAt?: At
  connectedNow: boolean
  /** The device reading this. */
  thisDevice: boolean
}
export const readDeviceListing: Reader<DeviceListing> = obj(
  { deviceId: str(), name: str({ max: 72 }), model: str({ max: 72 }), platform: open(["android", "desktop"] as const), pairedAt: readAt, connectedNow: bool(), thisDevice: bool() },
  { lastConnectedAt: readAt },
) as Reader<DeviceListing>

/** Why this installation can't update itself, and the sentence saying how to instead. `not_published`: the program knows no address of its releases yet. `system_package`: it came as a package of the system's, which only an administrator changes. */
export type SelfUpdateImpossible = "container" | "mac" | "not_a_service" | "not_published" | "source_checkout" | "system_package" | Unlisted

/** The server's own updating. */
export interface ServerUpdate {
  switch: { available: true; on: boolean } | { available: false; why: SelfUpdateImpossible; howToUpdate: string }
  now: "checking" | "downloading" | "idle" | "installing" | "putting_back" | "restarting" | Unlisted
  /** The last update that went in. Absent: none yet. */
  last?: { from: string; to: string; at: At }
  /** A release that failed to go in. Absent: nothing has gone wrong. */
  failure?: {
    /** Absent: no release was come to, because the address of the releases is itself wrong (SAFETY TS-124); `says` tells so. */
    release?: string
    /** Nothing to do: `no_connection`, `bad_release`, `did_not_start`. To be mended at the computer: the others (PROTOCOL.md §6.10). */
    why: "bad_release" | "computer_too_old" | "did_not_start" | "no_connection" | "no_room" | "not_permitted" | Unlisted
    /** The server's own sentence. */
    says: string
    at: At
    /** Next attempt, or null when it has given up on it. */
    nextTryAt: At | null
  }
  /** When it last looked for a release. */
  lastLookedAt?: At
}
export const readServerUpdate: Reader<ServerUpdate> = obj(
  {
    switch: byFlag(
      "available",
      obj({ available: lit(true), on: bool() }),
      obj({ available: lit(false), why: open(["container", "mac", "not_a_service", "not_published", "source_checkout", "system_package"] as const), howToUpdate: str() }),
    ),
    now: open(["checking", "downloading", "idle", "installing", "putting_back", "restarting"] as const),
  },
  {
    last: obj({ from: str(), to: str(), at: readAt }),
    failure: obj({
      why: open(["bad_release", "computer_too_old", "did_not_start", "no_connection", "no_room", "not_permitted"] as const),
      says: str(),
      at: readAt,
      nextTryAt: nullable(readAt),
    }, { release: str() }),
    lastLookedAt: readAt,
  },
) as Reader<ServerUpdate>

/** The server's own debug log: switched from the app, never read by it. */
export interface ServerLogState {
  on: boolean
  /** When it ends by itself (1 day after it was switched on). Present when on. */
  endsAt?: At
  /** Its size on disk now, in bytes. */
  size: number
}
export const readServerLogState: Reader<ServerLogState> = obj({ on: bool(), size: int({ min: 0 }) }, { endsAt: readAt }) as Reader<ServerLogState>

// ---------------------------------------------------------------------------------------------------------------------
// What's new in a version, readable before updating.

/** One release's notes, as its publisher wrote them (Markdown). Shown as the publisher's words; links open only after the whole address is seen. */
export interface ReleaseNote {
  version: string
  /** When it was published, when known. */
  at?: At
  markdown: string
  /** Cut at 20,000 characters. */
  cut: boolean
}
export const readReleaseNote: Reader<ReleaseNote> = obj({ version: str({ max: 40 }), markdown: str({ max: 20_000 }), cut: bool() }, { at: readAt }) as Reader<ReleaseNote>
