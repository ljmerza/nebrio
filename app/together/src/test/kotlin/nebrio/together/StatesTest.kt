package nebrio.together

import nebrio.model.accounts.Caution
import nebrio.model.common.AgentKind
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.sessions.Group
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionState.Resting.Outcome
import nebrio.model.sessions.SessionState.Waiting.By
import nebrio.model.sessions.SessionState.Working.Because
import nebrio.talk.ViewedSession
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The list with a session in every state there is, each under its heading with its sentence, and what the turn of a state does to it. */
class StatesTest : Bed() {
    private fun Phone.stands(key: ServerKey, id: SessionId, group: Group, seconds: Long = 30, state: (SessionState) -> Boolean) =
        eventually("${session(key, id)?.name?.text} in $group", seconds, { "${session(key, id)?.state} ${card(id)}" }) { state(session(key, id)!!.state) && card(id)?.group == group }
    private fun Phone.says(id: SessionId) = card(id).let { c -> listOfNotNull(c?.now?.text, c?.stop, *c?.notes.orEmpty().toTypedArray(), *c?.marks.orEmpty().toTypedArray()).joinToString(" | ") }

    @Test fun `each state stands under its heading and says what it waits for or how it ended`() {
        val h = host { h ->
            h.project("shop")
            h.play("claude", play(
                turn("long one", say("At it."), obj("until" to "long"), say("Long one done.")),
                turn("may you", obj("tool" to "Bash", "input" to obj("command" to "touch a", "description" to "A file"), "ask" to obj(), "output" to "")),
                turn("in words", say("There are two branches. Which one shall I take?")),
                turn("with a helper", obj("helper" to obj("description" to "Counts the shelves", "prompt" to "Count", "background" to true, "steps" to arr(obj("until" to "helper"), say("Three.")))), say("A helper counts.")),
                turn("with a command", obj("background" to obj("command" to "while [ ! -e built ]; do sleep 0.1; done", "description" to "Builds on")), say("It builds.")),
                turn("breaks", obj("fails" to obj("text" to "API Error: 529 Overloaded", "error" to "overloaded", "status" to 529))),
                turn("too much", obj("limit" to obj("inWords" to "9pm", "resetsAt" to System.currentTimeMillis() + 7_200_000))),
                turn("stop me", say("On my way."), obj("until" to "never")),
                turn("simple", say("Simple.")),
            ))
        }
        val p = phone(); val key = p.pair(h)
        fun begin(words: String): ViewedSession = p.begin(key, "${h.projects}/shop", words) { it.pickCaution(Caution.Ask) }
        val long = begin("long one").sessionId.value; val may = begin("may you").sessionId.value; val words = begin("in words").sessionId.value
        val helper = begin("with a helper").sessionId.value; val command = begin("with a command").sessionId.value
        val breaks = begin("breaks").sessionId.value
        p.stands(key, breaks, Group.Resting) { it is SessionState.Resting && it.outcome == Outcome.Failed }
        eventually("why it failed", 15, { p.says(breaks) }) { p.says(breaks).let { "verloaded" in it || "its service is silent" in it } }
        val limit = begin("too much").sessionId.value
        val stop = begin("stop me"); val simple = begin("simple").sessionId.value

        p.stands(key, long, Group.Working) { it == SessionState.Working(Because.Main) }
        p.stands(key, may, Group.Waiting) { it is SessionState.Waiting && it.by == By.Ask }
        assertTrue(p.says(may), p.says(may).contains("touch a") && p.card(may)!!.ask != null)
        p.stands(key, words, Group.Waiting) { it is SessionState.Waiting && it.by == By.QuestionInWords }
        assertTrue(p.says(words), p.says(words).contains("Which one shall I take?"))
        p.stands(key, helper, Group.Working) { it == SessionState.Working(Because.Helpers) }
        p.stands(key, command, Group.Working) { it is SessionState.Working && (it.because == Because.SetGoing || it.because == Because.Watching) }
        p.stands(key, limit, Group.Resting) { it is SessionState.Resting && it.outcome == Outcome.Stopped }
        assertTrue("${p.session(key, limit)!!.stop} ${p.says(limit)}", p.session(key, limit)!!.stop != null && p.says(limit).contains("Continues"))
        p.stands(key, stop.sessionId.value, Group.Working) { it == SessionState.Working(Because.Main) }
        stop.shows("under way") { says("On my way.") }
        stop.changes.stop()
        p.stands(key, stop.sessionId.value, Group.Resting) { it is SessionState.Resting && it.outcome == Outcome.Stopped }
        p.stands(key, simple, Group.Resting) { it is SessionState.Resting && it.outcome == Outcome.Done }

        // What was waited for comes: each moves by itself.
        h.open("long"); h.open("helper"); java.io.File(h.projects, "shop/built").writeText("")
        for (id in listOf(long, helper, command)) p.stands(key, id, Group.Resting) { it is SessionState.Resting && it.outcome == Outcome.Done }
        assertEquals(2, p.app.home.home.picture.value.groups.first { it.cards.any { c -> c.group == Group.Waiting } }.cards.size)
    }

    @Test fun `power cut under a turn - it stands as cut off after the computer is back, and goes on when written to`() {
        val h = host { h -> h.project("shop"); h.play("claude", play(turn("long one", say("At it."), obj("until" to "long")), turn("go on", say("The third verse, then.")))) }
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "long one")
        s.shows("under way") { says("At it.") }
        h.powerCut()
        eventually("away") { !p.view(key).live && p.card(s.sessionId.value)?.faded == true }
        h.start(); p.connected(key, 60)
        p.stands(key, s.sessionId.value, Group.Resting) { it is SessionState.Resting && it.outcome == Outcome.ComputerWentDown }
        // Nothing carries it any more: it is taken up again first.
        s.shows("it can be picked up") { now.changes.pickUp.can }
        s.changes.pickUp()
        s.write("go on")
        s.shows("it goes on", 60) { says("The third verse, then.") }
    }

    @Test fun `a question to nobody waits for thirty days and over a restart, says since when, and is answered then`() {
        val h = host(Computer(codex = true)) { h -> h.project("shop")
            for (agent in listOf("codex", "claude")) h.play(agent, play(turn(null, obj("tool" to "Bash", "input" to obj("command" to "touch a", "description" to "A file"), "ask" to obj(), "output" to ""), say("Went on.")))) }
        val p = phone(); val key = p.pair(h)
        for (agent in listOf(AgentKind.Codex, AgentKind.ClaudeCode)) {
            val s = p.begin(key, "${h.projects}/shop", "make it") { it.pickAgent(agent) }
            s.shows("the ask") { now.asks.cards.any { it.canAnswer.can } }
            val since = p.session(key, s.sessionId.value)!!.waitsSince
            assertNotNull("$agent: since when", since)
            h.later(30 * 86_400_000L)
            if (agent == AgentKind.ClaudeCode) { h.restart(); p.connected(key, 60) }
            s.shows("$agent: still asked", 60) { now.asks.cards.singleOrNull()?.canAnswer?.can == true }
            assertEquals("$agent: since the same moment", since, p.session(key, s.sessionId.value)!!.waitsSince)
            // A server on which thirty days pass in a moment gives up its connections: what was pressed into one that goes is pressed again.
            eventually("$agent: it goes on", 60, { "${s.now.asks.cards.map { it.title }}" }) { s.now.asks.cards.firstOrNull { it.canAnswer.can }?.let { s.asks.allowOnce(it.id) }; s.says("Went on.") }
        }
    }
}
