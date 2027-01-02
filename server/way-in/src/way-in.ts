/**
 * The way in, put together: how a phone or a desktop gets to the server and proves who it is. What it needs of the host is handed in; what other
 * pieces need of it is on `WayIn` (NOTES.md).
 */
import type { ServerStorage } from "../../storage/src/index.ts"
import type { Address, WhoServes } from "../../codec/src/index.ts"
import { openAdminSocket } from "./admin.ts"
import { Connections } from "./connections.ts"
import { CLOSE } from "./close-codes.ts"
import type { Core } from "./core.ts"
import { cleanName, DeviceList } from "./devices.ts"
import { DevicesTold, type DevicesChanged } from "./devices-changed.ts"
import { createDoor, reservedPath } from "./door.ts"
import { ensureIdentity, identityFacts, type IdentityOutcome, type ServerIdentityNow } from "./identity.ts"
import { pairingLink } from "./link.ts"
import { Listener, type ListenFailure } from "./listener.ts"
import { Listeners } from "./listeners.ts"
import { addressesToTell, type Interfaces } from "./net-ranges.ts"
import type { Networks } from "./networks.ts"
import type { WayInNotice } from "./notices.ts"
import { ownerCommands } from "./owner-commands.ts"
import { Pairing } from "./pairing.ts"
import type { AppFile, Clock, OpenLive, ServerInfo, Timer, UseSpeechPass, FindTerminal } from "./ports.ts"
import { pairingQrText } from "./qr.ts"
import { RouteTable, type HttpRoute, type SocketRoute } from "./routes.ts"
import { OWNER } from "./says.ts"
import { routeForSound } from "./speech-channel.ts"
import { terminalRoute } from "./terminal-channel.ts"
import { ADDRESSES_HELD_MS, ADDRESSES_LOOK_MS, GOODBYES_LOOK_MS, GOODBYES_WAIT_MS, PORT_AGAIN_MS, SERVER_NAME_MAX_CHARS, SWEEP_MS, WAY_IN_PORT } from "./values.ts"

export interface WayInHost {
  clock: Clock
  timer: Timer
  /** The computer's network interfaces, as `os.networkInterfaces()` gives them. */
  interfaces(): Interfaces
  /** What the system says of them (`networksHere`); without it each counts as one that a phone can reach. */
  networks?(cards: Interfaces): Networks | null
  storage: ServerStorage
  /** The app file on offer now, or null. */
  appFile(): AppFile | null
  /** Where the owner is told things (the server's own screen and log). */
  tell(n: WayInNotice): void
  server: ServerInfo
  /** The way in's port, which the host keeps; `WAY_IN_PORT` unless given. 0 lets the system pick (tests); null: none is chosen, and it stays shut. */
  port?: number | null
  /** The address to bind; `::` (every address) unless given. */
  bindHost?: string
  /** The owner's socket (`$XDG_RUNTIME_DIR/nebrio-host/admin.sock`), or null for none. */
  adminSocketPath: string | null
  /** The live core's entry. */
  openLive: OpenLive
  /** The app's id on Android, for the pairing page's hand-over, and that of the build to try, for as long as this server offers that one. The owner's own, so neither has a value here. */
  androidPackage: string
  trialPackage?: string
  /** Where the released app is, in words, for the pairing page. */
  releasesPage?: string
  /** Tests only: who may connect, in place of PROTOCOL §1.1's ranges. */
  judgeSource?: (remote: string | undefined) => boolean
}

export type WayInStatus =
  | { kind: "off"; because: "no_port" | "not_started" | "owner" | "settings" | "stopped"; setting?: string }
  | { kind: "on"; port: number }
  | { kind: "failed"; port: number; why: ListenFailure | "identity" }

/** What `ServerFacts` takes from the way in. */
export interface WayInFacts {
  /** Absent while the server has none it can use. */
  identity: WhoServes | null
  addresses: Address[]
  statedAddress?: Address
}

export interface PairingShown {
  /** The code: shown on the owner's display and nowhere else. */
  code: string
  /** The pairing link (`link.ts`); the code is after `#`. */
  link: string
  /** The link as a QR code for a terminal. */
  qr: string
  expiresAt: number
  /** What the app's file must hash to (SHA-256). The pairing page shows the same. */
  appSha256: string | null
}

export interface WayIn {
  start(): Promise<WayInStatus>
  /** Stops everything; open connections close with `code` (the server restarts, by default). */
  stop(code?: number): Promise<void>
  status(): WayInStatus
  openUp(): Promise<WayInStatus>
  shutOff(): Promise<void>
  movePort(port: number): Promise<WayInStatus | { kind: "refused"; why: ListenFailure }>
  facts(): WayInFacts
  onFacts(fn: (f: WayInFacts) => void): () => void
  setStatedAddress(a: Address | null): Promise<void>
  connections: Connections
  devices: DeviceList
  /** Told each time `devices_changed` is to be sent, with what each device hears (PROTOCOL §3.3). */
  onDevicesChanged(fn: (c: DevicesChanged) => void): () => void
  showPairing(): { ok: true; shown: PairingShown } | { ok: false; says: string }
  closePairing(): void
  /** Whether a code is live (`HelloAnswer.pairing`). */
  pairingLive(): boolean
  addRoute(route: HttpRoute): void
  addSocketRoute(route: SocketRoute): void
  /**
   * Opens `/v1/take` for the passes of whoever answers `speech.pass`. Once; until then the path is unknown, so the feature `speech` is
   * offered only after this.
   */
  openSpeech(use: UseSpeechPass): void
  /** Opens `/v1/terminal` for the terminals of whoever calls this. Once; until then the path is unknown. */
  openTerminal(find: FindTerminal): void
}

export function createWayIn(host: WayInHost): WayIn {
  const tell = (n: WayInNotice): void => {
    try {
      host.tell(n)
    } catch {
      // where the owner is told isn't ours to fix
    }
  }
  const now = (): number => host.clock.now()
  const pairing = new Pairing({ now, tell })
  const connections = new Connections(host.timer)
  const devices = new DeviceList({ storage: host.storage, connections, tell })
  const devicesTold = new DevicesTold(devices, host.timer)
  const serverName = (): string => cleanName(host.server.name(), SERVER_NAME_MAX_CHARS, "this server")
  // In a container this computer's own addresses lead nowhere for a phone: only the one the owner names does (DESIGN §11.6).
  const ownAddressesReach = host.server.machine !== "container"
  const routes = new RouteTable()
  let identity: ServerIdentityNow | null = null
  let status: WayInStatus = { kind: "off", because: "not_started" }
  /** None is chosen (`no_port`) until the owner's `setup` names one. */
  let noPort = host.port === null
  let port = host.port ?? WAY_IN_PORT
  let listener: Listener | null = null
  let admin: { close(): Promise<void> } | null = null
  let addresses: Address[] = []
  const factListeners = new Listeners<WayInFacts>()
  /** What is looked at again and again: how to end each. */
  const looks: (() => void)[] = []

  const core: Core = {
    now,
    timer: host.timer,
    tell,
    storage: host.storage,
    pairing,
    connections,
    devices,
    routes,
    identity() {
      if (!identity) throw new Error("no identity")
      return identity
    },
    serverName,
    server: host.server,
    ownAddressesReach,
    appFile: () => {
      try {
        return host.appFile()
      } catch {
        return null
      }
    },
    openLive: host.openLive,
    androidPackage: host.androidPackage,
    ...(host.trialPackage === undefined ? {} : { trialPackage: host.trialPackage }),
    releasesPage: host.releasesPage ?? "the releases page of the Nebrio project",
  }
  const door = createDoor(core)

  const statedAddress = (): Address | null => {
    const stated = host.storage.settings.get().statedAddress
    return stated ? { host: stated.host, port: stated.port } : null
  }

  const facts = (): WayInFacts => {
    const f: WayInFacts = {
      identity: identity ? identityFacts(identity) : null,
      addresses: addresses.map((a) => ({ ...a })),
    }
    const stated = statedAddress()
    if (stated) f.statedAddress = stated
    return f
  }
  const factsChanged = (): void => factListeners.tell(facts())

  /** What the owner knows, and since when it has been otherwise. The first look tells what there is: only from then on can it have changed. */
  let known: string | null = null
  let otherwise: { hosts: string; since: number } | null = null
  const lookAtAddresses = (): void => {
    let next: Address[]
    try {
      const stated = statedAddress()
      const cards = ownAddressesReach ? host.interfaces() : {}
      next = ownAddressesReach ? addressesToTell(cards, listener?.port ?? port, host.networks?.(cards) ?? null) : stated ? [stated] : []
    } catch {
      next = []
    }
    // Devices hear of it at once, in which order they are to be tried too.
    if (JSON.stringify(next) !== JSON.stringify(addresses)) {
      addresses = next
      factsChanged()
    }
    const hosts = next.map((a) => a.host).sort().join(" ")
    // A computer that has just started is often in no network yet, and in a container the one address is the owner's own word.
    if (known === null && hosts !== "") known = hosts
    if (known === null || hosts === known || !ownAddressesReach) otherwise = null
    else if (otherwise?.hosts !== hosts) otherwise = { hosts, since: now() }
    else if (now() - otherwise.since >= ADDRESSES_HELD_MS) {
      known = hosts
      otherwise = null
      tell({ kind: "addresses_changed", count: next.length })
    }
  }

  const every = (ms: number, look: () => void): void => {
    let cancel = (): void => undefined
    const wait = (): void => {
      cancel = host.timer.after(ms, () => {
        wait()
        look()
      })
    }
    wait()
    looks.push(() => cancel())
  }

  /** Reads the identity, or makes what is due of it, and tells what is another by that. */
  const lookAtIdentity = async (): Promise<IdentityOutcome> => {
    const r = await ensureIdentity(host.storage.identity, now())
    if (!r.ok) return r
    const before = identity && identityFacts(identity)
    identity = r.identity
    for (const what of r.made) tell({ kind: "identity_made", what })
    if (r.made.includes("switched")) listener?.setIdentity(identity.current.keyPem, identity.current.certificateText)
    if (before && JSON.stringify(before) !== JSON.stringify(identityFacts(identity))) factsChanged()
    return r
  }

  /** `again`: a port that was somebody else's is tried once more, and only its opening is told. */
  const open = async (again = false): Promise<WayInStatus> => {
    if (noPort) {
      if (status.kind !== "off" || status.because !== "no_port") tell({ kind: "way_in_off", because: "no_port" })
      return (status = { kind: "off", because: "no_port" })
    }
    if (!identity) {
      status = { kind: "failed", port, why: "identity" }
      tell({ kind: "way_in_failed", port, why: "identity" })
      return status
    }
    if (!listener) {
      const o = { host: host.bindHost ?? "::", key: identity.current.keyPem, cert: identity.current.certificateText, clock: host.clock, timer: host.timer, door }
      listener = new Listener(host.judgeSource ? { ...o, judgeSource: host.judgeSource } : o)
    }
    const r = await listener.listen(port)
    if (!r.ok) {
      status = { kind: "failed", port, why: r.why }
      if (!again) tell({ kind: "way_in_failed", port, why: r.why })
      return status
    }
    status = { kind: "on", port: r.port }
    tell({ kind: "way_in_on", port: r.port })
    lookAtAddresses()
    return status
  }

  /** Lets nobody new in, says goodbye to everyone who is, and cuts whoever hasn't gone by then. */
  const closeEverything = async (code: number): Promise<void> => {
    listener?.stopAccepting()
    pairing.close()
    connections.closeAll(code)
    await new Promise<void>((resolve) => {
      const looks = setInterval(() => connections.count() === 0 && done(), GOODBYES_LOOK_MS)
      const longest = setTimeout(() => done(), GOODBYES_WAIT_MS)
      const done = (): void => {
        clearInterval(looks)
        clearTimeout(longest)
        resolve()
      }
    })
    listener?.close()
  }

  const wayIn: WayIn = {
    async start() {
      devicesTold.start()
      const r = await lookAtIdentity()
      if (!r.ok) tell({ kind: "identity_broken", why: r.why })
      if (host.adminSocketPath) {
        const a = await openAdminSocket(host.adminSocketPath, commands)
        if (a.ok) admin = a
        else tell({ kind: "admin_socket_failed", why: a.why })
      }
      every(ADDRESSES_LOOK_MS, lookAtAddresses)
      every(PORT_AGAIN_MS, () => {
        if (status.kind === "failed" && status.why === "port_in_use") void open(true)
      })
      every(SWEEP_MS, () => {
        connections.closeLapsed(now())
        pairing.sweep()
        devices.sweep(now()).catch(() => undefined) // a disk that refuses now is asked again at the next look
        void lookAtIdentity()
      })
      const { phoneWayIn, phoneWayInOffBecause } = host.storage.settings.get()
      if (!phoneWayIn) {
        const off = { because: "settings", ...(phoneWayInOffBecause === undefined ? {} : { setting: phoneWayInOffBecause }) } as const
        status = { kind: "off", ...off }
        tell({ kind: "way_in_off", ...off })
        lookAtAddresses()
        return status
      }
      return open()
    },

    async stop(code = CLOSE.restarting) {
      devicesTold.stop()
      for (const end of looks.splice(0)) end()
      await closeEverything(code)
      listener = null
      if (admin) await admin.close()
      admin = null
      status = { kind: "off", because: "stopped" }
    },

    status: () => status,

    async openUp() {
      await host.storage.settings.set("phoneWayIn", true)
      if (status.kind === "on") return status
      return open()
    },

    async shutOff() {
      // First off, then written down: a disk that refuses doesn't keep it open (SAFETY CS-20).
      status = { kind: "off", because: "owner" }
      await closeEverything(CLOSE.wayInOff)
      tell({ kind: "way_in_off", because: "owner" })
      await host.storage.settings.set("phoneWayIn", false)
    },

    async movePort(p) {
      if (!Number.isInteger(p) || p < 0 || p > 65535) return { kind: "refused", why: "other" }
      const from = listener?.port ?? port
      if (status.kind === "on" && listener) {
        const r = await listener.move(p)
        if (!r.ok) return { kind: "refused", why: r.why }
        port = r.port
        status = { kind: "on", port: r.port }
      } else {
        port = p
        noPort = false
        if ((status.kind === "failed" || (status.kind === "off" && status.because === "no_port")) && host.storage.settings.get().phoneWayIn) await open()
      }
      tell({ kind: "port_moved", from, to: port })
      lookAtAddresses()
      factsChanged()
      return status
    },

    facts,
    onFacts: (fn) => factListeners.add(fn),

    async setStatedAddress(a) {
      await host.storage.settings.set("statedAddress", a === null ? undefined : { host: a.host, port: a.port })
      lookAtAddresses()
      factsChanged()
    },

    connections,
    devices,
    onDevicesChanged: (fn) => devicesTold.onChange(fn),

    showPairing() {
      if (status.kind !== "on" || !identity) return { ok: false, says: OWNER.wayInOff }
      const stated = statedAddress()
      if (addresses.length === 0 && !stated) return { ok: false, says: OWNER.noAddress }
      const { code, expiresAt } = pairing.show()
      const link = pairingLink({ proof: identity.current.facts.fingerprint, code, direct: addresses, stated, name: serverName() })!
      return { ok: true, shown: { code, link, qr: pairingQrText(link), expiresAt, appSha256: core.appFile()?.offer.sha256 ?? null } }
    },
    closePairing: () => pairing.close(),
    pairingLive: () => pairing.live(),

    addRoute(route) {
      routes.addHttp(route, reservedPath)
    },
    addSocketRoute(route) {
      routes.addSocket(route, reservedPath)
    },
    openSpeech(use) {
      routes.addSocket(routeForSound(use), () => false)
    },
    openTerminal(find) {
      routes.addSocket(terminalRoute(find), reservedPath)
    },
  }

  const commands = ownerCommands({
    wayIn, pairing, serverName,
    storage: host.storage,
    counts: () => {
      const { open, refused } = listener?.counts() ?? { open: 0, refused: 0 }
      return { open, refused }
    },
    listReloaded: () => devicesTold.now(),
  })
  return wayIn
}
