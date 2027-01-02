/** The look through an image's layers, on made-up archives. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { test } from "node:test"
import { gzipSync, zstdCompressSync } from "node:zlib"
import { entriesOf, lookThrough } from "../try/layers.ts"
import { tar } from "../../test/releases/archive.ts"

const image = (layers: Buffer[], config: unknown = { config: { Env: ["PATH=/usr/bin"] } }): Buffer =>
  tar([{ path: "blobs/" }, ...layers.map((body, n) => ({ path: `blobs/layer${n}`, body })), { path: "blobs/config", body: JSON.stringify(config) }])
const clean = tar([{ path: "data/" }, { path: "opt/nebrio-host/nebrio", body: "#!/bin/sh\n" }])
// Made up on the spot: forty letters that open nothing.
const key = ["-----BEGIN PRIVATE", " KEY-----\n", "A".repeat(64), "\n"].join("")

test("a clean image: every layer is looked through, however it is packed", () => {
  assert.deepEqual(lookThrough(image([clean, gzipSync(clean), zstdCompressSync(clean)])), { layers: 3, files: 3, found: [] })
})

test("what must not be in an image is found in any layer, also in one that a later layer covers", () => {
  const found = (e: { path: string; body?: string }): string => lookThrough(image([gzipSync(tar([e])), clean])).found.join()
  assert.match(found({ path: "data/state/identity/server-id", body: "x" }), /the volume's place/)
  assert.match(found({ path: "data/home/" }), /the volume's place/)
  for (const p of ["etc/ssh/ssh_host_ed25519_key", "opt/nebrio-host/.env", "opt/x/server.key", "root/.claude.json", "root/.claude/.credentials.json", "root/.codex/auth.json"]) assert.match(found({ path: p, body: "x" }), /by its name/, p)
  assert.match(found({ path: "opt/x/notes.txt", body: `one\n${key}` }), /a private key/)
  // A program that reads keys has their first line in it, and nothing behind.
  assert.equal(found({ path: "usr/bin/reader", body: "-----BEGIN PRIVATE KEY-----\0-----END" }), "")
})

test("a file that a system's package brought unchanged is no finding, whatever is in it; changed, or in another place, it is", () => {
  const library = { path: "usr/lib/x86_64-linux-gnu/libgnutls.so.30.40.3", body: `\0tries itself with\0${key}` }
  const settings = { path: "etc/ssl/try.pem", body: key }
  const md5 = (s: string): string => createHash("md5").update(s).digest("hex")
  // As Debian writes them: the one by the old name of the folder, the other among the settings files of the package.
  const lists = [
    { path: "var/lib/dpkg/info/libgnutls30t64:amd64.md5sums", body: `${md5(library.body)}  lib/x86_64-linux-gnu/libgnutls.so.30.40.3\n` },
    { path: "var/lib/dpkg/status", body: `Package: tries\nConffiles:\n ${"/etc/ssl/try.pem"} ${md5(key)}\nVersion: 1\n` },
  ]
  const base = tar([library, settings, ...lists])
  assert.deepEqual(lookThrough(image([base, clean])).found, [])
  const later = (e: { path: string; body: string }): string[] => lookThrough(image([base, tar([e])])).found
  assert.deepEqual(later({ ...library, body: `${library.body}x` }), [`/${library.path}: a private key`])
  assert.deepEqual(later({ path: "opt/x/libgnutls.so.30.40.3", body: library.body }), ["/opt/x/libgnutls.so.30.40.3: a private key"])
  assert.equal(lookThrough(image([tar([library]), clean])).found.length, 1, "no list says that a package brought it")
})

test("a secret among the image's variables is named without its value", () => {
  const { found } = lookThrough(image([clean], { config: { Env: ["SOME_API_KEY=marked-word"] } }))
  assert.equal(found.length, 1)
  assert.match(found[0]!, /SOME_API_KEY/)
  assert.doesNotMatch(found[0]!, /marked-word/)
})

test("an archive without a layer isn't taken for a clean image", () => {
  assert.equal(lookThrough(image([])).layers, 0)
  assert.throws(() => lookThrough(Buffer.alloc(2048, 0x7a)), /isn't a tar archive/)
})

test("long names are followed, by GNU's way and by pax", () => {
  const long = `${"deep/".repeat(30)}auth.json`
  // The kind of an entry stands at 156 of its header; its sum isn't looked at.
  const as = (kind: string, body: string): Buffer => {
    const b = Buffer.from(tar([{ path: "x", body }]).subarray(0, 1024))
    b.write(kind, 156)
    return b
  }
  const file = tar([{ path: "short", body: "x" }])
  const pax = `path=${long}\n`
  for (const head of [as("L", `${long}\0`), as("x", `${pax.length + 4} ${pax}`)]) assert.deepEqual([...entriesOf(Buffer.concat([head, file]))].map((e) => e.path), [long])
})
