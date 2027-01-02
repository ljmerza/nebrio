package nebrio.demo

import nebrio.model.wire.JsonObject
import nebrio.testing.jarr
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr

/** The Linux computer in the workshop: a tide clock that ran an hour late, a recipe box, and ten years of birds. */
class Workshop(before: Before) : Computer("workshop", "linux", "/home/me", before) {
    private val clock = "$home/code/tide-clock"

    private val localTime = Comparison(listOf(
        Passage(12, 12, listOf(
            " export function tideTable(port) {",
            "-  const hour = hourAt(port, today())",
            "   return tidesOf(port).map((tide) => {",
            "-    return addHours(tide, hour)",
            "+    // By summer time on that day.",
            "+    const hour = hourAt(port, tide.day)",
            "+    return addHours(tide, hour)",
            "   })",
            " }")),
        Passage(31, 32, listOf(
            " export function nextTide(table, now) {",
            "-  return table.find(isAfter(now))",
            "+  const next = table.find(isAfter(now))",
            "+  if (!next) throw new TableEnded()",
            "+  return next",
            " }"))))
    private val localTimeTest = Comparison(listOf(Passage(0, 1, listOf(
        "+import { test } from \"node:test\"",
        "+import { equal } from \"node:assert/strict\"",
        "+import { tideTable } from \"../src/local-time.js\"",
        "+",
        "+test(\"a tide after the clocks change\", () => {",
        "+  const [before, after] = tideTable(harbour)",
        "+  equal(before.shown, \"05:12\")",
        "+  equal(after.shown, \"06:58\")",
        "+})"))))
    private val clockFiles = listOf(Triple("src/local-time.js", "changed", localTime), Triple("test/local-time.test.js", "made", localTimeTest))

    override val sessions: List<JsonObject> = listOf(
        session(Tides, "Tides an hour late", "tide-clock", activeAgo = 1, state = asksYou, more = arrayOf(
            "asks" to jarr(askToRun(Tides, "clock-again", "systemctl restart tide-clock", clock, 1, "The clock in the hall goes dark for a moment, then shows the new times.", "Bash(systemctl restart *)")),
            "turn" to turn(12, waitsSince = 1))),
        session(Offline, "Recipes offline", "recipe-box", activeAgo = 0, caution = "accept_edits", state = atWork, more = arrayOf("turn" to turn(18), "workingWord" to jstr("Simmering"))),
        isolatedOf(Photos, "Make the photos smaller", "recipe-box", Offline, 6, 24),
        isolatedOf(Look, "Compare them with the old", "recipe-box", Photos, 4, 27),
        session(Birds, "Ten years of sightings", "bird-log", agent = "codex", model = Codex, effort = "medium", place = "server", control = "runs", activeAgo = 0, state = atWork, more = arrayOf("turn" to turn(7))),
        session(Search, "Faster recipe search", "recipe-box", activeAgo = 34, state = done, more = arrayOf(
            "lastWords" to short("Search is fast now: 11 ms for 5,000 recipes, where it took 870."), "lastReadableAt" to jnum(before.minutes(34)))),
    )

    override val activity = mapOf(
        Offline to jobj("doing" to short("Changing src/offline/store.js"), "todo" to jobj("now" to short("Save changes made while offline"), "next" to jarr(short("Send them when the network is back")), "later" to jnum(0)),
            "stepStartedAt" to jnum(before.seconds(20)), "tokensWritten" to jnum(23_100),
            "helpers" to jarr(helper("agent-r1", "Try it with the network off", "Running npm run test:offline", 4, 18_200), helper("agent-r2", "Look for pictures that are too large", "Reading public/photos", 3, 9_700)), "workflows" to jarr()),
        Birds to jobj("doing" to short("Running python -m birdlog.read 2019.csv"), "todo" to jobj("now" to short("Match the old names of species"), "next" to jarr(short("Read the ten lists in")), "later" to jnum(1)),
            "stepStartedAt" to jnum(before.seconds(50)), "tokensWritten" to jnum(7_900), "helpers" to jarr(), "workflows" to jarr()),
    )

    override val talks = mapOf(
        Tides to Talk(before).apply {
            person(12, "The tide clock is an hour out for places on summer time. Can you find out why, and mend it?")
            read(11, "$clock/src/local-time.js", 58)
            search(10, "hourAt")
            edit(6, "$clock/src/local-time.js", localTime)
            run(3, "npm test", ClockSeconds, "✔ $ClockTests passed\n")
            reply(2, "Found it. The clock looked up summer time **once, for today**, and used that for every day in the table. Any tide after the clocks change was an hour out.\n\n" +
                "Each tide now goes by its own day. All $ClockTests tests pass, and one of them is new.\n\nThe clock in the hall still runs the old code. I'd like to start it again with the new.")
        },
        Offline to Talk(before).apply {
            person(18, "Make the recipe box work without a network. I often cook where there is no signal.")
            reply(17, "Good idea for a kitchen. I'll keep the recipes on the phone and send your changes when the network is back.")
            read(16, "$home/code/recipe-box/src/store.js", 140)
            run(9, "npm test", 14, "✔ 212 passed\n")
            reply(8, "Recipes open without a network now. Next: what you change while offline, and two things beside it that my sub-agents look at.")
            helper(4, "agent-r1", "Try it with the network off", "running")
            helper(3, "agent-r2", "Look for pictures that are too large", "running")
        },
        Photos to Talk(before).apply {
            person(6, "Make every photo in public/photos small enough to keep on a phone. Work in the copy.", from = "terminal")
            run(5, "npm run photos", 41, "640 photos, 212 MB before, 31 MB now\n")
            reply(4, "640 photos are down to 31 MB. Another session compares each with the old one, so that none has lost its colours.")
        },
        Look to Talk(before).apply {
            person(4, "Compare each photo in photos-small with the one in photos, and name those that look different.", from = "terminal")
            reply(2, "I'm through 200 of 640. None looks different so far.")
        },
        Birds to Talk(before).apply {
            person(7, "Read in the old sighting lists, 2015 to 2024. Some birds have other names today.", from = "desktop")
            reply(6, "Ten lists, 14,212 sightings. I'll match the old names first, then read the lists in one by one.")
        },
        Search to Talk(before).apply {
            person(52, "Search takes nearly a second. Can it be faster?")
            read(51, "$home/code/recipe-box/src/search.js", 96)
            run(36, "npm test", 13, "✔ 212 passed\n")
            reply(34, "Search is fast now. It went through every recipe for every word; now it looks the words up in an index.\n\n" +
                "| Recipes | Before | Now |\n|---|---:|---:|\n| 500 | 90 ms | 4 ms |\n| 5,000 | 870 ms | 11 ms |\n| 50,000 | 9.2 s | 38 ms |\n\n" +
                "```mermaid\nflowchart TD\n  A[Words you type] --> B[The index]\n  B --> C[The best 20, titles first]\n```\n\n" +
                "The index is made anew when you save a recipe. All 212 tests pass.")
            end(34, 1_080)
        },
    )

    override val boards = mapOf(Offline to jobj("sessionId" to jstr(Offline), "readAt" to jnum(before.now), "total" to jnum(3), "rows" to jarr(
        row("agent-r2", "Look for pictures that are too large", "running", 3, null, "Reading public/photos", 9_700, 6),
        row("agent-r1", "Try it with the network off", "running", 4, null, "Running npm run test:offline", 18_200, 11),
        row("h-0", "Read how the app saves recipes", "succeeded", 17, 15, "Three places save; all go through store.js", 12_900, 8))))
    private fun row(id: String, name: String, state: String, ago: Long, endedAgo: Long?, last: String, tokens: Long, cents: Long) = jobj("kind" to jstr("helper"), "helperId" to jstr(id), "name" to short(name), "state" to jstr(state),
        "startedAt" to jnum(before.minutes(ago)), "endedAt" to endedAgo?.let { jnum(before.minutes(it)) }, "last" to short(last), "use" to jobj("tokens" to jnum(tokens), "microUsd" to jnum(cents * 10_000)))

    override val changes = mapOf(Tides to changed(Tides, "tide-clock", "summer-time", clockFiles))
    override val comparisons = clockFiles.associate { (path, _, c) -> (Tides to path) to c }

    override val uses = mapOf(Tides to Used(37, 6_700, 53), Offline to Used(58, 23_100, 217), Birds to Used(13, 7_900, null), Search to Used(26, 14_600, 109))
    override val agents = listOf(
        agent("claude_code", "2.1.340", "Max", window("short", 300, 57, 74), window("week", 10_080, 38, 4 * 1_440 + 210)),
        agent("codex", "0.171.2", "Plus", window("short", 300, 22, 163), window("week", 10_080, 49, 2 * 1_440 + 35)))
    private val subscribed = "Paid by your Claude subscription."
    private val theirOwn = "Isolated sessions have a sign-in of their own."
    override val accounts = listOf(account("ac-home", "Home", "Max", 3, true), account("ac-choir", "Choir", "Pro", 0, false))
    override val runsOn = listOf(entry("ac-home", "Home", "subscription", subscribed, 3, forNew = true, isolated = theirOwn), entry("ac-choir", "Choir", "subscription", subscribed, 0, isolated = theirOwn),
        entry("pv-orchard", "Orchard", "anthropic_key", "You pay Anthropic for what is used, apart from any subscription.", 0))
    override val folders = suggested(folder("tide-clock", 1), folder("recipe-box", 2), folder("bird-log", 3), folder("garden-lights", 4_000))

    override val terminals = mapOf(Tides to listOf(
        "\u001b[2m> The tide clock is an hour out for\u001b[0m", "\u001b[2m  places on summer time.\u001b[0m",
        "\u001b[2m  Can you find out why, and mend it?\u001b[0m", "",
        "\u001b[32m●\u001b[0m \u001b[1mRead\u001b[0m src/local-time.js", "\u001b[2m  58 lines\u001b[0m", "",
        "\u001b[32m●\u001b[0m \u001b[1mEdit\u001b[0m src/local-time.js",
        "\u001b[31m  - const hour = hourAt(port, today())\u001b[0m", "\u001b[32m  + const hour = hourAt(port, tide.day)\u001b[0m", "",
        "\u001b[32m●\u001b[0m \u001b[1mRun\u001b[0m npm test",
        "\u001b[32m  ✔\u001b[0m the table has two highs a day", "\u001b[32m  ✔\u001b[0m the next tide is never a past one", "\u001b[32m  ✔\u001b[0m a tide after the clocks change", "    has the new hour", "  $ClockTests passed, 0 failed \u001b[2m($ClockSeconds s)\u001b[0m", "",
        "\u001b[33m●\u001b[0m \u001b[1mRun\u001b[0m systemctl restart tide-clock", "\u001b[33m  Waiting for your approval\u001b[0m", "").joinToString("\r\n"))

    companion object {
        /** The clock knows 31 harbours, each looked at once on a winter's and once on a summer's day; 8 tests are of its pages, and one is new. */
        private const val ClockTests = 31 * 2 + 8 + 1
        /** Each asks for a day's table: about six in a second on the small computer in the hall. */
        private const val ClockSeconds = ClockTests / 6 + 1L
        const val Tides = "3f7c21d8-tides"
        const val Offline = "a04e96b2-offline"
        const val Photos = "c5d80f3a-photos"
        const val Look = "d1b7a26e-look"
        const val Birds = "cx7d1580-birds"
        const val Search = "58b9c3e1-search"
    }
}
