/** The browser asks for nothing of its own; what it can't be kept from isn't counted as the session's. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { line, makeLab, siteAsk } from "./helpers/lab.ts"
import { IMAGE } from "./helpers/porch.ts"

const ITS_OWN = ["update.googleapis.com", "clients2.google.com", "redirector.gvt1.com", "r5---sn-abc.gvt1.com", "optimizationguide-pa.googleapis.com"]

test("what the browser asks its makers for is refused and in no count, held to places or not; without a browser it is a place like any", { timeout: 60_000 }, async (t) => {
  const l = await makeLab(...ITS_OWN, "docs.python.org")
  t.after(() => l.close())
  const sites = []
  for (const [i, n] of ITS_OWN.entries()) sites.push(await l.site(n, `142.250.1.${i + 1}`))
  await l.site("docs.python.org", "151.101.0.223")
  for (const kind of ["places", "internet_only", "home_network"] as const) {
    const reach = [{ name: "docs.python.org", how: "open" as const }]
    const d = await l.door(kind, { reach, browser: true })
    d.door.open()
    for (const n of ITS_OWN) {
      assert.equal((await siteAsk(d.path, n))?.status, undefined, `${kind} ${n}`)
      const said = (await line(d.path, { t: "connect", to: n.toUpperCase(), port: 443 })).a!
      assert.equal(said.ok, false)
      await line(d.path, { t: "name", name: n })
    }
    assert.equal((await siteAsk(d.path, "docs.python.org"))?.status, 200)
    const r = d.counter.reached(0)
    assert.deepEqual([r.places.map((p) => p.name.text), r.refusedTimes, r.complete], [["docs.python.org"], 0, true])
  }
  assert.deepEqual(sites.map((s) => s.connections()), ITS_OWN.map(() => 0))
  const without = await l.door("internet_only")
  without.door.open()
  assert.equal((await siteAsk(without.path, ITS_OWN[0]!))?.status, 200)
})

test("one the person named themselves is reached and counted, also with a browser", { timeout: 60_000 }, async (t) => {
  const l = await makeLab("update.googleapis.com")
  t.after(() => l.close())
  await l.site("update.googleapis.com", "142.250.1.1")
  const d = await l.door("places", { reach: [{ name: "update.googleapis.com", how: "open" }], browser: true })
  d.door.open()
  assert.equal((await siteAsk(d.path, "update.googleapis.com"))?.status, 200)
  assert.equal(d.counter.reached(0).places.length, 1)
})

test("the browser is started without all that makes requests of its own", () => {
  const web = fs.readFileSync(path.join(IMAGE, "web.py"), "utf8")
  for (const f of ["--disable-component-update", "--disable-background-networking", "--disable-sync", "--disable-default-apps", "--disable-extensions", "--disable-domain-reliability", "--no-pings", "--disable-client-side-phishing-detection",
    "--disable-breakpad", "--disable-field-trial-config", "--metrics-recording-only", "--disable-component-extensions-with-background-pages"]) assert.ok(web.includes(`"${f}"`), f)
  assert.match(web, /--disable-features=[^"]*OptimizationHints/)
  const s = JSON.parse(fs.readFileSync(path.join(IMAGE, "web-settings.json"), "utf8"))
  assert.deepEqual([s.ComponentUpdatesEnabled, s.SpellcheckEnabled, s.SpellCheckServiceEnabled, s.AlternateErrorPagesEnabled, s.DomainReliabilityAllowed, s.PaymentMethodQueryEnabled], [false, false, false, false, false, false])
})
