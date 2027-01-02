package nebrio.testing

/**
 * The strings of a Kotlin source that a person may come to read: each literal's own text, a blank where a part is filled in at
 * run time. Comments, the keys of a `when` and what something is compared with are left out: those are never shown.
 */
fun sentences(source: String): List<String> = Literals(source).shown()

private class Literals(private val src: String) {
    private var at = 0
    private val key = Regex("""\s*(,\s*"[^"\n]*"\s*)*->""")

    fun shown(): List<String> {
        val out = ArrayList<String>()
        while (at < src.length) when {
            src.startsWith("//", at) -> past("\n")
            src.startsWith("/*", at) -> past("*/")
            src[at] == '\'' -> { at += if (src.startsWith("\\", at + 1)) 3 else 2; past("'") }
            src[at] == '"' -> {
                val compared = src.substring(0, at).trimEnd().let { it.endsWith("==") || it.endsWith("!=") }
                val text = literal()
                if (!compared && !key.matchesAt(src, at) && text.isNotBlank() && !text.startsWith("https://")) out += text
            }
            else -> at++
        }
        return out
    }

    private fun past(end: String) { at = src.indexOf(end, at).let { if (it < 0) src.length else it + end.length } }

    /** From an opening quote to just behind the closing one. */
    private fun literal(): String {
        val quote = if (src.startsWith("\"\"\"", at)) "\"\"\"" else "\""
        val text = StringBuilder(); at += quote.length
        while (at < src.length && !src.startsWith(quote, at)) when {
            src[at] == '\\' && quote.length == 1 -> { text.append(src.getOrElse(at + 1) { ' ' }); at += 2 }
            src.startsWith("\${", at) -> { text.append(' '); at += 2; filledIn() }
            src[at] == '$' && src.getOrNull(at + 1)?.isLetter() == true -> { text.append(' '); at++; while (at < src.length && src[at].isLetterOrDigit()) at++ }
            else -> text.append(src[at++])
        }
        at += quote.length
        return text.toString()
    }

    /** Over what stands between the braces of a part filled in, with the literals in it. */
    private fun filledIn() {
        var open = 1
        while (at < src.length && open > 0) when (src[at]) {
            '"' -> literal()
            '{' -> { open++; at++ }
            '}' -> { open--; at++ }
            else -> at++
        }
    }
}
