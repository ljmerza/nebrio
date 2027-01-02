package nebrio.diagram

/**
 * Reads the source of a diagram as Mermaid writes them (DESIGN §10.28). The app reads and draws them by itself:
 * a source is only ever compared with the words each kind has, so there is nothing in here that could run, load or open
 * anything (TS-125). A line nobody here understands makes the whole diagram text again, since a drawing without that line would say
 * something else than the source. Passed over on purpose is what changes only looks or does something at a press: `style`,
 * `classDef`, `linkLooks`, `click`, `%%{init}%%`.
 */
object Diagrams {
    /** Null: this isn't a diagram the app can draw, and it is shown as its text. */
    fun read(source: String, watch: Watch): Diagram? {
        if (source.length > DiagramBounds.CHARACTERS) return null
        return try {
            val s = Source.of(source, watch) ?: return null
            val book = Book(watch)
            kinds[s.kind]?.invoke(s, book)
        } catch (_: NotUnderstood) { null } catch (_: NotDrawn) { null }
    }

    private val kinds: Map<String, (Source, Book) -> Diagram> = mapOf(
        "graph" to Flow::read, "flowchart" to Flow::read, "flowchart-elk" to Flow::read,
        "sequencediagram" to Sequence::read,
        "classdiagram" to Classes::read, "classdiagram-v2" to Classes::read,
        "statediagram" to States::read, "statediagram-v2" to States::read,
        "erdiagram" to Entities::read,
        "gantt" to Gantt::read,
        "pie" to Shares::read,
        "quadrantchart" to Quadrants::read,
        "xychart-beta" to Columns::read, "xychart" to Columns::read,
        "mindmap" to MindMap::read,
        "timeline" to Times::read,
        "journey" to Journey::read,
        "gitgraph" to Commits::read,
    )

    internal val kindWords: Set<String> get() = kinds.keys

    /** A graph's drawing, with its title above it. */
    internal fun ofGraph(kind: String, s: Source, g: Graph, book: Book, lines: List<String>): Diagram {
        if (g.boxes.isEmpty() && g.groups.isEmpty()) throw NotUnderstood()
        val title = s.title?.let { book.strong(it, TITLE) }
        return Diagram(WordsDiagram.spoken(kind, s.heard, lines), book.all) { pen -> Layers(g, pen).draw(); pen.title(title) }
    }

    /** How wide a title gets before it is broken: twice a label. */
    const val TITLE = 2 * Book.WIDE
}

/** Puts [title] over the middle of what is drawn. */
internal fun Pen.title(title: DiagramWords?) { if (title == null) return; val b = bounds(); val s = size(title); write(title, (b[0] + b[2] - s.width) / 2, b[1] - s.height - 12) }

/** A source without what isn't part of the drawing: remarks, settings, the block before it. */
internal class Source(val kind: String, /** What stands behind the kind in its line. */ val first: String, val lines: List<String>, var title: String?, private val said: String?, val watch: Watch) {
    /** The title or description its writer meant to be heard. */
    val heard: String? get() = said ?: title
    /** All that comes after the first line. */
    val body: String get() = lines.joinToString("\n")

    companion object {
        private val word = Regex("""^([A-Za-z][\w-]*)\s*:?\s*(.*)$""")
        private val setting = Regex("""%%\{[^%]*(?:%(?!%)[^%]*)*\}%%""")

        fun of(text: String, watch: Watch): Source? {
            var lines = setting.replace(text.replace("\r\n", "\n").replace('\r', '\n').replace('\t', ' '), "").split('\n')
            var title: String? = null
            // A block between two `---` before it holds settings; of these only the title is said.
            val at = lines.indexOfFirst { it.isNotBlank() }
            if (at < 0) return null
            if (lines[at].trim() == "---") {
                val end = (at + 1 until lines.size).firstOrNull { lines[it].trim() == "---" } ?: return null
                title = lines.subList(at + 1, end).firstOrNull { it.startsWith("title:") }?.let { Labels.line(it.substringAfter(':').trim().removeSurrounding("'")) }
                lines = lines.subList(end + 1, lines.size)
            }
            lines = lines.filter { watch.step(); !it.trimStart().startsWith("%%") }
            val head = lines.indexOfFirst { it.isNotBlank() }
            if (head < 0) return null
            val m = word.matchEntire(lines[head].trim().removeSuffix(";").trim()) ?: return null
            val rest = ArrayList<String>()
            var heard: String? = null; var told: String? = null
            var i = head + 1
            while (i < lines.size) { watch.step()
                val l = lines[i].trim()
                when {
                    l.startsWith("accTitle") && l.removePrefix("accTitle").trimStart().startsWith(":") -> heard = Labels.line(l.substringAfter(':'))
                    l.startsWith("accDescr") && l.removePrefix("accDescr").trimStart().startsWith(":") -> told = Labels.line(l.substringAfter(':'))
                    l.startsWith("accDescr") && l.removePrefix("accDescr").trimStart().startsWith("{") -> {
                        val b = StringBuilder(l.substringAfter('{')); while ('}' !in b) { i++; if (i >= lines.size) return null; b.append(' ').append(lines[i].trim()) }
                        told = Labels.line(b.substring(0, b.indexOf("}"))) }
                    else -> rest += lines[i].trimEnd()
                }
                i++
            }
            return Source(m.groupValues[1].lowercase(), m.groupValues[2].trim(), rest, title?.ifEmpty { null }, listOfNotNull(heard, told).joinToString(". ").ifEmpty { null }, watch)
        }
    }

    /** The lines that say something, each without the blanks round it; `title` among them is taken out. */
    fun said(): List<String> = lines.mapNotNull { l -> watch.step(); val t = l.trim().trimEnd(';').trimEnd(); if (t.isEmpty()) null else if (title(t)) null else t }

    /** Whether [line] names the title. */
    fun title(line: String): Boolean { if (!line.startsWith("title ") && !line.startsWith("title:")) return false; title = Labels.line(line.substring(6)); return true }
}

private val looks = setOf("style", "linkstyle", "classdef", "class", "cssclass", "click", "link", "links", "callback")

/** A line that changes only looks, or would do something at a press: neither is anything here. */
internal fun onlyLooks(line: String): Boolean = line.substringBefore(' ').lowercase() in looks && ' ' in line
