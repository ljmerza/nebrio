package atlas

/**
 * What one line says, the next doesn't say again, whichever two lines they are: a card's line under its
 * name, a row's words under its title, a note's body under its heading. A later line is left out when the lines before
 * it already say all of it; a line made of parts joined by " · " loses only the parts said before. Case, the ends of
 * sentences and "…" don't count.
 */
fun saidOnce(lines: List<String?>): List<String?> {
    val said = mutableListOf<String>()
    return lines.map { line ->
        if (line.isNullOrBlank()) return@map line
        val parts = line.split(Joiner)
        // Whole words only: "run" isn't said by "running".
        val kept = parts.filter { part -> val p = plain(part); p.isEmpty() || said.none { " $it ".contains(" $p ") } }
        said += plain(line)
        when {
            kept.size == parts.size -> line
            kept.isEmpty() || kept.all { plain(it).isEmpty() } -> null
            else -> kept.joinToString(Joiner)
        }
    }
}

/** Whether [line] says nothing that [before] hasn't said already. */
fun saysAgain(line: String?, vararg before: String?): Boolean =
    line != null && saidOnce(before.toList() + line).last() == null

/** [line], or null where [before] has said it all. */
fun notAgain(line: String?, vararg before: String?): String? = saidOnce(before.toList() + line).last()

private const val Joiner = " · "

/** Lower case, without the marks that end a sentence or a cut, spaces made one. */
private fun plain(s: String): String =
    s.lowercase().replace(Regex("[.,;:!?…\"“”‘’()]"), " ").split(' ', '\t', '\n').filter { it.isNotEmpty() }.joinToString(" ")
