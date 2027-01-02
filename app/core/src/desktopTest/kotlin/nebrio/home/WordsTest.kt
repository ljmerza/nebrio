package nebrio.home

import nebrio.connection.ConnectionNote
import nebrio.model.connection.MachineKind
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.Caution
import nebrio.model.accounts.ProviderHindrance
import nebrio.model.common.AgentKind
import nebrio.model.common.ProviderId
import nebrio.model.common.ShortText
import nebrio.model.connection.Address
import nebrio.model.connection.Battery
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.Reachability
import nebrio.model.connection.Route
import nebrio.connection.LinkFinding
import nebrio.model.sessions.WhatNext
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionStop
import nebrio.model.sessions.Wall
import nebrio.model.sessions.PutRightFirst
import nebrio.model.connection.ServerUpdate
import nebrio.model.device.HomeArrangement
import nebrio.model.device.SwipeAction
import nebrio.model.sessions.Group
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.reflect.Modifier
import java.time.ZoneId

/**
 * Every word a person reads: none blames the person, shows a wire code word or says "successfully". Every
 * function of every Words object is called with sample values of each kind (Java reflection in this test only), and
 * every constant read.
 */
class WordsTest {
    private val zone = ZoneId.of("Europe/London")
    private val long = "A very long name ".repeat(12).trim()
    private val samples: Map<Class<*>, List<Any?>> = mapOf<Class<*>, List<Any?>>(
        String::class.java to listOf("attic-box", long, ""),
        Int::class.javaPrimitiveType!! to listOf(0, 1, 2, 9, 25, 120),
        Long::class.javaPrimitiveType!! to listOf(0L, 45_000L, 61_000L, 5 * 3_600_000L, T0, 3 * 86_400_000L),
        Boolean::class.javaPrimitiveType!! to listOf(true, false),
        java.lang.Integer::class.java to listOf(null, 40),
        java.lang.Long::class.java to listOf(null, T0),
        java.lang.Boolean::class.java to listOf(null, true, false),
        ZoneId::class.java to listOf(zone),
        List::class.java to listOf(emptyList<String>(), listOf("attic-box"), listOf("attic-box", "vestry-mac", "garage-pi"), listOf(Address("fd00::1", 6327), Address("192.168.1.30", 6327))),
        ShortText::class.java to listOf(null, ShortText("Print the alto parts", false, false, false), ShortText(long, true, true, false)),
        Address::class.java to listOf(Address("192.168.1.30", 6327), Address("fd00::1", 6327)),
        Reachability::class.java to listOf(Reachability.Connecting, Reachability.Connected(Route.Direct, Address("192.168.1.30", 6327), T0),
            Reachability.Reconnecting(2, T0 + 30_000), Reachability.Offline(OfflineReason.NO_ANSWER, emptyMap(), T0 + 30_000, T0),
            Reachability.VersionsApart(PairingFailure.VersionsApart.Side.App, null), Reachability.VersionsApart(PairingFailure.VersionsApart.Side.Server, null),
            Reachability.Unpaired, Reachability.WaitingForKeychain, Reachability.DisconnectedByPerson),
        PairingFailure::class.java to listOf(PairingFailure.NotAPairingLink, PairingFailure.NoCodeShowing, PairingFailure.CodeSpent, PairingFailure.CodeWrong,
            PairingFailure.TooManyCodes(9), PairingFailure.VersionsApart(PairingFailure.VersionsApart.Side.App), PairingFailure.VersionsApart(PairingFailure.VersionsApart.Side.App, "4.1.0"), PairingFailure.VersionsApart(PairingFailure.VersionsApart.Side.Server),
            PairingFailure.NotReached(OfflineReason.PHONE_NO_NETWORK, emptyMap()), PairingFailure.NotReached(OfflineReason.NO_ANSWER, emptyMap()), PairingFailure.NotReached(OfflineReason.NOT_RUNNING, emptyMap()),
            PairingFailure.NotReached(OfflineReason.OTHER_IDENTITY, emptyMap()), PairingFailure.ServerSaid("It broke.", true),
            PairingFailure.Keychain(nebrio.model.connection.KeychainTrouble.Locked), PairingFailure.Keychain(nebrio.model.connection.KeychainTrouble.Missing)),
        LinkFinding::class.java to listOf(LinkFinding.NotALink, LinkFinding.TooLong(4096), LinkFinding.OtherVersion(PairingFailure.VersionsApart.Side.App), LinkFinding.OtherVersion(PairingFailure.VersionsApart.Side.Server)),
        AccountHindrance::class.java to AccountHindrance.SignIn.Why.entries.flatMap { listOf(AccountHindrance.SignIn(it, false), AccountHindrance.SignIn(it, true)) } + AccountHindrance.Held.By.entries.map { AccountHindrance.Held(it, null) } +
            AccountHindrance.Pay.Errand.entries.map { AccountHindrance.Pay(it, null) } + AccountHindrance.Wait.Window.entries.flatMap { listOf(AccountHindrance.Wait(it, T0), AccountHindrance.Wait(it, null)) } +
            listOf(AccountHindrance.Other, AccountHindrance.Unrecognised("under_review")),
        SessionState::class.java to listOf(SessionState.Waiting(SessionState.Waiting.By.Ask, null), SessionState.Working(SessionState.Working.Because.Helpers),
            SessionState.Resting(SessionState.Resting.Outcome.Failed, ShortText("tests crashed", false, false, false)), SessionState.Resting(SessionState.Resting.Outcome.ComputerWentDown, null),
            SessionState.Unrecognised("pondering")),
        SessionStop::class.java to listOf(
            SessionStop(Wall.Account(AgentKind.ClaudeCode, AccountHindrance.Wait(AccountHindrance.Wait.Window.Short, T0 + 3_600_000), null), T0, WhatNext.ByItself(WhatNext.After.Limit, T0 + 3_600_000)),
            SessionStop(Wall.Provider(ProviderId("pv-basalt"), "Basalt relay", ProviderHindrance(ProviderHindrance.Kind.Empty, T0, null, 2, "o", null)), T0, WhatNext.SomethingFirst(PutRightFirst.Pay)),
            SessionStop(Wall.Other("Overloaded"), T0, WhatNext.Ready("Nothing is in its way now.", T0 + 3_600_000)),
            SessionStop(Wall.Other("Overloaded"), T0, WhatNext.IfArranged("It won't start by itself unless you say so here.")),
            SessionStop(Wall.Unrecognised("x"), T0, WhatNext.NotFromHere("It waits for its own limit.")),
            SessionStop(Wall.ProviderGone(ProviderId("p"), "Old"), T0, WhatNext.Unrecognised("y"))),
        Battery::class.java to listOf(null, Battery.None, Battery.Reading(18, Battery.Reading.Power.OnBattery, 40, T0), Battery.Reading(60, Battery.Reading.Power.Charging, null, T0)),
        ConnectionNote::class.java to (listOf<ConnectionNote?>(null) + ConnectionNote.entries),
    )

    private fun valuesFor(t: Class<*>): List<Any?>? = samples[t] ?: if (t.isEnum) t.enumConstants.toList() else samples.entries.firstOrNull { it.key.isAssignableFrom(t) }?.value

    private val forbidden = listOf("successfully", "you failed", "your fault", "you entered", "you typed wrong", "invalid", "illegal", "you must", "you forgot",
        "error code", "exception", "null", "undefined", "failed to", "stupid", "oops")
    private val wireWord = Regex("\\b[a-z]+_[a-z_]+\\b")

    private fun check(where: String, s: String, bad: MutableList<String>) {
        val low = s.lowercase()
        forbidden.firstOrNull { low.contains(it) }?.let { bad += "$where: \"$s\" says \"$it\"" }
        wireWord.find(s)?.let { bad += "$where: \"$s\" shows a code word \"${it.value}\"" }
        if (s.contains("Unrecognised") || s.contains("ServerKey(") || s.contains("@")) bad += "$where: \"$s\" shows a raw value"
    }

    @Test fun `a moment within a sentence has the word before it that it needs`() {
        assertEquals("at 19:20", nebrio.manage.WordsCommon.inSentence("19:20"))
        assertEquals("tomorrow 05:00", nebrio.manage.WordsCommon.inSentence("tomorrow 05:00"))
        assertEquals("on 21 June at 19:20", nebrio.manage.WordsCommon.inSentence("21 June at 19:20"))
        assertEquals("Ends by itself tomorrow 05:00", WordsServers.serverLogEnds("tomorrow 05:00"))
    }

    @Test fun `no word blames the person, shows a wire code word or says successfully`() {
        val bad = ArrayList<String>()
        var calls = 0
        for (o in listOf(WordsHome, WordsAlerts, WordsPairing, WordsServers, WordsArrivals, WordsHomeFrame)) {
            val c = o.javaClass
            for (f in c.declaredFields) {
                if (!Modifier.isStatic(f.modifiers) || f.type != String::class.java) continue
                f.isAccessible = true
                (f.get(null) as? String)?.let { check("${c.simpleName}.${f.name}", it, bad); calls++ }
            }
            for (m in c.declaredMethods) {
                if (!Modifier.isPublic(m.modifiers) || m.returnType != String::class.java && m.returnType != WordsPairing.Failure::class.java) continue
                val options = m.parameterTypes.map { valuesFor(it) }
                if (options.any { it == null || it.isEmpty() }) continue
                val n = options.maxOfOrNull { it!!.size } ?: 1
                for (i in 0 until n) {
                    val args = options.map { it!![i % it.size] }.toTypedArray()
                    val r = try { m.invoke(o, *args) } catch (e: java.lang.reflect.InvocationTargetException) {
                        if (e.cause is ClassCastException || e.cause is IllegalArgumentException) continue else throw AssertionError("${c.simpleName}.${m.name}(${args.toList()})", e.cause)
                    } catch (_: IllegalArgumentException) { continue }
                    calls++
                    when (r) {
                        is String -> check("${c.simpleName}.${m.name}", r, bad)
                        is WordsPairing.Failure -> { check("${c.simpleName}.${m.name}", r.headline, bad); check("${c.simpleName}.${m.name}", r.next, bad) }
                    }
                }
            }
        }
        assertTrue("only $calls words were looked at", calls > 400)
        assertTrue(bad.distinct().joinToString("\n"), bad.isEmpty())
    }

    @Test fun `every group, swipe, order and side has words`() {
        Group.entries.forEach { assertTrue(WordsHome.group(it).isNotBlank()) }
        SwipeAction.entries.forEach { assertTrue(WordsHome.swipe(it).isNotBlank()) }
        HomeArrangement.Order.entries.forEach { assertTrue(WordsHome.order(it).isNotBlank()) }
        HomeArrangement.Side.entries.forEach { assertTrue(WordsHome.side(it).isNotBlank()) }
        Caution.entries.forEach { WordsHome.caution(it) }
        ServerUpdate.Now.entries.forEach { WordsServers.updateNow(it) }
    }

    @Test fun `an IPv6 address is written in brackets in the pairing question`() {
        assertTrue(WordsPairing.address(Address("fd00::1", 6327)).startsWith("[fd00::1]"))
    }

    @Test fun `what is said of the connection and of pairing names the device - this phone, this computer, and the other one as the other`() {
        val offline = Reachability.Offline(OfflineReason.PHONE_NO_NETWORK, emptyMap(), null, T0)
        fun said(desktop: Boolean) = listOf(
            WordsHome.keyGone("attic-box", desktop),
            WordsHome.offlineReason(OfflineReason.SERVER_TROUBLE, MachineKind.Linux, null, "attic-box", ConnectionNote.CertificateNotTaken, desktop),
            WordsPairing.failure(PairingFailure.NotReached(OfflineReason.PHONE_NO_NETWORK, emptyMap()), "attic-box", desktop).headline,
            WordsPairing.failure(PairingFailure.NotReached(OfflineReason.NO_ANSWER, emptyMap()), "attic-box", desktop).next)
        // These name neither device.
        for (d in listOf(true, false)) {
            assertEquals("Nothing was tried: there is no network to try it on.", WordsHome.offlineReason(offline.reason, MachineKind.Linux, null, "attic-box", null, d))
            assertNull(WordsHome.offlineNext(offline.reason, MachineKind.Linux, null, d)); assertEquals("The pairing with attic-box has ended", WordsHome.unpairedTitle("attic-box", d))
        }
        for (w in said(true)) { assertTrue(w, w.contains("computer")); assertFalse(w, w.contains("phone")) }
        for (w in said(false)) assertTrue(w, w.contains("phone"))
    }

    @Test fun `a reason only the server knows is said in its own words, and without any this app says its own`() {
        assertEquals("attic-box closed the connection and said: “Come back when the organ is tuned.”",
            WordsHome.offlineReason(OfflineReason.SERVER_TROUBLE, MachineKind.Linux, null, "attic-box", ConnectionNote.ServerSaid, false, "Come back when the organ is tuned."))
        assertEquals("Nebrio answers, but no safe connection comes about. “nebrio doctor” there says why.", WordsHome.offlineReason(OfflineReason.SERVER_TROUBLE, MachineKind.Linux, null, "attic-box", ConnectionNote.ServerSaid, false, null))
    }

    @Test fun `a try that is under way isn't counted down to`() {
        assertEquals("0:20 until the next try", WordsHome.nextTry(20_000)); assertEquals("0:01 until the next try", WordsHome.nextTry(1))
        for (over in listOf(0L, -1L, -9_000L)) assertEquals("Listening for an answer…", WordsHome.nextTry(over))
    }
}
