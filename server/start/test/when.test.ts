import assert from "node:assert/strict"
import { test } from "node:test"
import { DAY, HOUR } from "../src/values.ts"
import { hourAndMinute, latestMissed, momentOf, nextMoment, zoneToGoBy, whenWords, type Repeating } from "../src/when.ts"

const LIMIT = { timeout: 60_000 }
const at = (iso: string): number => Date.parse(iso)
const iso = (t: number | null): string | null => (t === null ? null : new Date(t).toISOString().replace(":00.000Z", "Z"))
const daily = (time: string): Repeating => ({ kind: "daily", time })
function several(w: Repeating, from: string, zone: string, n: number): (string | null)[] {
  const out: (string | null)[] = []
  for (let t: number | null = at(from); t !== null && out.length < n; ) out.push(iso((t = nextMoment(w, t, zone))))
  return out
}

test("a daily time stays at its hour of the wall clock through both changes of summer time", LIMIT, () => {
  assert.deepEqual(several(daily("08:30"), "2026-03-28T00:00Z", "Europe/London", 3), ["2026-03-28T08:30Z", "2026-03-29T07:30Z", "2026-03-30T07:30Z"])
  assert.deepEqual(several(daily("08:30"), "2026-10-24T00:00Z", "Europe/London", 3), ["2026-10-24T07:30Z", "2026-10-25T08:30Z", "2026-10-26T08:30Z"])
  assert.deepEqual(several(daily("09:00"), "2026-03-07T00:00Z", "America/New_York", 3), ["2026-03-07T14:00Z", "2026-03-08T13:00Z", "2026-03-09T13:00Z"])
})

test("a time the night of summer time leaves out goes as much later as the clock jumped: 01:30 at 02:30", LIMIT, () => {
  for (const w of [daily("01:30"), { kind: "days", days: [7], time: "01:30" }] as Repeating[]) {
    const m = nextMoment(w, at("2026-03-28T12:00Z"), "Europe/London")
    assert.deepEqual([iso(m), hourAndMinute(m!, "Europe/London")], ["2026-03-29T01:30Z", "02:30"])
  }
  const shown = (local: string, zone: string): string => hourAndMinute(momentOf(at(local), zone)!, zone)
  assert.deepEqual(["01:00", "01:59", "02:00"].map((x) => shown(`2026-03-29T${x}Z`, "Europe/London")), ["02:00", "02:59", "02:00"])
  assert.equal(shown("2026-10-04T02:10Z", "Australia/Lord_Howe"), "02:40", "there the clock jumps half an hour")
  assert.equal(hourAndMinute(nextMoment({ kind: "weekdays", time: "00:20" }, at("2026-04-23T12:00Z"), "Africa/Cairo")!, "Africa/Cairo"), "01:20")
})

test("a time that comes twice goes at the first of the two, and not again", LIMIT, () => {
  assert.deepEqual(several(daily("01:30"), "2026-10-24T12:00Z", "Europe/London", 2), ["2026-10-25T00:30Z", "2026-10-26T01:30Z"])
  assert.deepEqual(several({ kind: "days", days: [7], time: "01:30" }, "2026-10-24T12:00Z", "Europe/London", 2), ["2026-10-25T00:30Z", "2026-11-01T01:30Z"])
  assert.equal(iso(nextMoment(daily("01:30"), at("2026-10-25T01:00Z"), "Europe/London")), "2026-10-26T01:30Z", "asked between the two")
})

test("weekdays are Monday to Friday and chosen days 1 for Monday to 7 for Sunday, by the computer's own date", LIMIT, () => {
  // 18 December 2026 is a Friday.
  assert.deepEqual(several({ kind: "weekdays", time: "08:30" }, "2026-12-18T00:00Z", "UTC", 3), ["2026-12-18T08:30Z", "2026-12-21T08:30Z", "2026-12-22T08:30Z"])
  assert.deepEqual(several({ kind: "days", days: [7, 1], time: "00:00" }, "2026-12-18T00:00Z", "UTC", 3), ["2026-12-20T00:00Z", "2026-12-21T00:00Z", "2026-12-27T00:00Z"])
  assert.equal(iso(nextMoment({ kind: "days", days: [1], time: "06:00" }, at("2026-12-18T00:00Z"), "Pacific/Auckland")), "2026-12-20T17:00Z")
  assert.equal(iso(nextMoment(daily("08:30"), at("2026-12-18T08:30Z"), "UTC")), "2026-12-19T08:30Z", "never the moment asked from")
  assert.equal(nextMoment({ kind: "days", days: [], time: "08:00" }, 0, "UTC"), null)
})

test("of the times that were missed only the latest counts, however long the computer was off", LIMIT, () => {
  const w = daily("09:00")
  assert.equal(iso(latestMissed(w, at("2026-12-18T09:00Z"), at("2026-12-20T09:20Z"), "UTC")), "2026-12-20T09:00Z")
  assert.equal(iso(latestMissed(w, at("2026-12-18T09:00Z"), at("2026-12-18T09:00Z"), "UTC")), "2026-12-18T09:00Z")
  assert.equal(latestMissed(w, at("2026-12-18T09:00Z"), at("2026-12-18T08:59Z"), "UTC"), null)
  assert.equal(iso(latestMissed(w, at("2016-01-01T09:00Z"), at("2026-12-20T09:20Z"), "UTC")), "2026-12-20T09:00Z")
  assert.equal(iso(latestMissed({ kind: "days", days: [1], time: "09:00" }, 0, at("2026-12-20T09:20Z"), "UTC")), "2026-12-14T09:00Z")
})

test("over two years in ten zones there is one moment for every day, each later than the last, at its time or just past a gap", LIMIT, () => {
  for (const zone of ["Africa/Cairo", "America/New_York", "America/Santiago", "America/St_Johns", "Asia/Beirut", "Asia/Kathmandu", "Australia/Lord_Howe", "Europe/London", "Pacific/Auckland", "UTC"]) {
    for (const time of ["00:00", "02:15", "23:45"]) {
      let n = 0
      let other = 0
      for (let t = at("2026-01-01T12:00Z"); ; n++) {
        const next = nextMoment(daily(time), t, zone)!
        if (next > at("2028-01-01T12:00Z")) break
        assert.ok(n === 0 || (next - t >= DAY - 2 * HOUR && next - t <= DAY + 2 * HOUR), `${zone} ${time} ${iso(next)}`)
        if (hourAndMinute(next, zone) !== time) other++
        t = next
      }
      assert.equal(n, 730, `${zone} ${time}`)
      assert.ok(other <= 2, `${zone} ${time}: only where a year's one gap is`)
    }
  }
})

test("a day a place left out has no moment, and where the zone's name says nothing here the computer's own clock counts", LIMIT, () => {
  assert.equal(momentOf(at("2011-12-30T08:30Z"), "Pacific/Apia"), null, "Samoa had no 30 December 2011")
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  assert.deepEqual(["Harbour/Quay_4", undefined, "", "Asia/Kathmandu"].map(zoneToGoBy), [here, here, here, "Asia/Kathmandu"])
  assert.deepEqual(["Asia/Kathmandu", "America/St_Johns", "UTC"].map((zone) => hourAndMinute(at("2026-02-11T21:40Z"), zone)), ["03:25", "18:10", "21:40"])
})

test("how often a schedule goes, in words", LIMIT, () => {
  assert.deepEqual([daily("23:40"), { kind: "weekdays" as const, time: "08:20" }, { kind: "days" as const, days: [5, 2], time: "23:40" }, { kind: "at" as const, at: at("2026-07-01T07:00Z") }, { kind: "limit_lifts" as const, agent: "codex" as const }].map((w) => whenWords(w, "Europe/London")), [
    "Daily at 23:40", "Monday to Friday at 08:20", "Every Tuesday and Friday at 23:40", "Once, on 2026-07-01 at 08:00,", "Once, when the limit lifts,",
  ])
})
