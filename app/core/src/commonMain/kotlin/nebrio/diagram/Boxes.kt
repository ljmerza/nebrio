package nebrio.diagram

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sqrt

/** The boxes of a graph: how large each is for its words, how it is drawn, and where its edge is for a line that ends there. */
internal object Boxes {
    /** Room between words and their outline. */
    private const val SIDE = 12f
    private const val TOP = 8f
    /** The least box: two letters in it still look like a box. */
    private const val LEAST = 36f
    /** How far a slanted, pointed or notched side goes in. */
    private const val SLANT = 12f
    /** Half the height of a barrel's lid. */
    private const val LID = 6f
    /** Round enough to be told from a box with corners at the size a phone shows it. */
    private const val CORNER = 8f
    /** The two dots a state begins and ends with, and the bar where ways part or meet. */
    private const val DOT = 7f
    /** As long as a box with a short word, so that three lines meet it side by side; and as thick as nothing else here. */
    private const val BAR_LONG = 72f
    private const val BAR_HIGH = 6f
    /** Between the cells of a line. */
    private const val CELLS = 12f

    fun extent(b: Box, across: Boolean, pen: Pen): Extent {
        val l = pen.size(b.label); val w = l.width; val h = l.height
        return when (b.form) {
            Form.Box, Form.Round -> Extent(max(w + 2 * SIDE, LEAST), h + 2 * TOP)
            Form.Pill -> Extent(max(w + 2 * SIDE + h / 2, LEAST), h + 2 * TOP)
            Form.Inside -> Extent(w + 2 * SIDE + 16, h + 2 * TOP)
            Form.Barrel -> Extent(max(w + 2 * SIDE, 48f), h + 2 * TOP + 3 * LID)
            Form.Circle -> { val d = max(hypot(w, h) + 12, LEAST); Extent(d, d) }
            Form.DoubleCircle -> { val d = max(hypot(w, h) + 20, LEAST + 8); Extent(d, d) }
            Form.Flag -> Extent(w + 2 * SIDE + SLANT, h + 2 * TOP)
            Form.Diamond -> if (w == 0f) Extent(28f, 28f) else { val all = 1.5f * w + h / 2 + 20; Extent(all, h / (1 - (w + 4) / all) + 8) }
            Form.Hexagon -> Extent(w + 2 * SIDE + SLANT, h + 2 * TOP)
            Form.LeanRight, Form.LeanLeft, Form.Trapeze, Form.TrapezeDown -> Extent(w + 2 * SIDE + 2 * SLANT, h + 2 * TOP)
            Form.Page -> Extent(w + 2 * SIDE, h + 2 * TOP)
            Form.Bare -> Extent(w + 8, h + 4)
            Form.Start -> Extent(2 * DOT, 2 * DOT)
            Form.End -> Extent(2 * DOT + 6, 2 * DOT + 6)
            Form.Bar -> if (across) Extent(BAR_HIGH, BAR_LONG) else Extent(BAR_LONG, BAR_HIGH)
            Form.Parts -> parts(b, pen)
        }
    }

    private fun columns(b: Box, pen: Pen): FloatArray {
        val n = b.parts.maxOfOrNull { p -> p.maxOfOrNull { it.size } ?: 0 } ?: 0
        val c = FloatArray(n)
        for (p in b.parts) for (line in p) line.forEachIndexed { i, w -> pen.watch.step(); c[i] = max(c[i], pen.size(w).width) }
        return c
    }
    private fun lineHigh(line: List<DiagramWords>, pen: Pen) = line.maxOfOrNull { pen.size(it).height } ?: 0f

    private fun parts(b: Box, pen: Pen): Extent {
        val c = columns(b, pen); val l = pen.size(b.label); val k = pen.size(b.kind)
        val w = max(max(l.width, k.width), c.sum() + max(0, c.count { it > 0 } - 1) * CELLS) + 2 * SIDE
        var h = l.height + k.height + 2 * TOP
        for (p in b.parts) h += TOP + p.sumOf { lineHigh(it, pen).toDouble() }.toFloat() + if (p.isEmpty()) 0f else TOP / 2
        return Extent(max(w, 64f), h)
    }

    /** [b] with its middle at [x], [y]. */
    fun draw(b: Box, e: Extent, x: Float, y: Float, across: Boolean, pen: Pen) {
        val w = e.width; val h = e.height; val l = x - w / 2; val t = y - h / 2; val r = x + w / 2; val o = y + h / 2
        fun words(dx: Float = 0f, dy: Float = 0f) { b.label?.let { pen.writeAt(it, x + dx, y + dy) } }
        when (b.form) {
            Form.Box -> { pen.rect(l, t, w, h); words() }
            Form.Round -> { pen.outline(Pen.rounded(l, t, w, h, CORNER), Ink.Box); words() }
            Form.Pill -> { pen.outline(Pen.rounded(l, t, w, h, h / 2), Ink.Box); words() }
            Form.Inside -> { pen.rect(l, t, w, h); pen.line(l + 8, t, l + 8, o); pen.line(r - 8, t, r - 8, o); words() }
            Form.Barrel -> { val rx = w / 2; val k = rx * 0.5523f; val q = LID * 0.5523f; val a = t + LID; val z = o - LID
                pen.outline(listOf(Step.To(l, a), Step.Curve(l, a - q, x - k, t, x, t), Step.Curve(x + k, t, r, a - q, r, a), Step.Line(r, z), Step.Curve(r, z + q, x + k, o, x, o), Step.Curve(x - k, o, l, z + q, l, z), Step.Close), Ink.Box)
                pen.outline(listOf(Step.To(l, a), Step.Curve(l, a + q, x - k, a + LID, x, a + LID), Step.Curve(x + k, a + LID, r, a + q, r, a))); words(dy = LID / 2) }
            Form.Circle -> { pen.circle(x, y, w / 2); words() }
            Form.DoubleCircle -> { pen.circle(x, y, w / 2); pen.circle(x, y, w / 2 - 4, null); words() }
            Form.Flag -> { pen.outline(Pen.poly(l, t, r, t, r, o, l, o, l + SLANT, y), Ink.Box); words(SLANT / 2) }
            Form.Diamond -> { pen.outline(Pen.poly(x, t, r, y, x, o, l, y), Ink.Box); words() }
            Form.Hexagon -> { pen.outline(Pen.poly(l + SLANT, t, r - SLANT, t, r, y, r - SLANT, o, l + SLANT, o, l, y), Ink.Box); words() }
            Form.LeanRight -> { pen.outline(Pen.poly(l + SLANT, t, r, t, r - SLANT, o, l, o), Ink.Box); words() }
            Form.LeanLeft -> { pen.outline(Pen.poly(l, t, r - SLANT, t, r, o, l + SLANT, o), Ink.Box); words() }
            Form.Trapeze -> { pen.outline(Pen.poly(l + SLANT, t, r - SLANT, t, r, o, l, o), Ink.Box); words() }
            Form.TrapezeDown -> { pen.outline(Pen.poly(l, t, r, t, r - SLANT, o, l + SLANT, o), Ink.Box); words() }
            Form.Page -> { pen.outline(Pen.poly(l, t, r - 9, t, r, t + 9, r, o, l, o), Ink.Part, Ink.Faint); pen.outline(listOf(Step.To(r - 9, t), Step.Line(r - 9, t + 9), Step.Line(r, t + 9)), line = Ink.Faint); words() }
            Form.Bare -> words()
            Form.Start -> pen.circle(x, y, DOT, Ink.Words, null)
            Form.End -> { pen.circle(x, y, DOT + 2.5f, null, Ink.Words, 1.2f); pen.circle(x, y, DOT - 1.5f, Ink.Words, null) }
            Form.Bar -> pen.rect(l, t, w, h, Ink.Words, null)
            Form.Parts -> {
                pen.rect(l, t, w, h)
                var at = t + TOP
                b.kind?.let { pen.write(it, x - pen.size(it).width / 2, at, Ink.Quiet); at += pen.size(it).height }
                b.label?.let { pen.write(it, x - pen.size(it).width / 2, at); at += pen.size(it).height }
                at += TOP
                val c = columns(b, pen)
                for (p in b.parts) {
                    pen.line(l, at, r, at); at += TOP / 2
                    for (line in p) { var cx = l + SIDE
                        line.forEachIndexed { i, cell -> pen.write(cell, cx, at, if (i == 0 && line.size > 1) Ink.Quiet else Ink.Words); if (c[i] > 0) cx += c[i] + CELLS }
                        at += lineHigh(line, pen) }
                    at += TOP / 2 + if (p.isEmpty()) 0f else TOP / 2
                }
            }
        }
    }

    /** The part of a side lines may end on, so that none hangs in the air beside a point or a round. */
    fun usable(f: Form): Float = when (f) { Form.Diamond, Form.Circle, Form.DoubleCircle -> 0.4f; Form.Start, Form.End -> 0f; Form.Bar -> 0.85f; Form.Pill, Form.Hexagon, Form.Flag -> 0.5f; else -> 0.7f }

    /**
     * How far the edge is from the middle, across the rows, at [off] from the middle along them. [along] and [down] are the box's
     * sizes in these two directions, [forward]: the side at the right or below.
     */
    fun edge(f: Form, off: Float, along: Float, down: Float, across: Boolean, forward: Boolean): Float {
        val a = along / 2; val d = down / 2; val part = if (a == 0f) 0f else (off / a).coerceIn(-1f, 1f)
        return when (f) {
            Form.Diamond -> d * (1 - abs(part))
            Form.Circle, Form.DoubleCircle, Form.Start, Form.End -> d * sqrt(1 - part * part)
            Form.Barrel -> if (across) d else d - LID * (1 - sqrt(1 - part * part))
            Form.Pill -> if (across) d - a + sqrt(max(0f, a * a - off * off)) else d
            Form.Hexagon -> if (across) d - SLANT * abs(part) else d
            Form.Flag -> if (across && !forward) d - SLANT * (1 - abs(part)) else d
            Form.LeanRight -> if (across) d - SLANT * (if (forward) 1 + part else 1 - part) / 2 else d
            Form.LeanLeft -> if (across) d - SLANT * (if (forward) 1 - part else 1 + part) / 2 else d
            Form.Trapeze -> if (across) d - SLANT * (1 - part) / 2 else d
            Form.TrapezeDown -> if (across) d - SLANT * (1 + part) / 2 else d
            else -> d
        }
    }
}
