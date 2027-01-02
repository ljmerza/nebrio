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

/** How full a session's memory is, in percent, the tokens it wrote, and what that costs at list prices (null: Codex doesn't say). */
class Used(val memory: Long, val written: Long, val cents: Long?)

/**
 * One made-up computer: its sessions, what was said in them, what changed, and what its agents have left. Nobody's: the person has
 * no name, the folders are "me", and every project is invented for this (`TakenFilesTest` looks for names, paths and keys).
 */
abstract class Computer(val name: String, val machine: String, val home: String, val before: Before) {
    /** The sessions as the list has them, without their conversations. */
    abstract val sessions: List<JsonObject>
    /** What each working session does this moment, by its id. */
    open val activity: Map<String, JsonObject> = emptyMap()
    /** Conversations, by the session's id. */
    abstract val talks: Map<String, Talk>
    /** What a sub-agent's own conversation holds, by its id. */
    open val helperTalks: Map<String, Talk> = emptyMap()
    /** What else this one can be asked; null: nothing was made up for it. */
    open fun answer(req: JsonObject): JsonObject? = null
    open val boards: Map<String, JsonObject> = emptyMap()
    open val changes: Map<String, JsonObject> = emptyMap()
    /** One file's comparison, by session and path. */
    open val comparisons: Map<Pair<String, String>, Comparison> = emptyMap()
    /** What each session has used. */
    abstract val uses: Map<String, Used>
    abstract val agents: List<JsonObject>
    abstract val folders: JsonObject
    /** What a session's terminal shows, as its program wrote it. */
    open val terminals: Map<String, String> = emptyMap()
    /** Isolated sessions run in containers of Linux: a Mac says why it has none. */
    val isolates: Boolean get() = machine == "linux"
    val codex: Boolean get() = agents.any { it.s("agent") == "codex" }

    /** The subscriptions Claude Code is signed in to, and the whole list it runs on; empty: a server that doesn't announce the list. */
    open val accounts: List<JsonObject> = emptyList()
    open val runsOn: List<JsonObject> = emptyList()

    // ---- the pieces they are made of

    protected fun account(id: String, name: String, plan: String, running: Long, usual: Boolean) = jobj("accountId" to jstr(id), "name" to jstr(name), "usual" to jbool(usual), "main" to jbool(usual), "inUse" to jbool(usual),
        "state" to jstr("signed_in"), "plan" to jstr(plan), "askedAt" to jnum(before.minutes(4)), "running" to jnum(running),
        "folder" to jstr(if (usual) "$home/.claude" else "$home/.local/state/nebrio-host/agent-folders/claude_code/$id"), "shares" to jarr())
    protected fun entry(id: String, name: String, kind: String, paid: String, running: Long, forNew: Boolean = false, isolated: String? = null, vararg more: Pair<String, JsonValue?>) = jobj("entryId" to jstr(id), "name" to jstr(name), "kind" to jstr(kind),
        "paid" to jstr(paid), "forNew" to jbool(forNew), "state" to jstr("ready"), "running" to jnum(running),
        "isolated" to if (isolated == null) jobj("possible" to jbool(true)) else jobj("possible" to jbool(false), "says" to jstr(isolated)), *more)

    protected fun session(id: String, name: String, project: String, agent: String = "claude_code", model: Pair<String, String> = Opus, effort: String = "high",
        place: String = "own_terminal", control: String = "types", caution: String = "ask", activeAgo: Long, state: JsonObject, vararg more: Pair<String, JsonValue?>): JsonObject = jobj(
        "id" to jstr(id), "agent" to jstr(agent), "name" to jobj("text" to short(name), "source" to jstr("given")),
        "project" to jobj("folder" to jstr("$home/code/$project"), "name" to jstr(project), "folderAccess" to jstr("open")),
        "shortId" to jstr(id.take(4)), "place" to jstr(place), "control" to jstr(control), "caution" to jstr(caution),
        "model" to jobj("id" to jstr(model.first), "label" to jstr(model.second)), "effort" to jstr(effort),
        "provider" to jobj("id" to jstr("subscription"), "name" to jstr("Claude subscription")),
        "state" to state, "asks" to jarr(), "queue" to jarr(), "refusedCalls" to jnum(0),
        "backgroundCommands" to jobj("running" to jnum(0), "cantTell" to jnum(0)),
        "stirredAt" to jnum(before.minutes(activeAgo)), "canStop" to jbool(control != "watches"), "agentBehind" to jbool(false), *more)

    protected val atWork get() = jobj("kind" to jstr("under_way"), "because" to jstr("main"))
    protected val asksYou get() = jobj("kind" to jstr("asks_you"), "by" to jstr("ask"))
    /** An isolated session that [by] started, as an agent does with a piece of its work. */
    protected fun isolatedOf(id: String, name: String, project: String, by: String, began: Long, minutesLeft: Long) = session(id, name, project, model = Sonnet, effort = "medium", place = "server", control = "runs", activeAgo = 0, caution = "skip_asking", state = atWork, more = arrayOf(
        "turn" to turn(began), "startedBy" to jobj("kind" to jstr("session"), "sessionId" to jstr(by)),
        "sealed" to jobj("network" to jstr("internet_only"), "setAside" to jarr(), "endsAt" to jnum(before.inMinutes(minutesLeft)))))
    protected val done get() = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done"))
    protected fun turn(ago: Long, waitsSince: Long? = null) = jobj("startedAt" to jnum(before.minutes(ago)), "waitedSeconds" to jnum(0), "waitingSince" to waitsSince?.let { jnum(before.minutes(it)) })

    private fun ask(session: String, id: String, kind: String, short: String, ago: Long, digestOf: String, answers: List<String>, silence: JsonObject, vararg more: Pair<String, JsonValue?>) = jobj(
        "id" to jstr(id), "sessionId" to jstr(session), "openedAt" to jnum(before.minutes(ago)), "announceAt" to jnum(before.minutes(ago)), "silence" to silence,
        "leftStack" to jbool(false), "digest" to jstr(sha256(digestOf)), "kind" to jstr(kind), "short" to short(short), "answers" to jarr(*answers.map(::jstr).toTypedArray()), *more)

    /** A question waits until somebody answers it (PROTOCOL.md §6.4). */
    private val waits = jobj("then" to jstr("waits"))

    protected fun askToRun(session: String, id: String, command: String, folder: String, ago: Long, why: String, rule: String) = ask(session, id, "tool", command, ago, "$folder\n$command",
        listOf("allow_once", "refuse", "allow_always"), waits,
        "tool" to jstr("Bash"), "action" to jobj("kind" to jstr("run"), "command" to jstr(command), "folder" to jstr(folder)), "whole" to jbool(true), "cleaned" to jbool(false),
        "why" to jobj("text" to jstr(why), "source" to jstr("agent")),
        "ruleOffers" to jarr(jobj("rule" to jstr(rule), "wider" to jarr(), "narrower" to jarr(), "scopes" to jarr(jstr("session"), jstr("project")))))

    protected fun askQuestion(session: String, id: String, header: String, text: String, ago: Long, options: List<Pair<String, String>>) = ask(session, id, "question", text, ago, text,
        listOf("answer", "decline"), waits,
        "questions" to jarr(jobj("id" to jstr("q1"), "header" to jstr(header), "text" to jstr(text), "multiple" to jbool(false),
            "options" to jarr(*options.map { (l, d) -> jobj("label" to jstr(l), "description" to jstr(d)) }.toTypedArray()), "freeWords" to jbool(true))))

    protected fun helper(id: String, purpose: String, doing: String?, ago: Long, tokens: Long, state: String = "running") = jobj("helperId" to jstr(id), "purpose" to short(purpose),
        "doing" to doing?.let { short(it) }, "startedAt" to jnum(before.minutes(ago)), "state" to jstr(state), "tokens" to jnum(tokens))

    protected fun window(which: String, minutes: Long, used: Long, resetsInMinutes: Long) = jobj("which" to jstr(which), "lengthMinutes" to jnum(minutes), "usedPercent" to jnum(used),
        "resetsAt" to jnum(before.inMinutes(resetsInMinutes)), "atLimit" to jbool(false))

    protected fun agent(kind: String, version: String, plan: String, vararg windows: JsonObject) = jobj("agent" to jstr(kind), "version" to jstr(version), "readiness" to jobj("ready" to jbool(true)),
        "account" to jobj("state" to jstr("fine"), "via" to jstr("plan"), "plan" to jstr(plan)), "modelsOut" to jarr(),
        "allowance" to jobj("state" to jstr("read"), "windows" to jarr(*windows), "readAt" to jnum(before.minutes(2)), "trust" to jstr("fresh"), "perModel" to jobj("state" to jstr("missing"))),
        "usualCaution" to jstr("ask"),
        "update" to jobj("standing" to jstr("current"), "newest" to jstr(version), "checkedAt" to jnum(before.hours(3)), "fromPhone" to jobj("possible" to jbool(true)),
            "switch" to jobj("possible" to jbool(true), "on" to jbool(true)), "itself" to jstr("no"), "history" to jarr()),
        "jobsBehind" to jnum(0))

    protected fun folder(project: String, usedAgo: Long) = jobj("path" to jstr("$home/code/$project"), "name" to jstr(project), "latestUseAt" to jnum(before.minutes(usedAgo)), "hidden" to jbool(false), "computerMayAsk" to jbool(false))
    protected fun suggested(vararg recent: JsonObject) = jobj("recent" to jarr(*recent), "projects" to jarr(), "elsewhere" to jarr())

    protected fun changed(session: String, project: String, branch: String, files: List<Triple<String, String, Comparison>>) = jobj(
        "target" to jobj("kind" to jstr("session"), "sessionId" to jstr(session)), "readAt" to jnum(before.now), "places" to jarr(jobj("folder" to jstr("$home/code/$project"), "access" to jstr("open"),
            "repo" to jobj("branch" to jstr(branch), "head" to jstr(sha256(branch).take(7)), "isMain" to jbool(false), "worktree" to jbool(false),
                "uncommittedLines" to jobj("added" to jnum(files.sumOf { it.third.added }), "removed" to jnum(files.sumOf { it.third.removed }))),
            "whoChanged" to jarr(*files.map { (path, how, c) -> jobj("path" to jstr(path), "how" to jstr(how), "added" to jnum(c.added), "removed" to jnum(c.removed), "closed" to jbool(false), "certain" to jbool(true)) }.toTypedArray()),
            "bySessionTotal" to jnum(files.size.toLong()),
            "uncommitted" to jarr(*files.map { (path, how, c) -> jobj("path" to jstr(path), "how" to jstr(how), "added" to jnum(c.added), "removed" to jnum(c.removed), "binary" to jbool(false), "closed" to jbool(false)) }.toTypedArray()),
            "uncommittedTotal" to jnum(files.size.toLong()), "commits" to jarr())))

    // ---- what the app is told of the computer

    private val announced get() = listOf("continue_after_signin", "edit_queued", "side_questions", "go_back", "agent_update", "search", "terminal", "allowed_folders", "sealed", "scheduled_messages") + (if (codex) listOf("codex") else emptyList()) + if (runsOn.isNotEmpty()) listOf("runs_on") else emptyList()

    /** Puts this computer in the place of the sample's; what belongs to the running server (its certificate, addresses, this device) stays. */
    fun into(snapshot: JsonObject) {
        val was = snapshot.members["server"] as JsonObject
        val identity = was.members["identity"] as JsonObject
        val kept = jobj("type" to jstr("snapshot"), "seq" to snapshot.members["seq"], "serverTime" to snapshot.members["serverTime"], "bootId" to jstr("boot-1"), "deviceId" to snapshot.members["deviceId"],
            "server" to jobj("serverId" to was.members["serverId"], "name" to jstr(name), "machine" to jstr(machine), "version" to jstr("1.0.0"), "speaks" to was.members["speaks"],
                "identity" to jobj("fingerprint" to identity.members["fingerprint"], "notAfter" to jnum(before.inHours(24 * 3650))), "addresses" to was.members["addresses"],
                "features" to jarr(*announced.map(::jstr).toTypedArray()), "can" to jobj("signInOnScreen" to jbool(false), "sealed" to if (isolates) jobj("possible" to jbool(true), "homeNetworkPossible" to jbool(true)) else jobj("possible" to jbool(false), "why" to jstr("not_linux"))), "projectsFolder" to jstr("$home/code"), "startedAt" to jnum(before.days(6))),
            "settings" to jobj("allowedFolders" to jarr(), "continueAfterSignIn" to jbool(true), "withCodex" to if (codex) jbool(true) else null, "sealed" to jbool(isolates)),
            "devices" to jarr(jobj("deviceId" to snapshot.members["deviceId"], "name" to jstr("My phone"), "model" to jstr("Phone"), "platform" to jstr("android"), "pairedAt" to jnum(before.days(5)),
                "lastConnectedAt" to jnum(before.now), "connectedNow" to jbool(true), "thisDevice" to jbool(true))),
            "appOffer" to nebrio.testing.jnull, "signIn" to nebrio.testing.jnull, "sessions" to jarr(*sessions.toTypedArray()), "activity" to jobj(*activity.toList().toTypedArray()), "agents" to jarr(*agents.toTypedArray()),
            "accounts" to if (runsOn.isEmpty()) null else jarr(jobj("agent" to jstr("claude_code"), "revision" to jstr("ac-1"), "accounts" to jarr(*accounts.toTypedArray()), "isolated" to jobj("state" to jstr("not_made")), "canAdd" to jobj("possible" to jbool(true)))),
            "runsOn" to if (runsOn.isEmpty()) null else jobj("revision" to jstr("ro-1"), "entries" to jarr(*runsOn.toTypedArray())),
            "schedules" to jarr(), "sealedLine" to jobj("running" to jnum(0), "waiting" to jarr()),
            "sealedStatus" to if (!isolates) jobj("container" to jobj("state" to jstr("missing"), "says" to jstr("There is no Docker on this computer.")), "signIn" to jobj("state" to jstr("missing")), "canStart" to jbool(false), "checkedAt" to jnum(before.minutes(4)), "images" to jarr())
            else jobj("container" to jobj("state" to jstr("ready"), "version" to jstr("27.3.1"), "says" to jstr("Docker 27.3.1 is running.")), "signIn" to jobj("state" to jstr("ready"), "endsAt" to jnum(before.inHours(24 * 300))),
                "canStart" to jbool(true), "checkedAt" to jnum(before.minutes(4)), "images" to jarr(jobj("image" to jstr("with_tools"), "state" to jstr("ready"), "builtAt" to jnum(before.days(2))))))
        snapshot.members.clear()
        snapshot.members.putAll(kept.members)
    }

    companion object {
        val Opus = "claude-opus-5-5" to "Opus 5.5"
        val Sonnet = "claude-sonnet-5-5" to "Sonnet 5.5"
        val Codex = "gpt-5.3-codex" to "GPT-5.3 Codex"
    }
}
