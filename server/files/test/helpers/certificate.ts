/** Certificates for tests, written out by hand (X.509 v3, P-256, signed by their own key): for the server and for made-up devices. */
import { createHash, generateKeyPairSync, randomBytes, sign, X509Certificate } from "node:crypto"

const der = (tag: number, ...parts: Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts)
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255]
  return Buffer.concat([Buffer.from([tag, ...size]), body])
}
const seq = (...p: Uint8Array[]): Buffer => der(0x30, ...p)
const ECDSA_SHA256 = Buffer.from("06082a8648ce3d040302", "hex")
const COMMON_NAME = Buffer.from("0603550403", "hex")
const day = (ms: number): Buffer => der(0x18, Buffer.from(new Date(ms).toISOString().replace(/[-:T]/g, "").slice(0, 14) + "Z"))

export interface MadeCertificate {
  keyPem: string
  certificateText: string
  fingerprint: string
  serial: string
  notAfter: number
}

export function certificate(name: string, notAfter = Date.now() + 365 * 86_400_000): MadeCertificate {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
  const who = seq(der(0x31, seq(COMMON_NAME, der(0x0c, Buffer.from(name)))))
  const serial = Buffer.concat([Buffer.from([1]), randomBytes(8)])
  const body = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), seq(ECDSA_SHA256), who, seq(day(Date.now() - 86_400_000), day(notAfter)), who, publicKey.export({ type: "spki", format: "der" }))
  const whole = seq(body, seq(ECDSA_SHA256), der(0x03, Buffer.from([0]), sign("sha256", body, privateKey)))
  return {
    keyPem: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    certificateText: new X509Certificate(whole).toString(),
    fingerprint: createHash("sha256").update(whole).digest("hex"), serial: serial.toString("hex"), notAfter,
  }
}
