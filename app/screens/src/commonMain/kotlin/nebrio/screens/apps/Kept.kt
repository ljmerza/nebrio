package nebrio.screens.apps

import nebrio.model.wire.Json
import nebrio.model.wire.JsonBool
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.platform.FileStore

/**
 * An app's own small JSON files (in its own folder beside the core's, written whole like the core's), for both apps:
 * the desktop keeps its window's place and its installation there, the phone its installation and what it has asked.
 */
object Kept {
    fun read(store: FileStore, name: String): JsonObject? = try {
        store.read(name)?.let { Json.parse(it.decodeToString()) as? JsonObject }
    } catch (_: Exception) { null }

    fun long(o: JsonObject, k: String): Long? = (o[k] as? JsonNumber)?.toLongExactOrNull()
    fun bool(o: JsonObject, k: String): Boolean? = (o[k] as? JsonBool)?.value
    fun str(o: JsonObject, k: String): String? = (o[k] as? JsonString)?.value

    fun write(store: FileStore, name: String, values: Map<String, Any>) {
        val o = JsonObject(LinkedHashMap(values.mapValues { (_, v) ->
            when (v) {
                is Boolean -> JsonBool.of(v)
                is Int -> JsonNumber.of(v.toLong())
                is Long -> JsonNumber.of(v)
                else -> JsonString(v.toString())
            }
        }))
        store.write(name, Json.write(o).encodeToByteArray())
    }

    /** The file the mark is kept in, in the app's own folder. */
    const val InstallationFile = "installation.json"

    /**
     * The mark by which a server knows this app again when its key is lost (`app-` and 16 hex), made once from [random] bytes and kept in [store]; the same on every
     * start after. A kept one of another form is made again.
     */
    fun appMark(store: FileStore, random: (ByteArray) -> Unit): String {
        val kept = read(store, InstallationFile)?.let { str(it, "appMark") }?.takeIf { Regex("app-[0-9a-f]{16}").matches(it) }
        return kept ?: ("app-" + hex(ByteArray(8).also(random))).also { write(store, InstallationFile, mapOf("appMark" to it)) }
    }

    /** Bytes as lower-case hex. */
    fun hex(b: ByteArray): String = b.joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
}
