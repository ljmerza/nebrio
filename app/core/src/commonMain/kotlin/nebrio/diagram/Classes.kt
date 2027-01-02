package nebrio.diagram

/** `classDiagram`: classes with what they hold and do, and how they belong together. */
internal object Classes {
    private const val NAME = """(?:`[^`]+`|[\w.\p{L}-]*[\w\p{L}](?:~[^~\s]+~|~[^\s]+~)?)"""
    private val declared = Regex("""^class\s+($NAME)\s*(?:\["([^"]*)"])?\s*(?::::[\w-]+)?\s*(?:<<([^>]+)>>)?\s*(\{)?\s*(})?$""")
    private val kind = Regex("""^<<([^>]+)>>\s*($NAME)?$""")
    private val held = Regex("""^($NAME)\s*:\s*(.+)$""")
    private val tied = Regex("""^($NAME)(?::::[\w-]+)?\s*(?:"([^"]*)")?\s*(<\||\*|o|<|\(\))?(--|\.\.)(\|>|\*|o|>|\(\))?\s*(?:"([^"]*)")?\s*($NAME)(?::::[\w-]+)?\s*(?::\s*(.*))?$""")
    private val space = Regex("""^namespace\s+([\w.\p{L}-]+)\s*\{$""")
    private val note = Regex("""^note\s+(?:for\s+($NAME)\s+)?"([^"]*)"$""")
    private val generic = Regex("""~([^~\s]+(?:~[^~\s]+~)?)~""")

    fun read(s: Source, book: Book): Diagram {
        val g = Graph(s.watch)
        val members = HashMap<String, ArrayList<String>>(); val kinds = HashMap<String, String>(); val names = HashMap<String, String>()
        val spoken = ArrayList<String>()
        var space: Group? = null; var inside: String? = null; var notes = 0
        fun shown(raw: String): String { var t = Labels.line(raw.removeSurrounding("`")); repeat(2) { t = generic.replace(t, "<$1>") }; return t }
        fun box(raw: String): String { val id = raw.removeSurrounding("`").substringBefore('~'); val b = g.box(id); b.form = Form.Parts
            if (b.group == null) b.group = space; if (id !in names || '~' in raw) names[id] = shown(raw); return id }
        fun tip(t: String) = when (t) { "" -> Tip.None; "<|", "|>" -> Tip.Hollow; "*" -> Tip.FullDiamond; "o" -> Tip.Diamond; "()" -> Tip.Ring; else -> Tip.Arrow }

        for (l in s.said()) {
            s.watch.step()
            val at = inside
            if (at != null) {
                if (l == "}") { inside = null; continue }
                val k = kind.matchEntire(l)
                if (k != null) kinds[at] = Labels.line(k.groupValues[1]) else { s.watch.thing(); members.getOrPut(at) { ArrayList() } += shown(l) }
                continue
            }
            if (l == "}") { if (space == null) throw NotUnderstood(); space = null; continue }
            val m = namespace(l)
            if (m != null) { if (space != null) throw NotUnderstood(); space = g.groups[m] ?: g.group(m, null).also { it.title = book.strong(Labels.line(m)) }; continue }
            if (l.startsWith("direction ")) { g.way = wayOf(l.substringAfter(' ').trim()) ?: throw NotUnderstood(); continue }
            if (l.startsWith("hide ")) continue
            val t = tied.matchEntire(l)
            if (t != null) { val v = t.groupValues; val a = box(v[1]); val b = box(v[7])
                g.tie(a, b).also { it.start = tip(v[3]); it.end = tip(v[5]); if (v[4] == "..") it.stroke = Stroke.Dashed
                    Labels.clean(v[8]).ifEmpty { null }?.let { w -> it.label = book.plain(w) }
                    Labels.line(v[2]).ifEmpty { null }?.let { w -> it.startLabel = book.plain(w) }; Labels.line(v[6]).ifEmpty { null }?.let { w -> it.endLabel = book.plain(w) } }
                continue }
            val d = declared.matchEntire(l)
            if (d != null) { val id = box(d.groupValues[1]); if (d.groupValues[2].isNotEmpty()) names[id] = Labels.line(d.groupValues[2]); if (d.groupValues[3].isNotEmpty()) kinds[id] = Labels.line(d.groupValues[3])
                if (d.groupValues[4].isNotEmpty() && d.groupValues[5].isEmpty()) inside = id; continue }
            if (onlyLooks(l)) continue
            val k = kind.matchEntire(l)
            if (k != null && k.groupValues[2].isNotEmpty()) { kinds[box(k.groupValues[2])] = Labels.line(k.groupValues[1]); continue }
            val n = note.matchEntire(l)
            if (n != null) { val b = g.box("note ${notes++}"); b.form = Form.Page; b.label = book.plain(Labels.clean(n.groupValues[2]), middle = false)
                if (n.groupValues[1].isNotEmpty()) { val of = box(n.groupValues[1]); b.group = g.boxes[of]?.group; g.tie(b.id, of).stroke = Stroke.Dotted }; continue }
            val h = held.matchEntire(l) ?: throw NotUnderstood()
            s.watch.thing(); members.getOrPut(box(h.groupValues[1])) { ArrayList() } += shown(h.groupValues[2])
        }
        if (inside != null || space != null) throw NotUnderstood()
        for (gr in g.groups.values.toList()) if (g.boxes.values.none { it.group === gr }) g.groups.remove(gr.id)
        for (b in g.boxes.values) { if (b.form != Form.Parts) continue
            b.label = book.strong(names.getValue(b.id)); kinds[b.id]?.let { b.kind = book.plain("«$it»") }
            val all = members[b.id].orEmpty(); val (does, has) = all.partition { '(' in it }
            // What it holds, a line, what it does; a class nothing is said of is its name alone.
            if (all.isNotEmpty()) b.parts = listOf(has, does).map { p -> p.map { listOf(book.code(it)) } }
        }
        fun name(id: String) = names[id] ?: g.boxes[id]?.label?.text ?: id
        for (b in g.boxes.values) spoken += (listOf(name(b.id)) + members[b.id].orEmpty()).joinToString(", ")
        for (t in g.ties) spoken += when {
            t.start == Tip.Hollow -> WordsDiagram.sortOf(name(t.to), name(t.from)); t.end == Tip.Hollow -> WordsDiagram.sortOf(name(t.from), name(t.to))
            t.start == Tip.Diamond || t.start == Tip.FullDiamond -> WordsDiagram.partOf(name(t.to), name(t.from)); t.end == Tip.Diamond || t.end == Tip.FullDiamond -> WordsDiagram.partOf(name(t.from), name(t.to))
            else -> WordsDiagram.leads(name(t.from), name(t.to), t.label?.text, t.start != Tip.None && t.end == Tip.None, t.start != Tip.None || t.end != Tip.None)
        }
        return Diagrams.ofGraph(WordsDiagram.classes, s, g, book, spoken)
    }

    private fun namespace(l: String): String? = space.matchEntire(l)?.groupValues?.get(1)
}
