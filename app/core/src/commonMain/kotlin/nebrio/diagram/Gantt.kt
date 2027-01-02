package nebrio.diagram

import kotlin.math.max

/** `gantt`: what is done from when to when. Its days have no time zone: a day of the source is that day everywhere. */
internal object Gantt {
    private const val DAY = 86_400_000L
    private class Task(val name: DiagramWords, val from: Long, val to: Long, val marks: Set<String>, val id: String?, val section: Int) { var ends: DiagramWords? = null }
    private val marks = setOf("done", "active", "crit", "milestone", "vert")
    private val length = Regex("""^(\d{1,6}(?:\.\d{1,3})?)(ms|s|m|h|d|w|M|y)$""")
    private val settings = setOf("axisformat", "tickinterval", "todaymarker", "weekday", "weekend", "inclusiveenddates", "topaxis", "displaymode")
    private val weekdays = listOf("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")

    fun read(s: Source, book: Book): Diagram {
        var format = "YYYY-MM-DD"; var inclusive = false
        val tasks = ArrayList<Task>(); val sections = ArrayList<DiagramWords?>(); sections += null
        val byId = HashMap<String, Task>(); val free = HashSet<String>(); val worked = HashSet<Long>()
        fun at(raw: String): Long? = Dates.read(raw, format)
        fun off(day: Long): Boolean { val d = Math.floorDiv(day, DAY); if (d in worked) return false; val week = weekdays[Math.floorMod(d + 3, 7L).toInt()]
            return week in free || "weekends" in free && (week == "saturday" || week == "sunday") || "day $d" in free }
        fun plus(from: Long, n: Double, unit: String): Long = when (unit) { "ms" -> from + n.toLong(); "s" -> from + (n * 1000).toLong(); "m" -> from + (n * 60_000).toLong(); "h" -> from + (n * 3_600_000).toLong()
            "d" -> from + (n * DAY).toLong(); "w" -> from + (n * 7 * DAY).toLong(); "M" -> Dates.months(from, n.toInt()); else -> Dates.months(from, 12 * n.toInt()) }

        for (l in s.said()) {
            s.watch.step()
            val low = l.lowercase(); val word = low.substringBefore(' ')
            when {
                word == "dateformat" -> format = l.substringAfter(' ').trim()
                word == "section" -> sections += book.strong(Labels.clean(l.substringAfter(' ', "")), NAMES, middle = false)
                word == "excludes" || word == "includes" -> for (e in l.substringAfter(' ', "").lowercase().split(',', ' ').filter { it.isNotBlank() }) {
                    val d = at(e.trim())?.let { Math.floorDiv(it, DAY) }
                    if (word == "includes") worked += d ?: throw NotUnderstood() else free += if (d != null) "day $d" else e.trim().also { if (it != "weekends" && it !in weekdays) throw NotUnderstood() } }
                word in settings -> if (word == "inclusiveenddates") inclusive = true
                onlyLooks(l) && ':' !in l -> Unit
                else -> {
                    val colon = l.lastIndexOf(" :").takeIf { it >= 0 }?.plus(1) ?: l.indexOf(':'); if (colon <= 0) throw NotUnderstood()
                    s.watch.thing()
                    val said = l.substring(colon + 1).split(',').map { it.trim() }.toMutableList()
                    val has = HashSet<String>(); while (said.isNotEmpty() && said[0] in marks) has += said.removeAt(0)
                    if (said.isEmpty() || said.size > 3) throw NotUnderstood()
                    val end = said.removeAt(said.size - 1)
                    val id = if (said.size == 2) said.removeAt(0) else null
                    val begin = said.firstOrNull()
                    val from = when {
                        begin == null -> tasks.lastOrNull()?.to ?: throw NotUnderstood()
                        begin.startsWith("after ") -> begin.substring(6).trim().split(' ').filter { it.isNotEmpty() }.maxOf { (byId[it] ?: throw NotUnderstood()).to }
                        else -> at(begin) ?: throw NotUnderstood()
                    }
                    val long = length.matchEntire(end)
                    var to = when {
                        long != null -> plus(from, long.groupValues[1].toDouble(), long.groupValues[2])
                        end.startsWith("until ") -> end.substring(6).trim().split(' ').filter { it.isNotEmpty() }.minOf { (byId[it] ?: throw NotUnderstood()).from }
                        else -> (at(end) ?: throw NotUnderstood()) + if (inclusive) DAY else 0
                    }
                    if (to < from) throw NotUnderstood()
                    // Days nobody works on make a task that is told by its length take as much longer.
                    if (long != null && (free.isNotEmpty())) { var d = Math.floorDiv(from, DAY) * DAY; var turns = 0; while (d < to) { s.watch.step(); if (off(d)) to += DAY; d += DAY; if (++turns > MOST_DAYS) throw NotUnderstood() } }
                    val t = Task(book.plain(Labels.clean(l.substring(0, colon)), NAMES, middle = false), from, to, has, id, sections.size - 1)
                    if (id != null) byId[id] = t
                    tasks += t
                }
            }
        }
        if (tasks.isEmpty()) throw NotUnderstood()
        val first = tasks.minOf { it.from }; val last = max(tasks.maxOf { it.to }, first + 1)
        // Marks along the time: the closest that leave each its room.
        val step = steps.firstOrNull { (last - first) / it < MARKS }
        val times = ArrayList<Long>()
        if (step != null) { val base = if (step % (7 * DAY) == 0L) 4 * DAY else 0L; var t = Math.floorDiv(first - base + step - 1, step) * step + base; while (t <= last) { s.watch.step(); times += t; t += step } }
        else { val year = 12; val by = (1..year).filter { year % it == 0 }.firstOrNull { Dates.between(first, last) / it < MARKS } ?: generateSequence(year) { it * 2 }.first { Dates.between(first, last) / it < MARKS }
            var t = Dates.monthOf(first); while (t < first) t = Dates.months(t, 1); while (t <= last) { s.watch.step(); times += t; t = Dates.months(t, by) } }
        val hours = step != null && step < DAY
        val ticks = times.map { it to book.plain(Dates.say(it, hours, step == null)) }
        for (t in tasks) if ("vert" !in t.marks) t.ends = book.plain(if ("milestone" in t.marks || t.to - t.from <= if (hours) 0 else DAY) Dates.say(t.from, hours, false) else Dates.say(t.from, hours, false) + " – " + Dates.say(if (hours) t.to else t.to - DAY, hours, false), 2 * NAMES)
        val spoken = tasks.map { t -> WordsDiagram.lasts(t.name.text, Dates.say(t.from, hours, false), Dates.say(if (hours || "milestone" in t.marks) t.to else max(t.from, t.to - DAY), hours, false)) }
        val title = s.title?.let { book.strong(it, Diagrams.TITLE) }
        return Diagram(WordsDiagram.spoken(WordsDiagram.plan, s.heard, spoken), book.all) { pen ->
            fun x(t: Long) = ((t - first).toDouble() / (last - first) * WIDE).toFloat()
            var y = 0f; var section = 0; var right = WIDE
            val days = ArrayList<Float>()
            for (t in tasks) {
                pen.watch.step()
                if (t.section != section) { section = t.section; y += APART; sections[section]?.let { pen.write(it, 0f, y, ground = true); y += pen.size(it).height + 2 } }
                val a = x(t.from); val b = max(x(t.to), a + 3)
                if ("vert" in t.marks) { days += a; pen.write(t.name, a + 4, y, Ink.Quiet, ground = true); y += pen.size(t.name).height + APART / 2; continue }
                // Each task's name stands above its bar, so that neither is cut however short the bar is.
                val n = pen.size(t.name); val w = pen.size(t.ends); val all = n.width + 8 + w.width
                val at = if (a + all <= WIDE) a else max(0f, WIDE - all)
                pen.write(t.name, at, y, ground = true); pen.write(t.ends!!, at + n.width + 8, y, Ink.Quiet, ground = true); right = max(right, at + all); y += max(n.height, w.height) + 1
                if ("milestone" in t.marks) { val m = (a + x(t.to)) / 2; pen.outline(Pen.poly(m, y, m + 6, y + 6, m, y + 12, m - 6, y + 6), Ink.Main, null) }
                else { val done = "done" in t.marks; val now = "active" in t.marks
                    pen.rect(a, y, b - a, BAR, if (now) Ink.Main else if (done) Ink.Faint else Ink.Box, if ("crit" in t.marks) Ink.Words else Ink.Line, wide = if ("crit" in t.marks) 2f else 1f) }
                y += BAR + APART
            }
            pen.under { for ((t, w) in ticks) { pen.line(x(t), -4f, x(t), y, Ink.Faint); val m = pen.size(w); pen.write(w, x(t) - m.width / 2, -6f - m.height, Ink.Quiet) } }
            pen.under { for (a in days) pen.line(a, 0f, a, y, Ink.Main, 1.4f) }
            pen.title(title)
        }
    }

    /** As wide as a phone's page, so that a plan is read there at its own size. */
    private const val WIDE = 340f
    /** A name stands over its bar and is broken here, so that it leaves room for the day beside it. */
    private const val NAMES = 260f
    /** A bar is thinner than its name is high: the words come first. */
    private const val BAR = 12f
    private const val APART = 8f
    /** More marks than these along [WIDE] and their words touch. */
    private const val MARKS = 6
    /**
     * How far apart marks may stand: whatever goes evenly into the next larger thing on a clock or a calendar, so that they fall on
     * the same places in every hour, day or week. Minutes by fives, as a clock's face has them. Past two weeks months are counted.
     */
    private val steps: List<Long> = run { val minute = 60_000L; val hour = 60 * minute
        listOf(minute) + (5..30 step 5).filter { 60 % it == 0 }.map { it * minute } + (1..12).filter { 24 % it == 0 }.map { it * hour } + listOf(DAY, 2 * DAY, 7 * DAY, 14 * DAY) }
    /** The longest a task may be stretched, in days: ten years. */
    private const val MOST_DAYS = 3_660
}

/** The days and times of a plan, reckoned as if there were one time everywhere. */
internal object Dates {
    private val parts = listOf("YYYY", "YY", "MMMM", "MMM", "MM", "M", "DD", "Do", "D", "HH", "H", "mm", "ss", "SSS", "X", "x")

    fun read(raw: String, format: String): Long? {
        val s = raw.trim()
        var i = 0; var f = 0
        var y = 1970; var mo = 1; var d = 1; var h = 0; var mi = 0; var se = 0; var ms = 0
        fun digits(most: Int, least: Int = 1): Int? { var n = 0; var v = 0; while (n < most && i < s.length && s[i] in '0'..'9') { v = v * 10 + (s[i] - '0'); i++; n++ }; return if (n < least) null else v }
        while (f < format.length) {
            val p = parts.firstOrNull { format.startsWith(it, f) }
            if (p == null) { if (i < s.length && s[i].equals(format[f], true)) { i++; f++; continue } else return null }
            f += p.length
            when (p) {
                "YYYY" -> y = digits(4, 4) ?: return null
                "YY" -> y = 2000 + (digits(2, 2) ?: return null)
                "MMMM", "MMM" -> { val from = i; while (i < s.length && s[i].isLetter()) i++; mo = 1 + WordsDiagram.months.indexOfFirst { it.equals(s.substring(from, i).take(3), true) }; if (mo == 0) return null }
                "MM", "M" -> mo = digits(2) ?: return null
                "DD", "D" -> d = digits(2) ?: return null
                "Do" -> { d = digits(2) ?: return null; while (i < s.length && s[i].isLetter()) i++ }
                "HH", "H" -> h = digits(2) ?: return null
                "mm" -> mi = digits(2) ?: return null
                "ss" -> se = digits(2) ?: return null
                "SSS" -> ms = digits(3) ?: return null
                "X" -> return s.toDoubleOrNull()?.takeIf { it in 0.0..MOST_SECONDS }?.let { (it * 1000).toLong() }
                "x" -> return s.toLongOrNull()?.takeIf { it in 0..(MOST_SECONDS * 1000).toLong() }
            }
        }
        if (i != s.length || mo !in 1..12 || d !in 1..lengthOf(y, mo) || h > 24 || mi > 59 || se > 59) return null
        return day(y, mo, d) * 86_400_000L + h * 3_600_000L + mi * 60_000L + se * 1000L + ms
    }
    /** Up to the year 9999, as four figures of a year reach. */
    private const val MOST_SECONDS = 253_402_300_799.0

    private fun lengthOf(y: Int, m: Int) = java.time.YearMonth.of(y, m).lengthOfMonth()
    private fun day(y: Int, m: Int, d: Int) = java.time.LocalDate.of(y, m, d).toEpochDay()
    private fun of(t: Long) = java.time.LocalDate.ofEpochDay(Math.floorDiv(t, 86_400_000L))
    fun months(t: Long, n: Int): Long = of(t).plusMonths(n.toLong()).toEpochDay() * 86_400_000L + Math.floorMod(t, 86_400_000L)
    fun monthOf(t: Long): Long = of(t).withDayOfMonth(1).toEpochDay() * 86_400_000L
    fun between(a: Long, b: Long): Int { val x = of(a); val y = of(b); return (y.year - x.year) * 12 + y.monthValue - x.monthValue }

    fun say(t: Long, hours: Boolean, month: Boolean): String { val d = of(t); val m = WordsDiagram.months[d.monthValue - 1]
        if (month) return "$m ${d.year}"
        val min = Math.floorMod(t, 86_400_000L) / 60_000
        return if (hours) "%02d:%02d".format(min / 60, min % 60) else "${d.dayOfMonth} $m" }
}
