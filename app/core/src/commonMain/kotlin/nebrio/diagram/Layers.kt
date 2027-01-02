package nebrio.diagram

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.sqrt

/**
 * Lays out a [Graph] in rows: what leads to a thing stands before it, lines cross as seldom as can be found, and nothing
 * lies on anything else. A frame round some boxes is a stretch of rows of its own that no other box or line gets into.
 * Everything is reckoned in two directions, `down` the rows and `along` them; only the pen knows which of them is up.
 */
internal class Layers(private val g: Graph, private val pen: Pen) {
    private val watch = pen.watch

    /** A place in a row: a box, a frame laid out by itself, a line passing through, or a line's words. */
    private class Spot(val box: Box?, val inner: Laid?, var group: Group?) {
        var row = 0; var place = 0
        /** Its reach along the row to either side of its middle, and half its height across it. */
        var before = 0; var after = 0; var half = 0
        var along = 0f; var down = 0f
        val up = ArrayList<Spot>(2); val below = ArrayList<Spot>(2)
        var label: Tie? = null
        /** Of a line passing through: from how many pieces it is made. */
        var pieces = 1
        val loops = ArrayList<Tie>(0)
        var want = 0.0
        val isBox get() = box != null || inner != null
    }
    private class Path(val tie: Tie, val turned: Boolean, val spots: List<Spot>, val fromGroup: Group?, val toGroup: Group?)
    /** A finished layout: its size, and how to draw it with its corner somewhere. */
    private class Laid(val width: Float, val height: Float, val group: Group?, val draw: (Float, Float) -> Unit)

    fun draw() { val all = lay(null, g.way); all.draw(0f, 0f) }

    private val extents = HashMap<Box, Extent>()
    private fun extent(b: Box, across: Boolean = false): Extent = extents.getOrPut(b) { Boxes.extent(b, across, pen).let { e ->
        // A line's end words stand beside those of its neighbours: this keeps them from touching.
        val ends = g.ties.maxOfOrNull { t -> watch.step(); maxOf(if (t.from == b.id) pen.size(t.startLabel).width else 0f, if (t.to == b.id) pen.size(t.endLabel).width else 0f) } ?: 0f
        if (ends == 0f) e else { val n = maxOf(g.ties.count { it.from == b.id }, g.ties.count { it.to == b.id }); val need = n * (ends + WORDS_APART)
            if (across) Extent(e.width, maxOf(e.height, n * (pen.size(g.ties.firstNotNullOf { it.startLabel ?: it.endLabel }).height + WORDS_APART))) else Extent(maxOf(e.width, need), e.height) }
    } }

    /** Whether [group] can be laid out by itself, in its own direction: only when no line leads into it from outside. */
    private fun apart(group: Group, way: Way): Boolean {
        val own = group.way ?: return false
        if (own == way) return false
        return g.ties.none { t -> watch.step(); inside(t.from, group) != inside(t.to, group) }
    }
    /** Strictly inside: a line to the frame itself doesn't lead into it. */
    private fun inside(id: String, group: Group): Boolean = g.boxes[id]?.group?.within(group) ?: g.groups[id]?.let { it !== group && it.within(group) } ?: false

    private fun lay(scope: Group?, way: Way): Laid {
        val across = way.across
        // ---- what stands here
        val spots = ArrayList<Spot>()
        val byBox = HashMap<String, Spot>()
        val alone = g.groups.values.filter { it !== scope && (scope == null || it.within(scope)) && apart(it, wayOfParent(it, way, scope)) }
        val outer = alone.filter { a -> alone.none { it !== a && a.within(it) } }
        fun hidden(b: Group?): Group? = b?.let { x -> outer.firstOrNull { x.within(it) } }
        for (a in outer) { val laid = lay(a, a.way!!); val s = Spot(null, laid, a.parent?.takeIf { it !== scope }); byBox[a.id] = s; spots += s
            measure(s, laid.width, laid.height, across) }
        for (b in g.boxes.values) { watch.step()
            if (scope != null && b.group?.within(scope) != true || hidden(b.group) != null) continue
            val s = Spot(b, null, b.group?.takeIf { it !== scope }); byBox[b.id] = s; spots += s
            val e = extent(b, across); measure(s, e.width, e.height, across)
        }
        val groups = g.groups.values.filter { it !== scope && (scope == null || it.within(scope)) && hidden(it) == null }
        val ties = g.ties.filter { t -> watch.step(); val f = t.from; (byBox[f] != null || groups.any { it.id == f }) && (byBox[t.to] != null || groups.any { it.id == t.to }) }

        // ---- which box stands for a frame a line leads to: one where the frame begins, or ends
        fun ofGroup(id: String, start: Boolean): Pair<Spot, Group>? {
            val gr = groups.firstOrNull { it.id == id } ?: return null
            val own = spots.filter { it.group?.within(gr) == true }
            if (own.isEmpty()) throw NotUnderstood()
            val best = if (start) own.lastOrNull { s -> ties.none { t -> watch.step(); byBox[t.from] === s && byBox[t.to] in own } } ?: own.last()
                else own.firstOrNull { s -> ties.none { t -> watch.step(); byBox[t.to] === s && byBox[t.from] in own } } ?: own.first()
            return best to gr
        }
        class End(val tie: Tie, val from: Spot, val to: Spot, val fromGroup: Group?, val toGroup: Group?)
        val ends = ArrayList<End>()
        for (t in ties) {
            val f = byBox[t.from]?.let { it to null } ?: ofGroup(t.from, true)!!
            val to = byBox[t.to]?.let { it to null } ?: ofGroup(t.to, false)!!
            if (f.first === to.first) { if (f.second == null && to.second == null && !t.hidden) { f.first.loops += t; val w = pen.size(t.label); val room = LOOP + if (w.width > 0) 4 + (if (across) w.height else w.width) else 0f
                f.first.after += ceil(room).toInt() } else if (!t.hidden) throw NotUnderstood(); continue }
            // A line between a frame and what is in it has nowhere to go.
            if (f.second?.let { to.first.group?.within(it) } == true || to.second?.let { f.first.group?.within(it) } == true) throw NotUnderstood()
            ends += End(t, f.first, to.first, f.second, to.second)
        }

        // ---- no circles: a line that leads back to where one came from is turned while the rows are made
        for ((i, s) in spots.withIndex()) s.place = i
        val next = Array(spots.size) { ArrayList<Pair<Int, Int>>(2) }
        ends.forEachIndexed { i, e -> next[e.from.place] += e.to.place to i }
        val turned = BooleanArray(ends.size)
        val state = ByteArray(spots.size)
        val fed = BooleanArray(spots.size); for (e in ends) fed[e.to.place] = true
        for (root in spots.indices.sortedBy { fed[it] }) {
            if (state[root] != 0.toByte()) continue
            val stack = ArrayList<IntArray>(); stack += intArrayOf(root, 0); state[root] = 1
            while (stack.isNotEmpty()) { watch.step()
                val top = stack.last()
                if (top[1] == next[top[0]].size) { state[top[0]] = 2; stack.removeAt(stack.size - 1); continue }
                val (to, e) = next[top[0]][top[1]++]
                when (state[to].toInt()) { 0 -> { state[to] = 1; stack += intArrayOf(to, 0) }; 1 -> turned[e] = true }
            }
        }

        // ---- a frame a line leads to or from lies whole above or whole below the other end, so that the line and its words are seen
        val framed = ends.indices.filter { ends[it].fromGroup != null || ends[it].toGroup != null }
        val whole = ArrayList<Triple<Int, List<Int>, List<Int>>>()
        if (framed.isNotEmpty()) {
            /** What stands below each: its place and the line that says so; past the spots, one place for each frame's line. */
            val lower = ArrayList<ArrayList<Pair<Int, Int>>>(); for (s in spots) lower += ArrayList<Pair<Int, Int>>(2)
            ends.forEachIndexed { i, e -> val (a, b) = if (turned[i]) e.to to e.from else e.from to e.to; lower[a.place] += b.place to i }
            fun all(s: Spot, gr: Group?) = if (gr == null) listOf(s.place) else spots.filter { watch.step(); it.group?.within(gr) == true }.map { it.place }
            fun leads(from: List<Int>, to: List<Int>, but: Int): Boolean { val goal = to.toHashSet(); val seen = HashSet(from); val stack = ArrayList(from)
                while (stack.isNotEmpty()) { watch.step(); val at = stack.removeAt(stack.size - 1); if (at in goal) return true; for ((n, i) in lower[at]) if (i != but && seen.add(n)) stack += n }
                return false }
            for (i in framed) { val e = ends[i]; val f = all(e.from, e.fromGroup); val t = all(e.to, e.toGroup)
                if (if (turned[i]) leads(f, t, i) else leads(t, f, i)) { turned[i] = !turned[i]; if (if (turned[i]) leads(f, t, i) else leads(t, f, i)) throw NotUnderstood() }
                val (a, b) = if (turned[i]) t to f else f to t
                val rep = (if (turned[i]) e.to else e.from).place; val low = (if (turned[i]) e.from else e.to).place
                for (l in lower) l.removeAll { it.second == i }
                lower[rep] += low to i
                val own = lower.size; lower += ArrayList(b.map { it to i }); for (s in a) lower[s] += own to i
                whole += Triple(i, a, b)
            }
        }

        // ---- the rows; with words on any line there is a row for them between every two
        val worded = ends.any { it.tie.label != null }
        val by = if (worded) 2 else 1
        val rows = Simplex(spots.size + 1 + whole.size, watch)
        for (i in 1..spots.size + whole.size) rows.edge(0, i, 0, 0)
        whole.forEachIndexed { k, (i, a, b) -> val own = spots.size + 1 + k; for (s in a) rows.edge(s + 1, own, ends[i].tie.long * by, 0); for (s in b) rows.edge(own, s + 1, 0, 0) }
        ends.forEachIndexed { i, e -> val (a, b) = if (turned[i]) e.to to e.from else e.from to e.to; rows.edge(a.place + 1, b.place + 1, e.tie.long * by, 1) }
        val row = rows.solve()
        val top = spots.indices.minOfOrNull { row[it + 1] } ?: 0
        for (i in spots.indices) spots[i].row = row[i + 1] - top

        val span = HashMap<Group, IntArray>()
        for (s in spots) { var p = s.group; while (p != null && p !== scope) { val r = span.getOrPut(p) { intArrayOf(s.row, s.row) }; r[0] = minOf(r[0], s.row); r[1] = maxOf(r[1], s.row); p = p.parent } }

        // ---- a line over more than one row passes through a place of its own in each
        val paths = ArrayList<Path>()
        ends.forEachIndexed { i, e ->
            val (a, b) = if (turned[i]) e.to to e.from else e.from to e.to
            var both = a.group; while (both != null && b.group?.within(both) != true) both = both.parent?.takeIf { it !== scope }
            val chain = ArrayList<Spot>(); chain += a
            val upper = (if (turned[i]) e.toGroup else e.fromGroup)?.let { span.getValue(it)[1] } ?: a.row; val under = (if (turned[i]) e.fromGroup else e.toGroup)?.let { span.getValue(it)[0] } ?: b.row
            val middle = if (e.tie.label != null) (upper + under) / 2 else -1
            for (r in a.row + 1 until b.row) { watch.thing()
                var home = both
                var p = a.group; while (p != null && p !== both) { if (span.getValue(p)[1] >= r) { home = p; break }; p = p.parent?.takeIf { it !== scope } }
                if (home === both) { p = b.group; while (p != null && p !== both) { if (span.getValue(p)[0] <= r) { home = p; break }; p = p.parent?.takeIf { it !== scope } } }
                val s = Spot(null, null, home); s.row = r; s.pieces = b.row - a.row
                if (r == middle) { s.label = e.tie; val w = pen.size(e.tie.label); measure(s, w.width + 6, w.height + 4, across) } else { s.before = 2; s.after = 2 }
                spots += s; chain += s
            }
            chain += b
            for (k in 1 until chain.size) { chain[k - 1].below += chain[k]; chain[k].up += chain[k - 1] }
            paths += Path(e.tie, turned[i], chain, if (turned[i]) e.toGroup else e.fromGroup, if (turned[i]) e.fromGroup else e.toGroup)
        }

        // A frame keeps its room in a row where nothing of it stands, too.
        for (gr in groups.sortedByDescending { it.deep }) { val (lo, hi) = span[gr] ?: continue
            val has = BooleanArray(hi + 1); for (s in spots) { watch.step(); if (s.row in lo..hi && s.group?.within(gr) == true) has[s.row] = true }
            for (r in lo..hi) if (!has[r]) { watch.thing(); spots += Spot(null, null, gr).also { it.row = r } } }

        val count = (spots.maxOfOrNull { it.row } ?: 0) + 1
        val order = Array(count) { ArrayList<Spot>() }
        for (s in spots) order[s.row] += s
        arrange(order, groups, span, scope)
        along(order, groups, scope, across)

        // ---- where each row lies
        val high = FloatArray(count) { r -> order[r].maxOfOrNull { it.half } ?.toFloat() ?: 0f }
        val topOf = FloatArray(count); val bottomOf = FloatArray(count)
        val head = groups.associateWith { gr -> if (across) 0f else pen.size(gr.title).height.let { if (it > 0) it + 4 else 0f } }
        // The title stands above what it names, whichever way the rows go.
        fun before(gr: Group) = PAD + if (way == Way.Down) head.getValue(gr) else 0f
        val more = HashMap<Group, Float>()
        fun after(gr: Group) = PAD + (if (way == Way.Up) head.getValue(gr) else 0f) + (more[gr] ?: 0f)
        val inner = groups.sortedByDescending { it.deep }
        val from = HashMap<Group, Float>(); val to = HashMap<Group, Float>()
        val endWords = ends.maxOfOrNull { e -> maxOf(pen.size(e.tie.startLabel).let { if (across) it.width else it.height }, pen.size(e.tie.endLabel).let { if (across) it.width else it.height }) } ?: 0f
        val gap = (ROWS_APART + if (endWords > 0) 2 * endWords else 0f) / by
        fun rowsDown() {
            val startExtra = HashMap<Group, Float>(); val endExtra = HashMap<Group, Float>()
            val atStart = FloatArray(count); val atEnd = FloatArray(count)
            for (gr in inner) { val (lo, hi) = span[gr] ?: continue
                val s = before(gr) + (inner.filter { it.parent === gr && span[it]?.get(0) == lo }.maxOfOrNull { startExtra.getValue(it) } ?: 0f)
                val e = after(gr) + (inner.filter { it.parent === gr && span[it]?.get(1) == hi }.maxOfOrNull { endExtra.getValue(it) } ?: 0f)
                startExtra[gr] = s; endExtra[gr] = e; atStart[lo] = maxOf(atStart[lo], s); atEnd[hi] = maxOf(atEnd[hi], e); watch.step()
            }
            var y = 0f
            for (r in 0 until count) { y += atStart[r]; topOf[r] = y; y += 2 * high[r]; bottomOf[r] = y; y += atEnd[r] + gap }
            for (gr in inner) { val (lo, hi) = span[gr] ?: continue; from[gr] = topOf[lo] - startExtra.getValue(gr); to[gr] = bottomOf[hi] + endExtra.getValue(gr) }
        }
        rowsDown()
        if (across) for (gr in inner) { if (span[gr] == null) continue; val need = pen.size(gr.title).width + 2 * PAD; val has = to.getValue(gr) - from.getValue(gr); if (need > has) { more[gr] = need - has; rowsDown() } }
        for (s in spots) s.down = (topOf[s.row] + bottomOf[s.row]) / 2

        val wide = (spots.maxOfOrNull { it.along + it.after } ?: 0f).let { w -> maxOf(w, groups.maxOfOrNull { right[it] ?: 0f } ?: 0f) }
        val left0 = minOf(spots.minOfOrNull { it.along - it.before } ?: 0f, groups.minOfOrNull { left[it] ?: Float.MAX_VALUE } ?: 0f)
        val deepest = (spots.maxOfOrNull { bottomOf[it.row] } ?: 0f).let { d -> maxOf(d, groups.maxOfOrNull { to[it] ?: 0f } ?: 0f) }
        val lefts = HashMap(left); val rights = HashMap(right)
        val w = if (across) deepest else wide - left0; val h = if (across) wide - left0 else deepest

        // The scope's own frame, when it is laid out by itself.
        val title = pen.size(scope?.title); val pad = if (scope == null) 0f else PAD; val above = if (scope == null) 0f else PAD + if (title.height > 0) title.height + 4 else 0f
        val fullW = maxOf(w, title.width) + 2 * pad; val fullH = h + above + pad
        return Laid(fullW, fullH, scope) { x0, y0 ->
            if (scope != null) frame(scope, x0, y0, fullW, fullH)
            val ox = x0 + (fullW - w) / 2; val oy = y0 + above
            /** From rows and places to the page. */
            fun x(a: Float, d: Float) = ox + when (way) { Way.Right -> d; Way.Left -> deepest - d; else -> a - left0 }
            fun y(a: Float, d: Float) = oy + when (way) { Way.Down -> d; Way.Up -> deepest - d; else -> a - left0 }
            for (gr in groups.sortedBy { it.deep }) { if (span[gr] == null) continue
                val x1 = x(lefts.getValue(gr), from.getValue(gr)); val x2 = x(rights.getValue(gr), to.getValue(gr)); val y1 = y(lefts.getValue(gr), from.getValue(gr)); val y2 = y(rights.getValue(gr), to.getValue(gr))
                frame(gr, minOf(x1, x2), minOf(y1, y2), abs(x2 - x1), abs(y2 - y1)) }
            for (s in spots) { watch.step()
                val cx = x(s.along, s.down); val cy = y(s.along, s.down)
                s.box?.let { Boxes.draw(it, extent(it), cx, cy, across, pen) }
                s.inner?.let { it.draw(cx - it.width / 2, cy - it.height / 2) }
                for ((k, t) in s.loops.withIndex()) loop(s, t, k, ::x, ::y, across)
            }
            Ties(pen, way).draw(paths.filter { !it.tie.hidden }.map { p -> route(p, topOf, bottomOf, from, to, span, lefts, rights, across) }, ::x, ::y)
        }
    }

    private fun wayOfParent(group: Group, way: Way, scope: Group?): Way { var p = group.parent; while (p != null && p !== scope) { if (p.way != null && apart(p, wayOfParent(p, way, scope))) return p.way!!; p = p.parent }; return way }

    private fun measure(s: Spot, w: Float, h: Float, across: Boolean) {
        val along = ceil((if (across) h else w) / 2).toInt(); s.before = along; s.after = along; s.half = ceil((if (across) w else h) / 2).toInt()
    }

    private fun frame(group: Group, x: Float, y: Float, w: Float, h: Float) = pen.under {
        pen.rect(x, y, w, h, Ink.Part, Ink.Faint, group.stroke)
        group.title?.let { t -> val s = pen.size(t); pen.write(t, x + (w - s.width) / 2, y + PAD / 2 + 2, Ink.Quiet) }
    }

    /** A line from a box to itself, beside it. */
    private fun loop(s: Spot, t: Tie, k: Int, x: (Float, Float) -> Float, y: (Float, Float) -> Float, across: Boolean) {
        val e = extent(s.box ?: return); val side = (if (across) e.height else e.width) / 2; val reach = minOf(LOOP_HIGH, (if (across) e.width else e.height) / 4)
        val a = s.along + side - if (s.box.form == Form.Diamond || s.box.form == Form.Circle) side * 0.35f else 0f; val out = s.along + side + LOOP - 4
        // Several loops of one box stand beside one another, each with its words.
        val far = out + k * 6
        fun p(al: Float, d: Float) = x(al, d) to y(al, d)
        val (x1, y1) = p(a, s.down - reach); val (x2, y2) = p(far, s.down - reach); val (x3, y3) = p(far, s.down + reach); val (x4, y4) = p(a, s.down + reach)
        val back = pen.tip(t.end, x4, y4, x4 - x3, y4 - y3, t.wide)
        val n = sqrt((x4 - x3) * (x4 - x3) + (y4 - y3) * (y4 - y3)).coerceAtLeast(1f); val ex = x4 - (x4 - x3) / n * back; val ey = y4 - (y4 - y3) / n * back
        pen.outline(listOf(Step.To(x1, y1), Step.Curve(x2, y2, x2, y2, (x2 + x3) / 2, (y2 + y3) / 2), Step.Curve(x3, y3, x3, y3, ex, ey)), null, Ink.Line, t.wide, t.stroke)
        t.label?.let { l -> val m = pen.size(l); if (across) pen.write(l, (x1 + x4) / 2 - m.width / 2, maxOf(y2, y3) + 2, Ink.Quiet) else pen.write(l, far + (x1 - a) + 4, (y1 + y4) / 2 - m.height / 2, Ink.Quiet) }
    }

    // ---- the order within the rows

    private fun arrange(order: Array<ArrayList<Spot>>, groups: List<Group>, span: Map<Group, IntArray>, scope: Group?) {
        val children = HashMap<Group?, ArrayList<Group>>()
        for (gr in groups) if (span[gr] != null) children.getOrPut(gr.parent?.takeIf { it !== scope }) { ArrayList() } += gr
        val middle = HashMap<Group, Double>()
        val number = groups.withIndex().associate { it.value to it.index }

        /** The row [r] by what each wants, whole frames together; two frames stand in the same order in every row. */
        fun sort(r: Int) {
            val own = HashMap<Group?, ArrayList<Spot>>()
            for (s in order[r]) own.getOrPut(s.group) { ArrayList() } += s
            val out = ArrayList<Spot>(order[r].size)
            fun put(parent: Group?) {
                val items = ArrayList<Pair<Double, Any>>()
                own[parent]?.forEach { items += it.want to it }
                children[parent]?.forEach { c -> val (lo, hi) = span.getValue(c); if (r in lo..hi) items += middle.getValue(c) to c }
                watch.step()
                // Where two want the same place, frames come first, in the order of the source, then boxes as they stood.
                items.sortWith(compareBy({ it.first }, { val o = it.second; if (o is Group) number.getValue(o) else groups.size + (o as Spot).place }))
                for ((_, it) in items) if (it is Group) put(it) else out += it as Spot
            }
            put(null)
            for ((i, s) in out.withIndex()) s.place = i
            order[r].clear(); order[r] += out
        }
        fun middles() { for (gr in groups) if (span[gr] != null) { var sum = 0.0; var n = 0
            val (lo, hi) = span.getValue(gr); for (r in lo..hi) for (s in order[r]) { watch.step(); if (s.group?.within(gr) == true) { sum += s.want; n++ } }
            middle[gr] = if (n == 0) 0.0 else sum / n } }

        // At first as the source names them: each box is followed by what it leads to.
        var seen = 0
        val visited = HashSet<Spot>()
        for (first in order.flatMap { it }) {
            if (first.up.isNotEmpty() || first in visited) continue
            val stack = ArrayList<Spot>(); stack += first
            while (stack.isNotEmpty()) { watch.step(); val s = stack.removeAt(stack.size - 1); if (!visited.add(s)) continue; s.want = seen++.toDouble(); for (b in s.below.asReversed()) if (b !in visited) stack += b }
        }
        middles(); for (r in order.indices) sort(r)

        /** Each to the middle of what it hangs on in the rows gone through before its own: from the first row down, or from the last one up. */
        fun lean(down: Boolean) {
            for (s in order.asSequence().flatten()) s.want = s.place.toDouble()
            for (r in if (down) order.indices else order.indices.reversed()) for (s in order[r]) { watch.step()
                val near = if (down) s.up else s.below
                if (near.isNotEmpty()) s.want = near.sumOf { it.want } / near.size }
            middles(); for (r in order.indices) sort(r)
            swap(order)
        }

        swap(order)
        var best = order.map { it.toList() }; var least = crossings(order)
        // Down and up make one round, since a row has neighbours on both sides. A round that gains nothing is the last: so it ends by itself, crossings can't grow fewer for ever.
        while (least > 0) {
            val before = least
            for (down in listOf(true, false)) { lean(down); val now = crossings(order); if (now < least) { least = now; best = order.map { it.toList() } } }
            if (least == before) break
        }
        for (r in order.indices) { order[r].clear(); order[r] += best[r]; for ((i, s) in order[r].withIndex()) s.place = i }
    }

    /** Neighbours of one frame change places where fewer lines cross then, until no two are left that would gain by it: each change leaves fewer crossings, so there is an end. */
    private fun swap(order: Array<ArrayList<Spot>>) {
        fun cost(a: Spot, b: Spot): Int { var n = 0; for (x in a.up) for (y in b.up) { watch.step(); if (x.place > y.place) n++ }; for (x in a.below) for (y in b.below) { watch.step(); if (x.place > y.place) n++ }; return n }
        do { var changed = false
            for (row in order) for (i in 1 until row.size) { val a = row[i - 1]; val b = row[i]
                if (a.group !== b.group) continue
                if (cost(b, a) < cost(a, b)) { row[i - 1] = b; row[i] = a; b.place = i - 1; a.place = i; changed = true } }
        } while (changed)
    }

    private fun crossings(order: Array<ArrayList<Spot>>): Long {
        var all = 0L
        for (r in 0 until order.size - 1) {
            val ends = ArrayList<Int>()
            for (s in order[r]) for (b in s.below.map { it.place }.sorted()) ends += b
            // Counted with sums over a tree of places: every end that lies before one already passed is a crossing.
            val tree = IntArray(order[r + 1].size + 1)
            for ((i, e) in ends.withIndex()) { watch.step(); var before = 0; var k = e + 1; while (k > 0) { before += tree[k]; k -= k and -k }; all += i - before; k = e + 1; while (k < tree.size) { tree[k]++; k += k and -k } }
        }
        return all
    }

    // ---- the places within the rows

    private val left = HashMap<Group, Float>(); private val right = HashMap<Group, Float>()

    private fun along(order: Array<ArrayList<Spot>>, groups: List<Group>, scope: Group?, across: Boolean) {
        left.clear(); right.clear()
        val number = HashMap<Spot, Int>(); var n = 1
        for (row in order) for (s in row) number[s] = n++
        val l = HashMap<Group, Int>(); val r = HashMap<Group, Int>()
        val held = groups.filter { gr -> order.any { row -> row.any { it.group?.within(gr) == true } } }
        for (gr in held) { l[gr] = n++; r[gr] = n++ }
        val helpers = order.sumOf { row -> row.sumOf { it.below.size } }
        val s = Simplex(n + helpers, watch)
        for (v in 1 until n + helpers) s.edge(0, v, 0, 0)
        for (gr in held) { val t = pen.size(gr.title); s.edge(l.getValue(gr), r.getValue(gr), if (across) 0 else ceil(t.width).toInt() + 2 * PAD.toInt(), 2) }
        // Two frames beside one another in many rows ask for the same room in each: once is enough.
        val asked = HashSet<Triple<Int, Int, Int>>()
        fun apart(a: Int, b: Int, by: Int) { if (asked.add(Triple(a, b, by))) s.edge(a, b, by, 0) }
        for (row in order) {
            // Walks the row and the frames that open and close in it.
            val open = ArrayList<Group>()
            var last = 0; var lastReach = 0; var lastBox = false; var some = false
            fun step(to: Int, reach: Int, room: Int) { if (some) apart(last, to, lastReach + room + reach) else s.edge(0, to, reach, 0) }
            for (spot in row) {
                val home = ArrayList<Group>(); var p = spot.group; while (p != null && p !== scope) { home += p; p = p.parent }; home.reverse()
                while (open.isNotEmpty() && (open.size > home.size || open.last() !== home[open.size - 1])) { val c = open.removeAt(open.size - 1); step(r.getValue(c), 0, PAD.toInt()); last = r.getValue(c); lastReach = 0; lastBox = true }
                while (open.size < home.size) { val o = home[open.size]; val first = open.isEmpty() || last != l.getValue(open.last())
                    step(l.getValue(o), 0, if (first) APART else PAD.toInt()); open += o; last = l.getValue(o); lastReach = if (across) ceil(pen.size(o.title).height).toInt() + 4 else 0; lastBox = true; some = true }
                val v = number.getValue(spot); val firstInside = open.isNotEmpty() && last == l.getValue(open.last())
                step(v, spot.before, if (firstInside) PAD.toInt() else if (lastBox && (spot.isBox || spot.label != null)) APART else LINES_APART)
                last = v; lastReach = spot.after; lastBox = spot.isBox || spot.label != null; some = true
            }
            while (open.isNotEmpty()) { val c = open.removeAt(open.size - 1); step(r.getValue(c), 0, PAD.toInt()); last = r.getValue(c); lastReach = 0 }
        }
        var h = n
        for (row in order) for (a in row) for (b in a.below) {
            // The eye follows a long line from end to end: its middle pieces hold together as strongly as the line has pieces. Where it meets a box it may lean, as a short one does.
            val pull = if (a.isBox || b.isBox) 1 else a.pieces
            s.edge(h, number.getValue(a), 0, pull); s.edge(h, number.getValue(b), 0, pull); h++
        }
        val at = s.solve()
        for ((spot, v) in number) spot.along = at[v].toFloat()
        for (gr in held) { left[gr] = at[l.getValue(gr)].toFloat(); right[gr] = at[r.getValue(gr)].toFloat() }
    }

    // ---- the lines

    private fun route(p: Path, topOf: FloatArray, bottomOf: FloatArray, from: Map<Group, Float>, to: Map<Group, Float>, span: Map<Group, IntArray>, left: Map<Group, Float>, right: Map<Group, Float>, across: Boolean): Ties.Route {
        val a = p.spots.first(); val b = p.spots.last()
        val points = ArrayList<FloatArray>()
        val lo = p.fromGroup?.let { span.getValue(it)[1] } ?: a.row; val hi = p.toGroup?.let { span.getValue(it)[0] } ?: b.row
        for (s in p.spots.subList(1, p.spots.size - 1)) if (s.row in lo + 1 until hi) points += floatArrayOf(s.along, topOf[s.row], bottomOf[s.row])
        fun end(s: Spot, gr: Group?, low: Boolean, near: Spot): Ties.End {
            if (gr != null) return Ties.End(s, (if (points.isEmpty()) s.along else if (low) points.first()[0] else points.last()[0]).coerceIn(left.getValue(gr) + PAD, maxOf(left.getValue(gr) + PAD, right.getValue(gr) - PAD)), if (low) to.getValue(gr) else from.getValue(gr), null, null, 0f, 0f, near.along)
            val e = s.box?.let { extent(it) } ?: Extent(s.inner!!.width, s.inner.height)
            return Ties.End(s, s.along, if (low) bottomOf[s.row] else topOf[s.row], s.box, s.down, if (across) e.height else e.width, if (across) e.width else e.height, near.along)
        }
        val label = p.spots.firstOrNull { it.label != null }
        return Ties.Route(p.tie, p.turned, end(a, p.fromGroup, true, p.spots[1]), points, end(b, p.toGroup, false, p.spots[p.spots.size - 2]), label?.along, label?.down)
    }

    companion object {
        /** Between two rows: room for a line to turn, with an arrow of 9 and the words' line of 17 beside it. */
        const val ROWS_APART = 44f
        /** Between two boxes in a row: a line passes with as much room at either side as its arrow is wide. */
        const val APART = 26
        /** Between two lines, or a line and a box: far enough to follow one of them by eye. */
        const val LINES_APART = 14
        /** Between a frame and what is in it. */
        const val PAD = 12f
        /** How far a line that leads back to its own box stands out from it, and half its height. */
        const val LOOP = 24f
        const val LOOP_HIGH = 14f
        /** Between two words at the ends of lines side by side. */
        const val WORDS_APART = 10f
    }
}
