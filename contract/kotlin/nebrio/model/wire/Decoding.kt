/**
 * What reading gives, and the helpers every reader in this package is built from (the Kotlin counterpart of `ts/read.ts`).
 *
 * Tolerance (PROTOCOL.md §1.6, DESIGN.md §7), applied the same way everywhere:
 * - a field the reader doesn't know is ignored and noted in [DecodeNotes.extras];
 * - a word it doesn't know in an open set becomes the enum's `Unknown` (the raw word kept where the model has a `…Raw`
 *   place) and is noted in [DecodeNotes.unknownWords];
 * - a variant it doesn't know becomes the type's `Unrecognised` and is noted in [DecodeNotes.unknownKinds];
 * - a missing required field, a wrong type or a value out of range fails the frame with a typed [DecodeFailure], except
 *   inside the units a snapshot or a chat is made of, where one bad unit is left out (or kept as `Unrecognised`) and noted
 *   in [DecodeNotes.dropped], and the rest is read.
 */
package nebrio.model.wire

/** The result of reading one text. */
sealed interface Decoded<out T> {
    data class Ok<T>(val value: T, val notes: DecodeNotes) : Decoded<T>
    data class Failed(val failure: DecodeFailure) : Decoded<Nothing>

    fun valueOrNull(): T? = (this as? Ok<T>)?.value
}

/** Why a text couldn't be read. [path] is where (`$.session.asks[0].digest`); [detail] is fixed wording, never the text read. */
data class DecodeFailure(val kind: Kind, val path: String, val detail: String) {
    enum class Kind {
        /** Not JSON at all (or not strict JSON). */
        NotJson,
        /** Longer than the limit for this kind of text. */
        TooLarge,
        /** Nested deeper than the limit. */
        TooDeep,
        /** A required field is absent. */
        Missing,
        /** A field holds the wrong kind of value (string for number, null where none is allowed, …). */
        WrongType,
        /** A number outside what the field allows (negative time, percent over 100, beyond 64 bits, a fraction for a count). */
        OutOfRange,
        /** A string or list longer than the protocol allows. */
        TooLong,
        /** A value that must be exactly one thing isn't (`type`, `done: true`, exactly one of `ok`/`refused`). */
        BadValue,
        /** An answer that doesn't belong to the request it was matched with (`requestId` or `to` differ). */
        NotThisRequest,
        /** A failure inside the reader itself; reported, never thrown. */
        Internal,
    }

    override fun toString(): String = "$kind at $path: $detail"
}

/** What was tolerated while reading. Paths only, plus the raw word or kind (which came from the server). */
data class DecodeNotes(
    val extras: List<String>,
    val unknownWords: List<String>,
    val unknownKinds: List<String>,
    /** Units left out, or kept only as `Unrecognised`, because they couldn't be read, with the failure. */
    val dropped: List<DecodeFailure>,
) {
    val clean: Boolean get() = extras.isEmpty() && unknownWords.isEmpty() && unknownKinds.isEmpty() && dropped.isEmpty()

    companion object {
        val None = DecodeNotes(emptyList(), emptyList(), emptyList(), emptyList())
    }
}

/** Thrown inside readers only; turned into [Decoded.Failed] at the edge. No stack trace: it is control flow. */
internal class DecodeException(val failure: DecodeFailure) : RuntimeException(null, null, false, false)

/** Where a reader is, built lazily into a path only when something must be reported. */
internal class Loc(private val parent: Loc?, private val name: String?, private val index: Int) {
    fun field(name: String) = Loc(this, name, -1)
    fun item(index: Int) = Loc(this, null, index)
    override fun toString(): String {
        val parts = ArrayList<String>()
        var l: Loc? = this
        while (l != null) {
            if (l.name != null) parts.add("." + l.name) else if (l.index >= 0) parts.add("[" + l.index + "]") else parts.add("$")
            l = l.parent
        }
        val sb = StringBuilder()
        for (i in parts.indices.reversed()) sb.append(parts[i])
        return sb.toString()
    }

    companion object {
        val Root = Loc(null, null, -1)
    }
}

internal class Ctx {
    val extras = ArrayList<String>()
    val unknownWords = ArrayList<String>()
    val unknownKinds = ArrayList<String>()
    val dropped = ArrayList<DecodeFailure>()
    /** How much was met so far that this side doesn't know: compared before and after a part, whether that part was wholly understood. */
    fun notKnown() = extras.size + unknownWords.size + unknownKinds.size
    fun notes() = if (extras.isEmpty() && unknownWords.isEmpty() && unknownKinds.isEmpty() && dropped.isEmpty()) DecodeNotes.None
    else DecodeNotes(extras.toList(), unknownWords.toList(), unknownKinds.toList(), dropped.toList())
}

internal fun fail(kind: DecodeFailure.Kind, loc: Loc, detail: String): Nothing = throw DecodeException(DecodeFailure(kind, loc.toString(), detail))

/** An open set of words mapped to an enum; any other word becomes [unknown]. */
internal class Words<E>(values: Array<E>, wire: (E) -> String, val unknown: E) {
    private val map: Map<String, E> = HashMap<String, E>().also { m -> for (v in values) { val w = wire(v); if (v != unknown || w.isNotEmpty()) m[w] = v } }
    fun of(word: String): E? = map[word]
    fun known(word: String): Boolean = map.containsKey(word)
}

/** A value being read: what kind it is, where. */
internal class Val(val json: JsonValue, val loc: Loc, val ctx: Ctx) {
    fun obj(): Obj = (json as? JsonObject)?.let { Obj(it, loc, ctx) } ?: fail(DecodeFailure.Kind.WrongType, loc, "expected an object")

    inline fun <T> obj(block: Obj.() -> T): T { val o = obj(); val r = o.block(); o.finish(); return r }

    fun str(max: Int = Int.MAX_VALUE, min: Int = 0): String {
        val s = (json as? JsonString)?.value ?: fail(DecodeFailure.Kind.WrongType, loc, "expected a string")
        if (s.length > max) fail(DecodeFailure.Kind.TooLong, loc, "string longer than $max")
        if (s.length < min) fail(DecodeFailure.Kind.OutOfRange, loc, "string shorter than $min")
        return s
    }

    fun long(min: Long = Long.MIN_VALUE, max: Long = Long.MAX_VALUE): Long {
        val n = json as? JsonNumber ?: fail(DecodeFailure.Kind.WrongType, loc, "expected a number")
        val v = n.toLongExactOrNull() ?: fail(DecodeFailure.Kind.OutOfRange, loc, if (n.isWhole) "a whole number beyond 64 bits" else "expected a whole number")
        if (v < min) fail(DecodeFailure.Kind.OutOfRange, loc, "below $min")
        if (v > max) fail(DecodeFailure.Kind.OutOfRange, loc, "above $max")
        return v
    }

    fun int(min: Int = Int.MIN_VALUE, max: Int = Int.MAX_VALUE): Int = long(min.toLong(), max.toLong()).toInt()

    fun bool(): Boolean = (json as? JsonBool)?.value ?: fail(DecodeFailure.Kind.WrongType, loc, "expected true or false")

    /** An open word, raw; noted when it isn't one of [known]. */
    fun word(known: Words<*>): String {
        val s = (json as? JsonString)?.value ?: fail(DecodeFailure.Kind.WrongType, loc, "expected a word")
        if (!known.known(s)) ctx.unknownWords.add("$loc=$s")
        return s
    }

    fun <E> enumWord(words: Words<E>): E {
        val s = (json as? JsonString)?.value ?: fail(DecodeFailure.Kind.WrongType, loc, "expected a word")
        val e = words.of(s)
        if (e != null) return e
        ctx.unknownWords.add("$loc=$s")
        return words.unknown
    }

    inline fun <T> list(max: Int = Int.MAX_VALUE, item: Val.() -> T): List<T> {
        val a = json as? JsonArray ?: fail(DecodeFailure.Kind.WrongType, loc, "expected a list")
        if (a.items.size > max) fail(DecodeFailure.Kind.TooLong, loc, "list longer than $max")
        val out = ArrayList<T>(a.items.size)
        for (i in a.items.indices) out.add(Val(a.items[i], loc.item(i), ctx).item())
        return out
    }

    /**
     * A list of units: an item that can't be read is left out and noted (or, through [fallback], kept as something
     * smaller such as `Unrecognised`), and the rest is read.
     */
    inline fun <T> units(max: Int = Int.MAX_VALUE, fallback: Val.(DecodeFailure) -> T? = { null }, item: Val.() -> T): List<T> {
        val a = json as? JsonArray ?: fail(DecodeFailure.Kind.WrongType, loc, "expected a list")
        if (a.items.size > max) fail(DecodeFailure.Kind.TooLong, loc, "list longer than $max")
        val out = ArrayList<T>(a.items.size)
        for (i in a.items.indices) {
            val v = Val(a.items[i], loc.item(i), ctx)
            val words = ctx.unknownWords.size
            val kinds = ctx.unknownKinds.size
            val extras = ctx.extras.size
            try {
                out.add(v.item())
            } catch (e: DecodeException) {
                // Notes made by the failed attempt would describe a unit that wasn't read: forget them.
                while (ctx.unknownWords.size > words) ctx.unknownWords.removeAt(ctx.unknownWords.size - 1)
                while (ctx.unknownKinds.size > kinds) ctx.unknownKinds.removeAt(ctx.unknownKinds.size - 1)
                while (ctx.extras.size > extras) ctx.extras.removeAt(ctx.extras.size - 1)
                ctx.dropped.add(e.failure)
                val kept = try { v.fallback(e.failure) } catch (_: DecodeException) { null }
                if (kept != null) out.add(kept)
            }
        }
        return out
    }

    /** The `id` of a unit that couldn't be read, for whoever must know which one that was. null: it has none. */
    fun idAlone(): String? = ((json as? JsonObject)?.members?.get("id") as? JsonString)?.value?.takeIf { it.length in 1..128 }

    /** The value as JSON text (for agent JSON carried as text: chart specs, setting values, tool inputs). */
    fun jsonText(): String = Json.write(json)
}

/** An object being read. Fields read are remembered so the rest can be noted as extras by [finish]. */
internal class Obj(val json: JsonObject, val loc: Loc, val ctx: Ctx) {
    private val seen = ArrayList<String>(16)

    fun has(name: String): Boolean = json.members.containsKey(name)

    /** A required field. */
    fun req(name: String): Val {
        seen.add(name)
        val v = json.members[name] ?: fail(DecodeFailure.Kind.Missing, loc.field(name), "missing")
        return Val(v, loc.field(name), ctx)
    }

    /** An optional field: null when absent. A `null` here is a wrong type (optional fields are left out, not nulled). */
    fun opt(name: String): Val? {
        seen.add(name)
        val v = json.members[name] ?: return null
        if (v === JsonNull) fail(DecodeFailure.Kind.WrongType, loc.field(name), "null where the field may only be left out")
        return Val(v, loc.field(name), ctx)
    }

    /** A required field that may be `null` ("known to be none"): null for `null`. */
    fun nullable(name: String): Val? {
        val v = req(name)
        return if (v.json === JsonNull) null else v
    }

    /** An optional field that may also be `null`: [Absent] when left out. */
    fun optNullable(name: String): Any? {
        seen.add(name)
        val v = json.members[name] ?: return Absent
        return if (v === JsonNull) null else Val(v, loc.field(name), ctx)
    }

    fun str(name: String, max: Int = Int.MAX_VALUE, min: Int = 0) = req(name).str(max, min)
    fun optStr(name: String, max: Int = Int.MAX_VALUE, min: Int = 0) = opt(name)?.str(max, min)
    fun long(name: String, min: Long = Long.MIN_VALUE, max: Long = Long.MAX_VALUE) = req(name).long(min, max)
    fun optLong(name: String, min: Long = Long.MIN_VALUE, max: Long = Long.MAX_VALUE) = opt(name)?.long(min, max)
    fun int(name: String, min: Int = Int.MIN_VALUE, max: Int = Int.MAX_VALUE) = req(name).int(min, max)
    fun optInt(name: String, min: Int = Int.MIN_VALUE, max: Int = Int.MAX_VALUE) = opt(name)?.int(min, max)
    fun bool(name: String) = req(name).bool()
    fun optBool(name: String) = opt(name)?.bool()
    /** A moment: whole milliseconds, never negative. */
    fun at(name: String) = req(name).long(0)
    fun optAt(name: String) = opt(name)?.long(0)
    fun word(name: String, known: Words<*>) = req(name).word(known)
    fun optWord(name: String, known: Words<*>) = opt(name)?.word(known)
    fun <E> enumWord(name: String, words: Words<E>) = req(name).enumWord(words)
    fun <E> optEnumWord(name: String, words: Words<E>) = opt(name)?.enumWord(words)

    inline fun <T> obj(name: String, block: Obj.() -> T): T = req(name).obj(block)
    inline fun <T> optObj(name: String, block: Obj.() -> T): T? = opt(name)?.obj(block)
    inline fun <T> list(name: String, max: Int = Int.MAX_VALUE, item: Val.() -> T): List<T> = req(name).list(max, item)

    /** A field that must be exactly [value]. */
    fun lit(name: String, value: String) { if (req(name).str() != value) fail(DecodeFailure.Kind.BadValue, loc.field(name), "expected \"$value\"") }
    fun litTrue(name: String) { if (!req(name).bool()) fail(DecodeFailure.Kind.BadValue, loc.field(name), "expected true") }
    fun litInt(name: String, value: Long) { if (req(name).long() != value) fail(DecodeFailure.Kind.BadValue, loc.field(name), "expected $value") }

    /** The tag of a tagged union (`kind`, `state`, `then`, `type`). */
    fun tag(name: String = "kind"): String {
        seen.add(name)
        val v = json.members[name] ?: fail(DecodeFailure.Kind.Missing, loc.field(name), "missing tag")
        return (v as? JsonString)?.value ?: fail(DecodeFailure.Kind.WrongType, loc.field(name), "expected a word")
    }

    /** A union told apart by a true/false field (`possible`, `ready`, `available`, `open`). */
    fun flag(name: String): Boolean {
        seen.add(name)
        val v = json.members[name] ?: fail(DecodeFailure.Kind.Missing, loc.field(name), "missing")
        return (v as? JsonBool)?.value ?: fail(DecodeFailure.Kind.WrongType, loc.field(name), "expected true or false")
    }

    /** Notes a variant this side doesn't know; its other fields aren't read and aren't counted as extras. */
    fun unknownKind(tagName: String, kind: String) {
        ctx.unknownKinds.add("${loc.field(tagName)}=$kind")
        ignoreRest()
    }

    /** The fields not read are deliberately skipped (an unknown or broken variant read only in part): not extras. */
    fun ignoreRest() { seen.addAll(json.members.keys) }

    /** Notes every field nobody read. */
    fun finish() {
        if (json.members.size <= seen.size && seen.containsAll(json.members.keys)) return
        for (k in json.members.keys) if (k !in seen) ctx.extras.add(loc.field(k).toString())
    }
}

/** Marks an optional field that was left out (as opposed to sent as `null`). */
internal object Absent

/** Runs a reader over a parsed value, turning every failure into a typed result. */
internal inline fun <T> decodeValue(json: JsonValue, read: Val.() -> T): Decoded<T> {
    val ctx = Ctx()
    return try {
        Decoded.Ok(Val(json, Loc.Root, ctx).read(), ctx.notes())
    } catch (e: DecodeException) {
        Decoded.Failed(e.failure)
    } catch (e: RuntimeException) {
        Decoded.Failed(DecodeFailure(DecodeFailure.Kind.Internal, "$", e.javaClass.simpleName))
    } catch (e: StackOverflowError) {
        Decoded.Failed(DecodeFailure(DecodeFailure.Kind.TooDeep, "$", "nested too deep"))
    }
}

/** Parses then reads; a text that isn't JSON, too long or too deep is a typed failure too. */
internal inline fun <T> decodeText(text: String, limits: JsonLimits, read: Val.() -> T): Decoded<T> {
    val json = try { Json.parse(text, limits) } catch (e: JsonSyntaxError) { return Decoded.Failed(syntaxFailure(e)) }
    catch (e: RuntimeException) { return Decoded.Failed(DecodeFailure(DecodeFailure.Kind.Internal, "$", e.javaClass.simpleName)) }
    catch (e: StackOverflowError) { return Decoded.Failed(DecodeFailure(DecodeFailure.Kind.TooDeep, "$", "nested too deep")) }
    return decodeValue(json, read)
}

internal fun syntaxFailure(e: JsonSyntaxError): DecodeFailure {
    val kind = when (e.kind) {
        JsonSyntaxError.Kind.TooLarge -> DecodeFailure.Kind.TooLarge
        JsonSyntaxError.Kind.TooDeep -> DecodeFailure.Kind.TooDeep
        JsonSyntaxError.Kind.NumberTooLong -> DecodeFailure.Kind.OutOfRange
        else -> DecodeFailure.Kind.NotJson
    }
    return DecodeFailure(kind, "@" + e.offset, e.message ?: "not JSON")
}
