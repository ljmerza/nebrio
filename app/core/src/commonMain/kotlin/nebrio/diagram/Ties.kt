package nebrio.diagram

import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sqrt

/** The lines of a graph: where each leaves and arrives, its way past what lies between, and what stands at its ends. */
internal class Ties(private val pen: Pen, private val way: Way) {
    /** An end at [spot]: [along] the row, its row's near border [row], and the box it is on ([middle], [wide], [high] across and along the page's rows); no box: it ends at a frame. */
    class End(val spot: Any, /** Moved from the box's middle where several lines end beside one another. */ var along: Float, val row: Float, val box: Box?, val middle: Float?, val wide: Float, val high: Float, val near: Float) { val boxAlong = along }
    /** From the upper end [a] to the lower [b], through [points] (place, upper and lower border of their row). [turned]: the source has it from [b] to [a]. */
    class Route(val tie: Tie, val turned: Boolean, val a: End, val points: List<FloatArray>, val b: End, val labelAlong: Float?, val labelDown: Float?)

    fun draw(routes: List<Route>, x: (Float, Float) -> Float, y: (Float, Float) -> Float) {
        // The lines at one side of a box stand beside one another in the order they come from, so that none crosses at its end.
        for (upper in listOf(true, false)) for ((_, ends) in routes.map { it to if (upper) it.a else it.b }.filter { it.second.middle != null }.groupBy { it.second.spot }) {
            if (ends.size < 2) continue
            val e = ends[0].second; val sorted = ends.sortedBy { it.second.near }
            val said = ends.maxOf { (r, _) -> maxOf(endSize(r.tie.startLabel), endSize(r.tie.endLabel)) }
            val room = min(e.wide * (e.box?.let { Boxes.usable(it.form) } ?: 0.7f) / (ends.size - 1), maxOf(APART, if (said > 0) said + Layers.WORDS_APART else 0f))
            sorted.forEachIndexed { i, (_, one) -> pen.watch.step(); one.along += (i - (ends.size - 1) / 2f) * room }
        }
        val marks = ArrayList<() -> Unit>()
        for (r in routes) {
            pen.watch.step()
            val tipA = if (r.turned) r.tie.end else r.tie.start; val tipB = if (r.turned) r.tie.start else r.tie.end
            val a0 = border(r.a, true); val b0 = border(r.b, false)
            val a1 = a0 + long(tipA, r.tie.wide); val b1 = b0 - long(tipB, r.tie.wide)
            val steps = ArrayList<Step>()
            var cx = r.a.along; var cy = a1
            fun to(a: Float, d: Float) { steps += Step.To(x(a, d), y(a, d)); cx = a; cy = d }
            fun line(a: Float, d: Float) { if (a != cx || d != cy) { steps += Step.Line(x(a, d), y(a, d)); cx = a; cy = d } }
            fun bend(a: Float, d: Float) { if (abs(a - cx) < 0.5f) { line(a, d); return }; val m = (cy + d) / 2; steps += Step.Curve(x(cx, m), y(cx, m), x(a, m), y(a, m), x(a, d), y(a, d)); cx = a; cy = d }
            to(cx, cy)
            line(cx, maxOf(r.a.row, a1 + if (tipA == Tip.None) 0f else 3f))
            for (p in r.points) { bend(p[0], p[1]); line(p[0], p[2]) }
            bend(r.b.along, min(r.b.row, b1 - if (tipB == Tip.None) 0f else 3f)); line(r.b.along, b1)
            pen.outline(steps, null, Ink.Line, r.tie.wide, r.tie.stroke)
            marks += {
                mark(tipA, if (r.turned) r.tie.endLabel else r.tie.startLabel, r.a.along, a0, 1f, x, y, r.tie.wide)
                mark(tipB, if (r.turned) r.tie.startLabel else r.tie.endLabel, r.b.along, b0, -1f, x, y, r.tie.wide)
                r.tie.label?.let { l -> pen.writeAt(l, x(r.labelAlong!!, r.labelDown!!), y(r.labelAlong, r.labelDown), Ink.Words, ground = true) }
            }
        }
        marks.forEach { it() }
    }

    private fun endSize(w: DiagramWords?) = pen.size(w).let { if (way.across) it.height else it.width }

    private fun border(e: End, upper: Boolean): Float {
        val m = e.middle ?: return e.row
        val d = e.box?.let { Boxes.edge(it.form, e.along - e.boxAlong, e.wide, e.high, way.across, upper == (way == Way.Down || way == Way.Right)) } ?: (e.high / 2)
        return if (upper) m + d else m - d
    }

    /** The tip and the words at the end [a], [d], which is left in the direction [out] (down the rows or up). */
    private fun mark(tip: Tip, words: DiagramWords?, a: Float, d: Float, out: Float, x: (Float, Float) -> Float, y: (Float, Float) -> Float, wide: Float) {
        val px = x(a, d); val py = y(a, d); val dx = x(a, d + out) - px; val dy = y(a, d + out) - py
        pen.tip(tip, px, py, -dx, -dy, wide)
        val s = pen.size(words ?: return)
        if (abs(dy) > abs(dx)) pen.write(words, px + 8, if (dy > 0) py + 3 else py - s.height - 3, Ink.Quiet)
        else pen.write(words, if (dx > 0) px + 4 else px - s.width - 4, py - s.height - 4, Ink.Quiet)
    }

    companion object {
        /** Between two lines that end at the same side of a box: their arrows, 9 wide, stay apart. */
        const val APART = 16f
    }
}

/** The signs at a line's end, told apart by their form at a phone's size: each a little longer than the one before. The ring only says "none", and is small. */
private const val ARROW = 9f
private const val TRIANGLE = 12f
private const val RHOMB = 14f
private const val RING = 5f

/** How far a line stops before the thing it leads to, so that it doesn't show through its tip. */
internal fun long(tip: Tip, wide: Float): Float = when (tip) {
    Tip.Arrow -> ARROW + wide - 2; Tip.Hollow -> TRIANGLE; Tip.Diamond, Tip.FullDiamond -> RHOMB; Tip.Circle -> 2 * RING - 2; Tip.Ring -> 2 * RING + 2; else -> 0f
}

/** The tip of a line that arrives at [x], [y] in the direction [dx], [dy]. Gives back [long]. */
internal fun Pen.tip(tip: Tip, x: Float, y: Float, dx: Float, dy: Float, wide: Float): Float {
    val n = sqrt(dx * dx + dy * dy); if (n == 0f) return 0f
    val ux = dx / n; val uy = dy / n
    /** A point [back] before the end and [side] beside the line. */
    fun at(back: Float, side: Float) = (x - ux * back - uy * side) to (y - uy * back + ux * side)
    fun poly(vararg p: Pair<Float, Float>) = Pen.poly(*p.flatMap { listOf(it.first, it.second) }.toFloatArray())
    fun stroke(a: Pair<Float, Float>, b: Pair<Float, Float>) = line(a.first, a.second, b.first, b.second, Ink.Line, 1.2f)
    fun bar(back: Float) = stroke(at(back, -6f), at(back, 6f))
    fun ring(back: Float, r: Float, fill: Ink) { val c = at(back, 0f); circle(c.first, c.second, r, fill, Ink.Line, 1.2f) }
    fun foot() { stroke(at(11f, 0f), at(0f, -6f)); stroke(at(11f, 0f), at(0f, 6f)) }
    val half = ARROW / 2 + (wide - 1)
    when (tip) {
        Tip.None -> Unit
        Tip.Arrow -> outline(poly(at(0f, 0f), at(ARROW + wide, -half), at(ARROW + wide, half)), Ink.Line, null)
        Tip.Hollow -> outline(poly(at(0f, 0f), at(TRIANGLE, -6.5f), at(TRIANGLE, 6.5f)), Ink.Ground, Ink.Line, 1.2f)
        Tip.Diamond, Tip.FullDiamond -> outline(poly(at(0f, 0f), at(RHOMB / 2, -5f), at(RHOMB, 0f), at(RHOMB / 2, 5f)), if (tip == Tip.Diamond) Ink.Ground else Ink.Line, Ink.Line, 1.2f)
        Tip.Circle -> ring(RING - 1, RING - 1, Ink.Line)
        Tip.Ring -> ring(RING + 1, RING + 1, Ink.Ground)
        Tip.Cross -> { stroke(at(1f, -4f), at(9f, 4f)); stroke(at(1f, 4f), at(9f, -4f)) }
        Tip.Open -> { stroke(at(0f, 0f), at(ARROW, -5f)); stroke(at(0f, 0f), at(ARROW, 5f)) }
        Tip.OneOnly -> { bar(5f); bar(9f) }
        Tip.NoneOrOne -> { bar(5f); ring(12f, 4f, Ink.Ground) }
        Tip.OneOrMore -> { foot(); bar(14f) }
        Tip.NoneOrMore -> { foot(); ring(15f, 4f, Ink.Ground) }
    }
    return long(tip, wide)
}
