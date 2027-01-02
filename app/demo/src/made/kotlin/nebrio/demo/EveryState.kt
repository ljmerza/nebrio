package nebrio.demo

import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonValue
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s
import nebrio.testing.set

/** Made-up computers on which every state there is can be looked at, each in a picture of its own (`EveryStateTest`). */
class Made(name: String, machine: String, home: String, before: Before, private val withCodex: Boolean = true, build: Made.() -> Unit) : Computer(name, machine, home, before) {
    val at: Before = before
    override val sessions = ArrayList<JsonObject>()
    override val activity = LinkedHashMap<String, JsonObject>()
    override val talks = LinkedHashMap<String, Talk>()
    override val helperTalks = LinkedHashMap<String, Talk>()
    override val boards = LinkedHashMap<String, JsonObject>()
    override val uses = HashMap<String, Used>()
    private val projects = LinkedHashSet<String>()

    fun talk(id: String, used: Used = Used(34, 11_200, 84), words: Talk.() -> Unit) { talks[id] = Talk(at).apply(words); uses[id] = used }

    fun add(id: String, name: String, project: String, state: JsonObject, active: Long, vararg more: Pair<String, JsonValue?>, began: Long = active + 84, agent: String = "claude_code", model: Pair<String, String> = Opus, effort: String = "high",
        caution: String = "ask", place: String = "own_terminal", control: String = "types") {
        projects += project
        sessions += session(id, name, project, agent, model, effort, place, control, caution, active, state, "startedAt" to jnum(at.minutes(began)), *more)
    }

    val working get() = atWork
    val needsInput get() = asksYou
    val rests get() = done
    fun ended(how: String, why: String? = null) = jobj("kind" to jstr("at_rest"), "outcome" to jstr(how), "failure" to why?.let { short(it) })
    fun runs(ago: Long, waitsSince: Long? = null) = "turn" to turn(ago, waitsSince)
    fun last(words: String, ago: Long) = arrayOf<Pair<String, JsonValue?>>("lastWords" to short(words), "lastReadableAt" to jnum(at.minutes(ago)))
    fun under(by: String) = "startedBy" to jobj("kind" to jstr("session"), "sessionId" to jstr(by))

    fun command(s: String, id: String, command: String, project: String, ago: Long, why: String, rule: String) = askToRun(s, id, command, "$home/code/$project", ago, why, rule)
    fun question(s: String, id: String, header: String, text: String, ago: Long, options: List<Pair<String, String>>) = askQuestion(s, id, header, text, ago, options)
    fun change(s: String, id: String, path: String, diff: String, ago: Long, why: String) = jobj("id" to jstr(id), "sessionId" to jstr(s), "openedAt" to jnum(at.minutes(ago)), "announceAt" to jnum(at.minutes(ago)), "silence" to jobj("then" to jstr("waits")),
        "leftStack" to jbool(false), "digest" to jstr(sha256(diff)), "kind" to jstr("tool"), "short" to short("Edit ${path.substringAfterLast('/')}"), "answers" to jarr(jstr("allow_once"), jstr("refuse"), jstr("allow_always")),
        "tool" to jstr("Edit"), "action" to jobj("kind" to jstr("edit"), "path" to jstr(path), "diff" to jstr(diff)), "whole" to jbool(true), "cleaned" to jbool(false), "why" to jobj("text" to jstr(why), "source" to jstr("agent")),
        "ruleOffers" to jarr(jobj("rule" to jstr("Edit(${path.substringBeforeLast('/')}/**)"), "wider" to jarr(), "narrower" to jarr(), "scopes" to jarr(jstr("session"), jstr("project")))))
    fun plan(s: String, id: String, markdown: String, ago: Long) = jobj("id" to jstr(id), "sessionId" to jstr(s), "openedAt" to jnum(at.minutes(ago)), "announceAt" to jnum(at.minutes(ago)), "silence" to jobj("then" to jstr("waits")),
        "leftStack" to jbool(false), "digest" to jstr(sha256(markdown)), "kind" to jstr("plan"), "short" to short("A plan to approve"), "answers" to jarr(jstr("approve_plan"), jstr("keep_planning")), "markdown" to jstr(markdown))
    fun JsonObject.of(helper: String, purpose: String): JsonObject = apply { this["helper"] = jobj("id" to jstr(helper), "purpose" to short(purpose)) }

    /** An isolated session, by itself or under [by]. */
    fun isolated(id: String, name: String, project: String, by: String?, state: JsonObject, active: Long, began: Long, left: Long?, vararg more: Pair<String, JsonValue?>, network: String = "internet_only") {
        projects += project
        sessions += session(id, name, project, "claude_code", Sonnet, "medium", "server", "runs", "skip_asking", active, state, "startedAt" to jnum(at.minutes(began)),
            "sealed" to jobj("network" to jstr(network), "setAside" to jarr(), "endsAt" to left?.let { jnum(at.inMinutes(it)) }), *listOfNotNull(by?.let(::under)).toTypedArray(), *more)
    }

    class Helped(val id: String, val purpose: String, val doing: String?, val ago: Long, val tokens: Long, val state: String = "running", val parent: String? = null)
    fun works(id: String, doing: String, vararg helpers: Helped, next: List<String> = emptyList(), now: String? = null) {
        activity[id] = jobj("doing" to short(doing), "todo" to if (now == null) null else jobj("now" to short(now), "next" to jarr(*next.map { short(it) }.toTypedArray()), "later" to jnum(0)), "stepStartedAt" to jnum(at.seconds(20)), "tokensWritten" to jnum(23_100),
            "helpers" to jarr(*helpers.map { h -> helper(h.id, h.purpose, h.doing, h.ago, h.tokens, h.state).also { o -> h.parent?.let { o["parent"] = jstr(it) } } }.toTypedArray()), "workflows" to jarr())
    }
    private val rows = HashMap<String, ArrayList<JsonObject>>()
    private fun row(of: String, o: JsonObject) { val l = rows.getOrPut(of) { ArrayList() }; l += o; boards[of] = jobj("sessionId" to jstr(of), "readAt" to jnum(at.now), "total" to jnum(l.size.toLong()), "rows" to jarr(*l.toTypedArray())) }
    fun boardHelper(of: String, id: String, name: String, state: String, ago: Long, endedAgo: Long?, last: String, tokens: Long, cents: Long) = row(of, jobj("kind" to jstr("helper"), "helperId" to jstr(id), "name" to short(name), "state" to jstr(state),
        "startedAt" to jnum(at.minutes(ago)), "endedAt" to endedAgo?.let { jnum(at.minutes(it)) }, "last" to short(last), "use" to jobj("tokens" to jnum(tokens), "microUsd" to jnum(cents * 10_000))))
    fun boardIsolated(of: String, id: String, name: String, state: String, ago: Long, endedAgo: Long?, last: String, tokens: Long, cents: Long) = row(of, jobj("kind" to jstr("isolated"), "sessionId" to jstr(id), "name" to short(name), "state" to jstr(state),
        "startedAt" to jnum(at.minutes(ago)), "endedAt" to endedAgo?.let { jnum(at.minutes(it)) }, "last" to short(last), "use" to jobj("tokens" to jnum(tokens), "microUsd" to jnum(cents * 10_000))))

    private fun claude() = agent("claude_code", "2.1.340", "Max", window("short", 300, 31, 130), window("week", 10_080, 38, 3 * 1_440 + 210)).also { a ->
        (a.members["allowance"] as JsonObject)["perModel"] = jobj("state" to jstr("read"), "readAt" to jnum(at.minutes(2)), "models" to jarr(jobj("model" to jobj("id" to jstr("claude-fable-5-2"), "label" to jstr("Fable 5.2")), "usedPercent" to jnum(64), "resetsAt" to jnum(at.inMinutes(3 * 1_440 + 210)), "atLimit" to jbool(false))))
    }
    override val agents: List<JsonObject> = listOfNotNull(claude(), if (withCodex) agent("codex", "0.171.2", "Plus", window("short", 300, 22, 163), window("week", 10_080, 49, 2 * 1_440 + 35)) else null)
    private val subscribed = "Paid by your Claude subscription."
    private val theirOwn = "Isolated sessions have a sign-in of their own."
    override val accounts = if (machine == "linux") listOf(account("ac-home", "Home", "Max", 3, true), account("ac-choir", "Choir", "Pro", 0, false)) else emptyList()
    override val runsOn = if (machine == "linux") listOf(entry("ac-home", "Home", "subscription", subscribed, 3, forNew = true, isolated = theirOwn), entry("ac-choir", "Choir", "subscription", subscribed, 0, isolated = theirOwn),
        entry("pv-orchard", "Orchard", "anthropic_key", "You pay Anthropic for what is used, apart from any subscription.", 0)) else emptyList()

    init { build() }
    override val folders = suggested(*projects.mapIndexed { n, p -> folder(p, 3L + n * 40) }.toTypedArray())

    override fun answer(req: JsonObject): JsonObject? = when (req.s("type")) {
        "session.rules" -> jobj("rules" to jarr(rule("deny", "Read(.env*)", "user", "$home/.claude/settings.json"), rule("ask", "Bash(git push *)", "project", ".claude/settings.json"),
            rule("allow", "Bash(npm test)", "project", ".claude/settings.json"), rule("allow", "Bash(npm run build)", "session", null)), "managedOnly" to jbool(false), "looksAllowedIn" to jarr(), "notRead" to jarr())
        "session.tool_servers" -> jobj("servers" to jarr(jobj("name" to jstr("github"), "state" to jstr("connected"), "tools" to jnum(31), "from" to jstr("user")), jobj("name" to jstr("playwright"), "state" to jstr("connected"), "tools" to jnum(24), "from" to jstr("project")),
            jobj("name" to jstr("sentry"), "state" to jstr("needs_sign_in"), "tools" to jnum(0), "from" to jstr("user"))))
        "session.background_commands" -> jobj("commands" to jarr(jobj("id" to jstr("bg-1"), "command" to short("npm run dev"), "startedAt" to jnum(at.minutes(41)), "state" to jobj("kind" to jstr("running"))),
            jobj("id" to jstr("bg-2"), "command" to short("npm run test:watch"), "startedAt" to jnum(at.minutes(38)), "state" to jobj("kind" to jstr("running"))),
            jobj("id" to jstr("bg-3"), "command" to short("npx tsc --watch"), "startedAt" to jnum(at.minutes(55)), "state" to jobj("kind" to jstr("ended"), "exitCode" to jnum(0)))))
        "session.refused_calls" -> jobj("calls" to jarr())
        "history.page" -> jobj("reachedStart" to jbool(true), "days" to if (machine != "linux") jarr() else jarr(
            day(1, past("h-1", "Dark mode for the shop", "shop-front", "All pages follow the system's setting now.", "done", 25), past("h-2", "Import the 2014 lists", "bird-log", "1,204 sightings are in.", "done", 27, "codex"), past("h-3", "Upgrade to Node 24", "recipe-box", "Two packages don't build yet.", "failed", 30)),
            day(2, past("h-4", "Print the harbour map", "tide-clock", "The map is map.pdf, one page.", "done", 49), past("h-5", "Clean up old branches", "shop-front", "Eleven merged branches are gone.", "stopped", 52))))
        else -> null
    }
    private fun rule(list: String, rule: String, from: String, path: String?) = jobj("list" to jstr(list), "rule" to short(rule), "from" to jstr(from), "path" to path?.let(::jstr))
    private fun day(ago: Long, vararg items: JsonObject) = jobj("day" to jstr(java.time.Instant.ofEpochMilli(at.days(ago)).atZone(java.time.ZoneId.systemDefault()).toLocalDate().toString()), "items" to jarr(*items))
    private fun past(id: String, name: String, project: String, last: String, outcome: String, hours: Long, agent: String = "claude_code") = jobj("sessionId" to jstr(id), "agent" to jstr(agent), "name" to short(name),
        "project" to jobj("folder" to jstr("$home/code/$project"), "name" to jstr(project)), "endedAt" to jnum(at.hours(hours)), "lastWords" to short(last), "outcome" to jstr(outcome), "folderAway" to jbool(false))

    companion object {
        val Fable = "claude-fable-5-2" to "Fable 5.2"
        const val Pulls = "pullRequests"
        fun pulls(n: Long, why: String = "review_not_given") = Pulls to jobj("count" to jnum(n), "needingYou" to jnum(1), "why" to jarr(jstr(why)), "tendsThemItself" to jbool(false))
        fun shells(n: Long) = "backgroundCommands" to jobj("running" to jnum(n), "cantTell" to jnum(0))

        /** A day on which one of each group is there, on two computers. */
        fun day(now: () -> Long): List<DemoServer> { val b = Before(now()); return listOf(DemoServer(workshop(b), now), DemoServer(shed(b), now)) }

        private fun workshop(b: Before) = Made("workshop", "linux", "/home/me", b) {
            add("3f7c-tides", "Tides an hour late", "tide-clock", needsInput, 1, "asks" to jarr(command("3f7c-tides", "k1", "systemctl restart tide-clock", "tide-clock", 1, "The clock in the hall goes dark for a moment.", "Bash(systemctl restart *)")), runs(12, 1), began = 96)
            add("58b9-search", "Faster recipe search", "recipe-box", rests, 9, *last("Search takes 11 ms for 5,000 recipes, where it took 870. The pull request is open.", 9), pulls(1), place = "background_job", caution = "accept_edits")
            add("a04e-offline", "Recipes offline", "recipe-box", working, 0, runs(18), shells(2), caution = "accept_edits", model = Fable, effort = "max")
            works("a04e-offline", "Changing src/offline/store.js", Helped("r1", "Try it with the network off", "Running npm run test:offline", 4, 18_200), now = "Save changes made while offline", next = listOf("Send them when the network is back"))
            add("cx7d-birds", "Ten years of sightings", "bird-log", working, 0, runs(7), agent = "codex", model = Codex, effort = "medium", place = "server", control = "runs")
            works("cx7d-birds", "Running python -m birdlog.read 2019.csv")
            add("91aa-backup", "Nightly backup check", "home-server", ended("failed", "The disk at /mnt/backup isn't there."), 46, *last("I can't check the backup: the disk at /mnt/backup isn't there.", 46), caution = "own_judgement")
            add("77d0-prices", "Round the prices right", "shop-front", rests, 74, *last("Totals are right to the cent now, and 14 new tests say so.", 74), caution = "plan_first")
            talk("3f7c-tides") { person(12, "The tide clock is an hour out. Can you find out why?"); reply(2, "Each tide now goes by its own day. The clock in the hall still runs the old code.") }
            talk("a04e-offline", Used(58, 23_100, 217)) { person(18, "Make the recipe box work without a network."); reply(8, "Recipes open without a network now. Next: what you change while offline.") }
        }
        private fun shed(b: Before) = Made("shed", "mac", "/Users/me", b, withCodex = false) {
            add("7be2-frost", "Frost alarm", "greenhouse", needsInput, 3, "asks" to jarr(question("7be2-frost", "q1", "Temperature", "When should the greenhouse wake you?", 3, listOf("Below 3 °C" to "Time to light the heater", "Below 0 °C" to "Only when it really freezes"))), runs(9, 3), model = Sonnet, effort = "medium")
            add("e91d-labels", "Labels from the shelf list", "label-maker", rests, 130, *last("All 64 labels fit on three sheets.", 130), model = Sonnet, effort = "low")
            talk("7be2-frost") { person(9, "Let the greenhouse send me a message when it gets too cold."); reply(4, "One thing I can't decide for you:") }
        }

        /** One of each group and no more, so that they stand on one screen. */
        fun few(now: () -> Long): List<DemoServer> { val b = Before(now()); return listOf(DemoServer(Made("workshop", "linux", "/home/me", b) {
            add("3f7c-tides", "Tides an hour late", "tide-clock", needsInput, 1, "asks" to jarr(command("3f7c-tides", "k1", "systemctl restart tide-clock", "tide-clock", 1, "The clock in the hall goes dark for a moment.", "Bash(systemctl restart *)")), runs(12, 1))
            add("58b9-search", "Faster recipe search", "recipe-box", rests, 9, *last("Search takes 11 ms now, where it took 870.", 9), pulls(1), place = "background_job", caution = "accept_edits")
            add("a04e-offline", "Recipes offline", "recipe-box", working, 0, runs(18), shells(2), caution = "accept_edits", model = Fable, effort = "max")
            works("a04e-offline", "Changing src/offline/store.js")
            add("91aa-backup", "Nightly backup check", "home-server", ended("failed", "The disk at /mnt/backup isn't there."), 46, *last("The disk at /mnt/backup isn't there.", 46), caution = "own_judgement")
            add("77d0-prices", "Round the prices right", "shop-front", rests, 74, *last("Totals are right to the cent now.", 74), caution = "plan_first")
        }, now)) }

        /** Sessions with others under them, each in a way of its own. */
        fun families(now: () -> Long): List<DemoServer> { val b = Before(now()); return listOf(DemoServer(Made("workshop", "linux", "/home/me", b, withCodex = false) {
            add("one-par", "Recipes offline", "recipe-box", working, 0, runs(18), caution = "accept_edits")
            works("one-par", "Changing src/offline/store.js", Helped("o1", "Try it with the network off", "Running npm run test:offline", 4, 18_200))
            add("deep-par", "The shop in three languages", "shop-front", working, 0, runs(52), model = Fable, caution = "own_judgement")
            works("deep-par", "Reading src/words/en.ts", Helped("d1", "Find every sentence on the pages", "Reading src/pages/cart.tsx", 6, 41_300))
            isolated("deep-a", "Translate into German", "shop-front", "deep-par", working, 0, 31, 89, runs(31))
            works("deep-a", "Writing src/words/de.ts", Helped("d2", "Compare with the glossary", "Reading glossary.csv", 3, 9_100))
            isolated("deep-b", "Check the German on a real page", "shop-front", "deep-a", working, 0, 8, 52, runs(8))
            add("ask-par", "Move the map to new tiles", "harbour-map", needsInput, 0, runs(24),
                "asks" to jarr(command("ask-par", "h1", "npm install maplibre-gl@5", "harbour-map", 2, "The new tiles need it.", "Bash(npm install *)").of("a1", "Draw the new map beside the old")))
            works("ask-par", "Waiting for its sub-agent", Helped("a1", "Draw the new map beside the old", "Running npm install", 9, 22_000))
            add("fail-par", "Shrink the photos", "recipe-box", working, 0, runs(33), caution = "accept_edits")
            works("fail-par", "Reading public/photos", Helped("f1", "Find pictures used nowhere", "Read 640 files", 12, 15_800, state = "failed"), Helped("f2", "Make thumbnails", "Running npm run photos", 5, 6_200))
            add("over-par", "Spring cleaning", "home-server", rests, 64, *last("Everything I could do alone is done.", 64), "over" to jbool(true))
            isolated("over-a", "Sort ten years of scans", "home-server", "over-par", working, 0, 66, 114, runs(66))
            add("done-par", "Labels from the shelf list", "label-maker", rests, 130, *last("All 64 labels fit on three sheets. Three sub-agents checked them.", 130), model = Sonnet, effort = "low")
        }, now)) }

        /** One session in each state it can be in, each with its own talk. */
        fun states(now: () -> Long): List<DemoServer> = states(now, asksBelow = true)
        /** The same while nothing is asked under the one that works. */
        fun calm(now: () -> Long): List<DemoServer> = states(now, asksBelow = false)

        private fun states(now: () -> Long, asksBelow: Boolean): List<DemoServer> { val b = Before(now()); return listOf(DemoServer(Made("workshop", "linux", "/home/me", b, withCodex = false) {
            add("s-work", "Recipes offline", "recipe-box", working, 0, runs(18), shells(2), "workingWord" to jstr("Simmering"), caution = "accept_edits", began = 84)
            works("s-work", "Changing src/offline/store.js", Helped("r1", "Try it with the network off", "Running npm run test:offline", 4, 18_200), Helped("r2", "Look for pictures that are too large", "Reading public/photos", 3, 9_700),
                now = "Save changes made while offline", next = listOf("Send them when the network is back", "Say on the page that it is offline"))
            boardHelper("s-work", "r1", "Try it with the network off", "running", 4, null, "Bash: npm run test:offline", 18_200, 11)
            boardHelper("s-work", "r2", "Look for pictures that are too large", "running", 3, null, "Read: public/photos", 9_700, 6)
            boardIsolated("s-work", "s-iso", "Make the photos smaller", if (asksBelow) "asks_you" else "under_way", 26, null, if (asksBelow) "Keep the originals, or only the small ones?" else "Bash: npm run photos", 90_100, 61)
            boardIsolated("s-work", "s-iso2", "Try the newest browser versions", "under_way", 9, null, "Bash: npm run links", 31_400, 22)
            boardHelper("s-work", "r0", "Read how the app saves recipes", "succeeded", 17, 15, "Three places save; all go through store.js", 12_900, 8)
            if (!asksBelow) isolated("s-iso", "Make the photos smaller", "recipe-box", "s-work", working, 0, 26, null, runs(26))
            else isolated("s-iso", "Make the photos smaller", "recipe-box", "s-work", needsInput, 2, 26, null, runs(26, 2), "asks" to jarr(question("s-iso", "iq", "Originals", "Keep the originals, or only the small ones?", 2, listOf("Keep both" to "212 MB more in the repository", "Only the small ones" to "31 MB, and the originals stay in the history"))))
            isolated("s-iso2", "Try the newest browser versions", "recipe-box", "s-work", working, 0, 9, 51, runs(9))
            works("s-iso2", "Bash: npm run links")
            talk("s-work", Used(58, 23_100, 217)) {
                person(18, "Make the recipe box work without a network. I often cook where there is no signal.")
                helper(17, "r0", "Read how the app saves recipes", "succeeded", "Three places save a recipe. All of them go through store.js, so one change there is enough.", 15, type = "Explore", tokens = 12_900, toolUses = 9)
                run(9, "npm test", 14, "✔ 212 passed\n")
                reply(8, "Recipes open without a network now. Next: what you change while offline, and two things beside it.")
                helper(4, "r1", "Try it with the network off", "running", type = "general-purpose")
                helper(3, "r2", "Look for pictures that are too large", "running", type = "Explore")
            }
            fun asking(id: String, name: String, project: String, ago: Long, vararg asks: JsonObject, caution: String = "ask", words: Talk.() -> Unit) { add(id, name, project, needsInput, ago, "asks" to jarr(*asks), runs(ago + 11, ago), "waitsSince" to jnum(at.minutes(ago)), caution = caution); talk(id, words = words) }
            asking("s-cmd", "Tides an hour late", "tide-clock", 1, command("s-cmd", "k1", "systemctl restart tide-clock", "tide-clock", 1, "The clock in the hall goes dark for a moment, then shows the new times.", "Bash(systemctl restart *)")) {
                person(12, "The tide clock is an hour out for places on summer time. Can you find out why, and mend it?"); read(11, "src/local-time.js", 58); run(3, "npm test", 12, "✔ 71 passed\n")
                reply(2, "Found it. The clock looked up summer time **once, for today**, and used that for every day in the table.\n\nEach tide now goes by its own day. The clock in the hall still runs the old code.") }
            asking("s-edit", "Round the prices right", "shop-front", 2, change("s-edit", "k2", "/home/me/code/shop-front/src/price.ts", "@@ -14,5 +14,6 @@\n export function total(lines: Line[]) {\n-  return lines.reduce((sum, l) => sum + l.price * l.count, 0)\n+  // In whole cents, so that nothing is lost on the way.\n+  const cents = lines.reduce((sum, l) => sum + Math.round(l.price * 100) * l.count, 0)\n+  return cents / 100\n }", 2, "Totals are a cent out on some carts.")) {
                person(13, "Some carts are a cent out. Please find out why."); reply(3, "The prices are added as fractions, and the small errors add up. I'd count in whole cents.") }
            asking("s-ques", "Frost alarm", "greenhouse", 3, question("s-ques", "k3", "Temperature", "When should the greenhouse wake you?", 3, listOf("Below 3 °C" to "Time to close the windows and light the heater", "Below 0 °C" to "Only when it really freezes", "Falling fast" to "More than 4 °C in an hour, however warm it is"))) {
                person(14, "Let the greenhouse send me a message when it gets too cold at night."); reply(4, "Last winter it was below 3 °C on 41 nights and below 0 °C on 12.\n\nOne thing I can't decide for you:") }
            asking("s-plan", "The shop in three languages", "shop-front", 4, plan("s-plan", "k4", "## The shop in three languages\n\n1. Move every sentence on the pages into `src/words/en.ts`\n2. Write `de.ts` and `fr.ts` beside it\n3. Choose by the browser's language, with a switch in the footer\n4. A test that no sentence is missing in any of them\n\nNothing changes for people who read English.", 4), caution = "plan_first") {
                person(15, "I'd like the shop in German and French too. How would you go about it?") }
            asking("s-many", "Tidy the harbour map", "harbour-map", 2, command("s-many", "m1", "git push origin tidy-map", "harbour-map", 2, "So that you can look at it on GitHub.", "Bash(git push *)"), command("s-many", "m2", "npm run deploy -- --preview", "harbour-map", 2, "A preview only you can open.", "Bash(npm run deploy *)"),
                command("s-many", "m3", "rm -r dist/old-tiles", "harbour-map", 1, "Nothing uses them any more.", "Bash(rm -r dist/*)")) { person(13, "Tidy up the map's code and show me a preview."); reply(3, "It's tidy: 1,140 lines fewer. To show it to you I need three things.") }
            add("s-rev", "Faster recipe search", "recipe-box", rests, 9, *last("Search is fast now. The pull request is open.", 9), pulls(1), place = "background_job", control = "runs", caution = "accept_edits")
            talk("s-rev", Used(26, 14_600, 109)) { person(52, "Search takes nearly a second. Can it be faster?"); run(14, "npm test", 13, "✔ 212 passed\n")
                reply(9, "Search is fast now. It went through every recipe for every word; now it looks the words up in an index.\n\n| Recipes | Before | Now |\n|---|---:|---:|\n| 500 | 90 ms | 4 ms |\n| 5,000 | 870 ms | 11 ms |\n\nThe pull request is open: *Look words up in an index*, #48."); end(9, 2_580) }
            add("s-done", "Labels from the shelf list", "label-maker", rests, 74, *last("All 64 labels fit on three sheets.", 74), model = Sonnet, effort = "low", began = 96)
            talk("s-done", Used(41, 12_600, 46)) { person(95, "Make labels for everything in shelves.csv, small enough for the drawers."); run(78, "python labels.py shelves.csv", 3, "64 labels, 3 sheets\n"); reply(74, "All 64 labels fit on three sheets. The file to print is `labels.pdf`."); end(74, 1_140) }
            add("s-fail", "Nightly backup check", "home-server", ended("failed", "The disk at /mnt/backup isn't there."), 46, *last("I can't check the backup: the disk isn't there.", 46), caution = "own_judgement", began = 52)
            talk("s-fail", Used(8, 2_100, 12)) { person(50, "Check that last night's backup can be read back."); failed(48, "ls /mnt/backup", "ls: cannot access '/mnt/backup': No such file or directory"); reply(46, "I can't check the backup: the disk at `/mnt/backup` isn't there. Is it plugged in?"); end(46, 240) }
            add("s-stop", "Rename the sensors", "greenhouse", ended("stopped"), 21, *last("I had renamed four of the nine sensors.", 21), began = 40)
            talk("s-stop", Used(15, 3_900, 21)) { person(38, "Give the nine sensors names a person understands."); edit(24, "sensor/names.py", Comparison(listOf(Passage(3, 3, listOf(" NAMES = {", "-  \"s1\": \"s1\",", "+  \"s1\": \"By the door\",", " }"))))); reply(21, "I had renamed four of the nine sensors when you stopped me."); end(21, 1_020) }
            add("s-limit", "Ten years of sightings", "bird-log", rests, 6, "stop" to jobj("wall" to jobj("kind" to jstr("account"), "agent" to jstr("claude_code"), "trouble" to jobj("kind" to jstr("wait"), "window" to jstr("short"), "endsAt" to jnum(at.inMinutes(106)))), "since" to jnum(at.minutes(6)),
                "whatNext" to jobj("kind" to jstr("by_itself"), "after" to jstr("limit"), "at" to jnum(at.inMinutes(107)))), *last("Seven of the ten lists are read in.", 6), model = Fable, effort = "max", caution = "accept_edits")
            talk("s-limit", Used(71, 48_200, 640)) { person(97, "Read in the old sighting lists, 2015 to 2024. Some birds have other names today."); reply(6, "Seven of the ten lists are read in, 9,870 sightings so far. Next is 2022.") }
        }, now)) }
    }
}
