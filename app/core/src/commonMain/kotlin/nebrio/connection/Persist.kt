package nebrio.connection

import nebrio.platform.FileStore
import nebrio.model.wire.Json
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonBool
import nebrio.model.wire.JsonLimits
import nebrio.model.wire.JsonNull
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.model.wire.JsonSyntaxError
import nebrio.model.wire.JsonValue
import java.util.Base64

/**
 * This program's mark in its folder (DESIGN.md §10.1). What lies in a folder without it was written by something else:
 * it is deleted unread, never taken for this program's own, and never shown as damaged. The app calls [claim] once, before
 * anything else reads a file; the keys of the device's protected store are then the app's own to delete.
 */
object FolderMark {
    const val FILE = "nebrio-phone"

    /** True: the folder was already this program's. False: it wasn't, and is now, with nothing in it. */
    fun claim(files: FileStore): Boolean {
        val all = files.list()
        if (FILE in all) return true
        all.forEach { files.delete(it) }
        // Last, so that a stop on the way deletes again instead of keeping a half.
        files.write(FILE, ByteArray(0))
        return false
    }
}

/**
 * A small kit for this piece's own files (STORAGE.md §1: JSON, `format: 1` first, unknown fields kept on rewrite where
 * it matters). Built on the codec's strict parser and writer.
 */
internal object Persist {
    const val FORMAT = 1L
    /** The largest file here is a picture: a snapshot of 4 MiB, the older rows and the events since, with room for sixteen of it. As deep as the wire goes. */
    private val limits = JsonLimits(maxChars = 64L * 1024 * 1024, nestedAtMost = 64)

    fun obj(vararg pairs: Pair<String, Any?>): JsonObject {
        val m = LinkedHashMap<String, JsonValue>()
        for ((k, v) in pairs) if (v != null) m[k] = value(v)
        return JsonObject(m)
    }

    fun arr(items: List<Any?>): JsonArray = JsonArray(ArrayList(items.filterNotNull().map { value(it) }))

    fun value(v: Any): JsonValue = when (v) {
        is JsonValue -> v
        is String -> JsonString(v)
        is Boolean -> JsonBool.of(v)
        is Int -> JsonNumber.of(v.toLong())
        is Long -> JsonNumber.of(v)
        is ByteArray -> JsonString(Base64.getEncoder().encodeToString(v))
        is List<*> -> arr(v)
        else -> error("can't keep ${v.javaClass.simpleName}")
    }

    /** A whole file: `{format:1, …}`. */
    fun file(vararg pairs: Pair<String, Any?>): ByteArray =
        Json.write(obj("format" to FORMAT, *pairs)).toByteArray(Charsets.UTF_8)

    /**
     * [fresh] with the fields of [old] this version doesn't write put back after it (STORAGE.md §1: read → update known
     * fields → write the rest back, so a downgrade-then-upgrade loses nothing).
     */
    fun keeping(fresh: JsonObject, old: JsonObject?): JsonObject {
        if (old == null) return fresh
        val m = LinkedHashMap(fresh.members)
        for ((k, v) in old.members) if (k !in m && k != "format") m[k] = v
        return JsonObject(m)
    }

    /** A whole file like [file], keeping the fields of the file as it was read ([old]) that this version doesn't know. */
    fun fileKeeping(old: JsonObject?, vararg pairs: Pair<String, Any?>): ByteArray =
        Json.write(keeping(obj("format" to FORMAT, *pairs), old)).toByteArray(Charsets.UTF_8)

    /** Reads a file written by [file]. Null = damaged (not JSON, not an object, or a format this version doesn't know). */
    fun read(bytes: ByteArray): JsonObject? = try {
        val v = Json.parse(String(bytes, Charsets.UTF_8), limits)
        (v as? JsonObject)?.takeIf { (it["format"] as? JsonNumber)?.toLongExactOrNull() == FORMAT }
    } catch (_: JsonSyntaxError) { null }

    // ---- reading fields; each throws Broken on a wrong shape, so a file reads whole or not at all

    class Broken(what: String) : Exception(what, null, false, false)

    /** The field [k] as [read] takes it, which gives null for a wrong shape; null when it isn't there. */
    private inline fun <T : Any> JsonObject.maybe(k: String, read: (JsonValue) -> T?): T? {
        val v = this[k]
        return if (v == null || v == JsonNull) null else read(v) ?: throw Broken(k)
    }

    private fun <T : Any> T?.there(k: String): T = this ?: throw Broken(k)

    fun JsonObject.strOrNull(k: String): String? = maybe(k) { (it as? JsonString)?.value }
    fun JsonObject.longOrNull(k: String): Long? = maybe(k) { (it as? JsonNumber)?.toLongExactOrNull() }
    fun JsonObject.boolOrNull(k: String): Boolean? = maybe(k) { (it as? JsonBool)?.value }
    fun JsonObject.objOrNull(k: String): JsonObject? = maybe(k) { it as? JsonObject }
    fun JsonObject.bytesOrNull(k: String): ByteArray? = strOrNull(k)?.let { try { Base64.getDecoder().decode(it) } catch (_: IllegalArgumentException) { throw Broken(k) } }

    fun JsonObject.str(k: String): String = strOrNull(k).there(k)
    fun JsonObject.long(k: String): Long = longOrNull(k).there(k)
    fun JsonObject.int(k: String): Int = long(k).let { if (it in Int.MIN_VALUE..Int.MAX_VALUE) it.toInt() else throw Broken(k) }
    fun JsonObject.bool(k: String): Boolean = boolOrNull(k).there(k)
    fun JsonObject.obj(k: String): JsonObject = objOrNull(k).there(k)
    fun JsonObject.bytes(k: String): ByteArray = bytesOrNull(k).there(k)
    fun JsonObject.list(k: String): List<JsonValue> = maybe(k) { (it as? JsonArray)?.items }.there(k)
    fun JsonObject.objects(k: String): List<JsonObject> = list(k).map { it as? JsonObject ?: throw Broken(k) }
    fun JsonObject.strings(k: String): List<String> = list(k).map { (it as? JsonString)?.value ?: throw Broken(k) }
}
