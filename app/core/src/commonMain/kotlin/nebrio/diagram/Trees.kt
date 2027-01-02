package nebrio.diagram

import kotlin.math.max

/** `mindmap`: a thought and what comes of it, by how far each line stands in. Drawn from the left, so that it is read like a list. */
internal object MindMap {
    private class Thought(val words: DiagramWords, val form: Form, val parent: Thought?) { val below = ArrayList<Thought>(); var room = 0f; val deep: Int = (parent?.deep ?: -1) + 1 }
    private val shaped = Regex("""^([^(\[{)]*?)\s*(\(\(|\)\)|\(|\)|\[|\{\{)(.*?)(\)\)|\(\(|\)|\(|]|}})$""", RegexOption.DOT_MATCHES_ALL)
    private val forms = mapOf("((" to ("))" to Form.Circle), "))" to ("((" to Form.Hexagon), "(" to (")" to Form.Round), ")" to ("(" to Form.Pill), "[" to ("]" to Form.Box), "{{" to ("}}" to Form.Hexagon))

    fun read(s: Source, book: Book): Diagram {
        val stack = ArrayList<Pair<Int, Thought>>(); val all = ArrayList<Thought>()
        for (l in s.lines) {
            val t = l.trim(); s.watch.step()
            if (t.isEmpty() || t.startsWith("::icon(") || t.startsWith(":::")) continue
            val inward = l.length - l.trimStart().length
            while (stack.isNotEmpty() && stack.last().first >= inward) stack.removeAt(stack.size - 1)
            val m = shaped.matchEntire(t)?.takeIf { forms.getValue(it.groupValues[2]).first == it.groupValues[4] }
            val words = Labels.clean(m?.groupValues?.get(3) ?: t)
            val above = stack.lastOrNull()?.second
            if (above == null && all.isNotEmpty() || (above?.deep ?: 0) >= 2 * DiagramBounds.DEEP) throw NotUnderstood()
            val th = Thought(if (above == null) book.strong(words) else book.plain(words, NARROW), m?.let { forms.getValue(it.groupValues[2]).second } ?: if (above == null) Form.Round else Form.Bare, above)
            s.watch.thing(); above?.below?.add(th); all += th; stack += inward to th
        }
        val root = all.firstOrNull() ?: throw NotUnderstood()
        fun one(t: Thought) = t.words.text.replace('\n', ' ')
        return Diagram(WordsDiagram.spoken(WordsDiagram.mind, s.heard, all.map { WordsDiagram.under(one(it), it.parent?.let(::one)) }), book.all) { pen ->
            val boxes = all.associateWith { t -> Box("").also { it.form = t.form; it.label = t.words } }
            fun size(t: Thought) = Boxes.extent(boxes.getValue(t), true, pen)
            for (t in all.asReversed()) { pen.watch.step(); t.room = max(size(t).height + APART, t.below.sumOf { it.room.toDouble() }.toFloat()) }
            fun put(t: Thought, x: Float, top: Float) {
                pen.watch.step()
                val e = size(t); val y = top + t.room / 2; val right = x + e.width
                var at = y - t.below.sumOf { it.room.toDouble() }.toFloat() / 2
                for (b in t.below) { val to = at + b.room / 2; val m = right + OUT / 2
                    pen.outline(listOf(Step.To(right, y), Step.Curve(m, y, m, to, right + OUT, to)), null, Ink.Line, 1.2f); put(b, right + OUT, at); at += b.room }
                Boxes.draw(boxes.getValue(t), e, x + e.width / 2, y, true, pen)
            }
            put(root, 0f, 0f)
        }
    }
    /** Words are broken here: two steps of a tree fit side by side on a phone. Then the room between two, and out to the next step, wide enough for the line to bend. */
    private const val NARROW = 160f
    private const val APART = 8f
    private const val OUT = 28f
}

/** `timeline`: what happened when, from top to bottom, so that it is read on a phone at its own size. */
internal object Times {
    private class Moment(val words: DiagramWords, val section: Int) { val events = ArrayList<DiagramWords>() }

    fun read(s: Source, book: Book): Diagram {
        val sections = ArrayList<DiagramWords>(); val all = ArrayList<Moment>()
        val cut = Regex("""\s*:\s+|\s+:\s*""")
        for (l in s.said()) { s.watch.thing()
            if (l.startsWith("section ")) { sections += book.strong(Labels.clean(l.substring(8)), Diagrams.TITLE, middle = false); continue }
            if (l.startsWith(":")) { val m = all.lastOrNull() ?: throw NotUnderstood(); for (e in l.substring(1).split(cut)) m.events += book.plain(Labels.clean(e), EVENT, middle = false); continue }
            val p = l.split(cut)
            all += Moment(book.strong(Labels.clean(p[0]), WHEN), sections.size - 1).also { m -> for (e in p.drop(1)) if (e.isNotBlank()) m.events += book.plain(Labels.clean(e), EVENT, middle = false) }
        }
        if (all.isEmpty()) throw NotUnderstood()
        val title = s.title?.let { book.strong(it, Diagrams.TITLE) }
        return Diagram(WordsDiagram.spoken(WordsDiagram.times, s.heard, all.map { m -> (listOf(m.words) + m.events).joinToString(": ") { it.text.replace('\n', ' ') } }), book.all) { pen ->
            val wide = all.maxOf { pen.size(it.words).width } + 16; val line = wide + 12; var y = 0f; var section = -1; var first = -1f; var last = 0f
            for (m in all) { pen.watch.step()
                if (m.section != section) { section = m.section; y += 6; val w = sections[section]; pen.write(w, line + 14, y, Ink.Quiet); y += pen.size(w).height + 8 }
                val h = pen.size(m.words).height + 10; val events = m.events.sumOf { pen.size(it).height + 14.0 }.toFloat()
                val mid = y + h / 2; if (first < 0) first = mid; last = mid
                pen.rect(0f, y, wide, h); pen.writeAt(m.words, wide / 2, mid); pen.line(wide, mid, line, mid); pen.circle(line, mid, 4f, Ink.Main, Ink.Ground)
                var e = y; for (w in m.events) { val z = pen.size(w); pen.rect(line + 14, e, z.width + 16, z.height + 8, Ink.Part, Ink.Faint); pen.write(w, line + 22, e + 4); e += z.height + 14 }
                y += max(h, events) + 10
            }
            pen.under { pen.line(line, first, line, last, Ink.Line, 1.4f) }
            pen.title(title)
        }
    }
    /** The time and what happened stand side by side on a phone's page: a third and the rest. */
    private const val WHEN = 110f
    private const val EVENT = 200f
}

/** `journey`: the steps of a day, how good each was, and who took it. */
internal object Journey {
    /** The best a step can be. */
    const val MOST = 5
    private class Leg(val words: DiagramWords, val points: Int, val who: DiagramWords?, val section: Int)

    fun read(s: Source, book: Book): Diagram {
        val sections = ArrayList<DiagramWords>(); val all = ArrayList<Leg>(); val spoken = ArrayList<String>()
        for (l in s.said()) { s.watch.thing()
            if (l.startsWith("section ")) { sections += book.strong(Labels.clean(l.substring(8)), Diagrams.TITLE, middle = false); continue }
            val p = l.split(':'); if (p.size !in 2..3) throw NotUnderstood()
            val points = p[1].trim().toIntOrNull()?.takeIf { it in 0..MOST } ?: throw NotUnderstood()
            val who = p.getOrNull(2)?.split(',')?.map(Labels::line)?.filter { it.isNotEmpty() }.orEmpty(); val name = Labels.clean(p[0])
            all += Leg(book.plain(name, WIDE, middle = false), points, who.joinToString(", ").ifEmpty { null }?.let { book.plain(it, WIDE, middle = false) }, sections.size - 1); spoken += WordsDiagram.score(name, points, who)
        }
        if (all.isEmpty()) throw NotUnderstood()
        val title = s.title?.let { book.strong(it, Diagrams.TITLE) }
        return Diagram(WordsDiagram.spoken(WordsDiagram.journey, s.heard, spoken), book.all) { pen ->
            val right = MOST * 14f + 14; var y = 0f; var section = -1
            for (g in all) { pen.watch.step()
                if (g.section != section) { section = g.section; y += 8; pen.write(sections[section], 0f, y); y += pen.size(sections[section]).height + 6 }
                val a = pen.size(g.words); val b = pen.size(g.who); val h = a.height + b.height
                // As many dots filled as it has points: read without a colour.
                for (i in 0 until MOST) pen.circle(5f + i * 14, y + a.height / 2, 4.5f, if (i < g.points) Ink.Main else null, if (i < g.points) Ink.Main else Ink.Line)
                pen.write(g.words, right, y); g.who?.let { pen.write(it, right, y + a.height, Ink.Quiet) }
                y += h + 8
            }
            pen.title(title)
        }
    }
    /** With the marks of how it went beside the words, as wide as a phone's page. */
    private const val WIDE = 240f
}

/** `gitGraph`: commits from top to bottom, each branch a line of its own, the words beside. */
internal object Commits {
    private class Commit(val row: Int, val lane: Int, val from: List<Commit>, val words: DiagramWords?, val tag: DiagramWords?, val type: String, val branch: DiagramWords?)
    private val option = Regex("""(\w[\w-]*)\s*:\s*(?:"([^"]*)"|([\w-]+))""")
    private val name = Regex("""^("[^"]+"|[^\s:]+)""")
    private val said = Regex("""^"([^"]*)"$""")

    fun read(s: Source, book: Book): Diagram {
        if (s.first.isNotEmpty() && s.first.trimEnd(':').trim().uppercase() !in setOf("LR", "TB", "BT")) throw NotUnderstood()
        val all = ArrayList<Commit>(); val heads = LinkedHashMap<String, Commit?>(); val lanes = HashMap<String, Int>(); val byId = HashMap<String, Commit>(); val spoken = ArrayList<String>()
        heads["main"] = null; lanes["main"] = 0
        var on = "main"; val started = HashSet<String>()
        fun options(raw: String): Map<String, String> { val m = option.findAll(raw).associate { it.groupValues[1] to it.groupValues[2].ifEmpty { it.groupValues[3] } }
            if (option.replace(raw, "").isNotBlank()) throw NotUnderstood(); return m }
        fun add(from: List<Commit>, words: String?, o: Map<String, String>, type: String): Commit { s.watch.thing()
            val c = Commit(all.size, lanes.getValue(on), from, words?.let { Labels.line(it) }?.ifEmpty { null }?.let { book.plain(it, WIDE, middle = false) }, o["tag"]?.let { book.plain(Labels.line(it)) }, type, if (started.add(on)) book.strong(on) else null)
            all += c; heads[on] = c; o["id"]?.let { byId[it] = c }; return c }
        for (l in s.said()) {
            val word = l.substringBefore(' '); val rest = l.substringAfter(' ', "").trim()
            fun named(): Pair<String, String> { val m = name.find(rest) ?: throw NotUnderstood(); return m.value.removeSurrounding("\"") to rest.substring(m.value.length) }
            when (word) {
                "commit" -> { val quick = said.matchEntire(rest); val o = if (quick != null) mapOf("msg" to quick.groupValues[1]) else options(rest); val type = o["type"] ?: "NORMAL"
                    if (type !in setOf("NORMAL", "REVERSE", "HIGHLIGHT") || o.keys.any { it !in setOf("id", "tag", "type", "msg") }) throw NotUnderstood()
                    val w = listOfNotNull(o["id"], o["msg"]).joinToString(": "); add(listOfNotNull(heads[on]), w, o, type); spoken += WordsDiagram.commit(w.ifEmpty { "${all.size}" }, on) }
                "branch" -> { val (n, o) = named(); if (n in heads) throw NotUnderstood(); options(o); heads[n] = heads[on]; lanes[n] = lanes.size; on = n }
                "checkout", "switch" -> { val (n, o) = named(); if (n !in heads || o.isNotBlank()) throw NotUnderstood(); on = n }
                "merge" -> { val (n, o) = named(); val from = heads[n] ?: throw NotUnderstood(); if (n == on) throw NotUnderstood(); val opt = options(o); val w = WordsDiagram.merged(n, on); add(listOfNotNull(heads[on], from), opt["id"]?.let { "$it: $w" } ?: w, opt, "MERGE"); spoken += w }
                "cherry-pick" -> { val o = options(rest); val from = byId[o["id"]] ?: throw NotUnderstood(); val w = WordsDiagram.picked(o.getValue("id"), on); add(listOfNotNull(heads[on], from), w, o - "id", "PICK"); spoken += w }
                else -> throw NotUnderstood()
            }
        }
        if (all.isEmpty()) throw NotUnderstood()
        val title = s.title?.let { book.strong(it, Diagrams.TITLE) }
        return Diagram(WordsDiagram.spoken(WordsDiagram.commits, s.heard, spoken), book.all) { pen ->
            val right = lanes.size * LANE + 6; val high = FloatArray(all.size); var y = 0f
            for (c in all) { val h = maxOf(ROW, pen.size(c.words).height + 6, (pen.size(c.tag).height + 8), pen.size(c.branch).height + 6); high[c.row] = y + h / 2; y += h }
            fun x(c: Commit) = c.lane * LANE
            for (c in all) for ((k, p) in c.from.withIndex()) { pen.watch.step(); val stroke = if (c.type == "PICK" && k == 1 || c.type == "PICK" && c.from.size == 1) Stroke.Dashed else Stroke.Solid
                val a = high[p.row]; val b = high[c.row]
                if (x(p) == x(c)) pen.line(x(p), a, x(c), b, Ink.Line, 1.6f, stroke)
                // A line that parts leaves at once; one that comes together turns only at its end: in between each has its own way.
                else if (k == 0) pen.outline(listOf(Step.To(x(p), a), Step.Curve(x(p), a + ROW / 2, x(c), a, x(c), a + ROW), Step.Line(x(c), b)), null, Ink.Line, 1.6f, stroke)
                else pen.outline(listOf(Step.To(x(p), a), Step.Line(x(p), b - ROW), Step.Curve(x(p), b, x(c), b - ROW / 2, x(c), b)), null, Ink.Line, 1.6f, stroke) }
            for (c in all) { pen.watch.step(); val cx = x(c); val cy = high[c.row]
                when (c.type) { "HIGHLIGHT" -> pen.rect(cx - 6, cy - 6, 12f, 12f, Ink.Main, Ink.Ground); "REVERSE" -> { pen.circle(cx, cy, 6f, Ink.Ground, Ink.Line, 1.6f); pen.line(cx - 3.5f, cy - 3.5f, cx + 3.5f, cy + 3.5f, wide = 1.6f); pen.line(cx - 3.5f, cy + 3.5f, cx + 3.5f, cy - 3.5f, wide = 1.6f) }
                    "MERGE" -> { pen.circle(cx, cy, 6f, Ink.Ground, Ink.Line, 1.6f); pen.circle(cx, cy, 2.5f, Ink.Line, null) }; else -> pen.circle(cx, cy, 5f, Ink.Line, null) }
                var at = right
                c.branch?.let { val z = pen.size(it); pen.rect(at, cy - z.height / 2 - 1, z.width + 10, z.height + 2, Ink.Part, Ink.Faint); pen.write(it, at + 5, cy - z.height / 2); at += z.width + 18 }
                c.words?.let { val z = pen.size(it); pen.write(it, at, cy - z.height / 2); at += z.width + 8 }
                c.tag?.let { val z = pen.size(it); pen.outline(Pen.poly(at, cy, at + 6, cy - z.height / 2 - 1, at + z.width + 14, cy - z.height / 2 - 1, at + z.width + 14, cy + z.height / 2 + 1, at + 6, cy + z.height / 2 + 1), null, Ink.Main); pen.write(it, at + 10, cy - z.height / 2) }
            }
            pen.title(title)
        }
    }
    /** Branches near enough that three fit beside the words on a phone, rows as high as one line of words with air. */
    private const val LANE = 22f
    private const val ROW = 26f
    private const val WIDE = 260f
}
