package nebrio.talk

/**
 * Words of a message brought into what the person is writing, where their cursor stands. A few words on one line go into the
 * sentence, in quotation marks; more than that stands by itself, each line marked as somebody else's, with the person's own words
 * going on below. Nothing already written is lost or moved apart from that.
 */
object Quoting {
    /** What is written now, and where the cursor belongs: behind the quoted words. */
    data class Joined(val text: String, val cursor: Int)

    /** Up to so many characters are read as part of a sentence. */
    private const val IN_LINE = 80

    /** [cursor] null: at the end. */
    fun into(written: String, cursor: Int?, words: String): Joined {
        val said = words.trim('\n', ' ')
        val at = (cursor ?: written.length).coerceIn(0, written.length)
        if (said.isEmpty()) return Joined(written, at)
        val before = written.substring(0, at); val after = written.substring(at)
        if ('\n' !in said && said.length <= IN_LINE) {
            val put = (if (before.isEmpty() || before.last().isWhitespace()) "" else " ") + "“$said”" + (if (after.firstOrNull()?.isLetterOrDigit() == false) "" else " ")
            return Joined(before + put + after, at + put.length)
        }
        val head = before.trimEnd(' ').let { if (it.isEmpty() || it.endsWith("\n")) it else it + "\n" }
        val block = said.lines().joinToString("\n", postfix = "\n") { if (it.isBlank()) ">" else "> $it" }
        return Joined(head + block + after.trimStart(' ', '\n'), head.length + block.length)
    }

    /** What of a message can be taken by itself: its paragraphs, each whole; code and lists stay together. */
    fun parts(text: String): List<String> {
        val out = mutableListOf<String>(); val now = mutableListOf<String>(); var code = false
        for (l in text.lines()) {
            if (l.trimStart().startsWith("```")) code = !code
            if (l.isBlank() && !code) { if (now.isNotEmpty()) out += now.joinToString("\n"); now.clear() } else now += l
        }
        if (now.isNotEmpty()) out += now.joinToString("\n")
        return out
    }
}
