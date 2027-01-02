package nebrio.diagram

/** `stateDiagram`: states, how one becomes another, and states that hold others. */
internal object States {
    private val described = Regex("""^state\s+"([^"]*)"\s+as\s+([\w.-]+)\s*(\{)?$""")
    private val marked = Regex("""^state\s+([\w.-]+)\s*(?:<<|\[\[)(\w+)(?:>>|]])$""")
    private val holds = Regex("""^state\s+(?:"([^"]*)"|([\w.-]+))\s*(\{)?$""")
    private val move = Regex("""^(\[\*]|[^\s:]+?)(?::::[\w-]+)?\s*-->\s*(\[\*]|[^\s:]+)(?::::[\w-]+)?\s*(?::\s*(.*))?$""")
    private val says = Regex("""^([\w.-]+)\s*:\s*(.+)$""")
    private val name = Regex("""^[\w.\p{L}-]+$""")
    private val note = Regex("""^note\s+(left|right)\s+of\s+([^\s:]+)\s*(?::\s*(.*))?$""", RegexOption.IGNORE_CASE)

    fun read(s: Source, book: Book): Diagram {
        val g = Graph(s.watch)
        val open = ArrayList<Group>()
        /** The part of a state that is being told, where it has several that go on beside one another. */
        val parts = HashMap<Group, Int>()
        val texts = LinkedHashMap<String, ArrayList<String>>(); val names = HashMap<String, String>()
        var notes = 0
        fun here(): Group? = open.lastOrNull()
        fun state(id: String): String {
            if (id !in g.groups) { val b = g.box(id); if (b.group == null) b.group = here() }
            return id
        }
        fun begin(id: String, brace: String) { if (brace.isEmpty()) state(id) else open += g.group(id, here()) }
        fun end(id: String, first: Boolean): String {
            if (id != "[*]") { if (!name.matches(id)) throw NotUnderstood(); return state(id) }
            val at = "${here()?.id ?: ""} ${if (first) "start" else "end"}"
            val b = g.box(at); b.form = if (first) Form.Start else Form.End; b.group = here(); return at
        }
        val lines = s.said()
        var i = 0
        while (i < lines.size) {
            val l = lines[i++]; s.watch.step()
            val low = l.lowercase()
            val d = described.matchEntire(l); val k = marked.matchEntire(l); val h = holds.matchEntire(l); val n = note.matchEntire(l)
            if (d != null) { val id = d.groupValues[2]; names[id] = Labels.clean(d.groupValues[1]); begin(id, d.groupValues[3]) }
            else if (k != null) { val b = g.boxes[state(k.groupValues[1])] ?: throw NotUnderstood(); b.said = true
                b.form = when (k.groupValues[2].lowercase()) { "choice" -> Form.Diamond; "fork", "join" -> Form.Bar; else -> throw NotUnderstood() } }
            else if (h != null) begin(h.groupValues[2].ifEmpty { h.groupValues[1] }, h.groupValues[3])
            else if (n != null) { val of = state(n.groupValues[2]); var words = n.groupValues[3]
                if (':' !in l) { val b = ArrayList<String>(); while (i < lines.size && lines[i].lowercase() != "end note") b += lines[i++]; if (i++ >= lines.size) throw NotUnderstood(); words = b.joinToString("\n") }
                val b = g.box("note ${notes++}"); b.form = Form.Page; b.label = book.plain(Labels.clean(words), middle = false); b.group = g.boxes[of]?.group ?: g.groups[of]?.parent
                g.tie(b.id, of).also { it.stroke = Stroke.Dotted } }
            else when {
                l == "}" -> { if (open.isEmpty()) throw NotUnderstood(); val c = open.removeAt(open.size - 1); if (c.id.startsWith("part ") && parts.containsKey(c.parent)) open.removeAt(open.size - 1) }
                l == "--" -> { val c = here() ?: throw NotUnderstood()
                    // What stood in the state so far was its first part.
                    val whole = if (c.id.startsWith("part ") && parts.containsKey(c.parent)) { open.removeAt(open.size - 1); c.parent!! } else c
                    if (whole !in parts) { parts[whole] = 1; val first = g.group("part ${whole.id} 0", whole).also { it.stroke = Stroke.Dashed }
                        for (b in g.boxes.values) if (b.group === whole) b.group = first
                        for (o in g.groups.values) if (o.parent === whole && o !== first) o.parent = first }
                    val number = parts.getValue(whole); parts[whole] = number + 1; open += g.group("part ${whole.id} $number", whole).also { it.stroke = Stroke.Dashed } }
                low.startsWith("direction ") -> { val way = wayOf(l.substringAfter(' ').trim()) ?: throw NotUnderstood(); if (open.isEmpty()) g.way = way else here()!!.way = way }
                low == "hide empty description" || low.startsWith("scale ") || onlyLooks(l) -> Unit
                else -> { val m = move.matchEntire(l)
                    if (m != null) { val t = g.tie(end(m.groupValues[1], true), end(m.groupValues[2], false)); t.end = Tip.Arrow; Labels.clean(m.groupValues[3]).ifEmpty { null }?.let { t.label = book.plain(it) } }
                    else { val told = says.matchEntire(l)
                        if (told != null) texts.getOrPut(state(told.groupValues[1])) { ArrayList() } += Labels.clean(told.groupValues[2])
                        else if (name.matches(l.substringBefore(":::"))) state(l.substringBefore(":::")) else throw NotUnderstood() } }
            }
        }
        if (open.isNotEmpty()) throw NotUnderstood()
        // A state that is told of before what it holds is the frame, not a box beside it.
        for (id in g.groups.keys) g.boxes.remove(id)
        for (gr in g.groups.values.toList()) if (g.boxes.values.none { it.group?.within(gr) == true }) { if (g.groups.values.any { it.parent === gr }) throw NotUnderstood(); g.groups.remove(gr.id); g.box(gr.id).group = gr.parent }
        for (gr in g.groups.values) if (!gr.id.startsWith("part ")) gr.title = book.strong((listOf(names[gr.id] ?: gr.id) + texts[gr.id].orEmpty()).joinToString("\n"))
        for (b in g.boxes.values) if (b.label == null && b.form == Form.Box) { b.form = Form.Round
            val words = texts[b.id].orEmpty()
            // One line tells what a state is; more of them stand below its name.
            if (words.isEmpty()) b.label = book.plain(names[b.id] ?: b.id) else if (words.size == 1 && b.id !in names) b.label = book.plain(words[0])
            else { b.form = Form.Parts; b.label = book.strong(names[b.id] ?: b.id); b.parts = listOf(words.map { listOf(book.plain(it, middle = false)) }) } }
        fun name(id: String) = g.boxes[id]?.let { b -> b.label?.text?.replace('\n', ' ') ?: when (b.form) { Form.Start -> WordsDiagram.start; Form.End -> WordsDiagram.end; else -> b.id } } ?: names[id] ?: id
        return Diagrams.ofGraph(WordsDiagram.states, s, g, book, g.spoken(::name))
    }
}
