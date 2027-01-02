package nebrio.manage

import nebrio.platform.*
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.Money
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToLong

/**
 * What is said alike all over the app: times, sizes, money, names, and why something wasn't done when a screen has nothing more particular
 * to say. A refusal says what didn't happen, what is still there, and the way on (VOICE.md).
 */
object WordsCommon {
    const val keepAsIs = "Cancel"
    const val notKnown = "The connection was lost before the answer. Check whether it was done before you try again."
    const val tookTooLong = "No answer came in time. Check whether it was done before you try again."
    const val tryAgain = "Try again"
    const val lookOnceMore = "Refresh"

    fun agent(a: AgentKind): String = when (a) { AgentKind.ClaudeCode -> "Claude Code"; AgentKind.Codex -> "Codex"; AgentKind.Unknown -> "The agent" }

    fun notConnected(server: String): String = "Can't reach $server, so nothing can be done there now."
    fun needsUpdating(server: String): String = "$server is too old for this. Update Nebrio there."
    fun forgotten(): String = "Not done: that computer isn't paired any more."

    fun notKnownWhy(why: Outcome.NotKnown.Why): String = when (why) {
        Outcome.NotKnown.Why.TookTooLong -> tookTooLong
        else -> notKnown
    }

    /** A wait nobody can give in minutes: it is over when some of what was asked for before is done. */
    const val tooMuchAtOnce = "More was asked for than can be done at once. When some of that is through, this can follow."

    /** The general sentence for a refusal when a screen has nothing more particular to say. */
    fun refusal(r: Refusal, server: String): String = when (r.cause) {
        Refusal.Cause.ServerTooOld -> needsUpdating(server)
        Refusal.Cause.MachineCannot -> r.says.ifBlank { "$server can't do this." }
        Refusal.Cause.Busy -> r.says.ifBlank { "$server is busy with your last press. This can follow once that is done." }
        Refusal.Cause.WaitFirst -> r.retryAfterSeconds?.let { "You can ask for this again in ${duration(it.toLong())}." } ?: tooMuchAtOnce
        Refusal.Cause.ServerBroke -> "Not done: something broke on $server. Trying again may do it."
        Refusal.Cause.Stale -> "Nothing was written: somebody changed this on $server meanwhile. Here it is as it is now."
        Refusal.Cause.Gone -> "It isn't there any more."
        Refusal.Cause.FeatureOff -> r.says.ifBlank { "This is switched off on $server." }
        Refusal.Cause.Forbidden -> r.says.ifBlank { "Only somebody at $server itself can do this." }
        Refusal.Cause.Invalid -> r.says.ifBlank { "$server couldn't make sense of this as it is." }
        Refusal.Cause.TooLarge -> r.limit?.let { "Too large: $server takes up to ${size(it)}." } ?: "Too large for $server."
        else -> r.says.ifBlank { "$server didn't do it, and didn't say why." }
    }

    /** Sentences for a screen reader: one full stop between two, however each ends. */
    fun sentences(vararg parts: String?): String = sentences(parts.asList())
    fun sentences(parts: List<String?>): String = parts.mapNotNull { it?.trim() }.filter { it.isNotEmpty() }.joinToString(" ") { if (it.last() in ".!?…:") it else "$it." }

    // ---- sizes, money, counts

    fun size(bytes: Long): String {
        val b = maxOf(0, bytes)
        if (b < 1024) return if (b == 1L) "1 byte" else "$b bytes"
        val units = listOf("KB", "MB", "GB", "TB")
        var v = b / 1024.0
        var i = 0
        while (v >= 1024 && i < units.lastIndex) { v /= 1024; i++ }
        return if (v >= 100 || v == Math.floor(v)) "${v.roundToLong()} ${units[i]}" else "${"%.1f".format(Locale.ROOT, v)} ${units[i]}"
    }

    /** Dollars to the cent. */
    fun money(m: Money): String {
        val cents = Math.round(m.microUsd / 10_000.0)
        val sign = if (cents < 0) "-" else ""
        val c = abs(cents)
        return "$sign$${c / 100}.${"%02d".format(c % 100)}"
    }

    fun tokens(n: Long): String = when {
        n < 1_000 -> "$n"
        // From half of the last figure on it rounds to a thousand, which is one of the next.
        n < 999_500 -> trim1(n / 1_000.0) + "k"
        n < 999_500_000 -> trim1(n / 1_000_000.0) + "M"
        else -> trim1(n / 1_000_000_000.0) + "B"
    }

    fun count(n: Long): String = "%,d".format(Locale.ROOT, n)

    private fun trim1(v: Double): String = if (v >= 100) v.roundToLong().toString() else "%.1f".format(Locale.ROOT, v).removeSuffix(".0")

    fun plural(n: Long, one: String, many: String = one + "s"): String = "${count(n)} ${if (n == 1L) one else many}"

    // ---- times

    /**
     * A duration in seconds: "2 h 28 min", "1 min 45 s", "3 days 11 h". Negative is shown as zero. Seconds are said below [WAITED_OUT] alone.
     */
    fun duration(seconds: Long): String {
        val s = maxOf(0, seconds)
        return when {
            s < 60 -> "$s s"
            s < 3_600 -> "${s / 60} min" + (if (s % 60 != 0L && s < WAITED_OUT) " ${s % 60} s" else "")
            s < 86_400 -> "${s / 3_600} h" + (if ((s % 3_600) / 60 != 0L) " ${(s % 3_600) / 60} min" else "")
            else -> plural(s / 86_400, "day") + (if ((s % 86_400) / 3_600 != 0L) " ${(s % 86_400) / 3_600} h" else "")
        }
    }

    /** Two minutes: so long somebody stays and watches it run out. From what is longer they turn away and come back, and for that the minute does. */
    private const val WAITED_OUT = 120L

    /** Work time added up: "41 h 20 min", "5 min", "none". */
    fun workTime(seconds: Long): String = when {
        seconds <= 0 -> "none"
        seconds < 60 -> "under a minute"
        seconds < 3_600 -> "${seconds / 60} min"
        else -> "${seconds / 3_600} h" + (if ((seconds % 3_600) / 60 != 0L) " ${(seconds % 3_600) / 60} min" else "")
    }

    /** "in 2 h 28 min" until [at]. */
    fun countdown(at: LocalAt, now: LocalAt): String = "in " + duration(Math.floorDiv(at - now + 999, 1000))

    /** An age: "just now", "4 min ago", "3 h ago", "2 days ago". It counts whole minutes, so until the first is over there is no figure to give. */
    fun ago(at: LocalAt, now: LocalAt): String {
        val s = (now - at) / 1000
        return when {
            s < 60 -> "just now"
            s < 3_600 -> "${s / 60} min ago"
            s < 86_400 -> "${s / 3_600} h ago"
            else -> plural(s / 86_400, "day") + " ago"
        }
    }

    private fun z(at: LocalAt, zone: ZoneId): ZonedDateTime = Instant.ofEpochMilli(at).atZone(zone)

    /** A time of day as this device shows it: "16:10", or "4:10 PM" where it is set to twelve hours ([nebrio.platform.Here.twelveHours]). */
    fun clock(at: LocalAt, zone: ZoneId): String = z(at, zone).let { if (!Here.twelveHours) "%02d:%02d".format(it.hour, it.minute) else "${(it.hour + 11) % 12 + 1}:${"%02d".format(it.minute)} ${if (it.hour < 12) "AM" else "PM"}" }

    /** The shortest a length is said, in two figures at most: "2h 10m", "3d 0h", "45m", "under 1m". For sheets with little room; in sentences [duration]. */
    fun brief(seconds: Long): String {
        val m = maxOf(0, seconds) / 60
        return when { m < 1 -> "under 1m"; m < 60 -> "${m}m"; m < 1440 -> "${m / 60}h ${m % 60}m"; else -> "${m / 1440}d ${m % 1440 / 60}h" }
    }

    fun weekday(at: LocalAt, zone: ZoneId): String = z(at, zone).dayOfWeek.getDisplayName(TextStyle.FULL, Locale.ENGLISH)

    /** "21 June" (with the year when it isn't this year's). */
    fun date(at: LocalAt, zone: ZoneId, now: LocalAt = at): String {
        val d = z(at, zone)
        val y = if (d.year != z(now, zone).year) " ${d.year}" else ""
        return "${d.dayOfMonth} ${d.month.getDisplayName(TextStyle.FULL, Locale.ENGLISH)}$y"
    }

    /** Days from [now]'s calendar day to [at]'s, in [zone]. */
    fun daysApart(at: LocalAt, now: LocalAt, zone: ZoneId): Long = ChronoUnit.DAYS.between(z(now, zone).toLocalDate(), z(at, zone).toLocalDate())

    /** What [moment] gives, within a sentence: "at 19:20", "tomorrow 09:00", "on Friday 19:20", "on 21 June, 19:20". */
    fun inSentence(moment: String): String = when {
        moment.startsWith("tomorrow") || moment.startsWith("yesterday") || moment.isEmpty() -> moment
        ' ' in moment.removeSuffix(" AM").removeSuffix(" PM") -> "on $moment"
        else -> "at $moment"
    }

    /** A clock time with the day when it isn't today: "19:20", "tomorrow 09:00", "Friday 19:20", "21 June, 19:20". */
    fun moment(at: LocalAt, now: LocalAt, zone: ZoneId): String {
        val days = daysApart(at, now, zone)
        val t = clock(at, zone)
        return when {
            days == 0L -> t
            days == 1L -> "tomorrow $t"
            days == -1L -> "yesterday $t"
            days in 2..6 -> "${weekday(at, zone)} $t"
            else -> "${date(at, zone, now)}, $t"
        }
    }

    // ---- small shared words
    const val theServer = "The computer"
    const val switchedOn = "On now."
    const val switchedOff = "Off now."
    const val turnItOn = WordsAgentUpdate.keepYes
    const val switchOff = "Turn off"
    const val clear = nebrio.home.WordsHomeFrame.filterClear
}
