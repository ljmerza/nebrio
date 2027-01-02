package nebrio.talk

import nebrio.platform.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.platform.FileStore
import nebrio.model.common.AgentKind
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.UploadId
import nebrio.model.sending.CommandMemory
import nebrio.model.sessions.CommandOffer
import nebrio.model.sending.LastStart
import nebrio.model.sending.SavedPrompt
import nebrio.model.wire.Json
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonBool
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.model.wire.JsonValue

/** Small JSON helpers for these files (format 1, STORAGE.md §1). */
internal object J {
    fun obj(vararg pairs: Pair<String, Any?>): JsonObject {
        val m = LinkedHashMap<String, JsonValue>()
        for ((k, v) in pairs) { val j = value(v); if (j != null) m[k] = j }
        return JsonObject(m)
    }
    fun value(v: Any?): JsonValue? = when (v) {
        null -> null
        is JsonValue -> v
        is String -> JsonString(v)
        is Boolean -> JsonBool.of(v)
        is Int -> JsonNumber.of(v.toLong())
        is Long -> JsonNumber.of(v)
        is List<*> -> JsonArray(ArrayList(v.mapNotNull { value(it) }))
        is Map<*, *> -> JsonObject(LinkedHashMap(v.entries.mapNotNull { (k, x) -> value(x)?.let { k.toString() to it } }.toMap()))
        else -> JsonString(v.toString())
    }
    fun JsonObject.s(k: String): String? = (members[k] as? JsonString)?.value
    fun JsonObject.n(k: String): Long? = (members[k] as? JsonNumber)?.toLongExactOrNull()
    fun JsonObject.b(k: String): Boolean? = (members[k] as? JsonBool)?.value
    fun JsonObject.o(k: String): JsonObject? = members[k] as? JsonObject
    fun JsonObject.list(k: String): List<JsonValue> = (members[k] as? JsonArray)?.items ?: emptyList()
    fun JsonObject.strings(k: String): List<String> = list(k).mapNotNull { (it as? JsonString)?.value }
    fun read(bytes: ByteArray?): JsonObject? = try { bytes?.let { Json.parse(String(it, Charsets.UTF_8)) as? JsonObject } } catch (_: Exception) { null }
    fun bytes(o: JsonObject): ByteArray = Json.write(o).toByteArray(Charsets.UTF_8)
}

/**
 * What is kept on the device of talking (STORAGE.md §4.1): the last choices of the new-session sheet per server
 * (never a caution, AS-19, VS-8), saved prompts, and kept and recent commands per server and agent.
 * Unknown fields are written back (STORAGE.md §1); a damaged file is set aside and starts empty. Everything of a server
 * goes when it is forgotten.
 */
class TalkStore internal constructor(private val files: FileStore) {
    companion object {
        const val MaxPrompts = nebrio.model.common.Limits.SAVED_PROMPTS
        /** Used lately, above the list of commands: what fits a phone's screen beside the keyboard. */
        const val MaxRecent = 8
        fun choicesFile(key: ServerKey) = "talk-choices-${key.value}.json"
        fun commandsFile(key: ServerKey) = "talk-commands-${key.value}.json"
        const val PromptsFile = "talk-prompts.json"
        /** Letters of a prompt's own words that make its title: about one line of the list on a phone, where the rest would be cut anyway. */
        private const val TitleLetters = 40

        /** The title of a prompt kept without one: the first line that says anything, cut between two letters and never through one. */
        fun nameFrom(text: String): String {
            val line = text.lineSequence().firstOrNull { it.isNotBlank() }?.trim() ?: return ""
            return line.take(TitleLetters).let { if (it.length < line.length && it.last().isHighSurrogate()) it.dropLast(1) else it }.trimEnd()
        }
    }

    private val promptsFlow = MutableStateFlow(loadPrompts())
    val prompts: StateFlow<List<SavedPrompt>> get() = promptsFlow

    private fun load(name: String): JsonObject? {
        val bytes = try { files.read(name) } catch (_: Exception) { null } ?: return null
        val o = J.read(bytes)
        if (o == null || (o.members["format"] as? JsonNumber)?.toLongExactOrNull()?.let { it > 1 } == true) {
            try { files.setAside(name, System.currentTimeMillis()) } catch (_: Exception) { }
            return null
        }
        return o
    }

    /** What a full disk doesn't take is lost: a choice or a list, never words on their way. The app says once that the disk is full. */
    private fun save(name: String, root: JsonObject?, vararg fields: Pair<String, Any?>) {
        val m = LinkedHashMap<String, JsonValue>()
        m["format"] = JsonNumber.of(1)
        root?.members?.forEach { (k, v) -> if (k != "format") m[k] = v }
        for ((k, v) in fields) { val j = J.value(v); if (j == null) m.remove(k) else m[k] = j }
        try { files.write(name, J.bytes(JsonObject(m))) } catch (_: java.io.IOException) { }
    }

    // ---- new-session choices: only those the sheet opens on again. A model and an effort begin at the server's standard.

    fun choices(key: ServerKey): LastStart? = with(J) {
        val o = load(choicesFile(key)) ?: return null
        LastStart(
            folder = o.s("folder"),
            agent = o.s("agent")?.let { w -> AgentKind.entries.firstOrNull { it.wire == w && it != AgentKind.Unknown } },
            providerId = o.s("providerId")?.let(::ProviderId),
        )
    }

    fun saveChoices(key: ServerKey, c: LastStart) {
        save(choicesFile(key), load(choicesFile(key)), "folder" to c.folder, "agent" to c.agent?.wire, "providerId" to c.providerId?.value)
    }

    // ---- saved prompts

    private fun loadPrompts(): List<SavedPrompt> = with(J) {
        // None but the person's own: what stands here goes to an agent in their name with one press.
        val o = load(PromptsFile) ?: return emptyList()
        o.list("prompts").mapNotNull { it as? JsonObject }.mapNotNull { p ->
            SavedPrompt(p.s("id") ?: return@mapNotNull null, p.s("title") ?: "", p.s("text") ?: return@mapNotNull null, (p.n("order") ?: 0).toInt())
        }.sortedBy { it.order }
    }

    private fun savePrompts(list: List<SavedPrompt>) {
        save(PromptsFile, load(PromptsFile), "prompts" to list.map { J.obj("id" to it.id, "title" to it.title, "text" to it.text, "order" to it.order) })
        promptsFlow.value = list
    }

    /** Adds a prompt; false when there are as many as are kept. */
    fun addPrompt(title: String, text: String): Boolean {
        val list = promptsFlow.value
        if (list.size >= MaxPrompts) return false
        val id = "p-" + java.util.UUID.randomUUID().toString().take(8)
        savePrompts(list + SavedPrompt(id, title.trim().ifEmpty { nameFrom(text) }, text, (list.maxOfOrNull { it.order } ?: 0) + 1))
        return true
    }
    fun changePrompt(id: String, title: String, text: String) = savePrompts(promptsFlow.value.map { if (it.id == id) it.copy(title = title.trim().ifEmpty { nameFrom(text) }, text = text) else it })
    fun removePrompt(id: String) = savePrompts(promptsFlow.value.filter { it.id != id })

    // ---- commands

    fun commands(key: ServerKey, agent: AgentKind): CommandMemory = with(J) {
        val o = load(commandsFile(key))?.o(agent.wire)
        CommandMemory(key, agent, o?.strings("kept") ?: emptyList(), o?.strings("recent") ?: emptyList())
    }

    private fun saveCommands(m: CommandMemory) {
        val root = load(commandsFile(m.server))
        val list = root?.let { with(J) { it.o(m.agent.wire)?.members?.get("list") } }
        save(commandsFile(m.server), root, m.agent.wire to J.obj("kept" to m.kept, "recent" to m.recent, "list" to list))
    }

    /**
     * The last `/` list read from [key] for [agent], kept on the device (never in backups) to judge
     * a command typed while the computer can't be reached; null when none was read.
     */
    fun lastList(key: ServerKey, agent: AgentKind): List<CommandOffer>? = with(J) {
        val o = load(commandsFile(key))?.o(agent.wire) ?: return null
        if (o.members["list"] !is JsonArray) return null
        o.list("list").mapNotNull { it as? JsonObject }.mapNotNull { c ->
            CommandOffer(c.s("name") ?: return@mapNotNull null, c.s("description"), c.s("takes"), c.b("wordsExpected") ?: false, c.s("from") ?: "",
                c.b("terminalOnly") ?: false, c.b("sweeping") ?: false, c.b("signsOutAll") ?: false)
        }
    }

    /** Keeps the list just read from [key] for [agent], in place of the one before. */
    fun keepList(key: ServerKey, agent: AgentKind, list: List<CommandOffer>) {
        val root = load(commandsFile(key))
        val m = commands(key, agent)
        save(commandsFile(key), root, agent.wire to J.obj("kept" to m.kept, "recent" to m.recent, "list" to list.map { c ->
            J.obj("name" to c.name, "description" to c.description, "takes" to c.takes, "wordsExpected" to c.wordsExpected, "from" to c.from,
                "terminalOnly" to c.terminalOnly, "sweeping" to c.sweeping, "signsOutAll" to c.signsOutAll)
        }))
    }

    fun usedCommand(key: ServerKey, agent: AgentKind, name: String) {
        val m = commands(key, agent)
        saveCommands(m.copy(recent = (listOf(name) + m.recent.filter { it != name }).take(MaxRecent)))
    }

    fun keepCommand(key: ServerKey, agent: AgentKind, name: String, keep: Boolean) {
        val m = commands(key, agent)
        saveCommands(m.copy(kept = if (keep) (m.kept.filter { it != name } + name) else m.kept.filter { it != name }))
    }

    /** A server was forgotten: what was kept for it goes. */
    fun forget(key: ServerKey) {
        for (f in listOf(choicesFile(key), commandsFile(key))) try { files.delete(f) } catch (_: Exception) { }
        ChatCache(files).forget(key)
    }
}

/**
 * The message boxes' contents, per server and session (null = the new-session sheet), in memory only: half-typed words may
 * be lost with the app; what was sent is in the outbox, on disk. [SavedDrafts] hands them to and from the
 * platform's saved state, which survives Android closing the app.
 */
class Drafts internal constructor() {
    data class Box(
        val text: String = "",
        /** Shared or picked files not uploaded yet (a share waits for send, C-27). */
        val local: List<LocalFileRef> = emptyList(),
        val uploads: List<UploadId> = emptyList(),
        val serverFiles: List<Pair<String, String>> = emptyList(),
        val dictated: Boolean = false,
    ) {
        /** Files of every kind: the limit counts them together. */
        val files: Int get() = local.size + uploads.size + serverFiles.size
        val nothingToSend: Boolean get() = text.isBlank() && files == 0

        /**
         * This box with [more] behind it: words on a new line, each file once. Nothing is left out, also where there are then more
         * files than a message takes: the person says which stay behind, not the app.
         */
        fun and(more: Box): Box = Box(
            text = listOf(text, more.text).filter { it.isNotBlank() }.joinToString("\n"),
            local = (local + more.local).distinctBy { it.ref }, uploads = (uploads + more.uploads).distinct(),
            serverFiles = (serverFiles + more.serverFiles).distinctBy { it.first },
            dictated = dictated || more.dictated)
    }

    private val flow = MutableStateFlow<Map<Pair<ServerKey, SessionId?>, Box>>(emptyMap())
    val all: StateFlow<Map<Pair<ServerKey, SessionId?>, Box>> get() = flow

    fun get(server: ServerKey, id: SessionId?): Box = flow.value[server to id] ?: Box()

    fun update(server: ServerKey, id: SessionId?, f: (Box) -> Box) = synchronized(this) {
        val k = server to id
        val n = f(flow.value[k] ?: Box())
        flow.value = if (n == Box()) flow.value - k else flow.value + (k to n)
    }

    fun addShared(server: ServerKey, id: SessionId?, files: List<LocalFileRef>, words: String? = null) = update(server, id) { b ->
        b.and(Box(text = words.orEmpty(), local = files))
    }

    /** Moves a box to where its conversation went (going back, clearing, moving: drafts follow). */
    fun move(server: ServerKey, from: SessionId, to: SessionId): Unit = synchronized(this) {
        val b = flow.value[server to from] ?: return
        flow.value = flow.value - (server to from) + ((server to to) to (flow.value[server to to]?.and(b) ?: b))
    }

    fun forget(server: ServerKey) = synchronized(this) { flow.value = flow.value.filterKeys { it.first != server } }
}

/**
 * The boxes as kept in the platform's saved state: words, shared files (by the platform's own
 * reference), uploads begun, the computer's files, whether dictated. Never in a file.
 */
internal object SavedDrafts {
    const val Part = "talk.drafts"

    fun encode(all: Map<Pair<ServerKey, SessionId?>, Drafts.Box>): JsonValue? = if (all.isEmpty()) null else J.value(all.map { (k, b) ->
        J.obj("server" to k.first.value, "session" to k.second?.value, "text" to b.text,
            "local" to b.local.map { J.obj("ref" to it.ref, "name" to it.name, "type" to it.contentType, "kind" to it.kind.name) },
            "uploads" to b.uploads.map { it.value }, "serverFiles" to b.serverFiles.map { listOf(it.first, it.second) },
            "dictated" to b.dictated)
    })

    fun decode(v: JsonValue): Map<Pair<ServerKey, SessionId?>, Drafts.Box> = with(J) {
        ((v as? JsonArray)?.items ?: return emptyMap()).mapNotNull { it as? JsonObject }.mapNotNull { o ->
            val server = o.s("server") ?: return@mapNotNull null
            (ServerKey(server) to o.s("session")?.let(::SessionId)) to Drafts.Box(
                text = o.s("text") ?: "",
                local = o.list("local").mapNotNull { it as? JsonObject }.mapNotNull { f ->
                    LocalFileRef(f.s("ref") ?: return@mapNotNull null, f.s("name") ?: "", f.s("type") ?: "",
                        LocalFileRef.Kind.entries.firstOrNull { it.name == f.s("kind") } ?: LocalFileRef.Kind.File)
                },
                uploads = o.strings("uploads").map(::UploadId),
                serverFiles = o.list("serverFiles").mapNotNull { (it as? JsonArray)?.items?.mapNotNull { x -> (x as? JsonString)?.value } }
                    .filter { it.size == 2 }.map { it[0] to it[1] },
                dictated = o.b("dictated") ?: false)
        }.toMap()
    }
}
