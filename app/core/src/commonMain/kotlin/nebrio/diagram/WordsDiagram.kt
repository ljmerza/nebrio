package nebrio.diagram

import nebrio.model.asks.Ask
import nebrio.model.common.ShortText

/** The words round a diagram; those in it are the source's own. */
object WordsDiagram {
    const val diagram = "Diagram"
    const val asText = "Show source"
    const val asDiagram = "Show diagram"
    const val large = "Enlarge"
    const val copy = "Copy source"
    const val shownAsText = "This is its source"
    const val nearer = "Larger"
    const val whole = "The whole diagram"
    /** In place of a diagram's source where there is room for a few words only (DESIGN §10.28). */
    const val aDiagram = "a diagram"

    internal const val flow = "flow chart"
    internal const val sequence = "sequence"
    internal const val classes = "classes"
    internal const val states = "states"
    internal const val entities = "tables and how they belong together"
    internal const val plan = "plan over time"
    internal const val shares = "shares of a whole"
    internal const val quadrants = "four fields"
    internal const val chart = "chart"
    internal const val bars = "Bars"
    internal const val line = "Line"
    internal const val mind = "mind map"
    internal const val times = "timeline"
    internal const val journey = "journey"
    internal const val commits = "commits"

    /** What a diagram is and says, heard in place of the picture. */
    internal fun spoken(kind: String, title: String?, lines: List<String>): String =
        (listOf("$diagram, $kind" + (title?.let { ": $it" } ?: "")) + lines).filter { it.isNotBlank() }.joinToString(". ") { it.trim().removeSuffix(".") } + "."

    internal const val start = "Start"
    internal const val end = "End"
    internal fun leads(from: String, to: String, words: String?, back: Boolean, arrow: Boolean): String {
        val said = words?.takeIf { it.isNotBlank() }?.let { ": $it" } ?: ""
        return if (!arrow) "$from is joined to $to$said" else if (back) "$to leads to $from$said" else "$from leads to $to$said"
    }
    internal fun sortOf(a: String, b: String) = "$a is a kind of $b"
    internal fun partOf(a: String, b: String) = "$a is part of $b"
    internal const val noneOrOne = "none or one"
    internal const val oneOnly = "one"
    internal const val anyNumber = "any number"
    internal const val oneOrMore = "one or more"
    internal fun belongs(few: String, from: String, words: String?, many: String, to: String) = "$from ($few), ${words?.let { "$it, " } ?: ""}$to ($many)"
    internal fun tells(from: String, to: String, words: String) = if (words.isEmpty()) "$from to $to" else "$from to $to: $words"
    internal fun note(words: String) = "Note: $words"
    internal fun begins(kind: String, words: String) = if (words.isEmpty()) "$kind begins" else "$kind begins: $words"
    internal fun ends(kind: String) = "$kind ends"
    internal fun lasts(task: String, from: String, to: String) = if (from == to) "$task: $from" else "$task: $from to $to"
    internal fun share(name: String, percent: String) = "$name: $percent"
    internal fun percent(tenths: Long) = if (tenths % 10 == 0L) "${tenths / 10}%" else "${tenths / 10}.${tenths % 10}%"
    internal fun score(task: String, points: Int, who: List<String>) = "$task: $points of ${Journey.MOST}" + if (who.isEmpty()) "" else ", ${who.joinToString(", ")}"
    internal fun under(name: String, parent: String?) = if (parent == null) name else "$name, under $parent"
    internal fun commit(name: String, branch: String) = "$name on $branch"
    internal fun merged(from: String, to: String) = "$from merged into $to"
    internal fun picked(name: String, to: String) = "$name picked into $to"
    internal val months = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

    private val fence = Regex("""(?:```+|~~~+)[ \t]*mermaid\b.*?(?:```+|~~~+|$)""", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

    /** [text] for a card or a notification: a diagram in it, whole or cut off, is named and not spelled out. */
    fun named(text: String): String = if ("mermaid" !in text.lowercase()) text else fence.replace(text, aDiagram).trim()
    /** What an ask is about, in a few words. Only a plan's are a reply's: a command that names a diagram is shown as it is run. */
    fun short(ask: Ask): ShortText = if (ask is Ask.Plan) named(ask.short) else ask.short
    fun named(text: ShortText): ShortText { val s = named(text.text); return if (s == text.text) text else text.copy(text = s.ifEmpty { aDiagram }) }
}
