/**
 * The real app out of its real Debian package, in a person's hands: installed in a throwaway root beside the older app, started, sent a link, brought up to
 * date, removed. The menus, `xdg-mime` and `gio` are this system's own; the window is on a display of the test's own.
 *
 * One thing isn't as at a person's: nothing can be mounted here, so the package lies in a folder and not at /opt, and the entry's path is lengthened by that
 * folder after each install.
 */
import assert from "node:assert/strict"
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { buildDeb } from "../src/deb.ts"
import { Computer, DATE, ended, HANDLER, HERE, LINK, MAKER, must, OLDER, olderFiles, Person, picture, place, put, quit, QUIET_MS, ran, REAL, well } from "./kit.ts"

const at = place("installed")
const c = new Computer(join(at, "computer"))
const me = await Person.at(at, c)
const { home, env, eyes } = me
const applications = join(c.root, "usr/share/applications")
const launcher = join(c.root, "opt/nebrio-desktop/bin/nebrio-desktop")
const DATA = join(home, ".local/share/nebrio-desktop")
// As a computer without a keychain has them (Keychain.kt), from an earlier app.
const KEYS = join(DATA, "keys/keys.json")
put(KEYS, '{"made-up":"sealed, made up"}', 0o600)
chmodSync(join(DATA, "keys"), 0o700)
chmodSync(DATA, 0o700)
after(() => ran("pkill", ["-KILL", "-f", launcher]))

function install(deb: string): void {
  well(c.dpkg("--install", deb))
  const entry = join(applications, "nebrio-desktop.desktop")
  writeFileSync(entry, readFileSync(entry, "utf8").replaceAll("=/opt/", `=${c.root}/opt/`))
  well(ran("update-desktop-database", [applications]))
}

test("TS-30 TS-31 CS-6 TS-123 T-6.6 T-9.7 the real package: started beside the older app, a link asked about and nothing done by itself, brought up to date, removed; keys as they were", async () => {
  const g = { app: REAL, out: join(at, "out"), try: true, date: DATE, maintainer: MAKER, say: () => {} }
  const deb = buildDeb(g)
  for (const p of must("dpkg-deb", ["--field", deb, "Depends"]).split(",").map((d) => d.trim().split(/[ |]/)[0]!)) c.has(p, "20:1")
  c.has(OLDER.name, "2.9.0", olderFiles(join(c.root, `opt/${OLDER.name}/bin/older`)))
  well(ran("update-desktop-database", [applications]))
  well(ran("xdg-mime", ["default", OLDER.entry, HANDLER], env))
  assert.equal(me.chosen(), OLDER.entry)
  const olderBefore = [picture(join(c.root, "opt", OLDER.name)), picture(join(home, ".config/nebrio-client")), picture(join(home, ".claude"))]

  // Installing alone takes nothing from a person who chose the older app; the first start does.
  install(deb)
  assert.equal(me.chosen(), OLDER.entry)
  const app = me.start(launcher, [])
  await eyes.shows("The link from that computer")
  await eyes.shows("There is no keychain on this computer")
  const saidOfKeys = eyes.seen().includes("a file that only you can read")
  assert.equal(me.chosen(), "nebrio-desktop.desktop")
  assert.ok(!existsSync(join(home, ".local/share/applications/nebrio-desktop-links.desktop")), "the package's own entry is enough")
  assert.equal(app.exitCode, null)
  // By this the system's bar knows that the window is the entry's, and shows its icon.
  const entry = readFileSync(join(applications, "nebrio-desktop.desktop"), "utf8")
  assert.ok(must("python3", [join(HERE, "test/window-names.py"), env.DISPLAY!]).split("\n").includes(/^StartupWMClass=(.+)$/m.exec(entry)![1]!))

  // A link pressed in a browser: the app that runs asks, and the second start ends.
  await ended(me.press(LINK))
  await eyes.shows("Did you ask for this pairing?")
  await eyes.shows("127.0.0.1:6327")
  assert.ok(!existsSync(join(home, "older-opened")), "the older app didn't get it")
  await sleep(QUIET_MS)
  await eyes.act("enter")
  await sleep(QUIET_MS)
  assert.match(eyes.seen(), /^Did you ask for this pairing\?$/m, "Enter alone answers nothing")
  await eyes.act("click Cancel")
  await eyes.until("the question gone", () => !eyes.seen().includes("Did you ask for this pairing?"))
  // Anything but a pairing link opens nothing.
  for (const link of ["nebrio://run#command=touch", "https://example.org/", "--unknown=x nebrio://settings"]) {
    const other = me.start(launcher, link.split(" "), false)
    assert.equal(await ended(other), 1, link)
  }
  assert.doesNotMatch(eyes.seen(), /Did you ask for this pairing/)
  await quit(app)

  // There is no keychain here: the app says so, and the keys stay in a file, in folders only their person can open.
  assert.ok(saidOfKeys)
  const keys = readFileSync(KEYS)
  assert.equal(String(keys), '{"made-up":"sealed, made up"}')
  assert.deepEqual([DATA, join(DATA, "keys"), KEYS].map((f) => statSync(f).mode & 0o777), [0o700, 0o700, 0o600])

  // Brought up to date: the same app with a later version. What a person has stays to the byte.
  const newer = { ...g, app: join(at, "newer") }
  must("cp", ["-a", REAL, newer.app])
  const cfg = join(newer.app, "lib/app/nebrio-desktop.cfg")
  writeFileSync(cfg, readFileSync(cfg, "utf8").replace(/(-Dnebrio\.version=)\S+/, "$13.9.9"))
  const everythingOfTheirs = picture(home)
  install(buildDeb(newer))
  assert.deepEqual(picture(home), everythingOfTheirs)
  assert.equal(me.chosen(), "nebrio-desktop.desktop")
  eyes.forget()
  // This time the link itself starts it.
  me.press(LINK, true)
  await eyes.shows("Did you ask for this pairing?")
  ran("pkill", ["-TERM", "-f", launcher])
  await eyes.until("ended", () => ran("pgrep", ["-f", launcher]).code !== 0, 30)

  const beforeRemoval = picture(home)
  well(c.dpkg("--remove", "nebrio-desktop"))
  well(ran("update-desktop-database", [applications]))
  assert.deepEqual(picture(home), beforeRemoval)
  assert.deepEqual(readFileSync(KEYS), keys)
  // The links go back by themselves, and are opened again by the older app.
  assert.equal(me.chosen(), OLDER.entry)
  await ended(me.press("nebrio://join#older"))
  await eyes.until("opened by the older app", () => existsSync(join(home, "older-opened")), 20)
  assert.equal(readFileSync(join(home, "older-opened"), "utf8"), "nebrio://join#older\n")
  assert.deepEqual([picture(join(c.root, "opt", OLDER.name)), picture(join(home, ".config/nebrio-client")), picture(join(home, ".claude"))], olderBefore)
  assert.ok(!existsSync(join(c.root, "opt/nebrio-desktop")))
})
