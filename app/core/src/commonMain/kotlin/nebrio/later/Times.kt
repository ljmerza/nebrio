package nebrio.later

import nebrio.manage.WordsCommon
import nebrio.model.common.At
import nebrio.model.common.LocalAt
import nebrio.model.schedules.ScheduleWhen
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.temporal.TemporalAdjusters

/** Times of day in the server's time zone (PROTOCOL.md §10.2), through the changes of summer time. */
object ServerTimes {
    fun zone(id: String?): ZoneId? = id?.let { try { ZoneId.of(it) } catch (_: java.time.DateTimeException) { null } }

    /** A time of day the way the contract writes it, from how a person types it: the hour may have one digit. null: no clock shows that. */
    fun timeOfDay(text: String): String? {
        val m = Regex("(\\d{1,2}):(\\d{2})").matchEntire(text.trim()) ?: return null
        val h = m.groupValues[1].toInt(); val min = m.groupValues[2].toInt()
        return if (h > 23 || min > 59) null else "%02d:%02d".format(java.util.Locale.ROOT, h, min)
    }

    /** [day] at [time] in [zone]: a time skipped by the clocks goes at the first minute after; one that comes twice, the first time. */
    fun moment(day: LocalDate, time: LocalTime, zone: ZoneId): ZonedDateTime {
        val local = day.atTime(time)
        val t = zone.rules.getTransition(local)
        return if (t != null && t.isGap) t.dateTimeAfter.atZone(zone) else local.atZone(zone).withEarlierOffsetAtOverlap()
    }

    /** When [w] next goes after [now] (server time), as the server will reckon it; null where only the server can tell. */
    fun next(w: ScheduleWhen, now: At, zone: ZoneId?): At? {
        val days: Set<Int>; val time: String
        when (w) {
            is ScheduleWhen.AtTime -> return w.at
            is ScheduleWhen.Daily -> { days = (1..7).toSet(); time = w.time }
            is ScheduleWhen.Weekdays -> { days = (1..5).toSet(); time = w.time }
            is ScheduleWhen.Days -> { days = w.days.toSet(); time = w.time }
            is ScheduleWhen.LimitLifts, is ScheduleWhen.Unrecognised -> return null
        }
        if (zone == null) return null
        val t = LocalTime.parse(timeOfDay(time) ?: return null)
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        fun on(day: LocalDate): At = moment(day, t, zone).toInstant().toEpochMilli()
        // Each day of the week by itself: its nearest, today among them, or a week later where that time is over. The first of them all is meant.
        val each = DayOfWeek.entries.filter { it.value in days }.map { wanted ->
            val nearest = today.with(TemporalAdjusters.nextOrSame(wanted))
            on(nearest).takeIf { it > now } ?: on(nearest.plusWeeks(1))
        }
        return each.minOrNull()
    }

    /**
     * A moment of the server's, worded in its own zone with the zone named, and in the phone's where the two clocks differ
     * then. [local] and [now] are phone time.
     */
    fun words(local: LocalAt, now: LocalAt, server: ZoneId?, serverZone: String?, phone: ZoneId): Pair<String, String?> {
        val at = Instant.ofEpochMilli(local)
        if (server == null || serverZone == null || server.rules.getOffset(at) == phone.rules.getOffset(at)) return WordsCommon.moment(local, now, phone) to null
        return "${WordsCommon.moment(local, now, server)}, ${WordsLater.zone(serverZone)}" to WordsLater.yourTime(WordsCommon.moment(local, now, phone))
    }
}
