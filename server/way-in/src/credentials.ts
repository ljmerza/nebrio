/**
 * Who is at the other end (PROTOCOL §1.3, SAFETY CS-5 to CS-8, CS-22). The TLS handshake has proved one thing: that whoever is there has the key of the
 * certificate they showed. Here is judged what that key is worth: whose it is, and whether its certificate still lets it in. Neither of the two is a
 * secret, so nothing here has to take the same time for each.
 */
import type { X509Certificate } from "node:crypto"
import type { TLSSocket } from "node:tls"
import type { Refusal } from "../../codec/src/index.ts"
import type { Device, DevicesRead } from "../../storage/src/index.ts"
import { REFUSED } from "./says.ts"
import { fingerprintOf, isP256 } from "./x509.ts"

/** A certificate that came with a connection. */
export interface Presented {
  /** SHA-256 of the whole, hex. */
  fingerprint: string
  /** The key it is for, DER, and its SHA-256 in hex. `null`: another kind than the one every device makes, EC P-256. */
  key: DeviceKey | null
}
export interface DeviceKey {
  sha256: string
  spki: Uint8Array
}

export function readPresented(certificate: X509Certificate): Presented {
  const fingerprint = fingerprintOf(certificate.raw)
  try {
    const spki = new Uint8Array(certificate.publicKey.export({ type: "spki", format: "der" }))
    return { fingerprint, key: isP256(spki) ? { sha256: fingerprintOf(spki), spki } : null }
  } catch {
    return { fingerprint, key: null } // a key Node can't read
  }
}

/** For one connection it stays the same, so it is read once. */
const known = new WeakMap<TLSSocket, Presented | null>()

/** What a connection was opened with. `null`: without a certificate. */
export function presentedOn(socket: TLSSocket): Presented | null {
  let presented = known.get(socket)
  if (presented === undefined) {
    const certificate = socket.getPeerX509Certificate()
    presented = certificate ? readPresented(certificate) : null
    known.set(socket, presented)
  }
  return presented
}

/** The device this key is. */
export const deviceOf = (devices: readonly Device[], key: DeviceKey | null): Device | undefined => (key === null ? undefined : devices.find((d) => d.keySha256 === key.sha256))

export type CredentialOutcome =
  | { kind: "ok"; device: Device; fingerprint: string }
  | { kind: "refused"; refusal: Refusal }

export interface CredentialInput {
  presented: Presented | null
  list: DevicesRead
  now: number
  serverName: string
}

/** PROTOCOL §1.3's outcomes in its order. A list that can't be read says nothing about a device, so neither do we (STORAGE §2.3). */
export function judgeCredential({ presented, list, now, serverName }: CredentialInput): CredentialOutcome {
  const refused = (refusal: Refusal): CredentialOutcome => ({ kind: "refused", refusal })
  if (presented === null) return refused(REFUSED.certificateNeeded())
  if (list.kind === "broken") return refused(REFUSED.devicesUnreadable())
  const device = deviceOf(list.devices, presented.key)
  if (!device) return refused(REFUSED.deviceUnknown(serverName))
  const { fingerprint, notAfter } = device.certificate
  if (fingerprint !== presented.fingerprint || now >= notAfter) return refused(REFUSED.certificateNeeded())
  return { kind: "ok", device, fingerprint }
}
