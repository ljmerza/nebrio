package nebrio.manage

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import nebrio.model.accounts.ActivityReport
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.Feature
import nebrio.model.connection.ServerView
import nebrio.model.wire.Report
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

/** One bar, a day or a week: readable by tapping it, or by a screen reader. [label]: when it is, or begins. */
data class ReportBar(val from: String, val label: String, val fill: Double, val spoken: String)

/** One of the questions a person looks back with, answered: a figure for each name, then what is to be said in a sentence. */
data class ReportPart(val title: String, val figures: List<Pair<String, String>>, val says: List<String> = emptyList())

data class ReportPicture(
    val period: String,
    val loading: Boolean,
    /** null: nothing read yet. */
    val headline: List<String>?,
    val bars: List<ReportBar>,
    val barsTitle: String,
    val parts: List<ReportPart>,
    val notes: List<String>,
    val empty: Boolean,
    val spoken: String,
    /** Nothing has been read yet, and nothing is being read: said ("Nothing has been read yet."); null otherwise. */
    val nothingRead: String? = null,
    /** The periods to choose from, worded, with the one chosen. */
    val periods: List<PeriodChoice> = emptyList(),
)

/** A period of the report: [key] is handed back to [ActivityReportScreen.choose]. */
data class PeriodChoice(val key: String, val label: String, val chosen: Boolean)

/**
 * The activity report for one server or all of them. Servers that don't answer or are too old are named
 * as missing; the others still add up. A failed refresh keeps the last numbers with their time.
 */
class ActivityReportScreen(
    private val link: ServerLink,
    private val only: ServerKey?,
    private val ticker: Ticker,
    private val zone: ZoneId,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    private data class Got(val report: ActivityReport, val at: LocalAt)
    private data class State(val period: String, val loading: Boolean, val got: Map<ServerKey, Got>, val missing: Map<ServerKey, String>, val stale: Set<ServerKey>)

    /** The last report read of each server and period. Two readings may run at once: kept safe for both. */
    private val kept = ConcurrentHashMap<Pair<ServerKey, String>, Got>()
    private val state = MutableStateFlow(State(Fortnight, false, emptyMap(), emptyMap(), emptySet()))
    /** Each reading is numbered: only the newest asked for is drawn, whatever order they come back in. */
    private val readings = AtomicLong()
    val picture: StateFlow<ReportPicture> = scope.picture(state, ticker.now, link.servers) { s, now, servers -> draw(s, now, servers.associate { it.record.key to it.name }) }

    init {
        choose(Fortnight)
        // A server that wasn't connected is asked once it is (the present state, not a replay).
        scope.launch {
            // With the state too, so a server listed while a reading ran is read once it ends.
            combine(link.servers, state) { list, st -> list to st }.collect { (list, s) ->
                if (!s.loading && list.any { v -> v.live && s.missing[v.record.key] == WordsSetup.missingOffline }) refresh()
                // A server listed since it was read (none was, at first) is read by itself.
                else if (!s.loading && list.any { v -> v.live && (only == null || v.record.key == only) && v.record.key !in s.got && v.record.key !in s.missing }) refresh()
            }
        }
    }

    companion object {
        /** What has been going on, by the day; and the long while, by the week (PROTOCOL.md §6.10). */
        private const val Fortnight = "fortnight"
        private const val Year = "year"

        /** The few that took most of the time; the others are one figure. */
        private const val ProjectsShown = 5
        /** Fewer earlier weeks than this don't make a usual one. */
        private const val WeeksForUsual = 4
        private const val DaysOfWeek = 7

        /** The periods a report is read for, in the order they are offered: the keys [choose] takes. */
        val Periods: List<String> = listOf(Fortnight, Year)

        /**
         * The work of the last seven days beside that of a usual week, the middle one of those before; null: too few weeks are known.
         * Of several servers only the weeks that all of them counted: a week that one of them doesn't know would look like a quiet one.
         */
        internal fun besideUsual(period: String, reports: List<ActivityReport>): Pair<Long, Long>? {
            val each = reports.map { r ->
                if (period == Year) wholeWeeks(r.stretches).asReversed() else listOf(r.stretches.takeLast(DaysOfWeek).sumOf { it.seconds }) + r.weeksBefore
            }
            val common = each.minOfOrNull { it.size } ?: return null
            val weeks = List(common) { w -> each.sumOf { it[w] } }
            val before = weeks.drop(1).sorted()
            if (before.size < WeeksForUsual) return null
            val mid = before.size / 2
            return weeks.first() to if (before.size % 2 == 1) before[mid] else (before[mid - 1] + before[mid]) / 2
        }

        /** The weeks of a year in order, without a first one that is short because the counting began in the middle of it. */
        private fun wholeWeeks(l: List<ActivityReport.Stretch>): List<Long> {
            val short = l.size > 1 && try { LocalDate.parse(l[0].from).plusDays(DaysOfWeek.toLong()) > LocalDate.parse(l[1].from) } catch (_: java.time.DateTimeException) { true }
            return (if (short) l.drop(1) else l).map { it.seconds }
        }
    }

    /** One of [Periods]. */
    fun choose(period: String) {
        state.update { it.copy(period = period) }
        refresh()
    }

    fun refresh() {
        val mine = readings.incrementAndGet()
        var period = ""
        state.update { period = it.period; it.copy(loading = true) }
        scope.launch {
            // All at once: it takes as long as the slowest of them, not as long as one after the other.
            val answers = coroutineScope { link.servers.value.filter { only == null || it.record.key == only }.map { v -> async { v.record.key to ask(v, period) } }.awaitAll() }
            val got = HashMap<ServerKey, Got>()
            val missing = HashMap<ServerKey, String>()
            val stale = HashSet<ServerKey>()
            for ((key, answer) in answers) {
                val old = kept[key to period]
                when {
                    answer is Answer.Read -> { got[key] = answer.got; kept[key to period] = answer.got }
                    answer is Answer.Not && old != null && answer.why != WordsSetup.missingOld -> { got[key] = old; stale += key }
                    answer is Answer.Not -> missing[key] = answer.why
                }
            }
            state.update { if (readings.get() == mine && it.period == period) State(period, false, got, missing, stale) else it }
        }
    }

    private sealed interface Answer { data class Read(val got: Got) : Answer; data class Not(val why: String) : Answer }

    private suspend fun ask(v: ServerView, period: String): Answer {
        val features = v.picture?.facts?.features
        if (features != null && Feature.ActivityReport !in features) return Answer.Not(WordsSetup.missingOld)
        if (!link.canAct(v.record.key)) return Answer.Not(WordsSetup.missingOffline)
        val a = link.act(v.record.key) { id, c -> Report(id, period, c) }
        return when {
            a is Acted.Ok -> Answer.Read(Got(a.value, ticker.read()))
            (a as? Acted.Refused)?.refusal?.cause == Refusal.Cause.ServerTooOld -> Answer.Not(WordsSetup.missingOld)
            else -> Answer.Not(WordsSetup.missingFailed)
        }
    }

    private fun draw(s: State, now: LocalAt, names: Map<ServerKey, String>): ReportPicture {
        val reports = s.got.values.map { it.report }
        val notes = ArrayList<String>()
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        s.missing.entries.groupBy({ it.value }, { names[it.key] ?: it.key.value }).forEach { (why, n) -> notes += WordsSetup.missing(n.sorted(), why) }
        for (k in s.stale) s.got[k]?.let { notes += (names[k]?.let { "$it: " } ?: "") + WordsSetup.keptFrom(it.at, now) }
        val periods = Periods.map { k -> PeriodChoice(k, WordsManageFrame.period(k), k == s.period) }
        val weekly = s.period == Year
        val barsTitle = if (weekly) WordsManageFrame.workByWeek else WordsManageFrame.workByDay
        if (reports.isEmpty()) return ReportPicture(s.period, s.loading, null, emptyList(), barsTitle, emptyList(), notes, false,
            WordsCommon.sentences(listOf(WordsSetup.period(s.period)) + notes),
            nothingRead = if (s.loading) null else WordsManageFrame.reportNothingRead, periods = periods)
        if (reports.size > 1) notes += WordsSetup.summed(reports.size)
        // Of several servers the latest beginning: before it, not all of them counted.
        reports.filter { it.countedFrom > it.from }.maxOfOrNull { it.countedFrom }?.let { notes += WordsSetup.countedFrom(it, reports.size > 1, today) }
        val work = reports.sumOf { it.worked.seconds }
        val empty = work == 0L && reports.all { r -> r.worked.sessions == 0 && r.tokens.read + r.tokens.written == 0L && r.you.messages == 0 }
        if (empty) return ReportPicture(s.period, s.loading, listOf(WordsSetup.nothingRan), emptyList(), barsTitle, emptyList(), notes, true,
            WordsCommon.sentences(listOf(WordsSetup.period(s.period), WordsSetup.nothingRan) + notes), periods = periods)

        // From the end, where all of them end today; of one that began counting later, its first stretches are missing.
        val longest = reports.maxBy { it.stretches.size }.stretches
        val sums = LongArray(longest.size)
        for (r in reports) r.stretches.forEachIndexed { n, st -> sums[longest.size - r.stretches.size + n] += st.seconds }
        val most = maxOf(1L, sums.maxOrNull() ?: 1L)
        val bars = longest.mapIndexed { n, st -> ReportBar(st.from, WordsSetup.day(st.from, today), sums[n].toDouble() / most, WordsSetup.bar(st.from, sums[n], weekly, today)) }

        val head = listOfNotNull(WordsSetup.worked(work), WordsSetup.sessionsBegun(reports.sumOf { it.worked.sessions }),
            besideUsual(s.period, reports)?.let { (last, usual) -> WordsSetup.besideUsual(last, usual) })
        val parts = listOfNotNull(projects(reports), kinds(reports), agents(reports), WordsSetup.tokens(reports.sumOf { it.tokens.read }, reports.sumOf { it.tokens.written }),
            WordsSetup.you(reports.sumOf { it.you.messages }, reports.sumOf { it.you.waits }, reports.sumOf { it.you.waitedSeconds }))
        return ReportPicture(s.period, s.loading, head, bars, barsTitle, parts, notes, false,
            WordsCommon.sentences(listOf(WordsSetup.period(s.period)) + head + parts.flatMap { p -> listOf(p.title + ": " + p.figures.joinToString(", ") { "${it.first} ${it.second}" }) + p.says } + notes),
            periods = periods)
    }

    private fun projects(reports: List<ActivityReport>): ReportPart? {
        val all = reports.flatMap { it.where.projects }.groupBy({ it.name }, { it.seconds }).mapValues { it.value.sum() }.entries.sortedByDescending { it.value }
        if (all.isEmpty()) return null
        val others = all.drop(ProjectsShown).sumOf { it.value } + reports.sumOf { it.where.otherProjects?.seconds ?: 0 }
        return ReportPart(WordsFiles.projectsFolder, all.take(ProjectsShown).map { it.key to WordsCommon.workTime(it.value) } +
            listOfNotNull((WordsSetup.otherProjects to WordsCommon.workTime(others)).takeIf { others > 0 }))
    }

    private fun kinds(reports: List<ActivityReport>): ReportPart? {
        // By what is shown: two kinds this version has no word for are one line.
        val all = reports.flatMap { it.where.kinds }.groupBy({ WordsSetup.steps(it.kind) }, { it.steps }).mapValues { it.value.sum() }.entries.sortedByDescending { it.value }
        if (all.isEmpty()) return null
        return ReportPart(WordsSetup.kindsTitle, all.map { it.key to WordsCommon.count(it.value) },
            listOfNotNull(reports.sumOf { it.where.helperSteps }.takeIf { it > 0 }?.let { WordsSetup.helpers(it, all.sumOf { k -> k.value }) }))
    }

    private fun agents(reports: List<ActivityReport>): ReportPart? {
        val all = reports.flatMap { it.agents }.groupBy { it.agent }.entries.sortedByDescending { e -> e.value.sumOf { it.seconds } }
        if (all.isEmpty()) return null
        val stopped = all.mapNotNull { (a, l) -> l.sumOf { it.limitTimes }.takeIf { it > 0 }?.let { WordsSetup.ranOut(a, it, l.sumOf { x -> x.limitSeconds }) } }
        return ReportPart(WordsSetup.agentsTitle, all.map { (a, l) -> WordsCommon.agent(a) to WordsCommon.workTime(l.sumOf { it.seconds }) }, stopped.ifEmpty { listOf(WordsSetup.noLimit) })
    }
}
