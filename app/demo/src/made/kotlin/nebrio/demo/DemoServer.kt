package nebrio.demo

import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.testing.FakeLive
import nebrio.testing.FakeServer
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.newIdentity
import nebrio.testing.o
import nebrio.testing.s
import java.io.Closeable
import java.util.concurrent.CopyOnWriteArrayList
import nebrio.testing.set

/**
 * A made-up [computer] served as a real one is: TLS on this computer's own loopback address, pairing by a code that works once,
 * then the live connection. Its certificate, its id and its code are made at each start and are nowhere on the disk.
 * What the demo hasn't made up it refuses in plain words; an answer of the contract's samples would speak of other projects.
 */
class DemoServer(val computer: Computer, now: () -> Long) : Closeable {
    private val day = 86_400_000L
    val fake = FakeServer(name = computer.name, serverId = "srv-" + FakeServer.newSecret().filter(Char::isLetterOrDigit).take(8), now = now,
        identity = newIdentity(computer.name, now() - day, now() + 3_650 * day))
    private val gate = fake.gate()
    val link: String get() = fake.link(listOf(gate.address))

    /** Everything that went to an app or came from one, by the contract's name for it: what `check-frames.ts` holds to the contract. */
    val frames = CopyOnWriteArrayList<Pair<String, JsonObject>>()
    /** The kinds of request the demo had nothing made up for. A picture mustn't need one. */
    val notMadeUp = CopyOnWriteArrayList<String>()

    private val clock = now
    private val said = java.util.concurrent.ConcurrentHashMap<String, JsonObject>()
    private val settled = java.util.concurrent.ConcurrentHashMap<String, JsonObject>()

    init {
        fake.reportedAddresses = listOf(gate.address)
        fake.snapshotEdit = { snapshot ->
            computer.into(snapshot)
            // An ask answered in the demo stays answered for a device that comes later.
            snapshot.a("sessions").items.replaceAll { x -> settled[(x as JsonObject).s("id")]?.copyDeep() ?: x }
            frames += "snapshot" to snapshot.copyDeep()
        }
        fake.policy = { req ->
            val type = req.s("type")!!
            frames += "$type.request" to req.copyDeep()
            if (madeUp(req) != null) FakeServer.Policy.Answer else {
                notMadeUp += type
                val no = if (type == "ask.answer") FakeServer.cause("invalid", "The question isn't the one that is open.") else FakeServer.cause("machine_cannot", NotMadeUp)
                keepAnswer(req, "refused", no)
                FakeServer.Policy.Refuse(no)
            }
        }
        fake.answerOk = { req -> madeUp(req)!!.also { keepAnswer(req, "ok", it); follows(req, it) } }
    }

    // The object itself: what the made-up server still puts in is seen when the frames are read.
    private fun keepAnswer(req: JsonObject, how: String, what: JsonObject) {
        frames += req.s("type") + ".answer" to jobj("type" to jstr("answer"), "requestId" to req.members["requestId"], "to" to req.members["type"], "seq" to jnum(1), "repeat" to jbool(false), how to what)
    }

    private fun nothingElse() = jobj("done" to jbool(true), "already" to jbool(false))
    private fun session(id: String?): JsonObject? = computer.sessions.firstOrNull { it.s("id") == id }?.let { settled[id!!] ?: it }?.copyDeep()

    /** The `ok` of an answer; null: not made up. */
    private fun madeUp(req: JsonObject): JsonObject? {
        val id = req.s("sessionId")
        return when (req.s("type")) {
            "chat.follow" -> talk(req)?.followed()
            "chat.page" -> jobj("entries" to jarr(), "reachedStart" to jbool(true))
            "chat.unfollow", "changes.unfollow" -> nothingElse()
            "session.lookup" -> session(id)?.let { jobj("kind" to jstr("listed"), "session" to it) }
            "session.board" -> computer.boards[id]?.copyDeep()
            "session.background_commands" -> computer.answer(req) ?: jobj("commands" to jarr())
            "changes.follow" -> computer.changes[(req.members["target"] as? JsonObject)?.s("sessionId")]?.copyDeep()
            "changes.diff" -> comparison(req)
            "folders.suggest" -> computer.folders.copyDeep()
            "commands.list" -> jobj("supported" to jbool(true), "commands" to jarr(command("/review", "Read a change and say what is wrong with it"), command("/programme", "Set the concert programme from the list of songs")))
            "models.list" -> models(req.s("agent"))
            "session.use" -> computer.uses[id]?.let(::use)
            "allowance.refresh" -> computer.agents.firstOrNull { it.s("agent") == req.s("agent") }?.o("allowance")?.copyDeep()
            "ask.answer" -> settle(req)
            "message.send" -> if (session(id) != null) jobj("delivered" to jstr("typed"), "sessionId" to jstr(id!!), "missing" to jarr()) else null
            else -> computer.answer(req)
        }
    }

    private fun talk(req: JsonObject): Talk? = (req.members["conversation"] as? JsonObject)?.let { c -> c.s("helperId")?.let { computer.helperTalks[it] } ?: computer.talks[c.s("sessionId")].takeIf { c.s("helperId") == null } }

    private fun command(name: String, does: String) = jobj("name" to jstr(name), "description" to jstr(does), "wordsExpected" to jbool(false), "from" to jstr("project"),
        "terminalOnly" to jbool(false), "sweeping" to jbool(false), "signsOutAll" to jbool(false))

    private fun models(agent: String?): JsonObject {
        fun model(m: Pair<String, String>, purpose: String) = jobj("model" to jobj("id" to jstr(m.first), "label" to jstr(m.second)), "purpose" to jstr(purpose), "free" to jbool(false), "hasNewer" to jbool(false))
        val some = if (agent == "codex") listOf(model(Computer.Codex, "For work on code")) else listOf(model(Computer.Opus, "Most capable"), model(Computer.Sonnet, "Fast, for every day"))
        val first = (some.first().o("model")).copyDeep()
        return jobj("usual" to first, "models" to jarr(*some.toTypedArray()), "efforts" to jarr(jstr("low"), jstr("medium"), jstr("high")),
            "readAt" to jnum(clock()))
    }

    private fun use(u: Used) = jobj("memory" to jobj("kind" to jstr("share"), "percent" to jnum(u.memory), "certain" to jbool(true)),
        "tokens" to jobj("fresh" to jnum(u.written * 4), "written" to jnum(u.written * 2), "reread" to jnum(u.written * 45), "output" to jnum(u.written)),
        "cost" to u.cents?.let { jobj("amount" to jobj("microUsd" to jnum(it * 10_000)), "saidByAgent" to jbool(true), "partlyUnpriced" to jbool(false)) },
        "costUnsaid" to if (u.cents == null) jstr("codex") else null, "usesPlanWindows" to jbool(true), "readAt" to jnum(clock()))

    private fun comparison(req: JsonObject): JsonObject? {
        val session = (req.members["target"] as? JsonObject)?.s("sessionId") ?: return null
        val path = req.s("path") ?: return null
        val c = computer.comparisons[session to path] ?: return null
        val how = computer.changes.getValue(session).a("places").items.flatMap { (it as JsonObject).a("uncommitted").items }.map { it as JsonObject }.first { it.s("path") == path }.s("how")!!
        return jobj("kind" to jstr("text"), "path" to jstr(path), "how" to jstr(how), "added" to jnum(c.added), "removed" to jnum(c.removed), "cut" to jbool(false),
            "hunks" to jarr(*c.hunks.map { it.whole() }.toTypedArray()))
    }

    // ---- what happens after a press, so that the demo can be shown and not only looked at

    private fun settle(req: JsonObject): JsonObject? {
        val s = session(req.s("sessionId")) ?: return null
        val ask = s.a("asks").items.map { it as JsonObject }.firstOrNull { it.s("id") == req.s("askId") } ?: return null
        val kind = (req.members["reply"] as? JsonObject)?.s("kind") ?: return null
        // As a real server: a yes is for what was shown, and for nothing else (PROTOCOL.md §6.4).
        if (ask.s("digest") != req.s("digest") || ask.a("answers").items.none { (it as? nebrio.model.wire.JsonString)?.value == kind }) return null
        val outcome = mapOf("allow_once" to "allowed_once", "allow_always" to "allowed_always", "refuse" to "refused", "answer" to "answered", "decline" to "declined")[kind] ?: return null
        return jobj("settled" to jobj("outcome" to jstr(outcome), "by" to jstr("this_device"), "at" to jnum(clock())))
    }

    /** What an answered ask or a message brings about; told to every device a moment after the answer. */
    private fun follows(req: JsonObject, answer: JsonObject) {
        val id = req.s("sessionId") ?: return
        val now = clock()
        when (req.s("type")) {
            "ask.answer" -> {
                val s = session(id)!!
                s["asks"] = JsonArray(arrayListOf()); s["state"] = jobj("kind" to jstr("under_way"), "because" to jstr("main")); s["stirredAt"] = jnum(now)
                s["turn"] = jobj("startedAt" to s.o("turn").members["startedAt"], "waitedSeconds" to jnum((now - (s.o("turn").members["waitingSince"] as JsonNumber).toLongExactOrNull()!!) / 1_000))
                settled[id] = s
                later { tell(jobj("type" to jstr("ask_settled"), "sessionId" to jstr(id), "askId" to req.members["askId"], "settled" to answer.o("settled").copyDeep())); tell(jobj("type" to jstr("session_changed"), "session" to s.copyDeep())) }
            }
            "message.send" -> {
                val n = 500_000L + (said.size + 1) * 2_000
                val mine = jobj("id" to jstr("said-$n"), "order" to jnum(n), "at" to jnum(now), "kind" to jstr("person"), "text" to req.members["text"], "attachments" to jarr(), "from" to jstr("phone"), "messageId" to req.members["messageId"])
                val back = jobj("id" to jstr("said-${n + 1}"), "order" to jnum(n + 1), "at" to jnum(now), "kind" to jstr("reply"), "markdown" to jstr(NotMadeUp), "writing" to jbool(false))
                said[mine.s("id")!!] = mine
                val revision = 1L + said.size
                later { tell(jobj("type" to jstr("chat_update"), "conversation" to jobj("sessionId" to jstr(id)), "epoch" to jstr("ep-1"), "revision" to jnum(revision), "upserts" to jarr(mine, back), "removed" to jarr(), "appends" to jarr())) }
            }
        }
    }

    private fun later(what: () -> Unit) { Thread { Thread.sleep(150); runCatching(what) }.apply { isDaemon = true }.start() }
    private fun tell(event: JsonObject) { fake.openLives().forEach { l: FakeLive -> l.event(event.copyDeep()) }; frames += event.s("type")!! to event.copyDeep().also { it["seq"] = jnum(2) } }

    override fun close() { runCatching { gate.close() }; runCatching { fake.close() } }

    companion object {
        const val NotMadeUp = "You are only looking around: no computer stands behind this, and nothing you press does anything outside it."
        /** Both computers, as they are this moment. */
        fun both(now: () -> Long): List<DemoServer> = Before(now()).let { b -> listOf(DemoServer(Workshop(b), now), DemoServer(Shed(b), now)) }
    }
}
