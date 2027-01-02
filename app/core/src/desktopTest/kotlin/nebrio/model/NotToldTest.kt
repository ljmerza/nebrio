package nebrio.model

import nebrio.home.WordsServers
import nebrio.manage.WordsUpkeep
import nebrio.model.accounts.AgentUpdateState
import nebrio.model.chat.ChatEntry
import nebrio.model.connection.ServerUpdate
import nebrio.model.sessions.AwaitedKind
import nebrio.model.sessions.AwaitedList
import nebrio.model.sessions.AwaitedNow
import nebrio.model.sessions.AwaitedThing
import nebrio.model.sessions.BoardRow
import nebrio.model.sessions.SessionState
import nebrio.model.setup.SetupView
import nebrio.model.wire.Decoded
import nebrio.model.wire.HistoryPage
import nebrio.model.wire.Json
import nebrio.model.wire.RulesInForce
import nebrio.model.wire.ServerEvent
import nebrio.model.wire.Interpreter
import nebrio.testing.Fixtures
import nebrio.testing.jstr
import nebrio.testing.o
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId
import nebrio.testing.set

/** What a server doesn't say stays "not told", never 0, an empty word or "done"; and what it says that is newer than the app stays apart from what the app knows. */
class NotToldTest {
    @Suppress("UNCHECKED_CAST")
    private fun <E> event(name: String): E = Interpreter.readEvent(Fixtures.text(name)).valueOrNull() as E

    private inline fun <reified R> answer(name: String): R {
        val asked = Interpreter.readRequest(Fixtures.text(name.substringBefore('~').removeSuffix(".answer") + ".request")).valueOrNull()!!
        return (Interpreter.readAnswer(Fixtures.obj(name).also { it["requestId"] = jstr(asked.requestId.value) }.let(Json::write), asked) as Decoded.Ok).value.ok as R
    }

    @Test fun `a helper whose files don't say when it began has no beginning, in the session, the chat and the board`() {
        val at = event<ServerEvent.SessionActivityEvent>("session_activity~helper-without-beginning").activity.helpers
        assertEquals(listOf(1797238620000, null), at.map { it.startedAt })
        assertNull((event<ServerEvent.ChatUpdate>("chat_update~helper-without-beginning").upserts.single() as ChatEntry.Helper).startedAt)
        assertEquals(listOf(1797238560000, null), answer<nebrio.model.sessions.Board>("session.board.answer~helper-without-beginning").rows.map { (it as BoardRow.Helper).startedAt })
    }

    @Test fun `a sub-agent's entry has its kind and what it used in all, and none of it where the files don't say it`() {
        fun entry(name: String) = event<ServerEvent.ChatUpdate>(name).upserts.single() as ChatEntry.Helper
        assertEquals(listOf<Any?>("Explore", 41_200L, 12L), entry("chat_update~helper-with-what-it-used").let { listOf(it.helperType, it.tokens, it.toolUses) })
        assertEquals(listOf<Any?>(null, null, null), entry("chat_update~helper-without-beginning").let { listOf(it.helperType, it.tokens, it.toolUses) })
    }

    @Test fun `what the server found in its files comes with its facts, in its order, a kind the app doesn't know too`() {
        val e = event<ServerEvent.ServerChanged>("server_changed~changed-outside")
        assertEquals(listOf("changed_outside", "set_aside", "newer_version"), e.notices.map { it.kind }); assertTrue(e.notices[1].says.endsWith("3 were lost."))
        assertEquals(listOf("moved_house" to "The server's files were moved to another disk."), event<ServerEvent.ServerChanged>("server_changed~unknown-notice").notices.map { it.kind to it.says })
        assertEquals(emptyList<Any>(), event<ServerEvent.ServerChanged>("server_changed").notices)
    }

    @Test fun `how a server is brought up to date is said in its own words, whole, by package and in a container`() {
        for ((name, why) in listOf("server_update_changed~system-package" to ServerUpdate.Switch.Impossible.Why.SystemPackage, "server_update_changed" to ServerUpdate.Switch.Impossible.Why.Container)) {
            val s = event<ServerEvent.ServerUpdateChanged>(name).serverUpdate.switch as ServerUpdate.Switch.Impossible
            assertEquals(why, s.why); assertTrue(WordsServers.cantUpdate(s.why, s.howToUpdate).endsWith(". " + s.howToUpdate))
        }
    }

    @Test fun `a server without published releases says so, and a failure without a release names none`() {
        val s = event<ServerEvent.ServerUpdateChanged>("server_update_changed~not-published").serverUpdate.switch as ServerUpdate.Switch.Impossible
        assertEquals(ServerUpdate.Switch.Impossible.Why.NotPublished, s.why); assertTrue(WordsServers.cantUpdate(s.why, s.howToUpdate).endsWith(s.howToUpdate))
        val f = event<ServerEvent.ServerUpdateChanged>("server_update_changed~wrong-address").serverUpdate.failure!!
        assertNull(f.release); val zone = ZoneId.of("UTC")
        for (next in listOf(f.nextTryAt, null)) { val w = WordsUpkeep.failure(f.release, f.says, next, f.at, zone); assertTrue(w, w.startsWith(f.says)); assertFalse(w, "null" in w) }
    }

    @Test fun `who turned an update on, whose the recogniser is, how many more a day had, what a rule's file is wrong in, and which choice is off`() {
        fun by(name: String) = (event<ServerEvent.AgentChanged>(name).agent.update!!.switch as AgentUpdateState.Switch.Possible)
        assertEquals("Priya's phone", by("agent_changed~update-waiting").onBy)
        assertNull((((Interpreter.readEvent(Json.write(Fixtures.obj("agent_changed~update-waiting").also { it.o("agent").o("update").o("switch")["onBy"] = null }))).valueOrNull() as ServerEvent.AgentChanged).agent.update!!.switch as AgentUpdateState.Switch.Possible).onBy)
        assertEquals(2, event<nebrio.model.wire.SpeechChanged>("speech_changed~can-fetch").speech.credit!!.lines().size)
        assertEquals(37, answer<HistoryPage.Result>("history.page.answer~more-that-day").days.single().more); assertTrue(answer<HistoryPage.Result>("history.page.answer").days.all { it.more == null })
        val r = answer<RulesInForce.Result>("session.rules.answer~a-file-not-read")
        assertEquals("project" to "A comma is missing in line 14, so nothing in this file counts.", r.notRead.single().let { it.from to it.says }); assertEquals(emptyList<Any>(), answer<RulesInForce.Result>("session.rules.answer").notRead)
        assertEquals("disabled", answer<SetupView>("setup.read.answer~codex-cannot").everyday.single().off)
    }

    @Test fun `what a session waits for is counted by kind, and one the app doesn't know counts as something else`() {
        val e = event<ServerEvent.SessionChanged>("session_changed~waits-for-several").session
        assertEquals(SessionState.Working(SessionState.Working.Because.SetGoing), e.state)
        assertEquals(listOf(AwaitedKind.Helper to 2, AwaitedKind.Isolated to 1, AwaitedKind.Announced to 1, AwaitedKind.Command to 1), e.awaited!!.counted.map { it.kind to it.count }); assertEquals(listOf(AwaitedNow.Count(AwaitedKind.Command, 1)) to 1, e.awaited!!.alsoRuns to e.awaited!!.endedBadly)
        assertEquals(listOf(AwaitedKind.AgentProgram to 1, AwaitedKind.Unknown to 2), event<ServerEvent.SessionChanged>("session_changed~awaited-unknown-kind").session.awaited!!.counted.map { it.kind to it.count })
        assertNull("not known is not nothing", event<ServerEvent.SessionChanged>("session_changed").session.awaited)
    }

    @Test fun `TS-144 what nobody saw end well, and a state the app doesn't know, is not read as done`() {
        assertEquals(listOf(AwaitedThing.State.Running, AwaitedThing.State.Failed, AwaitedThing.State.Succeeded, AwaitedThing.State.EndedUnknown, AwaitedThing.State.Stopped), answer<AwaitedList>("session.awaited.answer~ended").things.map { it.state })
        val l = answer<AwaitedList>("session.awaited.answer~unknown-words")
        assertEquals(AwaitedThing.State.Unknown, l.things[0].state); assertEquals(AwaitedKind.Unknown, l.things[0].kind); assertEquals(AwaitedThing.WhyNot.Unknown to AwaitedThing.Program.Unknown, l.things[1].let { it.whyNot to it.program })
        assertEquals(listOf(AwaitedList.CantSee.Unknown), l.cantSee)
        assertEquals(listOf(AwaitedList.CantSee.Commands, AwaitedList.CantSee.AgentPrograms, AwaitedList.CantSee.LeftRunning), answer<AwaitedList>("session.awaited.answer~cant-see").cantSee)
    }
}
