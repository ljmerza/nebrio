package nebrio.diagram

// What a diagram is once it is laid out: outlines and words with their places, in the look's units (dp). It names no
// colour and no font, only what each thing is for; the look has both. Nothing in it can be pressed, opened or run.

/** The bounds of a drawing (DESIGN §10.28): past either of them a diagram is shown as its text. */
object DiagramBounds {
    /** The most characters a diagram's source may have: a diagram of 200 boxes has under 10,000. */
    const val CHARACTERS = 20_000
    /** The longest reading, measuring and laying out may take together, in ms: as long as one waits without a word. */
    const val DRAWING = 2_000L
    /**
     * The most things (boxes, lines, pieces of a long line) a drawing may be made of. 20,000 characters name about 3,000
     * lines between boxes; only `&` and very long lines make more of them, and those would fill the memory before the time is up.
     */
    const val THINGS = 20_000
    /** How deep boxes may stand in one another: each takes its margin from every side, so deeper ones have no room left on a phone. */
    const val DEEP = 12
}

/** What a line or a ground is for; the look gives each its colour. */
enum class Ink {
    /** The ground behind it all, for words that stand on a line. */ Ground,
    /** The ground of a box. */ Box,
    /** The ground of a part set apart: a heading, a block of steps. */ Part,
    /** A box's outline, a line between two of them. */ Line,
    /** A line that only helps the eye: a frame, a lifeline, a grid. */ Faint,
    Words,
    /** Words beside the matter: a kind, a number at an axis. */ Quiet,
    /** What the diagram itself marks: under way, chosen, a tag. */ Main,
}

enum class Stroke { Solid, Dashed, Dotted }

/** One stroke of an outline. */
sealed interface Step {
    data class To(val x: Float, val y: Float) : Step
    data class Line(val x: Float, val y: Float) : Step
    data class Curve(val x1: Float, val y1: Float, val x2: Float, val y2: Float, val x: Float, val y: Float) : Step
    data object Close : Step
}

/** Words to be measured before a diagram is laid out. [most]: how wide a line gets before it is broken. */
data class DiagramWords(val text: String, val type: Type, val most: Float, val middle: Boolean) {
    enum class Type { Plain, Strong, Code }
}

data class Extent(val width: Float, val height: Float)

sealed interface Figure {
    /** An outline, filled with [fill] or as the [series]th of a chart, and drawn round in [line]. */
    data class Outline(val steps: List<Step>, val fill: Ink?, val line: Ink?, val wide: Float = 1f, val stroke: Stroke = Stroke.Solid, val series: Int? = null) : Figure
    /** The line of the [series]th of a chart, from one of its places to the next. */
    data class Trace(val steps: List<Step>, val wide: Float, val series: Int) : Figure
    /** [words] with their upper left corner at [x], [y]. */
    data class Written(val words: DiagramWords, val x: Float, val y: Float, val ink: Ink) : Figure
}

/** A diagram ready to be drawn, [width] by [height]. */
class Drawing(val width: Float, val height: Float, val figures: List<Figure>)

/** The time ran out, there was too much of it, or nobody waits for it any more: the diagram stays text. */
internal class NotDrawn(why: String) : RuntimeException(why, null, false, false)

/** A line of the source this app doesn't understand: a drawing without it would say something else than the source, so there is none. */
internal class NotUnderstood : RuntimeException(null, null, false, false)

/**
 * Holds one drawing to its bounds: every loop over what a source names calls [step], so none can outlast [DiagramBounds.DRAWING]
 * or go on for somebody who has left ([wanted]). [now] in ms, from a clock that only goes forward.
 */
class Watch(private val now: () -> Long, private val wanted: () -> Boolean = { true }) {
    private val until = now() + DiagramBounds.DRAWING
    private var steps = 0
    private var things = 0

    val over: Boolean get() = now() >= until || !wanted()

    fun step() {
        // The clock is asked now and then: asking it costs more than a step does.
        if (steps++ and 63 == 0 && over) throw NotDrawn("time")
    }

    fun thing(n: Int = 1) {
        things += n
        if (things > DiagramBounds.THINGS) throw NotDrawn("many")
        step()
    }
}

/** What reading a source gives: the words to measure, and the way to lay it out once they are. */
class Diagram internal constructor(
    /** What kind it is and what it says, for who can't see it. */
    val spoken: String,
    val words: List<DiagramWords>,
    private val lay: (Pen) -> Unit,
) {
    /** Lays it out with the measured [sizes] (one for each of [words]); null: it can't be drawn within its bounds. */
    fun draw(sizes: Map<DiagramWords, Extent>, watch: Watch): Drawing? = try {
        Pen(sizes, watch).also(lay).drawing()
    } catch (_: NotDrawn) { null }
}

/** Collects the words of a diagram while it is read. */
internal class Book(val watch: Watch) {
    private val words = LinkedHashSet<DiagramWords>()
    val all: List<DiagramWords> get() = words.toList()

    fun plain(text: String, most: Float = WIDE, middle: Boolean = true) = add(text, DiagramWords.Type.Plain, most, middle)
    fun strong(text: String, most: Float = WIDE, middle: Boolean = true) = add(text, DiagramWords.Type.Strong, most, middle)
    fun code(text: String, most: Float = 2 * WIDE) = add(text, DiagramWords.Type.Code, most, false)
    private fun add(text: String, type: DiagramWords.Type, most: Float, middle: Boolean): DiagramWords { watch.thing(); return DiagramWords(text, type, most, middle).also { words += it } }

    companion object {
        /** Where a label is broken into lines: some 30 letters, a line read at a glance, and two such boxes fit side by side on a phone at two thirds of their size. */
        const val WIDE = 200f
    }
}

/** Puts figures on the page while a diagram is laid out, and keeps how large the page got. */
internal class Pen(private val sizes: Map<DiagramWords, Extent>, val watch: Watch) {
    private val under = ArrayList<Figure>()
    private val over = ArrayList<Figure>()
    private var left = Float.MAX_VALUE; private var top = Float.MAX_VALUE; private var right = 0f; private var bottom = 0f

    fun size(w: DiagramWords?): Extent = if (w == null) None else sizes[w] ?: error("not measured")

    private fun reach(x: Float, y: Float) { left = minOf(left, x); top = minOf(top, y); right = maxOf(right, x); bottom = maxOf(bottom, y) }
    private fun put(f: Figure) { watch.step(); over += f }

    /** What is put on the page by [draw] lies under everything else. */
    fun under(draw: () -> Unit) { val from = over.size; draw(); val new = over.subList(from, over.size); under += new; new.clear() }

    fun outline(steps: List<Step>, fill: Ink? = null, line: Ink? = Ink.Line, wide: Float = 1f, stroke: Stroke = Stroke.Solid, series: Int? = null) {
        reach(steps)
        put(Figure.Outline(steps, fill, line, wide, stroke, series))
    }

    fun trace(steps: List<Step>, series: Int) { reach(steps); put(Figure.Trace(steps, 2f, series)) }

    private fun reach(steps: List<Step>) {
        for (s in steps) when (s) {
            is Step.To -> reach(s.x, s.y); is Step.Line -> reach(s.x, s.y)
            is Step.Curve -> { reach(s.x1, s.y1); reach(s.x2, s.y2); reach(s.x, s.y) }
            Step.Close -> Unit
        }
    }

    fun rect(x: Float, y: Float, w: Float, h: Float, fill: Ink? = Ink.Box, line: Ink? = Ink.Line, stroke: Stroke = Stroke.Solid, series: Int? = null, wide: Float = 1f) =
        outline(poly(x, y, x + w, y, x + w, y + h, x, y + h), fill, line, wide, stroke, series)

    fun line(x: Float, y: Float, x2: Float, y2: Float, ink: Ink = Ink.Line, wide: Float = 1f, stroke: Stroke = Stroke.Solid) =
        outline(listOf(Step.To(x, y), Step.Line(x2, y2)), null, ink, wide, stroke)

    fun circle(x: Float, y: Float, r: Float, fill: Ink? = Ink.Box, line: Ink? = Ink.Line, wide: Float = 1f) = outline(oval(x, y, r, r), fill, line, wide)

    /** [w] with its upper left corner at [x], [y]; [ground] hides the line it stands on. */
    fun write(w: DiagramWords, x: Float, y: Float, ink: Ink = Ink.Words, ground: Boolean = false): Extent {
        val s = size(w)
        if (ground) rect(x - 2, y, s.width + 4, s.height, Ink.Ground, null)
        reach(x, y); reach(x + s.width, y + s.height)
        put(Figure.Written(w, x, y, ink))
        return s
    }

    /** [w] with its middle at [x], [y]; [ground] hides the line it stands on. */
    fun writeAt(w: DiagramWords, x: Float, y: Float, ink: Ink = Ink.Words, ground: Boolean = false) {
        val s = size(w)
        write(w, x - s.width / 2, y - s.height / 2, ink, ground)
    }

    /** The left, upper, right and lower end of what is drawn so far. */
    fun bounds(): FloatArray = if (left > right) floatArrayOf(0f, 0f, 0f, 0f) else floatArrayOf(left, top, right, bottom)

    fun drawing(): Drawing {
        val all = under + over
        if (all.isEmpty()) throw NotDrawn("nothing")
        val dx = MARGIN - left; val dy = MARGIN - top
        return Drawing(right - left + 2 * MARGIN, bottom - top + 2 * MARGIN, all.map { watch.step(); it.moved(dx, dy) })
    }

    private fun Figure.moved(dx: Float, dy: Float): Figure = when (this) {
        is Figure.Outline -> copy(steps = steps.moved(dx, dy))
        is Figure.Trace -> copy(steps = steps.moved(dx, dy))
        is Figure.Written -> copy(x = x + dx, y = y + dy)
    }

    companion object {
        val None = Extent(0f, 0f)
        /** Room round the whole: as much as a card keeps from its edge. */
        const val MARGIN = 12f
        /** A quarter of a circle by one curve: how far its handles reach, as a part of the radius. */
        private const val ROUND = 0.5523f

        fun poly(vararg at: Float): List<Step> = buildList {
            add(Step.To(at[0], at[1]))
            for (i in 2 until at.size step 2) add(Step.Line(at[i], at[i + 1]))
            add(Step.Close)
        }

        fun oval(x: Float, y: Float, rx: Float, ry: Float): List<Step> { val kx = rx * ROUND; val ky = ry * ROUND
            return listOf(Step.To(x + rx, y), Step.Curve(x + rx, y + ky, x + kx, y + ry, x, y + ry), Step.Curve(x - kx, y + ry, x - rx, y + ky, x - rx, y),
                Step.Curve(x - rx, y - ky, x - kx, y - ry, x, y - ry), Step.Curve(x + kx, y - ry, x + rx, y - ky, x + rx, y), Step.Close) }

        fun rounded(x: Float, y: Float, w: Float, h: Float, by: Float): List<Step> { val r = minOf(by, w / 2, h / 2); val k = r * (1 - ROUND); val x2 = x + w; val y2 = y + h
            return listOf(Step.To(x + r, y), Step.Line(x2 - r, y), Step.Curve(x2 - k, y, x2, y + k, x2, y + r), Step.Line(x2, y2 - r), Step.Curve(x2, y2 - k, x2 - k, y2, x2 - r, y2),
                Step.Line(x + r, y2), Step.Curve(x + k, y2, x, y2 - k, x, y2 - r), Step.Line(x, y + r), Step.Curve(x, y + k, x + k, y, x + r, y), Step.Close) }
    }
}

internal fun List<Step>.moved(dx: Float, dy: Float): List<Step> = map { s ->
    when (s) {
        is Step.To -> Step.To(s.x + dx, s.y + dy)
        is Step.Line -> Step.Line(s.x + dx, s.y + dy)
        is Step.Curve -> Step.Curve(s.x1 + dx, s.y1 + dy, s.x2 + dx, s.y2 + dy, s.x + dx, s.y + dy)
        Step.Close -> s
    }
}
