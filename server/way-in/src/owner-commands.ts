/**
 * What the owner can ask on their socket (`admin.ts`), a function for each command. Every answer has `ok`, and with `false` a sentence for them.
 */
import type { ServerStorage } from "../../storage/src/index.ts"
import type { AdminRun, AdminSession } from "./admin.ts"
import type { ListBrokenWhy } from "./devices.ts"
import { hostPort } from "./net-ranges.ts"
import type { Pairing } from "./pairing.ts"
import { besideTheCode, CODE_OVER, OWNER, REMOVAL_CHECKLIST } from "./says.ts"
import { CODE_LIFE_MS, HOST_NAME_MAX_CHARS, MINUTE } from "./values.ts"
import type { WayIn } from "./way-in.ts"

export interface OwnerCommandsNeed {
  wayIn: WayIn
  pairing: Pairing
  storage: ServerStorage
  serverName(): string
  /** Connections open now, and those turned away since the start. */
  counts(): { open: number; refused: number }
  /** The list was read anew: whoever is connected is told it. */
  listReloaded(): void
}

type Answer = Record<string, unknown>
const no = (says: string): Answer => ({ ok: false, says })

/** A name or an address as `host:port` may hold it. */
const HOST = new RegExp(`^[A-Za-z0-9.:-]{1,${HOST_NAME_MAX_CHARS}}$`)
const isPort = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 65535

export function ownerCommands({ wayIn, pairing, storage, serverName, counts, listReloaded }: OwnerCommandsNeed): AdminRun {
  const { devices, connections } = wayIn
  const listBroken = (why: ListBrokenWhy): Answer => no(OWNER.devicesUnreadable(why))
  /** The same after a change that couldn't be made for it. */
  const listBrokenNow = (): Answer => {
    const { status } = storage.devices
    return listBroken(status.kind === "broken" ? status.why : "unreadable")
  }

  /**
   * Shows a code and goes on until it has been used or is over: then one last line, `paired` or `code_over` with why, after which the connection is
   * ended. The code lives no longer than its display (SAFETY CS-11).
   */
  function pair(session: AdminSession): Answer | null {
    const showing = wayIn.showPairing() // whoever showed one before has been told by now that this one took over
    if (!showing.ok) return no(showing.says)
    const { code, link, qr, expiresAt, appSha256 } = showing.shown
    const mine = pairing.current()!
    session.send({ ok: true, kind: "code", code, link, qr, expiresAt, minutes: CODE_LIFE_MS / MINUTE, appSha256, says: besideTheCode(serverName(), appSha256) })

    const deaf = pairing.onDisplay((e) => {
      if (e.id !== mine) return
      deaf()
      if (e.kind === "over") session.send({ kind: "code_over", because: e.because, says: CODE_OVER[e.because] })
      else {
        const { name = "", model = "" } = devices.listing(e.deviceId, null) ?? {}
        session.send({ kind: "paired", deviceId: e.deviceId, name, model, ...(e.replaced === undefined ? {} : { replaced: e.replaced, replacedName: e.replacedName }) })
      }
      session.end()
    })
    session.onClose(() => {
      deaf()
      pairing.close("display_closed", mine)
    })
    return null
  }

  const commands: Record<string, (command: Record<string, unknown>, session: AdminSession) => Answer | null | Promise<Answer>> = {
    devices() {
      const list = devices.listFor(null)
      return list.kind === "ok" ? { ok: true, devices: list.devices, broken: false } : { ...listBroken(list.why), deviceList: "broken", deviceListWhy: list.why }
    },

    pair: (_command, session) => pair(session),

    pair_stop() {
      pairing.close()
      return { ok: true }
    },

    async port({ port }) {
      if (typeof port !== "number") return no(OWNER.givePort)
      const moved = await wayIn.movePort(port)
      if (moved.kind === "refused") return no(moved.why === "port_in_use" ? OWNER.portInUse : OWNER.portUnusable)
      return { ok: true, wayIn: moved }
    },

    async reload_devices() {
      await storage.devices.reload()
      listReloaded()
      return { ok: true, deviceList: storage.devices.status.kind === "broken" ? "broken" : "ok" }
    },

    async remove({ deviceId }) {
      if (typeof deviceId !== "string") return no(OWNER.nameDevice)
      const done = await devices.remove(deviceId, "owner")
      if (done === "broken") return listBrokenNow()
      return done === "gone" ? no(OWNER.noSuchDevice) : { ok: true, checklist: REMOVAL_CHECKLIST }
    },

    async rename({ deviceId, name }) {
      if (typeof deviceId !== "string" || typeof name !== "string") return no(OWNER.nameDeviceAndName)
      const done = await devices.rename(deviceId, name)
      if (done === "broken") return listBrokenNow()
      return done === "gone" ? no(OWNER.noSuchDevice) : { ok: true }
    },

    async reset_pairing({ confirm }) {
      if (confirm !== true) return no(OWNER.resetNeedsYes)
      await devices.removeAll()
      return { ok: true }
    },

    async stated_address({ clear, host, port }) {
      if (clear !== true && !(typeof host === "string" && HOST.test(host) && isPort(port))) return no(OWNER.giveAddress)
      await wayIn.setStatedAddress(clear === true ? null : { host: host as string, port: port as number })
      return { ok: true }
    },

    status() {
      const { addresses, statedAddress, identity } = wayIn.facts()
      const list = storage.devices.read()
      return {
        ok: true,
        wayIn: wayIn.status(),
        addresses: addresses.map(hostPort),
        statedAddress: statedAddress ? hostPort(statedAddress) : null,
        identity,
        // Never 0 for a list that can't be read (STORAGE §2.3).
        ...(list.kind === "ok" ? { devices: list.devices.length, deviceList: "ok" } : { devices: null, deviceList: "broken", deviceListWhy: list.why }),
        pairing: pairing.live(),
        blockedSources: pairing.blockedSources(),
        connections: counts(),
        liveConnections: connections.count("live"),
      }
    },

    async way_in({ on }) {
      if (typeof on !== "boolean") return no(OWNER.onOrOff)
      if (on) await wayIn.openUp()
      else await wayIn.shutOff()
      return { ok: true, wayIn: wayIn.status() }
    },
  }

  return async (command, session) => {
    const name = String(command.cmd)
    return Object.hasOwn(commands, name) ? commands[name]!(command, session) : no(OWNER.unknownCommand)
  }
}
