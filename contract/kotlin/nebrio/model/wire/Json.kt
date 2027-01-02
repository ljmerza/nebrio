/**
 * A small, strict JSON layer for the wire (RFC 8259), owned by this package.
 *
 * Why not org.json: on Android the platform's own, much older org.json shadows the one on the class path; it parses
 * leniently (unquoted words, `;` and `=>` separators, comments), has no nesting limit (deep input overflows the stack) and
 * no way to cap sizes. Reading hostile input must end in a typed failure, never a crash, on both the JVM and Android, so
 * the parser is ours: it is strict, iterative over a fixed buffer, bounded in characters, depth and number size, and it
 * reads from a [java.io.Reader] as well as from a [String] without copying the whole text.
 */
package nebrio.model.wire

import java.io.Reader
import java.math.BigDecimal

/** A parsed JSON value. Objects keep their members in the order they came. Equality is by meaning (member order and number spelling don't count). */
sealed interface JsonValue

class JsonObject(val members: LinkedHashMap<String, JsonValue>) : JsonValue {
    operator fun get(name: String): JsonValue? = members[name]
    override fun equals(other: Any?): Boolean = other is JsonObject && other.members == members
    override fun hashCode(): Int = members.hashCode()
    override fun toString(): String = Json.write(this)
}

class JsonArray(val items: ArrayList<JsonValue>) : JsonValue {
    override fun equals(other: Any?): Boolean = other is JsonArray && other.items == items
    override fun hashCode(): Int = items.hashCode()
    override fun toString(): String = Json.write(this)
}

data class JsonString(val value: String) : JsonValue {
    override fun toString(): String = Json.write(this)
}

data class JsonBool(val value: Boolean) : JsonValue {
    override fun toString(): String = value.toString()
    companion object {
        val True = JsonBool(true)
        val False = JsonBool(false)
        fun of(b: Boolean) = if (b) True else False
    }
}

data object JsonNull : JsonValue {
    override fun toString(): String = "null"
}

/**
 * A number. Plain integers of up to 18 digits are held as a [Long]; anything else keeps its exact value as a [BigDecimal]
 * (never a double, so nothing is rounded on the way in).
 */
class JsonNumber private constructor(private val small: Long, private val big: BigDecimal?) : JsonValue {
    /** The value as a whole number, or null when it has a fraction or doesn't fit in a [Long]. */
    fun toLongExactOrNull(): Long? {
        if (big == null) return small
        if (big.signum() == 0) return 0L
        // Digits before the point; checked before any conversion so 1e2000000000 can't make a huge integer.
        if (big.precision() - big.scale() > 19) return null
        return try { big.longValueExact() } catch (_: ArithmeticException) { null }
    }

    /** Whether the value is a whole number at all (however large). */
    val isWhole: Boolean
        get() = big == null || big.signum() == 0 || big.scale() <= 0 || big.stripTrailingZeros().scale() <= 0

    val decimal: BigDecimal get() = big ?: BigDecimal.valueOf(small)

    override fun equals(other: Any?): Boolean {
        if (other !is JsonNumber) return false
        if (big == null && other.big == null) return small == other.small
        return decimal.compareTo(other.decimal) == 0
    }

    override fun hashCode(): Int = toLongExactOrNull()?.hashCode() ?: decimal.stripTrailingZeros().hashCode()
    override fun toString(): String = if (big == null) small.toString() else big.toString()

    companion object {
        fun of(value: Long) = JsonNumber(value, null)
        fun of(value: BigDecimal) = JsonNumber(0, value)
    }
}

/** Limits that keep a hostile text from costing more than a bounded amount of time and memory. */
data class JsonLimits(
    /** Characters of input, in all. */
    val maxChars: Long,
    /** Objects and arrays inside one another. */
    val nestedAtMost: Int,
    /** Characters in one number. */
    val maxNumberChars: Int = 64,
) {
    companion object {
        /** A frame from the server: at most 4 MiB (PROTOCOL.md §1.7), so at most that many characters. */
        val ServerFrame = JsonLimits(maxChars = 4L * 1024 * 1024, nestedAtMost = 96)
        /** Small HTTP bodies (hello, pairing, certificate, upload, refusal). */
        val HttpBody = JsonLimits(maxChars = 256L * 1024, nestedAtMost = 32)
    }
}

/** Why a text isn't JSON the parser will take. */
class JsonSyntaxError(val kind: Kind, val offset: Long, message: String) : Exception(message, null, false, false) {
    enum class Kind { NotJson, TooLarge, TooDeep, NumberTooLong, DuplicateKey, Unreadable }
}

object Json {
    fun parse(text: String, limits: JsonLimits = JsonLimits.ServerFrame): JsonValue = Parser(text, null, limits).parseDocument()
    fun parse(reader: Reader, limits: JsonLimits = JsonLimits.ServerFrame): JsonValue = Parser(null, reader, limits).parseDocument()

    fun write(value: JsonValue): String = StringBuilder().also { writeTo(it, value) }.toString()

    fun writeTo(out: StringBuilder, value: JsonValue) {
        when (value) {
            is JsonObject -> {
                out.append('{')
                var first = true
                for ((k, v) in value.members) {
                    if (!first) out.append(',')
                    first = false
                    quote(out, k)
                    out.append(':')
                    writeTo(out, v)
                }
                out.append('}')
            }
            is JsonArray -> {
                out.append('[')
                for (i in value.items.indices) {
                    if (i > 0) out.append(',')
                    writeTo(out, value.items[i])
                }
                out.append(']')
            }
            is JsonString -> quote(out, value.value)
            is JsonNumber -> out.append(value.toString())
            is JsonBool -> out.append(if (value.value) "true" else "false")
            JsonNull -> out.append("null")
        }
    }

    /** Writes [s] as a JSON string. Control characters and unpaired surrogates are escaped, so nothing is lost on the way out. */
    fun quote(out: StringBuilder, s: CharSequence) {
        out.append('"')
        var i = 0
        val n = s.length
        while (i < n) {
            val c = s[i]
            when {
                c == '"' -> out.append("\\\"")
                c == '\\' -> out.append("\\\\")
                c == '\n' -> out.append("\\n")
                c == '\r' -> out.append("\\r")
                c == '\t' -> out.append("\\t")
                c == '\b' -> out.append("\\b")
                c == '\u000C' -> out.append("\\f")
                c < ' ' || c == '\u2028' || c == '\u2029' -> hex(out, c)
                Character.isHighSurrogate(c) -> {
                    if (i + 1 < n && Character.isLowSurrogate(s[i + 1])) { out.append(c).append(s[i + 1]); i++ } else hex(out, c)
                }
                Character.isLowSurrogate(c) -> hex(out, c)
                else -> out.append(c)
            }
            i++
        }
        out.append('"')
    }

    /** Writes a CharArray as a JSON string without first making a String of it (used for keys and codes). */
    fun quote(out: StringBuilder, chars: CharArray) = quote(out, java.nio.CharBuffer.wrap(chars))

    private fun hex(out: StringBuilder, c: Char) {
        out.append("\\u")
        val h = c.code.toString(16)
        for (k in h.length until 4) out.append('0')
        out.append(h)
    }
}

/**
 * The parser. Iterative descent with an explicit depth count (bounded recursion: depth ≤ [JsonLimits.nestedAtMost]), over a
 * small buffer refilled from the source, so neither a deep nor a long text can exhaust the stack or copy the input.
 */
private class Parser(private val text: String?, private val reader: Reader?, private val limits: JsonLimits) {
    private val buf = CharArray(8192)
    private var pos = 0
    private var lim = 0
    private var consumed = 0L // characters before buf[0]
    private var textPos = 0
    private var eof = false
    private val sb = StringBuilder()

    private fun offset() = consumed + pos

    private fun fail(kind: JsonSyntaxError.Kind, msg: String): Nothing = throw JsonSyntaxError(kind, offset(), msg)

    private fun refill(): Boolean {
        if (eof) return false
        consumed += lim
        pos = 0
        lim = 0
        if (text != null) {
            val n = minOf(buf.size, text.length - textPos)
            if (n <= 0) { eof = true; return false }
            text.toCharArray(buf, 0, textPos, textPos + n)
            textPos += n
            lim = n
        } else {
            val n = try { reader!!.read(buf, 0, buf.size) } catch (e: java.io.IOException) { fail(JsonSyntaxError.Kind.Unreadable, "the text couldn't be read") }
            if (n <= 0) { eof = true; return false }
            lim = n
        }
        if (consumed + lim > limits.maxChars) fail(JsonSyntaxError.Kind.TooLarge, "longer than ${limits.maxChars} characters")
        return true
    }

    /** The next character without taking it, or -1 at the end. */
    private fun peek(): Int {
        if (pos >= lim && !refill()) return -1
        return buf[pos].code
    }

    private fun take(): Int {
        if (pos >= lim && !refill()) return -1
        return buf[pos++].code
    }

    private fun skipSpace(): Int {
        while (true) {
            if (pos >= lim && !refill()) return -1
            val c = buf[pos]
            if (c == ' ' || c == '\n' || c == '\r' || c == '\t') pos++ else return c.code
        }
    }

    private fun expectWord(word: String) {
        for (ch in word) if (take() != ch.code) fail(JsonSyntaxError.Kind.NotJson, "not JSON")
    }

    fun parseDocument(): JsonValue {
        if (text != null && text.length > limits.maxChars) fail(JsonSyntaxError.Kind.TooLarge, "longer than ${limits.maxChars} characters")
        if (skipSpace() == -1) fail(JsonSyntaxError.Kind.NotJson, "empty")
        val v = parseValue(0)
        if (skipSpace() != -1) fail(JsonSyntaxError.Kind.NotJson, "text after the value")
        return v
    }

    private fun parseValue(depth: Int): JsonValue {
        return when (val c = skipSpace()) {
            '{'.code -> parseObject(depth + 1)
            '['.code -> parseArray(depth + 1)
            '"'.code -> { pos++; JsonString(parseString()) }
            't'.code -> { expectWord("true"); JsonBool.True }
            'f'.code -> { expectWord("false"); JsonBool.False }
            'n'.code -> { expectWord("null"); JsonNull }
            -1 -> fail(JsonSyntaxError.Kind.NotJson, "the text ends too soon")
            else -> if (c == '-'.code || c in '0'.code..'9'.code) parseNumber() else fail(JsonSyntaxError.Kind.NotJson, "not JSON")
        }
    }

    private fun parseObject(depth: Int): JsonValue {
        if (depth > limits.nestedAtMost) fail(JsonSyntaxError.Kind.TooDeep, "nested deeper than ${limits.nestedAtMost}")
        pos++ // '{'
        val members = LinkedHashMap<String, JsonValue>()
        if (skipSpace() == '}'.code) { pos++; return JsonObject(members) }
        while (true) {
            if (skipSpace() != '"'.code) fail(JsonSyntaxError.Kind.NotJson, "expected a name")
            pos++
            val key = parseString()
            if (skipSpace() != ':'.code) fail(JsonSyntaxError.Kind.NotJson, "expected ':'")
            pos++
            val v = parseValue(depth)
            if (members.put(key, v) != null) fail(JsonSyntaxError.Kind.DuplicateKey, "a name appears twice")
            when (skipSpace()) {
                ','.code -> pos++
                '}'.code -> { pos++; return JsonObject(members) }
                else -> fail(JsonSyntaxError.Kind.NotJson, "expected ',' or '}'")
            }
        }
    }

    private fun parseArray(depth: Int): JsonValue {
        if (depth > limits.nestedAtMost) fail(JsonSyntaxError.Kind.TooDeep, "nested deeper than ${limits.nestedAtMost}")
        pos++ // '['
        val items = ArrayList<JsonValue>()
        if (skipSpace() == ']'.code) { pos++; return JsonArray(items) }
        while (true) {
            items.add(parseValue(depth))
            when (skipSpace()) {
                ','.code -> pos++
                ']'.code -> { pos++; return JsonArray(items) }
                else -> fail(JsonSyntaxError.Kind.NotJson, "expected ',' or ']'")
            }
        }
    }

    /** After the opening quote. A string without escapes that lies in one buffer is made in one step. */
    private fun parseString(): String {
        if (pos >= lim && !refill()) fail(JsonSyntaxError.Kind.NotJson, "the text ends inside a string")
        val start = pos
        while (pos < lim) {
            val c = buf[pos]
            if (c == '"') { val s = String(buf, start, pos - start); pos++; return s }
            if (c == '\\' || c < ' ') break
            pos++
        }
        sb.setLength(0)
        sb.appendRange(buf, start, pos)
        while (true) {
            val c = take()
            when {
                c == -1 -> fail(JsonSyntaxError.Kind.NotJson, "the text ends inside a string")
                c == '"'.code -> return sb.toString()
                c == '\\'.code -> when (take()) {
                    '"'.code -> sb.append('"')
                    '\\'.code -> sb.append('\\')
                    '/'.code -> sb.append('/')
                    'b'.code -> sb.append('\b')
                    'f'.code -> sb.append('\u000C')
                    'n'.code -> sb.append('\n')
                    'r'.code -> sb.append('\r')
                    't'.code -> sb.append('\t')
                    'u'.code -> {
                        var v = 0
                        repeat(4) {
                            val h = take()
                            val d = when (h) {
                                in '0'.code..'9'.code -> h - '0'.code
                                in 'a'.code..'f'.code -> h - 'a'.code + 10
                                in 'A'.code..'F'.code -> h - 'A'.code + 10
                                else -> fail(JsonSyntaxError.Kind.NotJson, "bad \\u escape")
                            }
                            v = v * 16 + d
                        }
                        sb.append(v.toChar())
                    }
                    else -> fail(JsonSyntaxError.Kind.NotJson, "bad escape")
                }
                c < 0x20 -> fail(JsonSyntaxError.Kind.NotJson, "a control character inside a string")
                else -> sb.append(c.toChar())
            }
        }
    }

    private fun parseNumber(): JsonValue {
        sb.setLength(0)
        var c = peek()
        fun takeDigit(): Boolean {
            if (c in '0'.code..'9'.code) {
                sb.append(c.toChar()); pos++
                if (sb.length > limits.maxNumberChars) fail(JsonSyntaxError.Kind.NumberTooLong, "a number longer than ${limits.maxNumberChars} characters")
                c = peek(); return true
            }
            return false
        }
        var plain = true
        if (c == '-'.code) { sb.append('-'); pos++; c = peek() }
        if (c == '0'.code) { sb.append('0'); pos++; c = peek() }
        else if (!takeDigit()) fail(JsonSyntaxError.Kind.NotJson, "bad number") else while (takeDigit()) {}
        if (c == '.'.code) {
            plain = false
            sb.append('.'); pos++; c = peek()
            if (!takeDigit()) fail(JsonSyntaxError.Kind.NotJson, "bad number")
            while (takeDigit()) {}
        }
        if (c == 'e'.code || c == 'E'.code) {
            plain = false
            sb.append('e'); pos++; c = peek()
            if (c == '+'.code || c == '-'.code) { sb.append(c.toChar()); pos++; c = peek() }
            if (!takeDigit()) fail(JsonSyntaxError.Kind.NotJson, "bad number")
            while (takeDigit()) {}
        }
        val digits = sb.length - (if (sb.startsWith("-")) 1 else 0)
        if (plain && digits <= 18) return JsonNumber.of(sb.toString().toLong())
        return try { JsonNumber.of(BigDecimal(sb.toString())) } catch (_: NumberFormatException) {
            fail(JsonSyntaxError.Kind.NumberTooLong, "a number out of any range")
        } catch (_: ArithmeticException) {
            fail(JsonSyntaxError.Kind.NumberTooLong, "a number out of any range")
        }
    }
}
