package nebrio.diagram

import kotlin.math.max
import kotlin.math.min

/** `sequenceDiagram`: who says what to whom, one after another, from top to bottom. */
internal object Sequence {
    private class Who(val id: String, val person: Boolean, var label: DiagramWords, val number: Int) { var x = 0f; var from = 0f; var born = -1; var gone = -1; val busy = ArrayList<Float>(); var frame: Frame? = null }
    private class Frame(val title: DiagramWords?) { var first = Int.MAX_VALUE; var last = -1 }

    private sealed interface Row {
        class Say(val from: Who, val to: Who, val words: DiagramWords?, val number: DiagramWords?, val start: Tip, val end: Tip, val stroke: Stroke) : Row
        class Note(val left: Who, val right: Who, val side: Int, val words: DiagramWords) : Row
        class Open(val kind: DiagramWords?, val words: DiagramWords?, val tint: Boolean) : Row
        class Else(val words: DiagramWords?) : Row
        data object Close : Row
        class Busy(val who: Who, val on: Boolean) : Row
    }

    private val joins = Regex("""^(create\s+)?(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$""", RegexOption.IGNORE_CASE)
    private val note = Regex("""^note\s+(left of|right of|over)\s+([^:]+):(.*)$""", RegexOption.IGNORE_CASE)
    private val counted = Regex("""^autonumber(?:\s+(\d{1,9}))?(?:\s+(\d{1,9}))?$""", RegexOption.IGNORE_CASE)
    private val colour = Regex("""^(?:rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}|transparent|aqua|gr[ea]y|blue|green|red|yellow|orange|purple|pink|white|black|light\w+|dark\w+)\s*""", RegexOption.IGNORE_CASE)
    /** The longer ones first: each is found where a shorter one would be, too. */
    private val arrows = listOf("<<-->>" to Triple(Tip.Arrow, Tip.Arrow, Stroke.Dashed), "<<->>" to Triple(Tip.Arrow, Tip.Arrow, Stroke.Solid), "-->>" to Triple(Tip.None, Tip.Arrow, Stroke.Dashed), "->>" to Triple(Tip.None, Tip.Arrow, Stroke.Solid),
        "-->" to Triple(Tip.None, Tip.None, Stroke.Dashed), "->" to Triple(Tip.None, Tip.None, Stroke.Solid), "--x" to Triple(Tip.None, Tip.Cross, Stroke.Dashed), "-x" to Triple(Tip.None, Tip.Cross, Stroke.Solid),
        "--)" to Triple(Tip.None, Tip.Open, Stroke.Dashed), "-)" to Triple(Tip.None, Tip.Open, Stroke.Solid))
    private val blocks = setOf("loop", "alt", "opt", "par", "critical", "break", "rect")
    private val own = blocks + setOf("note", "else", "and", "option", "box", "create", "participant", "actor", "link", "links")

    fun read(s: Source, book: Book): Diagram {
        val all = LinkedHashMap<String, Who>(); val rows = ArrayList<Row>(); val frames = ArrayList<Frame>(); val spoken = ArrayList<String>()
        val open = ArrayList<String>()
        var frame: Frame? = null; var count = -1L; var by = 1L
        fun who(raw: String, person: Boolean = false, label: String? = null): Who {
            val id = raw.trim(); if (id.isEmpty()) throw NotUnderstood()
            return all.getOrPut(id) { s.watch.thing(); Who(id, person, book.strong(label ?: Labels.clean(id), NAME), all.size) }
                .also { w -> frame?.let { f -> if (w.frame == null) { w.frame = f; f.first = min(f.first, w.number); f.last = max(f.last, w.number) } } }
        }
        fun words(raw: String): DiagramWords? = Labels.clean(raw).ifEmpty { null }?.let { book.plain(it, SAID) }

        for (l in s.said()) {
            s.watch.thing()
            val low = l.lowercase(); val first = low.substringBefore(' ')
            val rest = if (' ' in l) l.substringAfter(' ').trim() else ""
            val arrow = arrowIn(l)
            // A line that begins with a word of the kind's own is no message, unless the arrow follows that word at once.
            val said = arrow == null || first in own && l.substring(0, arrow.first).trim().length > first.length
            when {
                said && first == "box" -> { if (frame != null) throw NotUnderstood(); val title = Labels.clean(colour.replace(rest, "")); frame = Frame(title.ifEmpty { null }?.let { book.strong(it) }).also { frames += it }; open += first }
                said && low == "end" -> { val was = open.removeLastOrNull() ?: throw NotUnderstood(); if (was == "box") frame = null else { rows += Row.Close; if (was != "rect") spoken += WordsDiagram.ends(was) } }
                said && first in blocks -> { open += first; val w = if (first == "rect") null else words(rest); rows += Row.Open(if (first == "rect") null else book.strong(first), w, first == "rect"); if (first != "rect") spoken += WordsDiagram.begins(first, w?.text ?: "") }
                said && (first == "else" || first == "and" || first == "option") -> { if (open.lastOrNull() != mapOf("else" to "alt", "and" to "par", "option" to "critical")[first]) throw NotUnderstood()
                    val w = words(rest); rows += Row.Else(w); spoken += WordsDiagram.begins(first, w?.text ?: "") }
                said && low.startsWith("autonumber") -> { val m = counted.matchEntire(l); if (m != null) { count = m.groupValues[1].toLongOrNull() ?: 1; by = m.groupValues[2].toLongOrNull() ?: 1 } else if (rest == "off") count = -1 else throw NotUnderstood() }
                said && (first == "activate" || first == "deactivate") -> rows += Row.Busy(all[rest] ?: who(rest), first == "activate")
                said && first == "destroy" -> { val w = who(rest); w.gone = rows.size }
                said && onlyLooks(l) -> Unit
                said -> {
                    val n = note.matchEntire(l)
                    val j = joins.matchEntire(l)
                    if (n != null) { val of = n.groupValues[2].split(',').map { who(it) }; val w = words(n.groupValues[3]) ?: continue
                        if (of.size > 2) throw NotUnderstood()
                        val side = when (n.groupValues[1].lowercase()) { "left of" -> -1; "right of" -> 1; else -> 0 }
                        rows += Row.Note(of.minBy { it.number }, of.maxBy { it.number }, side, w); spoken += WordsDiagram.note(w.text)
                    } else if (j != null) { val id = j.groupValues[3].substringBefore("@{").trim()
                        val known = all[id]; val label = j.groupValues[4].ifEmpty { null }?.let(Labels::clean)
                        val w = who(id, j.groupValues[2].equals("actor", true), label)
                        if (known != null && label != null) known.label = book.strong(label, NAME)
                        if (j.groupValues[1].isNotEmpty()) w.born = rows.size
                    } else throw NotUnderstood()
                }
                else -> {
                    val (at, sign, how) = arrow
                    var b = l.substring(at + sign.length).trimStart(); val on = b.startsWith("+"); val off = b.startsWith("-"); if (on || off) b = b.substring(1)
                    val colon = b.indexOf(':'); val name = if (colon < 0) b else b.substring(0, colon)
                    val from = who(l.substring(0, at)); val to = who(name)
                    val w = if (colon < 0) null else words(b.substring(colon + 1))
                    if (from.gone == rows.size) from.gone++ ; if (to.gone == rows.size) to.gone++
                    rows += Row.Say(from, to, w, if (count >= 0) book.plain("$count.") else null, how.first, how.second, how.third)
                    if (count >= 0) count += by
                    spoken += WordsDiagram.tells(from.label.text, to.label.text, w?.text?.replace('\n', ' ') ?: "")
                    if (on) rows += Row.Busy(to, true); if (off) rows += Row.Busy(from, false)
                }
            }
        }
        if (open.isNotEmpty() || all.isEmpty()) throw NotUnderstood()
        val title = s.title?.let { book.strong(it, Diagrams.TITLE) }
        return Diagram(WordsDiagram.spoken(WordsDiagram.sequence, s.heard, spoken), book.all) { pen -> draw(all.values.toList(), rows, frames, pen); pen.title(title) }
    }

    /** The first arrow before the words of [l]; one with a `>` is looked for first, since `-x` may also be part of a name. */
    private fun arrowIn(l: String): Triple<Int, String, Triple<Tip, Tip, Stroke>>? {
        val before = l.substringBefore(':')
        for (part in listOf(arrows.filter { '>' in it.first }, arrows.filter { '>' !in it.first })) {
            val at = part.map { before.indexOf(it.first) }.filter { it > 0 }.minOrNull() ?: continue
            val a = part.first { before.startsWith(it.first, at) }
            return Triple(at, a.first, a.second)
        }
        return null
    }

    private fun draw(all: List<Who>, rows: List<Row>, frames: List<Frame>, pen: Pen) {
        fun half(w: Who) = max(pen.size(w.label).width / 2 + SIDE, LEAST / 2)
        // ---- how far apart they stand: as far as their names, and what is said between them, need
        val asks = Array(all.size) { ArrayList<Pair<Int, Float>>() }
        fun ask(a: Int, b: Int, room: Float) { if (a >= 0 && b < all.size && a < b) asks[b] += a to room }
        for (i in 1 until all.size) ask(i - 1, i, half(all[i - 1]) + half(all[i]) + APART + (if (all[i].frame !== all[i - 1].frame) 2 * PAD else 0f))
        for (r in rows) { pen.watch.step(); when (r) {
            is Row.Say -> { val w = pen.size(r.words).width + (if (r.number != null) pen.size(r.number).width + 6 else 0f)
                if (r.from === r.to) ask(r.from.number, r.from.number + 1, w + LOOP + 2 * PAD) else ask(min(r.from.number, r.to.number), max(r.from.number, r.to.number), w + 2 * PAD + 10) }
            is Row.Note -> { val w = pen.size(r.words).width + 2 * PAD
                if (r.side < 0) ask(r.left.number - 1, r.left.number, w + 2 * PAD) else if (r.side > 0) ask(r.right.number, r.right.number + 1, w + 2 * PAD)
                else if (r.left === r.right) { ask(r.left.number - 1, r.left.number, w / 2 + PAD); ask(r.left.number, r.left.number + 1, w / 2 + PAD) } else ask(r.left.number, r.right.number, w - 2 * PAD) }
            else -> Unit } }
        for ((i, w) in all.withIndex()) w.x = asks[i].maxOfOrNull { (a, room) -> pen.watch.step(); all[a].x + room } ?: 0f

        // ---- the names, then line by line down
        val high = all.maxOf { pen.size(it.label).height + 2 * TOP + if (it.person) PERSON else 0f }
        fun head(w: Who, bottom: Float) { val s = pen.size(w.label); val h = half(w)
            if (w.person) { person(w.x, bottom - s.height - 4 - PERSON, pen); pen.writeAt(w.label, w.x, bottom - s.height / 2 - 2, ground = true) }
            else { pen.rect(w.x - h, bottom - s.height - 2 * TOP, 2 * h, s.height + 2 * TOP); pen.writeAt(w.label, w.x, bottom - s.height / 2 - TOP) } }
        var y = high
        for (w in all) if (w.born < 0) { head(w, y); w.from = y }
        val ends = FloatArray(all.size) { -1f }
        class Shut(val from: Float, val row: Row.Open, var left: Float, var right: Float, val parts: ArrayList<Float>, var words: Float)
        val shut = ArrayList<Shut>()
        fun reach(a: Float, b: Float) { for (o in shut) { o.left = min(o.left, a); o.right = max(o.right, b) } }
        fun busy(w: Who, right: Boolean) = if (w.busy.isEmpty()) 0f else if (right) BUSY / 2 + (w.busy.size - 1) * BUSY / 2 else BUSY / 2
        val later = ArrayList<() -> Unit>(); val bars = ArrayList<() -> Unit>(); val tints = ArrayList<() -> Unit>()

        for ((i, r) in rows.withIndex()) { pen.watch.step()
            for (w in all) if (w.born == i) { y += high + GAP; head(w, y); w.from = y }
            when (r) {
                is Row.Say -> {
                    val s = pen.size(r.words); val n = pen.size(r.number)
                    y += GAP + max(s.height, n.height)
                    val say = y
                    if (r.from === r.to) { val x = r.from.x + busy(r.from, true)
                        var at = x + LOOP + 6; r.number?.let { pen.write(it, at, say - n.height + LOOP_HIGH / 2 + n.height / 2, Ink.Quiet); at += n.width + 6 }
                        r.words?.let { pen.write(it, at, say - s.height + LOOP_HIGH / 2 + s.height / 2) }
                        val back = pen.tip(r.end, x, say + LOOP_HIGH, -1f, 0f, 1.2f)
                        pen.outline(listOf(Step.To(x, say), Step.Line(x + LOOP, say), Step.Line(x + LOOP, say + LOOP_HIGH), Step.Line(x + back, say + LOOP_HIGH)), null, Ink.Line, 1.2f, r.stroke)
                        reach(r.from.x - PAD, at + s.width + PAD); y += LOOP_HIGH + max(0f, (s.height - LOOP_HIGH) / 2)
                    } else { val right = r.to.x > r.from.x; val d = if (right) 1f else -1f
                        val x1 = r.from.x + if (right) busy(r.from, true) else -busy(r.from, false); val x2 = r.to.x - if (right) busy(r.to, false) else -busy(r.to, true)
                        val mid = (x1 + x2) / 2; val whole = s.width + if (n.width > 0) n.width + 6 else 0f; var at = mid - whole / 2
                        r.number?.let { pen.write(it, at, say - 3 - n.height, Ink.Quiet); at += n.width + 6 }; r.words?.let { pen.write(it, at, say - 3 - s.height) }
                        val b = pen.tip(r.end, x2, say, d, 0f, 1.2f); val a = pen.tip(r.start, x1, say, -d, 0f, 1.2f)
                        pen.line(x1 + d * a, say, x2 - d * b, say, Ink.Line, 1.2f, r.stroke)
                        reach(min(x1, min(x2, mid - whole / 2)) - PAD, max(x1, max(x2, mid + whole / 2)) + PAD) }
                }
                is Row.Note -> { val s = pen.size(r.words); y += GAP; val w = s.width + 2 * PAD; val h = s.height + TOP
                    val a: Float; val b: Float
                    if (r.side < 0) { b = r.left.x - PAD; a = b - w } else if (r.side > 0) { a = r.right.x + PAD; b = a + w } else { val m = (r.left.x + r.right.x) / 2; val wide = max(w, r.right.x - r.left.x + if (r.left === r.right) 0f else 2 * PAD); a = m - wide / 2; b = m + wide / 2 }
                    pen.rect(a, y, b - a, h, Ink.Part, Ink.Faint); pen.writeAt(r.words, (a + b) / 2, y + h / 2); reach(a - PAD, b + PAD); y += h }
                is Row.Open -> { y += GAP; shut += Shut(y, r, Float.MAX_VALUE, -Float.MAX_VALUE, ArrayList(), pen.size(r.words).width); if (!r.tint) y += max(pen.size(r.kind).height, pen.size(r.words).height) + 4 }
                is Row.Else -> { y += GAP; shut.last().parts += y; r.words?.let { w -> val at = y; val o = shut.last(); o.words = max(o.words, pen.size(w).width); later += { pen.write(w, o.left + pen.size(o.row.kind).width + 2 * PAD, at + 3, Ink.Quiet, ground = true) }; y += pen.size(w).height + 2 } }
                Row.Close -> { y += GAP; val o = shut.removeAt(shut.size - 1); if (o.left > o.right) { o.left = all.first().x - half(all.first()); o.right = all.last().x + half(all.last()) }
                    // As wide as its words, at least.
                    val k = pen.size(o.row.kind); val need = k.width + o.words + 4 * PAD; if (o.right - o.left < need) o.right = o.left + need
                    val to = y
                    if (o.row.tint) tints += { pen.rect(o.left, o.from, o.right - o.left, to - o.from, Ink.Part, null) }
                    else { pen.rect(o.left, o.from, o.right - o.left, to - o.from, null, Ink.Faint)
                        pen.rect(o.left, o.from, k.width + PAD, k.height + 4, Ink.Part, Ink.Faint); pen.write(o.row.kind!!, o.left + PAD / 2, o.from + 2, Ink.Quiet)
                        o.row.words?.let { pen.write(it, o.left + k.width + 2 * PAD, o.from + 2, Ink.Quiet, ground = true) }
                        for (p in o.parts) pen.line(o.left, p, o.right, p, Ink.Faint, 1f, Stroke.Dashed) }
                    reach(o.left - PAD / 2, o.right + PAD / 2) }
                is Row.Busy -> { if (r.on) r.who.busy += y else { if (r.who.busy.isEmpty()) throw NotDrawn("not busy"); val from = r.who.busy.removeAt(r.who.busy.size - 1); val at = y; val deep = r.who.busy.size; bars += { active(r.who, from, at, deep, pen) } } }
            }
            for (w in all) if (w.gone == i + 1) { ends[w.number] = y + GAP; pen.line(w.x - 7, y + GAP - 7, w.x + 7, y + GAP + 7, Ink.Line, 1.6f); pen.line(w.x - 7, y + GAP + 7, w.x + 7, y + GAP - 7, Ink.Line, 1.6f) }
        }
        later.forEach { it() }
        y += GAP + 4
        for (w in all) while (w.busy.isNotEmpty()) { val from = w.busy.removeAt(w.busy.size - 1); val at = y; val deep = w.busy.size; bars += { active(w, from, at, deep, pen) } }
        // A long one says at its end again whose lines these are.
        val again = rows.count { it is Row.Say } > LONG
        if (again) for (w in all) if (ends[w.number] < 0) { val s = pen.size(w.label); val h = half(w); pen.rect(w.x - h, y, 2 * h, s.height + 2 * TOP); pen.writeAt(w.label, w.x, y + s.height / 2 + TOP) }
        val low = pen.bounds()[3]
        // From the ground up: the frames, the tinted parts, the lifelines, who is busy.
        pen.under { for (f in frames) { if (f.last < 0) continue
            // Only a frame whose people stand beside one another can be drawn round them.
            if ((f.first..f.last).any { all[it].frame !== f }) throw NotDrawn("torn")
            val t = pen.size(f.title); val l = all[f.first].let { it.x - half(it) } - PAD; val r = all[f.last].let { it.x + half(it) } + PAD; val top = -PAD - t.height
            pen.rect(l, top, r - l, low + PAD - top, Ink.Part, Ink.Faint); f.title?.let { pen.write(it, (l + r - t.width) / 2, top + 4, Ink.Quiet) } } }
        pen.under { tints.forEach { it() } }
        pen.under { for (w in all) pen.line(w.x, w.from, w.x, if (ends[w.number] >= 0) ends[w.number] else y, Ink.Faint, 1f, Stroke.Dashed) }
        pen.under { bars.forEach { it() } }
    }

    private fun active(w: Who, from: Float, to: Float, deep: Int, pen: Pen) = pen.rect(w.x - BUSY / 2 + deep * BUSY / 2, from, BUSY, max(to - from, 6f))

    private fun person(x: Float, y: Float, pen: Pen) {
        pen.circle(x, y + 6, 5f, Ink.Box, Ink.Line, 1.4f)
        pen.line(x, y + 11, x, y + 21, wide = 1.4f); pen.line(x - 8, y + 15, x + 8, y + 15, wide = 1.4f); pen.line(x, y + 21, x - 6, y + 29, wide = 1.4f); pen.line(x, y + 21, x + 6, y + 29, wide = 1.4f)
    }

    /** Where a name and where what is said is broken: names stay narrow, since every one widens the whole. */
    private const val NAME = 140f
    private const val SAID = 220f
    /** Room in a box, beside the words and over them; the least width of one, so that a name of two letters is a box still; between two of them, and in a frame. */
    private const val SIDE = 12f
    private const val TOP = 7f
    private const val LEAST = 64f
    private const val APART = 20f
    private const val PAD = 10f
    /** Down from one thing to the next. */
    private const val GAP = 12f
    /** A person as high as two lines of a name; the strip of who is at work, seen on both sides of its line; a line that leads back to its own, clear of that strip. */
    private const val PERSON = 32f
    private const val BUSY = 10f
    private const val LOOP = 26f
    private const val LOOP_HIGH = 18f
    /** More messages than these fill a phone's height: the names above are out of sight at the end. */
    private const val LONG = 12
}
