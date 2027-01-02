package nebrio.connection

import nebrio.connection.ConnectionLog.Stretch
import nebrio.model.common.ServerKey
import nebrio.model.connection.ConnectionLogEntry
import nebrio.model.connection.EndReason
import nebrio.model.connection.Route
import nebrio.model.connection.TryResult
import nebrio.model.connection.What
import nebrio.platform.InMemoryFileStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The single entries told as stretches of time in which a computer was reached, or wasn't. */
class StretchesTest {
    private val log = ConnectionLog(InMemoryFileStore(), nebrio.platform.VirtualClock(0))
    private fun settled(route: Route = Route.Direct) = What.Settled(route, "10.4.7.2", 4180, clockAheadMillis = 0)
    private fun tried(r: TryResult) = What.Tried(Route.Direct, "10.4.7.2", 4180, r, 900, null)
    private fun ended(why: EndReason) = What.Ended(why, null, 5_000)
    /** [what] in the order it happened; the log hands it over newest first. */
    private fun of(vararg what: Pair<Int, What>, server: String = "s") = what.map { (at, w) -> ConnectionLogEntry(at * 1_000L, ServerKey(server), "ferry-house", at.toLong(), w) }.reversed()
    private fun said(l: List<Stretch>) = l.map { "${if (it.connected) "in" else "out"} ${it.from / 1000}-${it.till?.div(1000) ?: if (it.endUnseen) "?" else ""} ${it.entries.size}" }

    @Test fun `it was reached, lost, looked for and reached again`() {
        val l = log.stretches(of(1 to tried(TryResult.Connected), 2 to settled(), 60 to ended(EndReason.SilenceTimeout), 65 to tried(TryResult.NoAnswer), 70 to What.Waiting(9_000, null), 80 to tried(TryResult.NoAnswer), 90 to settled()))
        assertEquals(listOf("in 90- 1", "out 60-90 4", "in 2-60 1", "out 1-2 1"), said(l))
        assertEquals("nothing was heard any more; 2 tries in vain: no answer", log.why(l[1])); assertEquals("directly, 10.4.7.2:4180", log.why(l[0]))
    }

    @Test fun `another way for the same connection ends nothing, and one that was cut off without a word says that its end wasn't seen`() {
        val way = of(1 to settled(Route.PairedAddress), 9 to ended(EndReason.SwitchedRoute), 10 to settled(), 20 to What.CertificateRenewed)
        assertEquals(listOf("in 1- 4"), said(log.stretches(way))); assertEquals("directly, 10.4.7.2:4180", log.why(log.stretches(way).single()))
        assertEquals(listOf("in 50- 1", "in 1-? 1"), said(log.stretches(of(1 to settled(), 50 to settled()))))
    }

    @Test fun `a connection's line says how far the two clocks are apart, for whoever lays both logs beside each other`() {
        fun line(ahead: Long) = log.line(What.Settled(Route.Direct, "10.4.7.2", 4180, ahead))
        assertEquals("connected directly, 10.4.7.2:4180; its clock is this one's", line(-400))
        assertEquals("connected directly, 10.4.7.2:4180; its clock is 1m 5s ahead", line(65_200))
        assertEquals("connected directly, 10.4.7.2:4180; its clock is 9s behind", line(-9_000))
    }

    @Test fun `each computer has its own, the newest first over all`() {
        val l = log.stretches(of(1 to settled(), 30 to ended(EndReason.NetworkLost)) + of(12 to settled(), server = "t"))
        assertEquals(listOf("s" to 30L, "t" to 12L, "s" to 1L), l.map { it.server.value to it.from / 1000 }); assertTrue(log.stretches(emptyList()).isEmpty())
    }
}
