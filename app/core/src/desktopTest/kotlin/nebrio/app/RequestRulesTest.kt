package nebrio.app

import kotlinx.coroutines.runBlocking
import nebrio.connection.LinkFinding
import nebrio.connection.PairingLinks
import nebrio.connection.RouteResult
import nebrio.connection.SpeechEnd
import nebrio.manage.testing.Bed
import nebrio.model.common.*
import nebrio.model.connection.PairingLink
import nebrio.model.speech.SpeechFrame
import nebrio.model.wire.*
import nebrio.sending.*
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** What a picture keeps, how long each request waits, what is repeated, the speech channel, the links. */
class RequestRulesTest : Base() {
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private val Bed.server get() = app.connections.server(key)!!
    private val choirbook = SessionId("6b1f0e2a-choirbook")

    @Test fun `the line, the accounts, speech and the choices are in the picture and kept over a restart`() {
        val b = bed()
        val p = { b.server.view.value.picture!! }
        assertEquals(2, p().sealedLine!!.waiting.size); assertEquals(2, p().accounts!!.size)
        assertTrue(p().speech!!.canListen); assertEquals("ch-7", p().isolatedChoices!!.revision)
        b.live.event("sealed_line_changed~empty"); b.live.event("accounts_changed~none"); b.live.event("speech_changed~can-fetch"); b.live.event("isolated_choices_changed~as-it-begins")
        b.until("each changed") { p().sealedLine!!.waiting.isEmpty() && !p().speech!!.canListen && p().isolatedChoices!!.revision != "ch-7" }
        val now = p()
        val l = b.live; b.s.gates.forEach { it.refuse() }; l.drop()
        b.until("away") { !b.server.view.value.live }
        b.restart(connected = false)
        b.until("kept") { b.server.view.value.picture != null }
        assertEquals(listOf(now.sealedLine, now.accounts, now.speech, now.isolatedChoices), listOf(p().sealedLine, p().accounts, p().speech, p().isolatedChoices))
    }

    @Test fun `the deadlines are the contract's`() {
        for (t in listOf("session.start", "session.restart", "session.clear", "session.go_back", "session.pick_up")) assertEquals(40_000L, RequestPolicies.deadlineMillis(t), t)
        assertEquals(110_000L, RequestPolicies.deadlineMillis("sealed.work.push"))
        assertEquals(10_000L, RequestPolicies.deadlineMillis("sealed.work.bring"))
    }

    @Test fun `TS-70 no second try by itself for bringing, pushing, switching and throwing away`() {
        for (t in listOf("sealed.work.push", "sealed.work.bring", "sealed.work.discard", "sealed.kept.discard", "accounts.add", "accounts.signin", "accounts.use", "accounts.remove", "speech.fetch", "speech.remove", "speech.pass", "sealed.patch.open", "session.start"))
            assertEquals(WhenLost.SayNotKnown, RequestPolicies.whenLost(t), t)
        assertEquals(WhenLost.ShowAgain, RequestPolicies.whenLost("menu.choose"))
        for (t in listOf("sealed.work.read", "sealed.work.diff", "sealed.work.proposal", "sealed.kept.read", "session.board", "speech.check")) assertEquals(WhenLost.Reread, RequestPolicies.whenLost(t), t)
        for (t in listOf("sealed.more_time", "sealed.line.remove", "sealed.limit.set", "isolated_choices.change")) assertEquals(WhenLost.RepeatSameId, RequestPolicies.whenLost(t), t)
    }

    // ---- the speech channel

    private fun Bed.channel(): nebrio.connection.SpeechChannel = runBlocking {
        val pass = assertIs<Outcome.Succeeded<SpeechPass.Result>>(server.request(SpeechPass(RequestIds.next()))).value
        assertIs<RouteResult.Ok<nebrio.connection.SpeechChannel>>(server.routes.openSpeech(pass.pass)).value
    }

    @Test fun `sound goes in pieces the contract takes and the words come back in order`() = runBlocking {
        val b = bed()
        val c = b.channel()
        c.start("t-1", "en-GB")
        val bytes = ByteArray(70_000) { it.toByte() }
        assertTrue(c.sound(bytes))
        val f = b.s.awaitSpeech()
        b.until("all of it") { f.sound.sumOf { it.size } == bytes.size }
        assertTrue(f.sound.all { it.size <= SpeechFrame.MaxChunkBytes })
        assertTrue(f.sound.fold(ByteArray(0)) { a, x -> a + x }.contentEquals(bytes))
        f.ready(); f.words(1, "", "the"); f.done("The end.")
        assertEquals(SpeechFrame.Ready("t-1"), c.frames.receive())
        assertEquals("the", assertIs<SpeechFrame.Words>(c.frames.receive()).guess)
        assertEquals("The end.", assertIs<SpeechFrame.Done>(c.frames.receive()).text)
        assertEquals(SpeechEnd.Closed(1000), c.ended.await())
        assertFalse(c.sound(ByteArray(2)))
    }

    @Test fun `TS-23 a pass is good once, and a removed device's take ends at once`() = runBlocking {
        val b = bed()
        val pass = assertIs<Outcome.Succeeded<SpeechPass.Result>>(b.server.request(SpeechPass(RequestIds.next()))).value
        assertFalse(pass.pass in pass.toString())
        val c = assertIs<RouteResult.Ok<nebrio.connection.SpeechChannel>>(b.server.routes.openSpeech(pass.pass)).value
        assertIs<RouteResult.TurnedDown>(b.server.routes.openSpeech(pass.pass))
        c.start("t-1", null)
        b.s.awaitSpeech().close(4330)
        assertEquals(SpeechEnd.Closed(4330), c.ended.await())
    }

    // ---- the links

    private val fragment = "speaks=1&proof=" + "ab".repeat(32) + "&code=2IZOS-JS6YP-VPF6Q-Q7PHN-IIF5L&at=192.168.1.4:6327&name=attic"

    @Test fun `a nebrio link is a pairing link like the one the server shows, and nothing else is`() {
        val a = assertIs<LinkFinding.Found>(PairingLinks.find("go: nebrio://join#$fragment.", PairingLink.From.Pasted)).link
        assertEquals(assertIs<LinkFinding.Found>(PairingLinks.find("https://192.168.1.4:6327/join#$fragment", PairingLink.From.Pasted)).link, a)
        for (bad in listOf("nebrio://open#$fragment", "nebrio://join/x#$fragment", "nebrio://pair#$fragment", "nebrio://session/6b1f", "xnebrio:join#$fragment", "nebrio://join#" + "x".repeat(5000)))
            assertFalse(PairingLinks.find(bad, PairingLink.From.Pasted) is LinkFinding.Found, bad)
    }
}
