/** The whole action with keys missing, or with wrong ones. */
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { MAC_SECRETS, makeApp, makeKeys, ofRelease, phoneSecrets, place, RUN, told, WINDOWS_SECRETS, world, type Run, type World } from "./world.ts"
import { join } from "node:path"

const ON_MAC = ["nebrio-desktop-1.0.0-mac-arm64.dmg", "nebrio-desktop-1.0.0-mac-x86_64.dmg", "nebrio-host-1.0.0-mac.pkg"]
const ON_WINDOWS = "nebrio-desktop-1.0.0-windows-x86_64.msi"
/** Two runs at once, each with two jobs at once: four workers. */
const PAIR = { concurrency: 2, timeout: 10 * RUN.timeout }
const MOST = 2

/** Nothing went out, and no draft of it lies there either. */
function nothing(w: World, r: Run, says: RegExp): void {
  assert.equal(r.outcome("sign-phone"), "failure")
  assert.match(r.log("sign-phone"), says)
  assert.equal(r.outcome("publish"), "skipped")
  assert.equal(r.outcome("whole"), "skipped")
  assert.equal(w.host.releases.length, 0)
}

describe("the phone app's keys", PAIR, () => {
  for (const name of ["NEBRIO_SIGNING_KEY_ALIAS", "NEBRIO_SIGNING_KEY_PASSWORD", "NEBRIO_SIGNING_STORE", "NEBRIO_SIGNING_STORE_PASSWORD"]) {
    test(`without ${name} there is no release`, RUN, async (t) => {
      const w = await world(t)
      delete w.secrets[name]
      nothing(w, await w.run({ most: MOST }), new RegExp(`Missing among the secrets: ${name}\\n`))
    })
  }
  test("CS-49: signed with another key than the older app's, no phone would take it, so there is no release", RUN, async (t) => {
    const w = await world(t)
    w.secrets = phoneSecrets(makeKeys(place(t, "keys"), "CN=Somebody Else"))
    nothing(w, await w.run({ most: MOST }), /isn't the one release\/owner\.json names/)
  })
  test("a key for debugging signs nothing, even when it is the one that is named", RUN, async (t) => {
    const keys = makeKeys(place(t, "keys"), "C=US, O=Android, CN=Android Debug")
    const w = await world(t, { certificate: keys.certificate })
    w.secrets = phoneSecrets(keys)
    nothing(w, await w.run({ most: MOST }), /Android's debug key/)
  })
  const wrong: [string, Parameters<typeof makeApp>[1], RegExp][] = [
    ["another app", { version: "1.0.0", id: "io.github.somebody.app" }, /isn't Nebrio 1\.0\.0/],
    ["another code", { version: "1.0.0", code: 1_099_001 }, /with the code 1000000/],
    ["one built for debugging", { version: "1.0.0", debuggable: true }, /was built for debugging/],
  ]
  for (const [what, app, says] of wrong) test(`CS-49: ${what} isn't signed`, RUN, async (t) => {
    const w = await world(t)
    makeApp(join(w.at, "app.apk"), app)
    nothing(w, await w.run({ most: MOST }), says)
  })
})

describe("the keys for Macs and Windows", PAIR, () => {
  test("without any the release goes out, and says of each file that nobody signed it", RUN, async (t) => {
    const w = await world(t)
    const r = await w.run({ most: MOST })
    assert.equal(r.publishedNow, 1, told(r))
    const { manifest, notes } = ofRelease(w)
    assert.deepEqual(manifest.leftOut, [])
    assert.deepEqual([...manifest.unsigned].sort(), [...ON_MAC, ON_WINDOWS].sort())
    assert.match(notes, /## Not signed/)
    for (const n of manifest.unsigned) assert.ok(notes.includes(`\`${n}\``))
    assert.ok(!w.marks().some((m) => /^(codesign|productsign|signtool|security) /.test(m)))
  })
  // One of each at once: they don't meet, and a run is long.
  const windows = Object.keys(WINDOWS_SECRETS)
  for (const [n, mac] of Object.keys(MAC_SECRETS).entries()) {
    const win = windows[n % windows.length]!
    test(`with only some it is a mistake, and those files are left out: ${mac}, ${win}`, RUN, async (t) => {
      const w = await world(t)
      w.secrets = { ...w.secrets, ...MAC_SECRETS, ...WINDOWS_SECRETS }
      delete w.secrets[mac]
      delete w.secrets[win]
      const r = await w.run({ most: MOST })
      assert.match(r.log("sign-mac"), new RegExp(`needs all of its secrets or none\\. Missing: ${mac}\\n`))
      assert.match(r.log("sign-windows"), new RegExp(`${win} is missing`))
      assert.equal(r.publishedNow, 1, told(r))
      const { manifest } = ofRelease(w)
      assert.deepEqual(manifest.leftOut.map((l) => l.name).sort(), [...ON_MAC, ON_WINDOWS].sort())
      assert.deepEqual(manifest.unsigned, [])
    })
  }
  test("when Apple refuses the app or its signature fails, only that is left out", RUN, async (t) => {
    const w = await world(t)
    w.secrets = { ...w.secrets, ...MAC_SECRETS, ...WINDOWS_SECRETS }
    w.fails("notary")
    const r = await w.run({ most: MOST })
    assert.equal(r.publishedNow, 1, told(r))
    const { manifest } = ofRelease(w)
    assert.deepEqual(manifest.leftOut.map((l) => l.name).sort(), ON_MAC)
    assert.deepEqual(manifest.unsigned, [])
  })
})
