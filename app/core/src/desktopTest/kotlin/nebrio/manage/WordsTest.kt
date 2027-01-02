package nebrio.manage

import org.junit.Assert.assertEquals
import org.junit.Test

/** What the words of these pages come to with real numbers, days and names in them. */
class WordsTest {
    @Test fun `a device set to twelve hours reads its clock in twelve, noon and midnight among them`() {
        val zone = java.time.ZoneId.of("UTC"); fun at(t: String) = WordsCommon.clock(java.time.Instant.parse("2026-12-15T${t}:00Z").toEpochMilli(), zone)
        assertEquals(listOf("00:05", "12:00", "16:10"), listOf("00:05", "12:00", "16:10").map(::at))
        nebrio.platform.Here.twelveHours = true
        try { assertEquals(listOf("12:05 AM", "9:30 AM", "12:00 PM", "4:10 PM"), listOf("00:05", "09:30", "12:00", "16:10").map(::at)) } finally { nebrio.platform.Here.twelveHours = false }
    }

    @Test fun `a time says at only before a bare hour`() {
        val zone = java.time.ZoneId.of("UTC"); val now = java.time.Instant.parse("2026-12-15T12:00:00Z").toEpochMilli(); val h = 3_600_000L
        assertEquals("resets at 14:00, in 2 h", WordsAccounts.startsAgain(now + 2 * h, now, zone))
        assertEquals("resets tomorrow 09:00, in 21 h", WordsAccounts.startsAgain(now + 21 * h, now, zone))
        assertEquals("resets on Friday 09:00, in 2 days 21 h", WordsAccounts.startsAgain(now + 69 * h, now, zone))
        assertEquals("resets on 25 December, 09:00, in 9 days 21 h", WordsAccounts.startsAgain(now + 237 * h, now, zone))
    }

    @Test fun `numbers over a thousand stand in threes wherever they are counted`() {
        assertEquals("+5,000 −0", nebrio.changes.WordsChanges.counts(5000, 0)); assertEquals("+1,200 −30", nebrio.talk.Words.changeCounts(1200, 30))
        assertEquals("41,206 more", nebrio.isolated.WordsIsolated.more(41206)); assertEquals("43% used", WordsAccounts.used(43))
    }

    @Test fun `just under a million or a billion tokens is said as one, never as a thousand of the smaller`() {
        assertEquals(listOf("999k", "1M", "1M", "999M", "1B"), listOf(999_499L, 999_500L, 999_999L, 999_499_999L, 999_500_000L).map(WordsCommon::tokens))
        assertEquals(listOf("about 999.9k tokens", "about 1M tokens", "about 1M tokens"), listOf(999_949L, 999_950L, 999_999L).map(nebrio.talk.Words::tokens))
    }

    @Test fun `an update that failed for want of an address says only that`() {
        val zone = java.time.ZoneId.of("UTC")
        assertEquals("The address of the releases is wrong.", WordsUpkeep.failure(null, "The address of the releases is wrong.", null, 0, zone))
        assertEquals("Not tried again by itself. To have it tried once more, turn the switch off and on. 1.0.1 couldn't be installed: The disk is full.", WordsUpkeep.failure("1.0.1", "The disk is full.", null, 0, zone))
    }
}
