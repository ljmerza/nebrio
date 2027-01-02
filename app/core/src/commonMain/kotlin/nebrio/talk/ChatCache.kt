package nebrio.talk

import nebrio.platform.*
import nebrio.platform.FileStore
import nebrio.model.chat.ChatCopy
import nebrio.model.chat.ChatCursor
import nebrio.model.chat.ChatEntry
import nebrio.model.chat.ConversationRef
import nebrio.model.chat.FileChange
import nebrio.model.chat.Output
import nebrio.model.common.AskSettlement
import nebrio.model.common.LocalAt
import nebrio.model.common.RequestId
import nebrio.model.common.ServerKey
import nebrio.model.common.ShortText
import nebrio.model.sessions.AttachmentRef
import nebrio.model.wire.Decoded
import nebrio.model.wire.FollowChat
import nebrio.model.wire.Json
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonValue
import nebrio.model.wire.Interpreter
import nebrio.talk.J.b
import nebrio.talk.J.n
import nebrio.talk.J.o
import nebrio.talk.J.s

/**
 * The chat caches of STORAGE.md §4.1: the latest conversations of each server, with their newest entries, so a chat the
 * device holds can be read offline (marked not live) and is followed from its cursor when it opens again. Entries are kept
 * in their wire form and read back through the codec's own reader, so a kept copy reads exactly as a fresh one.
 */
class ChatCache(private val files: FileStore) {
    companion object {
        /** What somebody goes back to within a month. */
        const val MaxChats = 40
        /** Three pages of a conversation: enough to read on from without a connection, small enough to be written at every pause. */
        const val MaxEntries = 180
        /** The month [MaxChats] speaks of. */
        const val KeepMillis = 30L * 86_400_000
        private fun prefix(key: ServerKey) = "talk-chat-${key.value}-"
        fun fileOf(key: ServerKey, ref: ConversationRef): String =
            prefix(key) + Integer.toHexString((ref.sessionId.value + "/" + (ref.helperId?.value ?: "")).hashCode()) + ".json"
    }

    fun save(copy: ChatCopy, at: LocalAt) {
        val cursor = copy.cursor ?: return
        val entries = copy.entries.filter { it !is ChatEntry.Unrecognised }.takeLast(MaxEntries)
        val root = J.obj(
            "format" to 1, "savedAt" to at, "sessionId" to copy.ref.sessionId.value, "helperId" to copy.ref.helperId?.value,
            "epoch" to cursor.epoch, "revision" to cursor.revision, "lastOrder" to cursor.lastOrder,
            "reachedStart" to (copy.reachedStart && entries.size == copy.entries.count { it !is ChatEntry.Unrecognised }),
            "entries" to entries.map(ChatWire::entry),
        )
        try { files.write(fileOf(copy.server, copy.ref), J.bytes(root)) } catch (_: Exception) { return }
        prune(copy.server, at)
    }

    fun load(key: ServerKey, ref: ConversationRef, now: LocalAt): ChatCopy? {
        val name = fileOf(key, ref)
        val root = J.read(try { files.read(name) } catch (_: Exception) { null }) ?: return null
        val savedAt = root.n("savedAt") ?: return null
        if (now - savedAt > KeepMillis || root.s("sessionId") != ref.sessionId.value || root.s("helperId") != ref.helperId?.value) {
            try { files.delete(name) } catch (_: Exception) { }
            return null
        }
        val frame = J.obj("type" to "answer", "requestId" to "cache", "to" to "chat.follow", "seq" to 0, "repeat" to false,
            "ok" to J.obj("epoch" to root.s("epoch"), "revision" to root.n("revision"), "reset" to true, "entries" to root.members["entries"],
                "removed" to emptyList<String>(), "reachedStart" to (root.b("reachedStart") ?: false)))
        val request = FollowChat(RequestId("cache"), ref, null)
        val read = Interpreter.readAnswer(Json.write(frame), request) as? Decoded.Ok ?: return null
        val ok = read.value.ok ?: return null
        return ChatCopy(key, ref, ok.entries.sortedBy { it.order }, ok.reachedStart,
            ChatCursor(ok.epoch, ok.revision, root.n("lastOrder") ?: (ok.entries.maxOfOrNull { it.order } ?: 0)), live = false, state = ChatCopy.State.Ready)
    }

    private fun prune(key: ServerKey, now: LocalAt) {
        val mine = try { files.list().filter { it.startsWith(prefix(key)) } } catch (_: Exception) { return }
        val dated = mine.mapNotNull { n -> J.read(try { files.read(n) } catch (_: Exception) { null })?.n("savedAt")?.let { n to it } }
        val drop = dated.filter { now - it.second > KeepMillis }.map { it.first } +
            dated.filter { now - it.second <= KeepMillis }.sortedByDescending { it.second }.drop(MaxChats).map { it.first }
        drop.forEach { try { files.delete(it) } catch (_: Exception) { } }
    }

    fun forget(key: ServerKey) {
        try { files.list().filter { it.startsWith(prefix(key)) }.forEach { files.delete(it) } } catch (_: Exception) { }
    }
}

/** Chat entries written in their wire form (`ts/chat.ts`), the inverse of the codec's reader. */
internal object ChatWire {
    private fun short(t: ShortText) = J.obj("text" to t.text, "cut" to t.cut, "covered" to t.covered, "cleaned" to t.cleaned)
    private fun output(o: Output) = J.obj("text" to o.text, "cutAtStart" to o.cutAtStart, "totalChars" to o.totalChars)
    private fun settled(s: AskSettlement) = J.obj("outcome" to s.outcome.wire, "by" to s.by.wire, "deviceName" to s.deviceName, "at" to s.at)
    private fun change(c: FileChange) = J.obj("path" to c.path, "added" to c.added, "removed" to c.removed, "cut" to c.cut,
        "hunks" to c.hunks.map { J.obj("header" to it.header, "lines" to it.lines) })
    private fun attachment(a: AttachmentRef): JsonObject? = when (a) {
        is AttachmentRef.Upload -> J.obj("kind" to "upload", "uploadId" to a.uploadId.value, "name" to a.name, "size" to a.size, "picture" to a.picture)
        is AttachmentRef.ServerFile -> J.obj("kind" to "server_file", "path" to a.path, "name" to a.name)
        is AttachmentRef.Unrecognised -> null
    }
    private fun spec(text: String): JsonValue = try { Json.parse(text) } catch (_: Exception) { J.obj() }

    fun entry(e: ChatEntry): JsonObject {
        val base = arrayOf<Pair<String, Any?>>("id" to e.id.value, "order" to e.order, "at" to e.at)
        val rest: Array<Pair<String, Any?>> = when (e) {
            is ChatEntry.AskRecord -> arrayOf("kind" to "ask", "askId" to e.askId, "askKind" to e.askKind, "short" to short(e.short),
                "settled" to e.settled?.let(::settled), "stillOpen" to e.stillOpen)
            is ChatEntry.Chart -> arrayOf("kind" to "chart", "spec" to spec(e.spec), "fallback" to e.fallback)
            is ChatEntry.Command -> arrayOf("kind" to "command", "name" to e.name, "args" to e.args, "output" to e.output?.let(::output))
            is ChatEntry.Event -> arrayOf("kind" to "event", "what" to e.what, "by" to e.by, "says" to e.says)
            is ChatEntry.Helper -> arrayOf("kind" to "helper", "helperId" to e.helperId.value, "purpose" to short(e.purpose), "state" to e.state,
                "startedAt" to e.startedAt, "endedAt" to e.endedAt, "report" to e.report?.let(::short),
                "turnedInto" to e.turnedInto?.let { J.obj("sessionId" to it.sessionId?.value, "outcome" to it.outcome?.let { o -> o.wire.ifEmpty { "not_known" } }) })
            is ChatEntry.Person -> arrayOf("kind" to "person", "text" to e.text, "attachments" to e.attachments.mapNotNull(::attachment),
                "messageId" to e.messageId?.value, "from" to e.from, "dictated" to e.dictated)
            is ChatEntry.Reply -> arrayOf("kind" to "reply", "markdown" to e.markdown, "writing" to e.writing)
            is ChatEntry.Shell -> arrayOf("kind" to "shell", "line" to e.line, "output" to e.output?.let(::output))
            is ChatEntry.Thinking -> arrayOf("kind" to "thinking", "seconds" to e.seconds)
            is ChatEntry.Tool -> arrayOf("kind" to "tool", "change" to e.change?.let(::change), "exitCode" to e.exitCode, "failure" to e.failure?.let(::short),
                "helperId" to e.helperId?.value, "output" to e.output?.let(::output), "path" to e.path,
                "read" to if (e.readLines != null || e.readBytes != null) J.obj("bytes" to e.readBytes, "lines" to e.readLines) else null,
                "seconds" to e.seconds, "state" to e.state.wire, "summary" to short(e.summary), "tool" to e.tool, "work" to e.work.wire.ifEmpty { "other" })
            is ChatEntry.TurnOver -> arrayOf("kind" to "turn_end", "seconds" to e.seconds,
                "cost" to e.cost?.let { J.obj("amount" to J.obj("microUsd" to it.microUsd), "saidByAgent" to (e.costSaidByAgent ?: false)) })
            is ChatEntry.Workflow -> arrayOf("kind" to "workflow", "runId" to e.runId, "name" to e.name, "stage" to e.stage, "running" to e.running, "done" to e.done, "failed" to e.failed)
            is ChatEntry.Unrecognised -> arrayOf("kind" to e.kind)
        }
        return J.obj(*(arrayOf<Pair<String, Any?>>(rest[0]) + base + rest.drop(1)))
    }

}
