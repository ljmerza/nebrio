package nebrio.testing

import nebrio.model.wire.JsonObject

/**
 * The made-up server's sessions. Two are the contract's own ("Print the alto parts", "Night rides"), so the samples of
 * events and answers speak of sessions that are there; the other five are this kit's, one for each thing a list has to
 * show that the snapshot's sample doesn't: a question of Codex, a plan with a name on its way, only watched and in a folder outside the projects, a stop at a limit, a pull
 * request, and work cut off by a restart.
 */
object Household {
    private const val Now = 1_797_238_800_000L
    private const val Minute = 60_000L
    private const val Hour = 60 * Minute

    /** How long the server holds an ask back because somebody was at the session's keys: what lies between the two times of the contract's sample. */
    val HeldBack: Long = Fixtures.obj("snapshot").a("sessions").items.map { it as JsonObject }.flatMap { s -> s.a("asks").items.map { it as JsonObject } }
        .first { it["helper"] != null }.let { it.n("announceAt")!! - it.n("openedAt")!! }

    /** What a server of the first part announces, beyond the few features of the snapshot's sample. */
    private val features = listOf("self_update", "allowed_folders", "continue_after_signin", "edit_queued", "codex", "side_questions", "go_back", "move_agent",
        "move_provider", "providers", "agent_setup", "agent_update", "activity_report", "health", "search", "web_pages", "terminal", "refused_calls",
        "scheduled_messages", "app_logs", "server_log", "agent_upkeep", "copilot")

    /** The contract's snapshot with this household in it. */
    fun snapshot(): JsonObject {
        val snap = Fixtures.obj("snapshot")
        val from = snap.a("sessions").items.map { it as JsonObject }
        snap.o("server")["features"] = jarr(*features.map(::jstr).toTypedArray())
        snap.o("server").o("can")["maySleep"] = jbool(true)
        snap.a("agents").items[0] = agent()
        snap.o("serverUpdate")["last"] = jobj("from" to jstr("0.9.2"), "to" to jstr("1.0.0"), "at" to jnum(Now - 72 * Hour))
        snap["sessions"] = jarr(choirbook(from[0].copyDeep()), ferry(from[0].copyDeep()), tariffs(from[0].copyDeep()), spokes(from[1].copyDeep()),
            reports(from[0].copyDeep()), docs(from[0].copyDeep()), garden(from[0].copyDeep()))
        // Each stands still since the oldest of its own questions, and one that asks nothing doesn't.
        for (s in snap.a("sessions").items.map { it as JsonObject }) s["waitsSince"] = s.a("asks").items.mapNotNull { (it as JsonObject).n("openedAt") }.minOrNull()?.let(::jnum)
        return snap
    }

    /** One session of [snapshot], to change and send in `session_changed`. */
    fun session(suffix: String): JsonObject = snapshot().a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith(suffix) }

    /** Claude Code as everything at once: its limit reached, a sign-in that ends, a health problem, jobs on an older version. */
    private fun agent(): JsonObject = Fixtures.obj("agent_changed").o("agent").also {
        it["signInEnds"] = jobj("reported" to jnum(Now + 192 * Hour), "earliest" to jnum(Now + 144 * Hour))
        it["health"] = jobj("readAt" to jnum(Now - 10 * Minute), "canReport" to jbool(true), "problems" to jnum(1))
    }

    private fun text(t: String) = jobj("text" to jstr(t), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false))
    private fun queued(id: String, words: String) = jobj("messageId" to jstr(id), "text" to jstr(words), "attachments" to jarr(), "writtenAt" to jnum(Now - 2 * Minute),
        "where" to jstr("kept_by_server"), "heldBecause" to jstr("ask_open"), "changeable" to jbool(true))

    /** Two tool asks: a command whose short form is cut and covers a key, and a helper's page. */
    private fun choirbook(s: JsonObject): JsonObject = s.also {
        it.a("asks").items.removeAt(2)
        (it.a("asks").items[0] as JsonObject).o("short").let { short -> short["cut"] = jbool(true) }
        (it.a("asks").items[1] as JsonObject).let { ask -> ask["openedAt"] = jnum(Now); ask["announceAt"] = jnum(Now + HeldBack) }
        it["queue"] = jarr(queued("m-q-1", "And print two for the altos."))
        it["refusedCalls"] = jnum(1); it["effort"] = jstr("high"); it["stirredAt"] = jnum(Now - 10_000)
        it["turn"] = jobj("startedAt" to jnum(Now - 4 * Minute), "waitedSeconds" to jnum(12), "waitingSince" to jnum(Now - 40_000))
        it["canEditQueued"] = jbool(true)
    }

    private fun spokes(s: JsonObject): JsonObject = s.also {
        it["caution"] = jstr("accept_edits"); it["agentBehind"] = jbool(true); it["stirredAt"] = jnum(Now - 5_000); it["canEditQueued"] = jbool(true)
        it["turn"] = jobj("startedAt" to jnum(Now - 41 * Minute), "waitedSeconds" to jnum(40 * 60 + 30))
    }

    private fun ask(session: String, id: String, kind: String, short: String, ago: Long, silence: JsonObject, vararg more: Pair<String, nebrio.model.wire.JsonValue?>) = jobj(
        "id" to jstr(id), "sessionId" to jstr(session), "openedAt" to jnum(Now - ago), "announceAt" to jnum(Now - ago), "silence" to silence, "leftStack" to jbool(false), "digest" to jstr(id.hashCode().toUInt().toString(16).padStart(8, '0').repeat(8)),
        "kind" to jstr(kind), "short" to text(short), *more)

    private fun other(s: JsonObject, id: String, name: String, project: String, folder: String, activeAgo: Long): JsonObject = s.also {
        it["id"] = jstr(id); it["shortId"] = jstr(id.take(4)); it["name"] = jobj("text" to text(name), "source" to jstr("given"))
        it["project"] = jobj("folder" to jstr(folder), "name" to jstr(project), "folderAccess" to jstr("open"))
        it["asks"] = jarr(); it["stirredAt"] = jnum(Now - activeAgo); it["turn"] = null; it["canEditQueued"] = jbool(true)
    }

    private fun rests(s: JsonObject, outcome: String) { s["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr(outcome)) }

    private fun ferry(s: JsonObject): JsonObject = other(s, "c91d4b77-ferry", "Print the alto parts", "ferry", "/home/priya/code/ferry", 5 * Minute).also {
        it["agent"] = jstr("codex"); it["place"] = jstr("server"); it["control"] = jstr("runs"); it["model"] = jobj("id" to jstr("gpt-5.3-codex"), "label" to jstr("GPT-5.3 Codex"))
        it["effort"] = jstr("medium"); it.members.remove("canEditQueued"); it["queue"] = jarr(queued("m-q-2", "Use the winter times.").also { q -> q["where"] = jstr("agent_queue"); q.members.remove("heldBecause") })
        it["asks"] = jarr(ask("c91d4b77-ferry", "ask-7d0", "question", "Which timetable source should I use?", 5 * Minute, jobj("then" to jstr("refused"), "at" to jnum(Now + 3 * Hour)),
            "answers" to jarr(jstr("answer"), jstr("decline")), "questions" to jarr(jobj("id" to jstr("q1"), "header" to jstr("Source"),
                "text" to jstr("Which timetable source should I use?"), "multiple" to jbool(false),
                "options" to jarr(jobj("label" to jstr("The harbour office"), "description" to jstr("Changes twice a year")), jobj("label" to jstr("The ferry company"))), "freeWords" to jbool(true)))))
    }

    private fun tariffs(s: JsonObject): JsonObject = other(s, "e0a3f5c2-tariffs", "Winter tariffs", "energy", "/home/priya/code/energy", 3 * Hour).also {
        it["model"] = jobj("id" to jstr("sonnet"), "label" to jstr("Sonnet 5.5")); it["pendingName"] = jstr("Winter tariffs 2"); it["caution"] = jstr("plan_first")
        it["place"] = jstr("outside_terminal"); it["control"] = jstr("watches"); it["canStop"] = jbool(false); it.o("project")["folderAccess"] = jstr("ask_first")
        it["asks"] = jarr(ask("e0a3f5c2-tariffs", "ask-8e2", "plan", "Plan: split tariffs by season", 3 * Hour, jobj("then" to jstr("waits")),
            "answers" to jarr(jstr("approve_plan"), jstr("keep_planning")), "markdown" to jstr("## Plan\n1. Split the tariffs by season\n2. Compare last winter")))
    }

    private fun reports(s: JsonObject): JsonObject = other(s, "0d9e8f7a-reports", "Monthly reports", "reports", "/home/priya/code/reports", 8 * Minute).also {
        it["model"] = jobj("id" to jstr("sonnet"), "label" to jstr("Sonnet 5.5")); rests(it, "stopped")
        it["lastWords"] = text("I've generated the March report; April needs the missing invoices.")
        it["stop"] = jobj("wall" to jobj("kind" to jstr("account"), "agent" to jstr("claude_code"), "trouble" to jobj("kind" to jstr("wait"), "window" to jstr("short"), "endsAt" to jnum(Now + 2 * Hour))),
            "since" to jnum(Now - 8 * Minute), "whatNext" to jobj("kind" to jstr("by_itself"), "after" to jstr("limit"), "at" to jnum(Now + 2 * Hour + Minute), "by" to jstr("nebrio")))
        it["goOnSwitch"] = jbool(true)
    }

    private fun docs(s: JsonObject): JsonObject = other(s, "5a5a5a5a-docs", "Docs refresh", "choirbook", "/home/priya/code/choirbook", 6 * Hour).also {
        rests(it, "done"); it["model"] = null; it["caution"] = jstr("accept_edits"); it["place"] = jstr("background_job")
        it["lastWords"] = text("Opened #412 and #413.")
        it["pullRequests"] = jobj("count" to jnum(2), "needingYou" to jnum(1), "why" to jarr(jstr("failing_check")), "tendsThemItself" to jbool(false))
    }

    private fun garden(s: JsonObject): JsonObject = other(s, "99c0ffee-garden", "Garden sensors", "garden", "/home/priya/code/garden", 20 * Hour).also {
        rests(it, "computer_went_down"); it["model"] = null
    }
}
