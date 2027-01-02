package nebrio.demo

import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonValue
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import java.security.MessageDigest

/**
 * Every time of the made-up computers is told from "now" backwards ("26 minutes ago"), so it is believable whenever the demo is run.
 * What is still to come (when a limit begins anew) is told forwards.
 */
class Before(val now: Long) {
    fun seconds(n: Long): Long = now - n * 1_000
    fun minutes(n: Long): Long = seconds(n * 60)
    fun hours(n: Long): Long = minutes(n * 60)
    fun days(n: Long): Long = hours(n * 24)
    fun inMinutes(n: Long): Long = now + n * 60_000
    fun inHours(n: Long): Long = inMinutes(n * 60)
}

fun short(text: String, cut: Boolean = false): JsonObject =
    jobj("text" to jstr(text), "cut" to jbool(cut), "covered" to jbool(false), "cleaned" to jbool(false))

fun sha256(text: String): String = MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

/** One conversation, told line by line; each line has the moment it was written. */
class Talk(private val before: Before) {
    private val entries = ArrayList<JsonValue>()

    private fun add(minutesAgo: Long, kind: String, vararg fields: Pair<String, JsonValue?>) {
        val n = entries.size + 1
        entries += jobj("id" to jstr("ln-$n"), "order" to jnum(n * 1_000L), "at" to jnum(before.minutes(minutesAgo)), "kind" to jstr(kind), *fields)
    }

    fun person(ago: Long, text: String, from: String = "phone") = add(ago, "person", "text" to jstr(text), "attachments" to jarr(), "from" to jstr(from))
    fun reply(ago: Long, markdown: String) = add(ago, "reply", "markdown" to jstr(markdown), "writing" to jbool(false))
    fun thinking(ago: Long, seconds: Long) = add(ago, "thinking", "seconds" to jnum(seconds))

    private fun tool(ago: Long, tool: String, work: String, summary: String, state: String, vararg more: Pair<String, JsonValue?>) =
        add(ago, "tool", "tool" to jstr(tool), "work" to jstr(work), "summary" to short(summary), "state" to jstr(state), *more)

    fun read(ago: Long, path: String, lines: Long) = tool(ago, "Read", "read", "Read ${path.substringAfterLast('/')}", "succeeded",
        "seconds" to jnum(0), "read" to jobj("lines" to jnum(lines)), "path" to jstr(path))
    fun search(ago: Long, words: String) = tool(ago, "Grep", "search", "Searched for \"$words\"", "succeeded", "seconds" to jnum(0))
    fun run(ago: Long, command: String, seconds: Long, output: String) = tool(ago, "Bash", "run", command, "succeeded",
        "seconds" to jnum(seconds), "output" to jobj("text" to jstr(output), "cutAtStart" to jbool(false)), "exitCode" to jnum(0))
    fun edit(ago: Long, path: String, change: Comparison) = tool(ago, "Edit", "edit", "Changed ${path.substringAfterLast('/')}", "succeeded",
        "change" to jobj("path" to jstr(path), "added" to jnum(change.added), "removed" to jnum(change.removed), "hunks" to jarr(*change.hunks.map { it.inChat() }.toTypedArray()), "cut" to jbool(false)),
        "path" to jstr(path))
    fun todo(ago: Long, summary: String) = tool(ago, "TodoWrite", "todo", summary, "succeeded")
    fun helper(ago: Long, id: String, purpose: String, state: String, report: String? = null, endedAgo: Long? = null, type: String? = null, tokens: Long? = null, toolUses: Long? = null) = add(ago, "helper", "helperId" to jstr(id), "purpose" to short(purpose),
        "state" to jstr(state), "startedAt" to jnum(before.minutes(ago)), "endedAt" to endedAgo?.let { jnum(before.minutes(it)) }, "report" to report?.let { short(it) }, "helperType" to type?.let(::jstr), "tokens" to tokens?.let(::jnum), "toolUses" to toolUses?.let(::jnum))
    fun workflow(ago: Long, run: String, name: String, stage: String, running: Long, done: Long) = add(ago, "workflow", "runId" to jstr(run), "name" to jstr(name), "stage" to jstr(stage), "running" to jnum(running), "done" to jnum(done), "failed" to jnum(0))
    fun failed(ago: Long, command: String, why: String) = tool(ago, "Bash", "run", command, "failed", "seconds" to jnum(4), "failure" to short(why), "exitCode" to jnum(1))
    fun end(ago: Long, seconds: Long) = add(ago, "turn_end", "seconds" to jnum(seconds))

    /** What `chat.follow` is answered with: a fresh copy. */
    fun followed(): JsonObject = jobj("epoch" to jstr("ep-1"), "revision" to jnum(1), "reset" to jbool(true), "entries" to JsonArray(ArrayList(entries)), "removed" to jarr(), "reachedStart" to jbool(true))
}

/** One stretch of a changed file; the numbers in its heading are counted, so they can't be wrong. */
class Passage(val oldStart: Long, val newStart: Long, val lines: List<String>) {
    init { require(lines.all { it.first() in " +-" }) { "a line of a comparison begins with a space, + or -" } }
    val added get() = lines.count { it.startsWith("+") }.toLong()
    val removed get() = lines.count { it.startsWith("-") }.toLong()
    fun inChat(): JsonValue = jobj("header" to jstr("@@ -$oldStart,${lines.size - added} +$newStart,${lines.size - removed} @@"), "lines" to jarr(*lines.map(::jstr).toTypedArray()))
    fun whole(): JsonValue = jobj("oldStart" to jnum(oldStart), "newStart" to jnum(newStart), "lines" to jarr(*lines.map(::jstr).toTypedArray()))
}

class Comparison(val hunks: List<Passage>) {
    init { var shift = hunks.first().let { it.newStart - it.oldStart }; hunks.forEach { require(it.newStart - it.oldStart == shift) { "the line numbers don't add up" }; shift += it.added - it.removed } }
    val added get() = hunks.sumOf { it.added }
    val removed get() = hunks.sumOf { it.removed }
}
