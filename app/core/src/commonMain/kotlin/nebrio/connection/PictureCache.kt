package nebrio.connection

import nebrio.connection.Persist.long
import nebrio.connection.Persist.longOrNull
import nebrio.connection.Persist.obj
import nebrio.connection.Persist.strings
import nebrio.model.common.ClockOffset
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.ServerPicture
import nebrio.model.wire.Decoded
import nebrio.model.wire.Interpreter
import nebrio.model.wire.Json
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonLimits
import nebrio.model.wire.JsonNull
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.model.wire.JsonValue
import nebrio.model.wire.ServerEvent
import nebrio.platform.FileStore

/**
 * The last picture of a server on disk (STORAGE.md §4.1), so it can be shown, marked old, after a restart: a snapshot in the wire's own
 * words, in which each event since has put its unit in the place of the one before, just as the server's next snapshot would have it. So it is
 * as large as the picture is, however long the connection holds. Written when a snapshot arrives, every [FlushEvery] events and when
 * the connection ends.
 */
class PictureCache(private val files: FileStore, private val key: ServerKey) {
    companion object {
        /** Events between two writes: an app ended by the system loses at most a few minutes of a busy server. */
        const val FlushEvery = 50
        fun fileOf(key: ServerKey) = "picture-${key.value}.json"
    }

    /** The picture kept: [snapshot] with [waiting] still to be put into it, which costs reading it whole and is done when it is written. */
    private var snapshot: String? = null
    private val waiting = ArrayList<String>()
    /** Sessions of it whose row is older than the snapshot it stands in ([ServerPicture.sessionsOld]). */
    private val old = LinkedHashSet<String>()
    /** Schedules the server couldn't send with the last change of them, which a snapshot has no word for ([ServerPicture.schedulesLost]). */
    private var schedulesLost: Long? = null
    private var heardAt: LocalAt = 0
    private var unsaved = false

    /** A new snapshot. Its sessions [older] than it can't be read there: their last readable rows stand in for them. */
    @Synchronized fun snapshot(text: String, at: LocalAt, older: Set<SessionId> = emptySet()) {
        val rows = if (older.isEmpty()) emptyList() else {
            if (snapshot == null) takeUp()
            putIn()
            val before = snapshot?.let(::parse)?.rows("sessions").orEmpty()
            older.mapNotNull { id -> before.firstOrNull { Unread.idOf(it) == id.value } }
        }
        waiting.clear(); old.clear(); schedulesLost = null
        snapshot = if (rows.isEmpty()) text else parse(text).let { s ->
            old += rows.mapNotNull(Unread::idOf)
            s.rows("sessions").removeAll { Unread.idOf(it) in old }
            s.rows("sessions") += rows
            Json.write(s)
        }
        heardAt = at; unsaved = true
        write()
    }

    /** An event since, as it came: one that could be read. */
    @Synchronized fun event(text: String, at: LocalAt) {
        if (snapshot == null) return
        waiting += text; heardAt = at; unsaved = true
        if (waiting.size >= FlushEvery) write()
    }

    /** Writes what isn't written yet. */
    @Synchronized fun flush() { if (unsaved) write() }

    fun delete() = try { files.delete(fileOf(key)) } catch (_: Exception) { }

    /** The picture as last saved, or null. */
    fun load(clock: ClockOffset): ServerPicture? = try {
        val file = read()
        val snapshot = file?.let { (Interpreter.readEvent(Json.write(it.obj("snapshot"))) as? Decoded.Ok)?.value as? ServerEvent.Snapshot }
        if (snapshot == null) null
        else Pictures.begunFrom(snapshot, file.long("heardAt"), clock).copy(
            sessionsOld = file.strings("old").map(::SessionId).toSet(), schedulesLost = file.longOrNull("schedulesLost")?.toInt(),
        )
    } catch (_: Persist.Broken) { null }

    private fun read(): JsonObject? = try { files.read(fileOf(key))?.let(Persist::read) } catch (_: Exception) { null }

    /** Goes on from the file, when nothing came yet in this run. */
    private fun takeUp() {
        val file = read() ?: return
        try { snapshot = Json.write(file.obj("snapshot")) } catch (_: Persist.Broken) { }
    }

    private fun write() {
        putIn()
        val picture = parse(snapshot ?: return)
        // A sign-in under way at an agent's maker, with the page it opens, is in memory only (STORAGE.md §3).
        picture["accounts"]?.let(::withoutSignIns)
        try {
            files.write(fileOf(key), Persist.file("heardAt" to heardAt, "old" to old.toList(), "schedulesLost" to schedulesLost, "snapshot" to picture))
            unsaved = false
        } catch (_: Exception) { /* a cache: losing it costs only the offline view after a restart */ }
    }

    private fun withoutSignIns(v: JsonValue) {
        when (v) {
            is JsonObject -> { v.members.remove("signingIn"); v.members.values.forEach(::withoutSignIns) }
            is JsonArray -> v.items.forEach(::withoutSignIns)
            else -> Unit
        }
    }

    // ---- an event put into the snapshot

    private fun putIn() {
        if (waiting.isEmpty()) return
        val picture = parse(snapshot ?: return)
        waiting.forEach { put(parse(it), picture) }
        waiting.clear()
        snapshot = Json.write(picture)
    }

    private fun put(e: JsonObject, s: JsonObject) {
        e["seq"]?.let { s.members["seq"] = it }
        val session = (e["sessionId"] as? JsonString)?.value
        when (val type = (e["type"] as? JsonString)?.value) {
            "session_changed" -> e["session"]?.let { row -> s.rows("sessions").put(row, "id"); old -= Unread.idOf(row).orEmpty() }
            "session_gone" -> {
                s.rows("sessions").removeAll { Unread.idOf(it) == session }
                (s["activity"] as? JsonObject)?.members?.remove(session)
                old -= session.orEmpty()
            }
            "session_activity" -> e["activity"]?.let { (s["activity"] as? JsonObject)?.members?.put(session.orEmpty(), it) }
            "ask_settled" -> (s.rows("sessions").firstOrNull { Unread.idOf(it) == session } as? JsonObject)?.rows("asks")?.removeAll { (it as? JsonObject)?.get("id") == e["askId"] }
            "agent_changed" -> e["agent"]?.let { s.rows("agents").put(it, "agent") }
            else -> {
                val (from, to) = Units[type ?: return] ?: return
                s.members[to] = e[from] ?: JsonNull
                if (to == "schedules") schedulesLost = e.longOrNull("lost")
            }
        }
    }

    private fun parse(text: String): JsonObject = Json.parse(text, JsonLimits.ServerFrame) as JsonObject

    /** The list [name]; an empty one of its own when there is none. */
    private fun JsonObject.rows(name: String): ArrayList<JsonValue> = (this[name] as? JsonArray)?.items ?: ArrayList()

    /** [row] in the place of the one with the same [id], or behind the last. */
    private fun ArrayList<JsonValue>.put(row: JsonValue, id: String) {
        val at = indexOfFirst { (it as? JsonObject)?.get(id) == (row as? JsonObject)?.get(id) }
        if (at < 0) add(row) else set(at, row)
    }

    /** Events that carry one whole unit (PROTOCOL.md §3.3): its name in the event and in the snapshot. */
    private val Units = mapOf(
        "server_changed" to ("server" to "server"),
        "settings_changed" to ("settings" to "settings"),
        "devices_changed" to ("devices" to "devices"),
        "app_offer_changed" to ("appOffer" to "appOffer"),
        "server_update_changed" to ("serverUpdate" to "serverUpdate"),
        "server_log_changed" to ("serverLog" to "serverLog"),
        "providers_changed" to ("providers" to "providers"),
        "signin_changed" to ("signIn" to "signIn"),
        "companions_changed" to ("companions" to "companions"),
        "schedules_changed" to ("schedules" to "schedules"),
        "sealed_status_changed" to ("status" to "sealedStatus"),
        "sealed_line_changed" to ("line" to "sealedLine"),
        "toolserver_signin_changed" to ("signIn" to "toolServerSignIn"),
        "accounts_changed" to ("accounts" to "accounts"),
        "runs_on_changed" to ("runsOn" to "runsOn"),
        "speech_changed" to ("speech" to "speech"),
        "isolated_choices_changed" to ("choices" to "isolatedChoices"),
        "isolated_answers_changed" to ("answers" to "isolatedAnswers"),
    )
}
