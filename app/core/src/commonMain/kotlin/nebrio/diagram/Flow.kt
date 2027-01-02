package nebrio.diagram

/** `flowchart`: boxes of many forms, lines of many kinds, frames round them. */
internal object Flow {
    fun read(s: Source, book: Book): Diagram {
        val g = Graph(s.watch)
        // The direction, and what may follow it in the same line.
        val word = s.first.takeWhile { !it.isWhitespace() && it != ';' }
        wayOf(word)?.let { g.way = it }
        val rest = if (wayOf(word) != null) s.first.substring(word.length) else s.first
        Reader(Cursor(rest + "\n" + s.body, s.watch), g, book, s).all()
        for (b in g.boxes.values) if (b.label == null && b.form != Form.Start) b.label = book.plain(b.id)
        fun name(id: String) = g.boxes[id]?.label?.text?.replace('\n', ' ') ?: g.groups[id]?.title?.text ?: id
        return Diagrams.ofGraph(WordsDiagram.flow, s, g, book, g.spoken(::name))
    }

    private val looks = setOf("style", "linkStyle", "classDef", "class", "click")
    /** The brackets round a box's words, the longer ones before those they begin with. */
    private val forms = listOf("(((" to (")))" to Form.DoubleCircle), "((" to ("))" to Form.Circle), "([" to ("])" to Form.Pill), "(" to (")" to Form.Round), "[[" to ("]]" to Form.Inside),
        "[(" to (")]" to Form.Barrel), "[" to ("]" to Form.Box), "{{" to ("}}" to Form.Hexagon), "{" to ("}" to Form.Diamond), ">" to ("]" to Form.Flag))
    /** `shape:` in words: every name Mermaid's documentation gives to a form that is drawn here. Any other is a plain box with the same words. */
    private val named: Map<String, Form> = buildMap {
        fun form(f: Form, names: String) { for (n in names.split(' ')) put(n, f) }
        form(Form.Round, "rounded event round")
        form(Form.Pill, "stadium pill terminal")
        form(Form.Inside, "fr-rect framed-rectangle subproc subprocess subroutine")
        form(Form.Barrel, "cyl cylinder database db")
        form(Form.Circle, "circle circ")
        form(Form.DoubleCircle, "dbl-circ double-circle")
        form(Form.Diamond, "diam diamond decision question")
        form(Form.Hexagon, "hex hexagon prepare")
        form(Form.LeanRight, "lean-r lean-right in-out")
        form(Form.LeanLeft, "lean-l lean-left out-in")
        form(Form.Trapeze, "trap-b trapezoid trapezoid-bottom priority")
        form(Form.TrapezeDown, "trap-t trapezoid-top inv-trapezoid manual")
        form(Form.Page, "notch-rect notched-rectangle card doc document")
        form(Form.Flag, "odd")
        form(Form.Bare, "text")
    }

    private class Reader(val c: Cursor, val g: Graph, val book: Book, val s: Source) {
        val open = ArrayList<Group>()
        /** The names lines were given: what is said of one later is about its looks. */
        val lines = HashSet<String>()

        fun all() {
            c.gap()
            while (!c.done) { statement(); if (!c.done && !c.atEnd) { c.blanks(); if (!c.atEnd) throw NotUnderstood() }; c.gap() }
            if (open.isNotEmpty()) throw NotUnderstood()
            // A line may name a frame before it is there.
            for (gr in g.groups.values.toList()) { val b = g.boxes[gr.id] ?: continue; if (b.said) throw NotUnderstood(); g.boxes.remove(gr.id) }
            // A frame with nothing in it is a box.
            var again = true
            while (again) { again = false
                for (gr in g.groups.values.toList()) if (g.boxes.values.none { it.group === gr } && g.groups.values.none { it.parent === gr }) {
                    g.groups.remove(gr.id); g.box(gr.id).also { it.label = gr.title; it.group = gr.parent }; again = true } }
        }

        /** Whether a line to another box follows [by] letters on: then the word before it is a box's name. */
        private fun tied(by: Int): Boolean { var i = by; while (c.peek(i) == ' ') i++; val p = c.peek(i); val q = c.peek(i + 1)
            return p == '&' || p == '-' && q in "-." || p == '=' && q == '=' || p == '~' && q == '~' || p in "<xo" && q in "-=" }

        fun word(): String { val from = c.at; var i = 0; while (c.peek(i).isLetter()) i++; return c.text.substring(from, from + i) }

        fun statement() {
            val w = word()
            val after = c.peek(w.length)
            val alone = after == ' ' || after == '\n' || after == ';' || after == '\u0000'
            when {
                w == "subgraph" && alone -> { c.take(w); subgraph(c.rest().trim().trimEnd(';').trim()) }
                w == "end" && alone -> { c.take(w); if (open.isEmpty()) throw NotUnderstood(); open.removeAt(open.size - 1) }
                w == "direction" && after == ' ' -> { c.take(w); val way = wayOf(c.rest().trim().trimEnd(';').trim()) ?: throw NotUnderstood(); if (open.isEmpty()) g.way = way else open.last().way = way }
                w == "title" && after == ' ' -> s.title(c.rest().trim())
                after == ' ' && w in looks && !tied(w.length) -> c.rest()
                else -> if (!ofLine()) chain()
            }
        }

        /** `e1@{ animate: true }`: how the line of that name looks. */
        fun ofLine(): Boolean {
            val from = c.at
            if (c.name() in lines && c.take("@{")) { inBraces(); return true }
            c.at = from
            return false
        }

        /** What stands up to the `}`; one within quotes is a letter like any other. */
        fun inBraces(): String {
            val from = c.at
            while (true) when (c.next()) { '"' -> c.until("\""); '}' -> return c.text.substring(from, c.at - 1) }
        }

        fun subgraph(line: String) {
            val at = line.indexOf('[').takeIf { it > 0 && line.endsWith("]") && line.first() != '"' }
            val id: String; val title: String
            if (at != null) { id = line.substring(0, at).trim(); title = Labels.clean(line.substring(at + 1, line.length - 1)) } else { title = Labels.clean(line); id = Labels.line(line) }
            val gr = g.group(id.ifEmpty { "frame ${g.groups.size}" }, open.lastOrNull())
            if (title.isNotEmpty()) gr.title = book.strong(title)
            open += gr
        }

        fun chain() {
            var from = boxes()
            while (true) {
                c.blanks()
                if (c.atEnd) return
                val t = Tie("", "").also(::tie)
                while (!c.done && c.peek().isWhitespace()) c.next()
                val to = boxes()
                for (a in from) for (b in to) g.tie(a, b).also { it.start = t.start; it.end = t.end; it.stroke = t.stroke; it.wide = t.wide; it.label = t.label; it.long = t.long; it.hidden = t.hidden }
                from = to
            }
        }

        fun boxes(): List<String> {
            val all = ArrayList<String>()
            while (true) {
                all += one()
                c.blanks()
                if (!c.take("&")) return all
                while (!c.done && c.peek().isWhitespace()) c.next()
            }
        }

        fun one(): String {
            val id = c.name() ?: throw NotUnderstood()
            if (id == "end" || id in lines) throw NotUnderstood()
            val b = box(id)
            if (!c.take("@{")) shape(b)
            else for ((k, v) in pairs(inBraces())) when (k) { "shape" -> b.form = named[v.lowercase()] ?: Form.Box; "label" -> say(b, v) }
            while (c.take(":::")) c.name() ?: throw NotUnderstood()
            return id
        }

        private val pair = Regex("""(\w+)\s*:\s*("[^"]*"|[^,\n"]+)""")
        fun pairs(s: String) = pair.findAll(s).map { it.groupValues[1] to it.groupValues[2].trim().removeSurrounding("\"") }.toList()

        fun box(id: String): Box {
            val b = g.box(id)
            if (b.group == null && open.isNotEmpty()) b.group = open.last()
            return b
        }

        fun shape(b: Box) {
            val (label, form) = when {
                c.take("[/") -> slanted('/')
                c.take("[\\") -> slanted('\\')
                else -> {
                    val f = forms.firstOrNull { c.sees(it.first) } ?: return
                    c.take(f.first)
                    c.label(f.second.first, f.first.last().takeIf { it != '>' }) to f.second.second
                }
            }
            b.form = form
            say(b, label)
        }

        /** A box that was given no words on purpose (`A[" "]`) stays empty, a line high, and doesn't fall back on its name. */
        fun say(b: Box, raw: String) { b.said = true; b.label = book.plain(Labels.clean(raw).ifEmpty { " " }) }

        fun slanted(first: Char): Pair<String, Form> {
            val from = c.at
            if (c.peek() == '"') { c.next(); c.until("\"") }
            while (!(c.sees("/]") || c.sees("\\]"))) c.next()
            val label = c.text.substring(from, c.at); val last = c.next(); c.next()
            return label to when { first == '/' && last == '/' -> Form.LeanRight; first == '\\' && last == '\\' -> Form.LeanLeft; first == '/' -> Form.Trapeze; else -> Form.TrapezeDown }
        }

        // ---- lines

        fun tie(t: Tie) {
            // `e1@-->`: the line has a name, which nothing here needs.
            val at = c.at; val name = c.name()
            if (name != null && c.peek() == '@' && c.peek(1) != '{') { c.next(); lines += name } else c.at = at
            if (c.sees("~~~")) { while (c.peek() == '~') c.next(); t.hidden = true; words(t); return }
            if (c.peek() in "<xo") t.start = when (c.next()) { '<' -> Tip.Arrow; 'x' -> Tip.Cross; else -> Tip.Circle }
            when {
                c.sees("==") -> { t.wide = 2.6f; body('=', t) }
                c.sees("-.") -> { t.stroke = Stroke.Dashed; dotted(t) }
                c.sees("--") -> body('-', t)
                else -> throw NotUnderstood()
            }
            words(t)
        }

        fun tip(t: Tie): Boolean { t.end = when (c.peek()) { '>' -> Tip.Arrow; 'x' -> Tip.Cross; 'o' -> Tip.Circle; else -> return false }; c.next(); return true }
        fun run(ch: Char): Int { var n = 0; while (c.peek() == ch) { c.next(); n++ }; return n }

        fun body(ch: Char, t: Tie) {
            var n = run(ch)
            if (tip(t)) { t.long = n - 1; return }
            if (n >= 3) { t.long = n - 2; return }
            // `-- words -->`
            label(t, "$ch$ch")
            n = run(ch)
            if (tip(t)) t.long = maxOf(1, n - 1) else if (n >= 3) t.long = n - 2 else throw NotUnderstood()
        }

        fun dotted(t: Tie) {
            c.next(); var n = run('.')
            if (c.peek() != '-') { label(t, ".-"); n = run('.') }
            if (run('-') != 1) throw NotUnderstood()
            tip(t); t.long = n
        }

        fun label(t: Tie, end: String) {
            c.blanks()
            val from = c.at
            if (c.peek() == '"') { c.next(); c.until("\"") }
            while (!c.sees(end)) { if (c.done || c.peek() == '\n') throw NotUnderstood(); c.next() }
            say(t, c.text.substring(from, c.at))
        }

        fun words(t: Tie) {
            val at = c.at; c.blanks()
            if (c.take("|")) say(t, c.label("|")) else c.at = at
        }

        fun say(t: Tie, raw: String) { val w = Labels.clean(raw); if (w.isNotEmpty()) t.label = book.plain(w) }
    }
}
