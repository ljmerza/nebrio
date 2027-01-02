package nebrio.testing

import nebrio.model.wire.Json
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonBool
import nebrio.model.wire.JsonNull
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.model.wire.JsonValue
import java.io.File

/** The contract's samples (`contract/fixtures`), read fresh each time so a test can edit its copy. */
object Fixtures {
    val dir: File = File("../../contract/fixtures")

    fun text(name: String): String = File(dir, "$name.json").readText()
    fun exists(name: String): Boolean = File(dir, "$name.json").isFile
    fun obj(name: String): JsonObject = Json.parse(text(name)) as JsonObject
}

/** Small JSON editing helpers for tests and the fake server. */
fun jstr(s: String) = JsonString(s)
fun jnum(n: Long) = JsonNumber.of(n)
fun jbool(b: Boolean) = JsonBool.of(b)
val jnull: JsonValue = JsonNull
fun jarr(vararg v: JsonValue) = JsonArray(arrayListOf(*v))
fun jobj(vararg pairs: Pair<String, JsonValue?>): JsonObject {
    val m = LinkedHashMap<String, JsonValue>()
    for ((k, v) in pairs) if (v != null) m[k] = v
    return JsonObject(m)
}

operator fun JsonObject.set(key: String, value: JsonValue?) { if (value == null) members.remove(key) else members[key] = value }
fun JsonObject.o(key: String): JsonObject = members[key] as JsonObject
fun JsonObject.a(key: String): JsonArray = members[key] as JsonArray
fun JsonObject.s(key: String): String? = (members[key] as? JsonString)?.value
fun JsonObject.n(key: String): Long? = (members[key] as? JsonNumber)?.toLongExactOrNull()
fun JsonObject.bool(key: String): Boolean = (members[key] as JsonBool).value
fun JsonValue.text(): String = Json.write(this)

/** A deep copy (fixtures are edited in place). */
fun JsonObject.copyDeep(): JsonObject = Json.parse(Json.write(this)) as JsonObject
