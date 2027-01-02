package nebrio.diagram

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.tan

private fun number(raw: String): Double? = raw.trim().toDoubleOrNull()?.takeIf { it.isFinite() && abs(it) < 1e15 }

/** A number as short as it can be said: no figures behind the point that say nothing. */
internal fun short(v: Double): String { val r = Math.round(v * 1000) / 1000.0; return if (r == floor(r)) r.toLong().toString() else r.toString() }

/** `pie`: shares of a whole, each with its name, its number and its part in hundredths beside it. */
internal object Shares {
    private val share = Regex("""^"([^"]*)"\s*:\s*(\S+)$""")

    fun read(s: Source, book: Book): Diagram {
        var first = s.first; val numbers = first.startsWith("showData"); if (numbers) first = first.removePrefix("showData").trim()
        if (first.startsWith("title ")) s.title(first) else if (first.isNotEmpty()) throw NotUnderstood()
        val all = s.said().filter { it != "showData" }.map { l -> s.watch.thing(); val m = share.matchEntire(l) ?: throw NotUnderstood(); val v = number(m.groupValues[2]) ?: throw NotUnderstood(); if (v < 0) throw NotUnderstood(); Labels.line(m.groupValues[1]) to v }
        val sum = all.sumOf { it.second }
        if (sum <= 0) throw NotUnderstood()
        val said = all.map { (n, v) -> val p = WordsDiagram.percent(Math.round(v / sum * 1000)); WordsDiagram.share(n, if (numbers) "$p (${short(v)})" else p) }
        val words = said.map { book.plain(it, middle = false) }
        val title = s.title?.let { book.strong(it, Diagrams.TITLE) }
        return Diagram(WordsDiagram.spoken(WordsDiagram.shares, s.heard, said), book.all) { pen ->
            var from = -PI / 2
            all.forEachIndexed { i, (_, v) -> pen.watch.step(); val by = v / sum * 2 * PI; if (v > 0) pen.outline(slice(from, by), null, Ink.Ground, 1.5f, series = i); from += by }
            // The names stand beside it, each with its sample: written on the slices, those of narrow ones would lie over one another.
            val high = words.sumOf { max(pen.size(it).height, SAMPLE).toDouble() + 6 }.toFloat()
            var y = -high / 2
            words.forEachIndexed { i, w -> val h = max(pen.size(w).height, SAMPLE); pen.rect(R + 20, y + (h - SAMPLE) / 2, SAMPLE, SAMPLE, null, null, series = i); pen.write(w, R + 20 + SAMPLE + 8, y + (h - pen.size(w).height) / 2); y += h + 6 }
            pen.title(title)
        }
    }

    private fun slice(from: Double, by: Double): List<Step> = buildList {
        fun x(a: Double) = (R * cos(a)).toFloat()
        fun y(a: Double) = (R * sin(a)).toFloat()
        if (by < 2 * PI - 1e-6) { add(Step.To(0f, 0f)); add(Step.Line(x(from), y(from))) } else add(Step.To(x(from), y(from)))
        // Each quarter at most is one curve.
        val n = max(1, kotlin.math.ceil(by / (PI / 2) - 1e-9).toInt()); val d = by / n; val k = 4.0 / 3 * tan(d / 4)
        for (i in 0 until n) { val a = from + i * d; val b = a + d
            add(Step.Curve((R * (cos(a) - k * sin(a))).toFloat(), (R * (sin(a) + k * cos(a))).toFloat(), (R * (cos(b) + k * sin(b))).toFloat(), (R * (sin(b) - k * cos(b))).toFloat(), x(b), y(b))) }
        add(Step.Close)
    }
    /** With what the colours mean beside it, it is as wide as a phone's page. */
    private const val R = 80f
    /** A little square of the colour, as high as the letters beside it. */
    private const val SAMPLE = 14f
}

/** `quadrantChart`: points in four fields. */
internal object Quadrants {
    private val point = Regex("""^(.+?)(?::::[\w-]+)?\s*:\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*](.*)$""")

    fun read(s: Source, book: Book): Diagram {
        val fields = arrayOfNulls<DiagramWords>(4); val ends = arrayOfNulls<DiagramWords>(4); val spoken = ArrayList<String>()
        val points = ArrayList<Triple<DiagramWords, Double, Double>>()
        for (l in s.said()) { s.watch.step()
            val low = l.lowercase()
            when {
                low.startsWith("x-axis ") || low.startsWith("y-axis ") -> { val (a, b) = (l.substring(7).split(Regex("""\s*-+>\s*"""), 2) + "").take(2); val at = if (low[0] == 'x') 0 else 2
                    ends[at] = book.plain(Labels.clean(a), HALF); if (Labels.clean(b).isNotEmpty()) ends[at + 1] = book.plain(Labels.clean(b), HALF) }
                low.matches(Regex("quadrant-[1-4] .*")) -> fields[low[9] - '1'] = book.strong(Labels.clean(l.substring(11)), HALF - 16)
                onlyLooks(l) -> Unit
                else -> { val m = point.matchEntire(l) ?: throw NotUnderstood(); s.watch.thing(); val x = number(m.groupValues[2]) ?: throw NotUnderstood(); val y = number(m.groupValues[3]) ?: throw NotUnderstood()
                    if (x !in 0.0..1.0 || y !in 0.0..1.0) throw NotUnderstood(); val n = Labels.line(m.groupValues[1]); points += Triple(book.plain(n, HALF), x, y)
                    val f = fields[if (y >= 0.5) (if (x >= 0.5) 0 else 1) else if (x >= 0.5) 3 else 2]?.text; spoken += if (f == null) "$n: ${short(x)}, ${short(y)}" else "$n: $f" }
            }
        }
        if (points.isEmpty() && fields.all { it == null }) throw NotUnderstood()
        val title = s.title?.let { book.strong(it, Diagrams.TITLE) }
        return Diagram(WordsDiagram.spoken(WordsDiagram.quadrants, s.heard, fields.mapNotNull { it?.text } + spoken), book.all) { pen ->
            val corner = listOf(HALF to 0f, 0f to 0f, 0f to HALF, HALF to HALF)
            corner.forEachIndexed { i, (x, y) -> pen.rect(x, y, HALF, HALF, if (i % 2 == 0) Ink.Box else Ink.Part, Ink.Faint)
                fields[i]?.let { w -> val z = pen.size(w); pen.write(w, x + (HALF - z.width) / 2, y + 8, Ink.Quiet) } }
            ends[0]?.let { w -> val z = pen.size(w); pen.write(w, if (ends[1] == null) HALF - z.width / 2 else (HALF - z.width) / 2, 2 * HALF + 6, Ink.Quiet) }
            ends[1]?.let { w -> val z = pen.size(w); pen.write(w, HALF + (HALF - z.width) / 2, 2 * HALF + 6, Ink.Quiet) }
            ends[2]?.let { w -> val z = pen.size(w); pen.write(w, -z.width - 8, if (ends[3] == null) HALF - z.height / 2 else 1.5f * HALF - z.height / 2, Ink.Quiet) }
            ends[3]?.let { w -> val z = pen.size(w); pen.write(w, -z.width - 8, HALF / 2 - z.height / 2, Ink.Quiet) }
            // A name goes to the side of its point where no other name or point lies.
            val taken = ArrayList<FloatArray>()
            fields.forEachIndexed { i, w -> if (w != null) { val z = pen.size(w); val (x, y) = corner[i]; taken += floatArrayOf(x + (HALF - z.width) / 2, y + 8, x + (HALF + z.width) / 2, y + 8 + z.height) } }
            val at = points.map { (w, x, y) -> Triple(w, (x * 2 * HALF).toFloat(), ((1 - y) * 2 * HALF).toFloat()) }
            for ((_, x, y) in at) { pen.circle(x, y, 4.5f, Ink.Main, Ink.Ground); taken += floatArrayOf(x - 5, y - 5, x + 5, y + 5) }
            for ((w, x, y) in at) { val z = pen.size(w)
                val places = listOf(x + 8 to y - z.height / 2, x - 8 - z.width to y - z.height / 2, x - z.width / 2 to y - 7 - z.height, x - z.width / 2 to y + 7, x + 6 to y + 5, x + 6 to y - 5 - z.height, x - 6 - z.width to y + 5, x - 6 - z.width to y - 5 - z.height)
                fun bad(p: Pair<Float, Float>) = 2 * taken.count { pen.watch.step(); p.first < it[2] && p.first + z.width > it[0] && p.second < it[3] && p.second + z.height > it[1] } + if (p.first < 0 || p.first + z.width > 2 * HALF) 2 else if (p.first < HALF + EDGE && p.first + z.width > HALF - EDGE) 1 else 0
                val p = places.minBy { bad(it) }; pen.write(w, p.first, p.second); taken += floatArrayOf(p.first, p.second, p.first + z.width, p.second + z.height) }
            pen.title(title)
        }
    }
    /** The four fields together are as wide as a phone's page. */
    private const val HALF = 160f
    /** A name keeps this far from the line between two fields, where it can. */
    private const val EDGE = 4f
}

/** `xychart`: columns and lines over the same places. One that is asked for lying down is drawn upright: it says the same. */
internal object Columns {
    private class Series(val line: Boolean, val name: String?, val values: List<Double>)
    private val series = Regex("""^(bar|line)\s*(?:"([^"]*)"|([^\["]+?))?\s*\[(.*)]$""")
    private val axis = Regex("""^([xy])-axis\s*(?:"([^"]*)"|([^\["]*?))?\s*(?:\[(.*)]|(-?[\d.]+)\s*-->\s*(-?[\d.]+))?$""")

    fun read(s: Source, book: Book): Diagram {
        if (s.first.isNotEmpty() && s.first !in setOf("horizontal", "vertical")) throw NotUnderstood()
        var places: List<String>? = null; var ends: Pair<Double, Double>? = null; var range: Pair<Double, Double>? = null; var under: String? = null; var beside: String? = null
        val all = ArrayList<Series>()
        for (l in s.said()) { s.watch.step()
            val v = series.matchEntire(l)
            if (v != null) { all += Series(v.groupValues[1] == "line", v.groupValues[2].ifEmpty { v.groupValues[3] }.trim().ifEmpty { null }?.let(Labels::line), v.groupValues[4].split(',').map { s.watch.thing(); number(it.trim().removePrefix("+")) ?: throw NotUnderstood() }); continue }
            val a = axis.matchEntire(l) ?: throw NotUnderstood()
            val g = a.groupValues; val name = Labels.clean(g[2].ifEmpty { g[3] }).ifEmpty { null }
            val span = if (g[5].isEmpty()) null else (number(g[5]) ?: throw NotUnderstood()) to (number(g[6]) ?: throw NotUnderstood())
            if (g[1] == "x") { under = name; ends = span; if (g[4].isNotEmpty()) places = quoted(g[4]).map(Labels::clean) } else { if (g[4].isNotEmpty()) throw NotUnderstood(); beside = name; range = span }
        }
        val n = max(places?.size ?: 0, all.maxOfOrNull { it.values.size } ?: throw NotUnderstood())
        if (n == 0 || places != null && places.size < n) throw NotUnderstood()
        val at: List<String> = places ?: List(n) { i -> ends?.let { (a, b) -> short(if (n == 1) a else a + (b - a) * i / (n - 1)) } ?: "${i + 1}" }
        val bars = all.filter { !it.line }; val values = all.flatMap { it.values }
        var low = range?.let { min(it.first, it.second) } ?: if (bars.isNotEmpty()) min(0.0, values.min()) else values.min(); var high = range?.let { max(it.first, it.second) } ?: values.max()
        // What lies outside the range that was asked for would be drawn over something else: the range gives way.
        low = min(low, values.min()); high = max(high, values.max()); if (high <= low) high = low + 1
        val step = nice((high - low) / 5); if (range == null) { low = floor(low / step) * step; high = kotlin.math.ceil(high / step) * step }
        val ticks = ArrayList<Pair<Double, DiagramWords>>(); var t = kotlin.math.ceil(low / step - 1e-9) * step; while (t <= high + step * 1e-6) { s.watch.step(); ticks += t to book.plain(short(t)); t += step }
        val wide = max(WIDE / n, max(16f, bars.size * 8f + 6f)); val names = at.map { book.plain(it, max(wide - 6, 60f)) }
        val lowerText = under?.let { book.plain(it, WIDE) }; val sideText = beside?.let { book.plain(it, WIDE) }
        val legend = if (all.size < 2 && all.none { it.name != null }) emptyList() else all.map { book.plain(it.name ?: "${if (it.line) WordsDiagram.line else WordsDiagram.bars} ${all.indexOf(it) + 1}", WIDE, middle = false) }
        val title = s.title?.let { book.strong(it, Diagrams.TITLE) }
        val spoken = at.indices.map { i -> at[i].replace('\n', ' ') + ": " + all.mapNotNull { c -> c.values.getOrNull(i)?.let { v -> (c.name?.let { "$it " } ?: "") + short(v) } }.joinToString(", ") }
        return Diagram(WordsDiagram.spoken(WordsDiagram.chart, s.heard, listOfNotNull(under, beside) + spoken), book.all) { pen ->
            val w = wide * n
            fun y(v: Double) = (HIGH * (1 - (v - low) / (high - low))).toFloat()
            for ((v, words) in ticks) { pen.line(0f, y(v), w, y(v), Ink.Faint); val z = pen.size(words); pen.write(words, -z.width - 6, y(v) - z.height / 2, Ink.Quiet) }
            val zero = y(0.0.coerceIn(low, high)); val room = (wide * 0.8f) / max(1, bars.size)
            bars.forEachIndexed { k, b -> b.values.forEachIndexed { i, v -> val a = min(y(v), zero); val o = max(y(v), zero); pen.rect(i * wide + wide * 0.1f + k * room, a, room, max(o - a, 1f), null, Ink.Ground, series = all.indexOf(b)) } }
            for (l in all) if (l.line) { val i = all.indexOf(l); val pts = l.values.mapIndexed { k, v -> (k + 0.5f) * wide to y(v) }
                // On the ground's colour, so that it is seen on a column of any colour, too.
                val way = pts.mapIndexed { k, (px, py) -> if (k == 0) Step.To(px, py) else Step.Line(px, py) }; pen.outline(way, null, Ink.Ground, 5f); pen.trace(way, i); for ((px, py) in pts) pen.outline(Pen.oval(px, py, 3f, 3f), null, Ink.Ground, series = i) }
            pen.line(0f, zero, w, zero)
            // Where the names have no room beside one another, only every second or third is said; the numbers stay in the text.
            val most = names.maxOf { pen.size(it).width }; val every = max(1, kotlin.math.ceil((most + 6) / wide).toInt()); var down = HIGH + 4; var deep = 0f
            names.forEachIndexed { i, m -> if (i % every == 0) { val z = pen.size(m); pen.write(m, (i + 0.5f) * wide - z.width / 2, down, Ink.Quiet); deep = max(deep, z.height) } }
            down += deep + 4
            lowerText?.let { val z = pen.size(it); pen.write(it, (w - z.width) / 2, down); down += z.height + 4 }
            legend.forEachIndexed { i, m -> val z = pen.size(m); pen.rect(0f, down + z.height / 2 - 6, 12f, 12f, null, null, series = i); pen.write(m, 20f, down); down += z.height + 4 }
            sideText?.let { val z = pen.size(it); pen.write(it, 0f, -z.height - 8) }
            pen.title(title)
        }
    }

    private fun quoted(s: String): List<String> = Regex(""""[^"]*"|[^,]+""").findAll(s).map { it.value.trim() }.filter { it.isNotEmpty() }.toList()
    /** The nearest of 1, 2, 5 and their tens. */
    private fun nice(v: Double): Double { val p = 10.0.pow(floor(log10(v))); val r = v / p; return p * if (r <= 1) 1.0 else if (r <= 2) 2.0 else if (r <= 5) 5.0 else 10.0 }
    /** A phone's page is as wide; and so high that a screen shows the whole of it with the words around. */
    private const val WIDE = 320f
    private const val HIGH = 180f
}
