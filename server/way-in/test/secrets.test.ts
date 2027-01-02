/**
 * CS-7, CS-11, CS-12, CS-55, CS-58: codes and keys are in no log line, no error and no answer but the one meant
 * to carry them. Everything that comes out is collected and searched: owner notices and their words, storage notices,
 * console output, every answer's headers and body, the owner's socket, and every file in the state folder.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { createPrivateKey, X509Certificate } from "node:crypto"
import { noticeWords } from "../../storage/src/index.ts"
import { wayInWords } from "../src/notices.ts"
import { ask, asDevice, byKey, closedWith, deviceKeys, openSocket, pairBody, renew, startWayIn, admin, adminOnce, type Answer, type Ask, type PairedDevice, SERVER_TEST } from "./helpers.ts"

async function everyFileIn(root: string, dir = root): Promise<{ name: string; text: string }[]> {
  const out: { name: string; text: string }[] = []
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...(await everyFileIn(root, p)))
    else if (e.isFile()) out.push({ name: path.relative(root, p), text: await fsp.readFile(p, "latin1") })
  }
  return out
}

test("CS-55, CS-58, CS-7, CS-12: codes and keys appear only where they are meant to", SERVER_TEST, async () => {
  const consoleOut: string[] = []
  const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, out: process.stdout.write, err: process.stderr.write }
  const grab = (...a: unknown[]) => void consoleOut.push(a.map(String).join(" "))
  console.log = console.error = console.warn = console.info = grab
  const h = await startWayIn()
  const answers: Answer[] = []
  const call = async (o: Ask): Promise<Answer> => {
    const a = await ask(h.port, o)
    answers.push(a)
    return a
  }
  const adminLines: { meant: "code" | "none"; line: unknown }[] = []
  try {
    // The owner shows a code; the display is the one place for it.
    const shown = await admin(h.adminPath, { cmd: "pair" })
    const code: string = shown.lines[0].code
    adminLines.push({ meant: "code", line: shown.lines[0] })
    // Wrong codes, a code in odd places, then the right one.
    const keys = deviceKeys()
    for (let i = 0; i < 3; i++) await call({ method: "POST", path: "/v1/join", body: pairBody(code.slice(0, -1) + (code.endsWith("A") ? "B" : "A")), ...byKey(keys) })
    await call({ path: `/v1/hello?code=${code}` })
    await call({ path: "/v1/x", headers: { "x-code": code, authorization: `Bearer ${code}` } })
    await call({ method: "POST", path: "/v1/join", body: pairBody(code) })
    const paired = await call({ method: "POST", path: "/v1/join", body: pairBody(code), ...byKey(keys) })
    assert.equal(paired.status, 200)
    const { deviceId, certificate } = paired.json()
    await call({ method: "POST", path: "/v1/join", body: pairBody(code), ...byKey(deviceKeys()) })
    const first: PairedDevice = { deviceId, keys, certDer: Buffer.from(certificate, "base64"), certificateText: new X509Certificate(Buffer.from(certificate, "base64")).toString(), fingerprint: "", notAfter: 0 }
    assert.equal((await call({ method: "POST", path: "/v1/certificate", ...asDevice(first) })).status, 200)
    const d = await renew(h, first)
    // The code where it has no business.
    await call({ path: `/v1/files/content?path=${code}`, ...asDevice(d) })
    await call({ path: `/v1/${code}`, ...asDevice(d) })
    await call({ method: "POST", path: "/v1/certificate", body: JSON.stringify({ code }), ...asDevice(d) })
    const live = await openSocket(h.port, "/v1/live", asDevice(d))
    live.ws.close()
    await closedWith(live.ws)
    adminLines.push({ meant: "none", line: await adminOnce(h.adminPath, { cmd: "status" }) })
    adminLines.push({ meant: "none", line: await adminOnce(h.adminPath, { cmd: "devices" }) })
    adminLines.push({ meant: "none", line: await adminOnce(h.adminPath, { cmd: "remove", deviceId }) })
    shown.socket.destroy()
    await h.storage.idle()

    const serverKey = (h.storage.identity.current() as { keyPem: string }).keyPem
    // The private part of each key (its scalar), in every form it could be written: a PEM's lines also hold the public
    // key, which is meant to go out.
    const privateForms = (pem: string): string[] => {
      const dUrl = createPrivateKey(pem).export({ format: "jwk" }).d!
      const raw = Buffer.from(dUrl, "base64url")
      return [dUrl, raw.toString("base64").replace(/=+$/, ""), raw.toString("hex"), pem.split("\n")[1]!]
    }
    const keyParts = privateForms(serverKey)
    const deviceKeyParts = privateForms(keys.keyPem)
    const forbidden: [string, string][] = [
      ["code", code], ["code without dashes", code.replace(/-/g, "")],
      ...keyParts.map((k) => ["server key", k] as [string, string]), ...deviceKeyParts.map((k) => ["device key", k] as [string, string]),
    ]
    const search = (where: string, text: string, allowed: string[] = []) => {
      for (const [what, value] of forbidden) {
        if (allowed.includes(what)) continue
        assert.ok(!text.includes(value), `${what} found in ${where}`)
      }
    }
    for (const n of h.notices) search(`notice ${n.kind}`, JSON.stringify(n) + wayInWords(n))
    for (const n of h.ownerNotices) search(`storage notice ${n.kind}`, JSON.stringify(n) + noticeWords(n))
    search("console", consoleOut.join("\n"))
    for (const a of answers) search(`answer ${a.status}`, JSON.stringify(a.headers) + a.text)
    for (const { meant, line } of adminLines) search("owner's socket", JSON.stringify(line), meant === "code" ? ["code", "code without dashes"] : [])
    for (const f of await everyFileIn(h.root)) {
      search(`file ${f.name}`, f.text, f.name === path.join("identity", "server.key") ? ["server key"] : [])
    }
  } finally {
    Object.assign(console, { log: saved.log, error: saved.error, warn: saved.warn, info: saved.info })
    await h.stop()
  }
})
