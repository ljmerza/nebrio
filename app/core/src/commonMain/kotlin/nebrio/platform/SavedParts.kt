package nebrio.platform

import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import nebrio.model.wire.Json
import nebrio.model.wire.JsonLimits
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonValue

/**
 * What the app hands the platform's saved state ([SavedState]: Android's saved instance state,
 * which outlives the system ending the app but not a phone restart, the person closing the app or a backup), made of
 * named parts: the sessions' message boxes and new-session sheet, Home's share sheet. Each part is kept whole whenever it changes;
 * the whole is one JSON object `{"format":1,"parts":{name: …}}` handed over at once. Nothing of it is ever in a file.
 *
 * A part given back by the platform ([restored]) is kept as it was until its owner keeps something new for it, so a part
 * not yet restored when another changes isn't lost.
 */
class SavedParts(private val saved: SavedState) {
    companion object {
        const val Format = 1L
        /** Saved state is small by nature (Android's bundle); a larger one given back is not read. */
        private val Limits = JsonLimits(maxChars = 512L * 1024, nestedAtMost = 16)

        fun parse(bytes: ByteArray?): Map<String, JsonValue> = try {
            val o = bytes?.let { Json.parse(String(it, Charsets.UTF_8), Limits) } as? JsonObject
            if ((o?.members?.get("format") as? JsonNumber)?.toLongExactOrNull() != Format) emptyMap()
            else (o.members["parts"] as? JsonObject)?.members?.toMap() ?: emptyMap()
        } catch (_: Exception) { emptyMap() }
    }

    private val lock = Any()
    private val parts = LinkedHashMap<String, JsonValue>()
    /** Parts their owners kept (or cleared) in this process: what was given back never overwrites them. */
    private val touched = HashSet<String>()
    @Volatile private var given: Map<String, JsonValue>? = null

    private fun take(bytes: ByteArray): Map<String, JsonValue> = synchronized(lock) {
        given?.let { return it }
        val p = parse(bytes)
        given = p
        for ((k, v) in p) if (k !in touched) parts[k] = v
        p
    }

    init { saved.restored.value?.let(::take) }

    /** The part [name] the platform gave back, waiting for it if it hasn't yet; never comes when nothing was saved. */
    suspend fun restored(name: String): JsonValue? = take(saved.restored.filterNotNull().first())[name]

    /** Keeps [part] as [name] (null: nothing of it is kept), and hands the whole to the platform. */
    fun keep(name: String, part: JsonValue?) {
        val bytes = synchronized(lock) {
            touched += name
            if (part == null && name !in parts) return
            if (part == null) parts.remove(name) else parts[name] = part
            Json.write(JsonObject(linkedMapOf("format" to JsonNumber.of(Format), "parts" to JsonObject(LinkedHashMap(parts))))).toByteArray(Charsets.UTF_8)
        }
        saved.keep(bytes)
    }
}
