package nebrio.diagram

/** `erDiagram`: tables with their columns, and how many of one belong to how many of another. */
internal object Entities {
    private const val NAME = """(?:"[^"]+"|[\w\p{L}*.-]*[\w\p{L}*])"""
    private const val COUNT_LEFT = """\|o|\|\||}o|}\|"""
    private const val COUNT_RIGHT = """o\||\|\||o\{|\|\{"""
    private const val COUNT_WORDS = """zero or one|one or zero|one or more|one or many|many\(1\)|1\+|zero or more|zero or many|many\(0\)|0\+|only one|one|many|1"""
    private val signs = Regex("""^($NAME)(?::::[\w-]+)?\s*($COUNT_LEFT)(--|\.\.|\.-|-\.)($COUNT_RIGHT)\s*($NAME)(?::::[\w-]+)?\s*(?::\s*(.*))?$""")
    private val words = Regex("""^($NAME)\s+($COUNT_WORDS)\s+(to|optionally to)\s+($COUNT_WORDS)\s+($NAME)\s*(?::\s*(.*))?$""")
    private val table = Regex("""^($NAME)\s*(?:\[\s*([^\]]+?)\s*])?(?::::[\w-]+)?\s*(\{)?\s*(})?$""")
    private val column = Regex("""^([\w\p{L}\[\]().,*~-]+)\s+([\w\p{L}\[\]().*-]+)\s*((?:PK|FK|UK)(?:\s*,\s*(?:PK|FK|UK))*)?\s*(?:"([^"]*)")?$""")

    fun read(s: Source, book: Book): Diagram {
        val g = Graph(s.watch)
        val names = HashMap<String, String>(); val columns = HashMap<String, ArrayList<List<String>>>()
        var inside: String? = null
        fun box(raw: String): String { val id = raw.removeSurrounding("\""); val b = g.box(id); b.form = Form.Parts; if (id !in names) names[id] = Labels.line(id); return id }
        fun tie(a: String, left: Tip, solid: Boolean, right: Tip, b: String, label: String) {
            val t = g.tie(box(a), box(b)); t.start = left; t.end = right; if (!solid) t.stroke = Stroke.Dashed
            val w = Labels.clean(label); if (w.isNotEmpty()) t.label = book.plain(w)
        }
        for (l in s.said()) {
            s.watch.step()
            val at = inside
            if (at != null) {
                if (l == "}") { inside = null; continue }
                val c = column.matchEntire(l) ?: throw NotUnderstood(); s.watch.thing()
                columns.getOrPut(at) { ArrayList() } += listOf(c.groupValues[1], c.groupValues[2], c.groupValues[3].replace(" ", ""), Labels.line(c.groupValues[4])); continue
            }
            if (l.startsWith("direction ")) { g.way = wayOf(l.substringAfter(' ').trim()) ?: throw NotUnderstood(); continue }
            if (onlyLooks(l)) continue
            val r = signs.matchEntire(l)
            if (r != null) { val v = r.groupValues; tie(v[1], count(v[2]), v[3] == "--", count(v[4].reversed().replace('{', '}')), v[5], v[6]); continue }
            val w = words.matchEntire(l)
            if (w != null) { val v = w.groupValues; tie(v[1], told(v[2]), v[3] == "to", told(v[4]), v[5], v[6]); continue }
            val t = table.matchEntire(l) ?: throw NotUnderstood()
            val id = box(t.groupValues[1]); if (t.groupValues[2].isNotEmpty()) names[id] = Labels.line(t.groupValues[2])
            if (t.groupValues[3].isNotEmpty() && t.groupValues[4].isEmpty()) inside = id
        }
        if (inside != null) throw NotUnderstood()
        for (b in g.boxes.values) { b.label = book.strong(names.getValue(b.id))
            val all = columns[b.id] ?: continue
            b.parts = listOf(all.map { c -> val last = c.indexOfLast { it.isNotEmpty() }; c.take(last + 1).mapIndexed { i, it -> if (i < 3) book.code(it) else book.plain(it, middle = false) } }) }
        fun name(id: String) = names.getValue(id)
        val spoken = ArrayList<String>()
        for (b in g.boxes.values) spoken += (listOf(name(b.id)) + columns[b.id].orEmpty().map { c -> c.filter { it.isNotEmpty() }.joinToString(" ") }).joinToString(", ")
        for (t in g.ties) spoken += WordsDiagram.belongs(many(t.start), name(t.from), t.label?.text, many(t.end), name(t.to))
        return Diagrams.ofGraph(WordsDiagram.entities, s, g, book, spoken)
    }

    /** The left end's sign; the right end's is the same, read from the other side. */
    private fun count(sign: String): Tip = when (sign) { "|o" -> Tip.NoneOrOne; "||" -> Tip.OneOnly; "}o" -> Tip.NoneOrMore; else -> Tip.OneOrMore }
    private fun told(words: String): Tip = when (words) { "zero or one", "one or zero" -> Tip.NoneOrOne; "only one", "one", "1" -> Tip.OneOnly; "zero or more", "zero or many", "many(0)", "0+", "many" -> Tip.NoneOrMore; else -> Tip.OneOrMore }
    private fun many(t: Tip): String = when (t) { Tip.NoneOrOne -> WordsDiagram.noneOrOne; Tip.OneOnly -> WordsDiagram.oneOnly; Tip.NoneOrMore -> WordsDiagram.anyNumber; else -> WordsDiagram.oneOrMore }
}
