/**
 * Letting a device in and giving it its certificates (PROTOCOL §2.2, SAFETY CS-6): the first with the yes to its pairing, every later one for the
 * asking. What one key asks is done one after the other, so that of two at once the second sees what the first has done: a phone that asks again
 * because the answer was slow gets the same yes, not a second place in the list.
 */
import { randomBytes } from "node:crypto"
import { serverBroke, writeHttp, type CertificateAnswer, type PairRequest, type Refusal } from "../../codec/src/index.ts"
import type { Device } from "../../storage/src/index.ts"
import { CLOSE } from "./close-codes.ts"
import type { Core } from "./core.ts"
import { deviceOf, type DeviceKey } from "./credentials.ts"
import { cleanDeviceModel, cleanDeviceName } from "./devices.ts"
import { REFUSED } from "./says.ts"
import { CERTIFICATES_PER_WINDOW, CERTIFICATES_WINDOW_MS, DEVICE_CERTIFICATE_RENEWED_BEFORE_MS } from "./values.ts"
import { issueDeviceCertificate } from "./x509.ts"

/** The answer to be sent, or why there is none. */
export type Issued = { answer: string } | { refused: Refusal }

interface Made {
  listed: Device["certificate"]
  sent: CertificateAnswer
}

export class Certificates {
  readonly #core: Core
  /** Of each key: the last of its requests, answered or not. */
  readonly #turns = new Map<string, Promise<unknown>>()
  /** Of each key: when it was given one, within the window. */
  readonly #given = new Map<string, number[]>()

  constructor(core: Core) {
    this.#core = core
  }

  #inTurn<T>(key: DeviceKey, what: () => Promise<T>): Promise<T> {
    const turn = (this.#turns.get(key.sha256) ?? Promise.resolve()).then(what)
    const over = turn.catch(() => undefined).then(() => {
      if (this.#turns.get(key.sha256) === over) this.#turns.delete(key.sha256)
    })
    this.#turns.set(key.sha256, over)
    return turn
  }

  /** `POST /v1/join`: the code decides, and with its yes the device is in the list. `source`: whose wrong codes these are counted as. */
  pair(key: DeviceKey, source: string, { code, device }: PairRequest): Promise<Issued> {
    return this.#inTurn(key, async () => {
      const { connections, devices, pairing, storage, tell } = this.#core
      // Read once, when the code is found right: a list that can't be read doesn't cost the code (STORAGE §2.3).
      const attempt = pairing.attempt(source, code, key.sha256, () => (storage.devices.read().kind === "broken" ? REFUSED.devicesUnreadable() : null))
      if (attempt.kind === "refused") return { refused: attempt.refusal }
      if (attempt.kind === "again") {
        // Its first answer didn't arrive. If the owner has taken the device off since, the code has had its use.
        const next = await this.#next(key)
        if ("refused" in next) return next.refused.cause === "device_unknown" ? { refused: REFUSED.codeSpent() } : next
        return this.#yes(next, attempt.replaced)
      }
      const pairedAt = this.#core.now()
      const before = storage.devices.list()
      const deviceId = deviceOf(before, key)?.deviceId ?? "dev-" + randomBytes(6).toString("hex")
      const made = this.#make(deviceId, key, pairedAt)
      let done: Awaited<ReturnType<typeof storage.pairDevice>>
      try {
        done = await storage.pairDevice({
          deviceId, appMark: device.appMark, keySha256: key.sha256, certificate: made.listed,
          name: cleanDeviceName(device.name), model: cleanDeviceModel(device.model), pairedAt,
          platform: device.platform as Device["platform"], // a word only a newer app has stays as it was sent, and the list shows it like that
        })
      } catch {
        attempt.takeBack()
        return { refused: this.#unwritten(deviceId) }
      }
      const replaced = done.replaced ?? undefined
      const and = replaced === undefined ? {} : { replaced }
      if (replaced !== undefined) connections.closeDevice(replaced, CLOSE.credentialReplaced)
      connections.closeOtherCertificates(deviceId, made.listed.fingerprint, CLOSE.credentialReplaced)
      tell({ kind: "device_paired", deviceId, ...and })
      devices.changed({ kind: "paired", deviceId, ...and, ...(done.ended === null ? {} : { ended: done.ended }) })
      attempt.done(deviceId, replaced, before.find((d) => d.deviceId === replaced)?.name)
      return this.#yes({ deviceId, sent: made.sent }, replaced)
    })
  }

  /** `POST /v1/certificate`. */
  renew(key: DeviceKey | null): Promise<Issued> {
    if (key === null) return Promise.resolve({ refused: this.#unknown() })
    return this.#inTurn(key, async () => {
      const next = await this.#next(key)
      return "refused" in next ? next : { answer: writeHttp("http.certificate.answer", next.sent) }
    })
  }

  #yes({ deviceId, sent }: { deviceId: string; sent: CertificateAnswer }, replaced?: string): Issued {
    const { identity, serverName } = this.#core
    return { answer: writeHttp("http.pair.answer", { serverId: identity().serverId, name: serverName(), deviceId, ...sent, ...(replaced === undefined ? {} : { replaced }) }) }
  }

  #make(deviceId: string, { sha256, spki }: DeviceKey, now: number): Made {
    const { whole, fingerprint, serial, countsUntil: notAfter } = issueDeviceCertificate(this.#core.identity().current, deviceId, spki, now)
    this.#given.set(sha256, [...this.#lately(sha256, now), now])
    return {
      listed: { fingerprint, serial, notAfter },
      sent: { certificate: Buffer.from(whole).toString("base64"), notAfter, renewFrom: notAfter - DEVICE_CERTIFICATE_RENEWED_BEFORE_MS },
    }
  }

  #lately(sha256: string, now: number): number[] {
    for (const [key, times] of this.#given) if (now - times.at(-1)! >= CERTIFICATES_WINDOW_MS) this.#given.delete(key)
    return (this.#given.get(sha256) ?? []).filter((at) => now - at < CERTIFICATES_WINDOW_MS)
  }

  /** The next certificate of a device that is in the list, in the place of the one it had. */
  async #next(key: DeviceKey): Promise<{ deviceId: string; sent: CertificateAnswer } | { refused: Refusal }> {
    const { connections, devices, now, storage, tell } = this.#core
    // The list may have broken, or the device gone, while this waited its turn.
    const list = storage.devices.read()
    if (list.kind === "broken") return { refused: REFUSED.devicesUnreadable() }
    const device = deviceOf(list.devices, key)
    if (!device) return { refused: this.#unknown() }
    const lately = this.#lately(key.sha256, now())
    if (lately.length >= CERTIFICATES_PER_WINDOW) return { refused: REFUSED.certificatesWaitFirst(lately[0]! + CERTIFICATES_WINDOW_MS - now()) }
    const { deviceId } = device
    const { listed, sent } = this.#make(deviceId, key, now())
    try {
      await storage.devices.setCertificate(deviceId, listed)
    } catch {
      return { refused: deviceOf(storage.devices.status.kind === "ok" ? storage.devices.list() : [device], key) ? this.#unwritten(deviceId) : this.#unknown() }
    }
    connections.closeOtherCertificates(deviceId, listed.fingerprint, CLOSE.credentialReplaced)
    tell({ kind: "certificate_issued", deviceId })
    devices.changed({ kind: "certificate", deviceId })
    return { deviceId, sent }
  }

  #unknown(): Refusal {
    return REFUSED.deviceUnknown(this.#core.serverName())
  }

  /** What is said when the list couldn't be written: that it broke meanwhile, or that the disk refuses, which the owner must know. */
  #unwritten(deviceId: string): Refusal {
    if (this.#core.storage.devices.read().kind === "broken") return REFUSED.devicesUnreadable()
    this.#core.tell({ kind: "device_list_unwritable", deviceId })
    return serverBroke()
  }
}
