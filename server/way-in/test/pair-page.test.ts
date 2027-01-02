/**
 * The pairing page's three faces (PROTOCOL §2.3, §2.4; TS-35, TS-96, CS-18, T-10.1, T-10.2). The page is fetched from a real way in over TLS and
 * its own script is run in a made-up browser that does what was measured on Chrome 133: after the certificate's warning it opens no app without
 * a tap and goes to the hand-over's fallback; on a tap it opens the app, or goes to the fallback when the app is missing.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import * as vm from "node:vm"
import { createHash } from "node:crypto"
import { NOT_THE_MAKERS } from "../src/index.ts"
import { CODE_LASTS } from "../src/says.ts"
import { ask, TEST_APP_ID, tempDir, type Answer, type Harness, SERVER_TEST, withWayIn } from "./helpers.ts"

const ANDROID = "Mozilla/5.0 (Linux; Android 16; Larkspur L2) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36"
const COMPUTER = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"

interface BrowserOptions {
  userAgent?: string
  installed?: boolean
  /** Whether an app may be opened without a tap (Chrome after its certificate warning: no). */
  opensByItself?: boolean
  /** Whether a fallback's fragment survives (not known). */
  keepsFragment?: boolean
  /** Whether hiding is told before leaving, against the standard's order. */
  hiddenFirst?: boolean
  noStorage?: boolean
  /** Whether a page may copy: no page can that Chrome doesn't trust. */
  copies?: boolean
}

class Element {
  hidden: boolean
  href = ""
  textContent = ""
  readonly clicks: (() => void)[] = []
  constructor(hidden: boolean) {
    this.hidden = hidden
  }
  addEventListener(what: string, fn: () => void): void {
    assert.equal(what, "click")
    this.clicks.push(fn)
  }
}

interface Entry { url: URL; state: unknown }

/** One tab of a made-up browser on a real way in. */
class Tab {
  readonly port: number
  readonly o: BrowserOptions
  readonly stored = new Map<string, string>()
  /** Every request line's target, as the server got it. */
  readonly requested: string[] = []
  /** Every address the page went to or offered by itself. */
  readonly went: string[] = []
  /** What each opened app was handed. */
  readonly appGot: string[] = []
  readonly copied: string[] = []
  history: Entry[] = []
  at = -1
  answer: Answer | null = null
  #elements = new Map<string, Element>()
  #parents = new Map<string, string[]>()
  #listeners = new Map<string, ((e: unknown) => void)[]>()
  #timers = new Map<number, () => void>()
  #nextTimer = 1
  #visible = "visible"
  #leaving: string | null = null

  constructor(port: number, o: BrowserOptions = {}) {
    this.port = port
    this.o = o
  }

  get entry(): Entry {
    return this.history[this.at]!
  }
  get url(): URL {
    return this.entry.url
  }

  #fire(what: string): void {
    for (const fn of this.#listeners.get(what) ?? []) fn({ type: what, persisted: false })
  }

  /** Timers the page set, run as if their time had come. */
  runTimers(): void {
    const due = [...this.#timers.values()]
    this.#timers.clear()
    for (const fn of due) fn()
  }

  #hide(): void {
    this.#visible = "hidden"
    this.#fire("visibilitychange")
  }

  #leave(): void {
    if (this.o.hiddenFirst) this.#hide()
    this.#fire("pagehide")
    if (!this.o.hiddenFirst) this.#hide()
    this.runTimers() // the worst case: a page that is left lives long enough for a timer it didn't take back
  }

  /** Opens an address as a person does: a new entry. */
  async open(address: string): Promise<void> {
    if (this.at >= 0) this.#leave()
    this.history = [...this.history.slice(0, this.at + 1), { url: new URL(address), state: null }]
    this.at++
    await this.#load()
  }

  async reload(): Promise<void> {
    this.#leave()
    await this.#load()
  }

  async back(): Promise<void> {
    this.#leave()
    this.at--
    await this.#load()
  }

  /** A new link with the same path: only the fragment changes, nothing is loaded. */
  async pasteFragment(hash: string): Promise<void> {
    const url = new URL(this.url)
    url.hash = hash
    this.history = [...this.history.slice(0, this.at + 1), { url, state: null }]
    this.at++
    this.#fire("hashchange")
    await this.#follow(false)
  }

  async #load(): Promise<void> {
    const url = this.url
    const target = url.pathname + url.search
    this.requested.push(target)
    this.answer = await ask(this.port, { path: target })
    assert.equal(this.answer.status, 200)
    this.#listeners.clear()
    this.#timers.clear()
    this.#visible = "visible"
    this.#leaving = null
    this.#read(this.answer.text)
    const scripts = [...this.answer.text.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!)
    assert.equal(scripts.length, 1, "one script, the page's own")
    vm.runInNewContext(scripts[0]!, this.#globals())
    await this.#follow(false)
  }

  /** The page's elements with ids, whether each is hidden, and what each is inside of. */
  #read(html: string): void {
    this.#elements.clear()
    this.#parents.clear()
    const open: (string | null)[] = []
    const plain = html.replace(/<script>[\s\S]*?<\/script>|<style>[\s\S]*?<\/style>/g, "")
    for (const m of plain.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>/g)) {
      if (["br", "link", "meta"].includes(m[2]!)) continue
      if (m[1]) {
        open.pop()
        continue
      }
      const id = / id="([^"]+)"/.exec(m[3]!)?.[1] ?? null
      if (id !== null) {
        assert.ok(!this.#elements.has(id), "an id twice")
        const e = new Element(/ hidden(?=[ >]|$)/.test(m[3]!))
        e.href = / href="([^"]+)"/.exec(m[3]!)?.[1] ?? ""
        this.#elements.set(id, e)
        this.#parents.set(id, open.filter((x): x is string => x !== null))
      }
      open.push(id)
    }
    assert.equal(open.length, 0, "every element is closed")
  }

  #globals(): Record<string, unknown> {
    const tab = this
    const listen = (what: string, fn: (e: unknown) => void): void => void this.#listeners.set(what, [...(this.#listeners.get(what) ?? []), fn])
    const storage = {
      getItem: (k: string) => tab.stored.get(k) ?? null,
      setItem: (k: string, v: string) => void tab.stored.set(k, String(v)),
      removeItem: (k: string) => void tab.stored.delete(k),
    }
    const g: Record<string, unknown> = {
      navigator: {
        userAgent: this.o.userAgent ?? ANDROID,
        ...(this.o.copies === undefined ? {} : { clipboard: { writeText: async (text: string) => (this.o.copies ? void this.copied.push(text) : Promise.reject(new Error("NotAllowedError"))) } }),
      },
      addEventListener: listen,
      document: {
        getElementById: (id: string) => tab.#elements.get(id) ?? null,
        addEventListener: listen,
        get visibilityState() {
          return tab.#visible
        },
      },
      history: {
        get state() {
          return tab.entry.state
        },
        replaceState(state: unknown) {
          tab.entry.state = JSON.parse(JSON.stringify(state))
        },
      },
      location: {
        get hash() {
          return tab.url.hash
        },
        get search() {
          return tab.url.search
        },
        get origin() {
          return tab.url.origin
        },
        set href(to: string) {
          tab.#leaving = to
        },
      },
      setTimeout: (fn: () => void) => {
        const id = tab.#nextTimer++
        tab.#timers.set(id, fn)
        return id
      },
      clearTimeout: (id: number) => void tab.#timers.delete(id),
    }
    Object.defineProperty(g, "sessionStorage", {
      get() {
        if (tab.o.noStorage) throw new Error("SecurityError")
        return storage
      },
    })
    return g
  }

  /** Goes where the page's script or a tap leads. */
  async #follow(tapped: boolean): Promise<void> {
    const to = this.#leaving
    this.#leaving = null
    if (to === null) return
    this.went.push(to)
    const hand = readHandOver(to)
    if (!hand) return this.open(to)
    if ((this.o.installed ?? false) && (tapped || (this.o.opensByItself ?? false))) {
      this.appGot.push(hand.link)
      this.#hide()
      this.runTimers()
      this.#visible = "visible"
      this.#fire("visibilitychange")
      return
    }
    if (hand.fallback === null) return
    const f = new URL(hand.fallback)
    if (this.o.keepsFragment === false) f.hash = ""
    return this.open(f.href)
  }

  async tap(id: string): Promise<void> {
    assert.ok(this.shown(id), `${id} can be tapped`)
    const e = this.#elements.get(id)!
    for (const fn of e.clicks) fn()
    this.#leaving = new URL(e.href, this.url).href === e.href ? e.href : new URL(e.href, this.url).href
    await this.#follow(true)
  }

  /** Presses a button that leads nowhere, and gives what the page says then. */
  async press(id: string, answer: string): Promise<string> {
    assert.ok(this.shown(id))
    for (const fn of this.#elements.get(id)!.clicks) fn()
    await new Promise((r) => setImmediate(r))
    return this.shown(answer) ? this.#elements.get(answer)!.textContent : ""
  }

  href(id: string): string {
    return this.#elements.get(id)!.href
  }

  shown(id: string): boolean {
    const e = this.#elements.get(id)
    assert.ok(e, `there is a ${id}`)
    return !e.hidden && this.#parents.get(id)!.every((p) => !this.#elements.get(p)!.hidden)
  }

  /** The ids shown now, of those the faces are told by. */
  face(): string[] {
    return ["trying", "tap", "download", "again", "open", "open-installed", "missing"].filter((id) => this.shown(id))
  }
}

/** What the browser makes of a hand-over, as Android's `Intent.parseUri` reads it: the last `#Intent;` begins the extras. */
function readHandOver(address: string): { link: string; pkg: string | null; fallback: string | null } | null {
  if (address.startsWith("nebrio://")) return { link: address, pkg: null, fallback: null }
  if (!address.startsWith("intent://")) return null
  const at = address.lastIndexOf("#")
  assert.ok(address.startsWith("#Intent;", at) && address.endsWith(";end"), "an intent whose last fragment is its own")
  const extras = new Map(address.slice(at + 8, -4).split(";").map((kv) => [kv.slice(0, kv.indexOf("=")), decodeURIComponent(kv.slice(kv.indexOf("=") + 1))]))
  assert.deepEqual([...extras.keys()], ["scheme", "package", "S.browser_fallback_url"])
  return { link: `${extras.get("scheme")}://${address.slice(9, at)}`, pkg: extras.get("package")!, fallback: extras.get("S.browser_fallback_url")! }
}

/** The link shown by the owner, as the phone opens it on loopback. */
function shownLink(h: Harness): { link: string; code: string } {
  const s = h.wayIn.showPairing()
  assert.ok(s.ok)
  return { link: `https://127.0.0.1:${h.port}/join` + s.shown.link.slice(s.shown.link.indexOf("#")), code: s.shown.code }
}

/** Every address went to or offered holds the code only after `#`, and no request line holds it at all. */
function codeOnlyAfterHash(t: Tab, code: string): void {
  for (const r of t.requested) assert.ok(!r.includes(code) && !r.includes("%23") && ["/join", "/join?download", "/join?open", "/v1/app.apk"].includes(r), `request ${r}`)
  for (const a of t.went) {
    const hand = readHandOver(a)
    for (const x of [hand ? hand.link : a, ...(hand?.fallback ? [hand.fallback] : [])]) {
      const hash = x.indexOf("#")
      assert.ok(!(hash < 0 ? x : x.slice(0, hash)).includes(code), "the code is after # only")
    }
  }
}

const SHA = "ab".repeat(32)
const PROOF = "cd".repeat(32)
const APP = { offer: { version: "1.0", versionCode: 10000, size: 5 * 1048576, sha256: SHA, source: "release" as const }, path: "/nowhere/app.apk" }

test("T-10.1, TS-35: after Chrome's certificate warning, with the app installed: the try by itself ends at \"Tap to open Nebrio\", no download; the tap opens the app", SERVER_TEST, async () => {
  await withWayIn({ appFile: APP }, async (h) => {
    const { link, code } = shownLink(h)
    const t = new Tab(h.port, { installed: true, opensByItself: false })
    await t.open(link)
    assert.deepEqual(t.requested, ["/join", "/join?open"], "never ?download by itself")
    assert.equal(new URL(readHandOver(t.went[0]!)!.fallback!).search, "?open")
    assert.deepEqual(t.face(), ["tap", "open", "missing"], "asks for a tap, offers no download")
    assert.match(t.answer!.text, /id="tap"[^>]*>Tap to open Nebrio</)
    assert.equal(t.went.length, 1, "does nothing by itself, ever")
    assert.equal(t.appGot.length, 0)
    await t.tap("open")
    assert.equal(t.appGot.length, 1)
    assert.ok(t.appGot[0]!.startsWith("nebrio://join#speaks=1&proof=") && t.appGot[0]!.includes(`&code=${code}&`))
    assert.deepEqual(t.requested, ["/join", "/join?open"])
    assert.equal(t.stored.size, 0, "emptied when the app was opened")
    codeOnlyAfterHash(t, code)
  })
})

test("T-10.1: where the browser allows it the app opens by itself, once: not again on a reload or on coming back", SERVER_TEST, async () => {
  await withWayIn({ appFile: APP }, async (h) => {
    const { link, code } = shownLink(h)
    const t = new Tab(h.port, { installed: true, opensByItself: true })
    await t.open(link)
    assert.equal(t.appGot.length, 1)
    assert.deepEqual(t.requested, ["/join"])
    assert.deepEqual(t.face(), ["trying", "open", "missing"])
    assert.match(t.answer!.text, /id="trying"[^>]*>Opening Nebrio…</)
    assert.equal(t.stored.size, 0)
    await t.reload()
    assert.equal(t.appGot.length, 1, "once")
    assert.deepEqual(t.face(), ["tap", "open", "missing"])
    // Another code's link in the same tab is another link: only its fragment changes, and it gets its own try.
    const second = shownLink(h)
    await t.pasteFragment(new URL(second.link).hash)
    assert.equal(t.appGot.length, 2)
    assert.ok(t.appGot[1]!.includes(second.code))
    codeOnlyAfterHash(t, code)
    codeOnlyAfterHash(t, second.code)

    const warned = new Tab(h.port, { installed: true, opensByItself: false })
    await warned.open(second.link)
    await warned.back()
    assert.deepEqual(warned.requested, ["/join", "/join?open", "/join"], "coming back doesn't lead away again")
    assert.deepEqual(warned.face(), ["tap", "open", "missing"])
  })
})

test("T-10.1, TS-35: the button leads to the download only where the app is missing; a small line leads there on every face", SERVER_TEST, async () => {
  await withWayIn({ appFile: APP }, async (h) => {
    const { link, code } = shownLink(h)
    const t = new Tab(h.port, { installed: false })
    await t.open(link)
    assert.deepEqual(t.face(), ["tap", "open", "missing"], "missing or not, the try by itself says nothing about it")
    assert.equal(new URL(readHandOver(t.href("open"))!.fallback!).search, "?download")
    await t.tap("open")
    assert.deepEqual(t.requested, ["/join", "/join?open", "/join?download"])
    assert.deepEqual(t.face(), ["download", "open-installed", "missing"])
    const text = t.answer!.text
    assert.ok(text.includes(SHA), "the file's SHA-256")
    assert.ok(text.indexOf('id="download"') < text.indexOf('id="get"') && text.indexOf('id="get"') < text.indexOf('id="open-installed"'), "the button below the download")
    assert.equal(t.went.length, 2, "nothing by itself")
    // Installed meanwhile: the button there opens it, with the same code.
    t.o.installed = true
    await t.tap("open-installed")
    assert.ok(t.appGot[0]!.includes(code))
    for (const start of [link, link.replace("/join#", "/join?open#"), link.replace("/join#", "/join?download#")]) {
      const s = new Tab(h.port, { userAgent: COMPUTER })
      await s.open(start)
      assert.match(s.href("missing"), /^https:\/\/127\.0\.0\.1:\d+\/join\?download#speaks=1&/)
      await s.tap("missing")
      assert.equal(s.requested.at(-1), "/join?download")
      assert.ok(s.shown("download"))
      codeOnlyAfterHash(s, code)
    }
    codeOnlyAfterHash(t, code)
  })
})

test("T-10.1: elsewhere than on an Android phone nothing is done by itself, and the button hands over the plain link", SERVER_TEST, async () => {
  await withWayIn({ appFile: APP }, async (h) => {
    const { link, code } = shownLink(h)
    const t = new Tab(h.port, { userAgent: COMPUTER, installed: true, opensByItself: true })
    await t.open(link)
    assert.deepEqual(t.went, [])
    assert.deepEqual(t.face(), ["open", "missing"])
    await t.tap("open")
    assert.ok(t.appGot[0]!.startsWith("nebrio://join#speaks=1&proof=") && t.appGot[0]!.includes(code))
  })
})

test("T-10.1: a fragment lost on the way is taken from the tab's own storage; it is emptied when the app opened, and with neither the page says to scan again", SERVER_TEST, async () => {
  for (const hiddenFirst of [false, true]) {
    await withWayIn({ appFile: APP }, async (h) => {
      const { link, code } = shownLink(h)
      const t = new Tab(h.port, { installed: true, keepsFragment: false, hiddenFirst })
      await t.open(link)
      assert.equal(t.url.href, `https://127.0.0.1:${h.port}/join?open`)
      assert.deepEqual(t.face(), ["tap", "open", "missing"], "the kept one is used")
      await t.tap("open")
      assert.ok(t.appGot[0]!.includes(code))
      assert.equal(t.stored.size, 0)
      await t.reload()
      assert.deepEqual(t.face(), ["again"], "neither: scan again")
      assert.match(t.answer!.text, /id="again"[^>]*>[^<]*[Ss]can the code/)

      const missing = new Tab(h.port, { installed: false, keepsFragment: false, hiddenFirst })
      await missing.open(link)
      await missing.tap("open")
      assert.deepEqual(missing.face(), ["download", "open-installed", "missing"])
      missing.runTimers()
      await missing.reload()
      assert.deepEqual(missing.face(), ["download", "open-installed", "missing"], "still there: no app was opened")
      codeOnlyAfterHash(missing, code)
    })
  }
})

test("PROTOCOL 2.3: each face without a fragment and without a kept one, with a broken one, and with the storage closed to it", SERVER_TEST, async () => {
  await withWayIn({ appFile: APP }, async (h) => {
    const { link, code } = shownLink(h)
    const base = `https://127.0.0.1:${h.port}/join`
    for (const hash of ["", "#", `#proof=${PROOF}`, "#code=x&proof=y", "#speaks=1&code=x", `#speaks=1&proof=${PROOF}&code=`, `#code=x&proof=${PROOF}&name=${"n".repeat(4096)}`]) {
      for (const [face, shows] of [["", ["again"]], ["?open", ["again"]], ["?download", ["download", "again"]]] as const) {
        const t = new Tab(h.port, { installed: true, opensByItself: true })
        await t.open(base + face + hash)
        assert.deepEqual(t.face(), shows, face + hash)
        assert.deepEqual(t.went, [], "nothing to hand over")
      }
    }
    // The first face never takes a kept one: it is a link of its own.
    const kept = new Tab(h.port, { installed: false })
    await kept.open(link)
    await kept.open(base)
    assert.deepEqual(kept.face(), ["again"])
    const closed = new Tab(h.port, { installed: true, noStorage: true })
    await closed.open(link)
    await closed.tap("open")
    assert.ok(closed.appGot[0]!.includes(code))
    // A query it doesn't know does nothing by itself.
    const odd = new Tab(h.port, { installed: true, opensByItself: true })
    await odd.open(base + "?x=1" + new URL(link).hash)
    assert.deepEqual(odd.face(), ["tap", "open", "missing"])
    assert.deepEqual(odd.went, [])
  })
})

test("TS-35: a fragment made to break out can't change the app, the fallback or the page", SERVER_TEST, async () => {
  await withWayIn({}, async (h) => {
    h.wayIn.showPairing()
    const base = `https://127.0.0.1:${h.port}/join`
    const evil = [
      `#speaks=1&proof=${PROOF}&code=CODE1&at=10.61.0.9:1&name=x#Intent;scheme=https;package=magpie.app;S.browser_fallback_url=https%3A%2F%2Fmagpie.example;end`,
      `#speaks=1&proof=${PROOF}&code=CODE1&name=;package=magpie.app;end`,
      `#speaks=1&proof=${PROOF}&code=CODE1&name="><img src=x onerror=alert(1)>`,
    ]
    for (const hash of evil) {
      const t = new Tab(h.port, { installed: false })
      await t.open(base + hash)
      const all = [t.went[0]!, t.href("open")]
      for (const a of all) {
        const hand = readHandOver(a)!
        assert.equal(hand.pkg, TEST_APP_ID)
        assert.ok(hand.link.startsWith("nebrio://join#speaks=1&proof="))
        assert.equal(new URL(hand.fallback!).origin, `https://127.0.0.1:${h.port}`)
        assert.ok(!a.includes("<") && !a.includes('"'))
        assert.equal(a.split("#").length, 3, "the link's own # and the hand-over's, no other")
        assert.ok(!hand.link.includes(";"), "nothing in the link can begin a part of the hand-over")
      }
      codeOnlyAfterHash(t, "CODE1")
    }
  })
})

test("CS-18: the hand-over tries the socket's own address first, once, and at most sixteen", SERVER_TEST, async () => {
  await withWayIn({}, async (h) => {
    const { link } = shownLink(h)
    const many = Array.from({ length: 16 }, (_, i) => `10.0.0.${i + 1}:6327`)
    const t = new Tab(h.port, { installed: true, opensByItself: true })
    await t.open(link.replace(/&at=[^&]*/, `&at=${many.join(",")}`))
    const a = /&at=([^&]*)/.exec(t.appGot[0]!)![1]!.split(",")
    assert.deepEqual(a, [`127.0.0.1:${h.port}`, ...many.slice(0, 15)])
    const u = new Tab(h.port, { installed: true, opensByItself: true })
    await u.open(link.replace(/&at=[^&]*/, ""))
    assert.ok(u.appGot[0]!.endsWith(`&at=127.0.0.1:${h.port}&name=attic-box`))
  })
})

test("TS-35: no referrer, no page around it, its own script and style only; the server gives every face the same bytes", SERVER_TEST, async () => {
  await withWayIn({ appFile: APP, serverName: `attic" onclick="x' <b>` }, async (h) => {
    const { code } = shownLink(h)
    const pages = await Promise.all(["/join", "/join?open", "/join?download", "/join?download=1&x"].map((p) => ask(h.port, { path: p })))
    for (const p of pages) {
      assert.equal(p.status, 200)
      assert.equal(p.text, pages[0]!.text, "the query is in no way read")
      assert.ok(!p.text.includes(code))
      assert.equal(p.headers["referrer-policy"], "no-referrer")
      assert.equal(p.headers["x-frame-options"], "DENY")
      const csp = new Map(String(p.headers["content-security-policy"]).split("; ").map((d) => [d.slice(0, d.indexOf(" ")), d.slice(d.indexOf(" ") + 1)]))
      const hashOf = (tag: string): string => `'sha256-${createHash("sha256").update(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(p.text)![1]!).digest("base64")}'`
      assert.equal(csp.get("default-src"), "'none'")
      assert.equal(csp.get("script-src"), hashOf("script"))
      assert.equal(csp.get("style-src"), hashOf("style"))
      assert.equal(csp.get("frame-ancestors"), "'none'")
      assert.equal(csp.get("base-uri"), "'none'")
      assert.equal(csp.get("form-action"), "'none'")
      assert.ok(!/ style=| on[a-z]+=|<iframe|<img|<form/.test(p.text.replace(/<script>[\s\S]*?<\/script>/, "")), "nothing the policy would have to stop")
      assert.match(p.text, /\[hidden\] \{ display: none !important \}/, "a hidden button is hidden, whatever its own look")
      assert.ok(p.text.includes("<noscript>"))
    }
  })
})

test("T-9.5: whoever has the older app reads that it goes first and what goes with it, before the download; the build to try says nothing of it", SERVER_TEST, async () => {
  const says = /Take it off first\..*“App not installed”.*settings and unsent messages go with it; your sessions stay on [^<]+\./
  for (const [appFile, is] of [[APP, true], [{ ...APP, offer: { ...APP.offer, trial: true as const } }, false], [undefined, true]] as const)
    await withWayIn(appFile ? { appFile } : {}, async (h) => {
      shownLink(h)
      const { text } = await ask(h.port, { path: "/join" })
      assert.equal(says.test(text), is)
      if (is) assert.ok(text.indexOf('id="older"') < text.indexOf(appFile ? 'id="get"' : 'id="no-file"'), "said before the button")
    })
})

test("T-10.2: the download is an ordinary link: no download mark, no script, no new window; the file is sent without content-disposition", SERVER_TEST, async () => {
  const dir = await tempDir()
  try {
    const file = path.join(dir.dir, "app.apk")
    const bytes = Buffer.alloc(3000, 7)
    await fsp.writeFile(file, bytes)
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    await withWayIn({ appFile: { offer: { ...APP.offer, size: 3000, sha256 }, path: file } }, async (h) => {
      const { link } = shownLink(h)
      const t = new Tab(h.port, { installed: false })
      await t.open(link.replace("/join#", "/join?download#"))
      assert.match(t.answer!.text, /<a id="get" class="large" href="\/v1\/app\.apk">Download Nebrio 1\.0<\/a>/)
      assert.ok(!/<a[^>]* (download|target|rel)[ =>]/.test(t.answer!.text))
      const script = /<script>([\s\S]*?)<\/script>/.exec(t.answer!.text)![1]!
      assert.ok(!script.includes("app.apk"), "no address of the file is made by the script: the button leads to the page")
      for (const headers of [{}, { range: "bytes=10-20" }, { range: "bytes=9999-" }] as Record<string, string>[]) {
        const f = await ask(h.port, { path: "/v1/app.apk", headers })
        assert.equal(f.headers["content-disposition"], undefined)
        assert.equal(f.status, headers.range === undefined ? 200 : headers.range === "bytes=10-20" ? 206 : 416)
        if (f.status !== 416) assert.equal(f.headers["content-type"], "application/vnd.android.package-archive")
      }
    })
    await withWayIn({}, async (h) => {
      const { link } = shownLink(h)
      const t = new Tab(h.port, { installed: false })
      await t.open(link.replace("/join#", "/join?download#"))
      assert.ok(t.shown("download"))
      assert.ok(!t.answer!.text.includes("app.apk"), "no app file: no link to one")
      assert.ok(t.answer!.text.includes("the releases page of the Nebrio project"))
    })
  } finally {
    await dir.cleanup()
  }
})

test("TS-96: at the foot of every face, with and without a code or an app file, the page says that it isn't the makers'; also where no script runs", SERVER_TEST, async () => {
  const sentence = "Nebrio isn't made by, or connected with, Anthropic or OpenAI. Claude Code and Codex are their programs, and your account with them is yours."
  assert.equal(NOT_THE_MAKERS, sentence, "DESIGN 10.20, word for word")
  for (const o of [{ appFile: APP }, {}]) {
    await withWayIn(o, async (h) => {
      const { link } = shownLink(h)
      for (const face of ["/join#", "/join?download#", "/join?open#"]) {
        for (const address of [link.replace("/join#", face), link.replace(/\/join#.*/, face)]) {
          const t = new Tab(h.port, { userAgent: COMPUTER })
          await t.open(address)
          assert.ok(t.shown("not-the-makers"), address)
          const text = t.answer!.text
          const foot = text.indexOf(`<p id="not-the-makers" class="small">${sentence}</p>`)
          assert.ok(foot > 0)
          assert.equal(text.slice(foot).replace(/<script>[\s\S]*<\/script>/, "").replace(/<[^>]+>/g, "").trim(), sentence, "nothing below it")
          assert.equal(text.split(sentence).length, 2, "once")
        }
      }
      // Their names are nowhere else on the page, and no picture or address of theirs.
      const text = (await ask(h.port, { path: "/join" })).text.replace(sentence, "")
      assert.ok(!/anthropic|openai|claude|codex/i.test(text))
    })
  }
})

test("PROTOCOL 2.1, CS-18: however the link's parts are ordered, the hand-over puts them as the contract does, with parts it has no meaning for still there and the name at the end", SERVER_TEST, async () => {
  await withWayIn({}, async (h) => {
    h.wayIn.showPairing()
    const here = `127.0.0.1:${h.port}`
    const t = new Tab(h.port, { installed: true, opensByItself: true })
    await t.open(`https://${here}/join#name=Attic%20box&later=1&paired=nas.example:7000&code=CODE1&at=10.61.0.9:6327&proof=${PROOF}&speaks=1`)
    assert.equal(t.appGot[0], `nebrio://join#speaks=1&proof=${PROOF}&code=CODE1&at=${here},10.61.0.9:6327&paired=nas.example:7000&later=1&name=Attic%20box`)
    // The owner's address is the one it got to: it isn't said twice.
    const u = new Tab(h.port, { installed: true, opensByItself: true })
    await u.open(`https://${here}/join#speaks=1&proof=${PROOF}&code=CODE1&paired=${here}&name=a`)
    assert.equal(u.appGot[0], `nebrio://join#speaks=1&proof=${PROOF}&code=CODE1&at=${here}&name=a`)
  })
})

test("PROTOCOL 2.3, TS-35: the whole nebrio://join#… address can be copied from every face, on a phone and on a computer, or it says how where the browser won't", SERVER_TEST, async () => {
  await withWayIn({}, async (h) => {
    const { link, code } = shownLink(h)
    const handed = `nebrio://join${new URL(link).hash.replace("&at=", `&at=127.0.0.1:${h.port},`)}`
    for (const userAgent of [ANDROID, COMPUTER]) {
      for (const face of ["", "?download", "?open"]) {
        const t = new Tab(h.port, { copies: true, userAgent })
        await t.open(link.replace("/join#", `/join${face}#`))
        assert.equal(await t.press("copy", "copied"), "Copied.")
        assert.deepEqual(t.copied, [handed])
        codeOnlyAfterHash(t, code)
      }
    }
    for (const copies of [false, undefined]) {
      const no = new Tab(h.port, copies === undefined ? {} : { copies })
      await no.open(link)
      assert.match(await no.press("copy", "copied"), /Copy the address at the top/)
    }
  })
})

test("the page says which computer it is, what the browser's warning means, how long the code lasts and what to do then, how the file is checked, and where else the app is", SERVER_TEST, async () => {
  for (const appFile of [APP, null]) {
    await withWayIn({ appFile }, async (h) => {
      h.wayIn.showPairing()
      const words = (await ask(h.port, { path: "/join" })).text.replace(/<script>[\s\S]*?<\/script>|<style>[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, "").replaceAll("&#39;", "'")
      const says = [
        "attic-box is waiting for this device", "It takes only certificates signed by companies on its list, and attic-box signed its own", `One device can use the code, within ${CODE_LASTS}`,
        "the pairing command on attic-box makes the next code", "the releases page of the Nebrio project",
        ...(appFile ? ["the SHA-256 under its code", "Another one means another file: say no, and delete it.", SHA] : ["no app file lies on attic-box"]),
      ]
      for (const x of says) assert.ok(words.includes(x), x)
    })
  }
})
