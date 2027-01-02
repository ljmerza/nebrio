package nebrio.diagram

import nebrio.talk.Visible

/** The words of a source as a person is meant to read them: its few signs turned into what they stand for, nothing in it obeyed. */
internal object Labels {
    /** Marks that only say how words look. Any other mark isn't one here: it is shown with its brackets, as the letters it is. */
    private val look = Regex("""</?(?:b|i|u|s|em|strong|small|big|sub|sup|code|span|p|div|center|font|a)(?:\s[^<>]*)?/?>""", RegexOption.IGNORE_CASE)
    private val newLine = Regex("""<br\s*/?>|\\n""", RegexOption.IGNORE_CASE)
    private val icon = Regex("""\bfa[bklrs]?:fa-[\w-]+\s*""")
    private val sign = Regex("""[#&](\d{1,7}|x[0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});""")
    /** HTML's names for the signs a source can't hold as they are, since they would end a label or a line, and for a few people like to write. */
    private val named = mapOf("quot" to "\"", "amp" to "&", "lt" to "<", "gt" to ">", "apos" to "'", "nbsp" to " ", "semi" to ";", "colon" to ":", "num" to "#",
        "comma" to ",", "period" to ".", "lpar" to "(", "rpar" to ")", "lsqb" to "[", "rsqb" to "]", "lbrace" to "{", "rbrace" to "}", "equals" to "=", "infin" to "∞", "hearts" to "♥",
        "rarr" to "→", "larr" to "←", "uarr" to "↑", "darr" to "↓", "hellip" to "…", "mdash" to "—", "ndash" to "–", "copy" to "©", "euro" to "€", "times" to "×", "deg" to "°", "check" to "✓")

    fun clean(raw: String): String {
        var s = raw.trim()
        if (s.length >= 2 && s.first() == '"' && s.last() == '"') s = s.substring(1, s.length - 1).trim()
        // Words in backquotes are written as Markdown: only strong and emphasis there have signs to take off.
        if (s.length >= 2 && s.first() == '`' && s.last() == '`') s = s.substring(1, s.length - 1).replace("**", "").replace("__", "").let(::noStars)
        s = s.replace(newLine, "\n").replace(look, "")
        val bare = s.replace(icon, "").trim()
        if (bare.isNotEmpty()) s = bare
        s = signs(s)
        return s.lines().joinToString("\n") { it.trim() }.trim()
    }

    /** One line, for a name. */
    fun line(raw: String): String = clean(raw).replace('\n', ' ')

    private val star = Regex("""(?<![\w*])\*([^*\n]+)\*(?![\w*])""")
    private fun noStars(s: String) = s.replace(star, "$1")

    /** `#35;` and `&lt;` as the letters they stand for. One that is hidden or turns the line round is shown by its number, as everywhere (VS-2). */
    private fun signs(s: String): String = sign.replace(s) { m ->
        val it = m.groupValues[1]
        val code = when {
            it[0].isDigit() -> it.toIntOrNull()
            it[0] == 'x' -> it.drop(1).toIntOrNull(16)
            else -> null
        }
        when {
            code != null && code in 1..0x10FFFF && code !in 0xD800..0xDFFF -> if (code == 10) " " else Visible.reveal(String(Character.toChars(code))).text
            else -> named[it] ?: m.value
        }
    }
}

/** Reads a source letter by letter, for the kinds whose lines can't be told apart without their brackets. */
internal class Cursor(val text: String, private val watch: Watch) {
    var at = 0
    val done: Boolean get() = at >= text.length
    fun peek(by: Int = 0): Char = if (at + by < text.length) text[at + by] else '\u0000'
    fun sees(s: String) = text.startsWith(s, at)
    fun take(s: String): Boolean = sees(s).also { if (it) at += s.length }
    fun next(): Char { watch.step(); return if (done) throw NotUnderstood() else text[at++] }
    fun blanks() { while (!done && (peek() == ' ' || peek() == '\t')) next() }
    /** Past blanks, line ends and `;`. */
    fun gap() { while (!done && (peek().isWhitespace() || peek() == ';')) next() }
    val atEnd: Boolean get() = done || peek() == '\n' || peek() == ';'
    /** All that is left of the line. */
    fun rest(): String { val end = text.indexOf('\n', at).let { if (it < 0) text.length else it }; return text.substring(at, end).also { at = end; watch.step() } }
    fun until(end: String): String { val i = text.indexOf(end, at); if (i < 0) throw NotUnderstood(); watch.step(); return text.substring(at, i).also { at = i + end.length } }
    /** Words up to [close], which may stand in quotes and then hold it; the same brackets inside them come in pairs. */
    fun label(close: String, open: Char? = null): String {
        blanks()
        if (peek() == '"') { val from = at; next(); until("\""); val s = text.substring(from, at); while (!done && peek().isWhitespace()) next(); if (take(close)) return s; at = from }
        val from = at; var deep = 0
        while (true) {
            if (deep == 0 && sees(close)) return text.substring(from, at).also { at += close.length }
            val c = next()
            if (open != null) { if (c == open) deep++ else if (deep > 0 && c == close[0]) deep-- }
        }
    }
    /** A name: letters, figures, `_`, and `-` or `.` between two of them. */
    fun name(): String? {
        val from = at
        while (!done) {
            val c = peek()
            if (c.isLetterOrDigit() || c == '_' || c.isSurrogate() || ((c == '-' || c == '.') && at > from && (peek(1).isLetterOrDigit() || peek(1) == '_') && !sees("-.")) ) next() else break
        }
        return if (at == from) null else text.substring(from, at)
    }
}
