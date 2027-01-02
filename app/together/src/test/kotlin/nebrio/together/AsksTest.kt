package nebrio.together

import nebrio.model.asks.AnswerKind
import nebrio.model.accounts.Caution
import nebrio.talk.WordsFreedom
import kotlinx.coroutines.launch
import nebrio.model.sessions.SessionState
import nebrio.talk.AskPicture
import nebrio.talk.ChatRow
import nebrio.talk.ViewedSession
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class AsksTest : Bed() {
    private fun bash(command: String, vararg more: Pair<String, Any?>) = obj("tool" to "Bash", "input" to obj("command" to command, "description" to "Does $command"), "ask" to obj(*more), "output" to "ok")
    private fun ViewedSession.ask(what: String): AskPicture { shows("the ask $what") { now.asks.cards.any { it.action?.what?.contains(what) == true && it.canAnswer.can } }; return now.asks.cards.first { it.action?.what?.contains(what) == true } }
    private fun ViewedSession.settled(c: AskPicture) = shows("the ask ${c.title} settled") { now.asks.cards.none { it.id == c.id } }

    @Test fun `a command is permitted once, turned down with a word, permitted from now on by a rule`() {
        val h = host(before = { h ->
            h.project("shop")
            h.play("claude", play(turn("begin", bash("touch one.txt", "lingers" to 400), say("First is through."), bash("touch two.txt"), say("Second is through."),
                bash("npm test", "offers" to arr(obj("row" to "Yes, and don\u2019t ask again for npm test commands in this folder",
                    "suggestion" to obj("type" to "addRules", "rules" to arr(obj("toolName" to "Bash", "ruleContent" to "npm test:*")), "behavior" to "allow", "destination" to "localSettings")))),
                say("All through."))))
        })
        val p = phone()
        val key = p.pair(h)
        // An answered ask's dialog closing is never told as a choice that waits at the terminal.
        val menus = java.util.concurrent.CopyOnWriteArrayList<String>()
        val watch = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined).launch { p.app.connections.view(key)!!.collect { v -> v.picture?.sessions?.values?.forEach { x ->
            if ((x.state as? SessionState.Waiting)?.by == SessionState.Waiting.By.Menu) menus += "${x.menu}" } } }
        val s = p.begin(key, "${h.projects}/shop", "begin") { it.pickCaution(Caution.Ask) }
        val one = s.ask("one.txt")
        assertEquals(AskPicture.Kind.Tool, one.kind)
        eventually("the card in the list") { p.card(s.sessionId.value)?.ask != null }
        s.asks.allowOnce(one.id)
        s.settled(one)
        s.shows("on it goes") { says("First is through.") }
        val two = s.ask("two.txt")
        s.asks.refuse(two.id, "Not that one.")
        s.settled(two)
        s.shows("the refusal in the chat") { steps.any { it.failure != null } || all<ChatRow.AskRecord>().any { it.words.startsWith("Denied") } }
        val three = s.ask("npm test")
        s.shows("the ask in the chat") { all<ChatRow.AskRecord>().singleOrNull { it.short.text == "npm test" }?.words == "Needs your answer" }
        assertTrue(three.buttons.any { it.kind == AnswerKind.AllowAlways && it.offer.can })
        val rule = three.rules.single()
        s.asks.allowAlways(three.id, rule.rule, nebrio.model.asks.RuleScope.Project)
        s.settled(three)
        s.shows("the end") { says("All through.") }
        watch.cancel(); assertEquals(emptyList<String>(), menus)
        assertEquals(listOf("Approved on Test phone", "Denied on Test phone", "Always allowed on Test phone"), s.all<ChatRow.AskRecord>().map { it.words })
        assertTrue("the agent wrote the rule down", File(h.projects, "shop/.claude/settings.local.json").readText().contains("npm test"))
        // The rule is in force, and the session's page of rules says so.
        s.show(nebrio.talk.SessionPage.Rules)
        s.shows("the rules in force") { now.rules.rules.any { it.rule.text.contains("npm test") && it.list.isNotBlank() } }
        // What was refused by the person isn't among the calls refused while nobody looked.
        s.show(nebrio.talk.SessionPage.Refused)
        s.shows("the refused calls read") { now.refused.status.readAt != null }
        assertEquals(0, s.now.refused.calls.size)
    }

    @Test fun `questions are answered by picking and in own words, and declined`() {
        val q = { n: String, many: Boolean -> obj("question" to "Which $n?", "header" to n, "multiSelect" to many, "options" to arr(obj("label" to "Red", "description" to "As fire"), obj("label" to "Blue", "description" to "As water"))) }
        val h = host(before = { h -> h.project("shop"); h.play("claude", play(turn("ask me", obj("questions" to arr(q("colour", false), q("shade", true), q("name", false))), say("Thank you.")), turn("once more", obj("questions" to arr(q("colour", false))), say("Never mind.")))) })
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "ask me")
        s.shows("the questions") { now.asks.cards.firstOrNull()?.questions?.size == 3 }
        val c = s.now.asks.cards.single()
        val (a, b, n) = c.questions
        s.asks.pick(c.id, a.id, 1); s.asks.pick(c.id, b.id, 0); s.asks.pick(c.id, b.id, 1); s.asks.writeOwn(c.id, n.id, "Call it Fern")
        s.asks.sendAnswers(c.id)
        s.settled(c)
        s.shows("thanks") { says("Thank you.") }
        s.write("once more")
        s.shows("the next question") { now.asks.cards.firstOrNull()?.questions?.size == 1 }
        val d = s.now.asks.cards.single()
        s.asks.decline(d.id)
        s.settled(d)
        assertEquals("Answered on Test phone", s.all<ChatRow.AskRecord>().first().words)
        s.shows("what became of it") { all<ChatRow.AskRecord>().last().words == "Skipped on Test phone" }
    }

    @Test fun `a plan is sent back with a word, then approved`() {
        val h = host(before = { h -> h.project("shop"); h.play("claude", play(turn("plan", obj("plan" to "# Do it\n\n1. This\n2. That"), say("Planned."), obj("plan" to "# Better\n\n1. Only this"), say("Built.")), turn(null, obj("plan" to "# Better\n\n1. Only this"), say("Built.")))) })
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "plan it") { it.pickCaution(Caution.PlanFirst) }
        s.shows("the plan") { now.asks.cards.firstOrNull()?.plan?.toString()?.contains("Do it") == true }
        val c = s.now.asks.cards.single()
        assertEquals(AskPicture.Kind.Plan, c.kind)
        s.asks.planOn(c.id, "Shorter, please.")
        s.settled(c)
        s.shows("the better plan") { now.asks.cards.firstOrNull()?.plan?.toString()?.contains("Better") == true }
        val d = s.now.asks.cards.single()
        s.asks.acceptPlan(d.id)
        s.settled(d)
        s.shows("it built") { says("Built.") }
        s.shows("the turn's end") { all<ChatRow.AfterTurn>().isNotEmpty() }
        s.shows("that it left the plan mode") { now.header.caution == WordsFreedom.name(Caution.Ask) }
    }

    @Test fun `two asks at once are permitted together`() {
        val h = host(before = { h -> h.project("shop"); h.play("claude", play(turn("both",
            obj("helper" to obj("description" to "Part one", "prompt" to "Do part one.", "background" to true, "steps" to arr(bash("touch h.txt"), say("Part one is done.")))), bash("touch m.txt"), say("Main is done.")), turn(null, say("Noted.")))) })
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "both") { it.pickCaution(Caution.Ask) }
        s.shows("both asks") { now.asks.cards.size == 2 && now.asks.allowMany.can }
        s.shows("whose ask it is", 5) { now.asks.cards.mapNotNull { it.whose } == listOf("Sub-agent: Part one") }
        s.asks.allowMany()
        s.shows("both settled") { now.asks.cards.isEmpty() && says("Main is done.") }
        s.shows("how it went") { now.asks.allowManyPress == nebrio.talk.Press.Done("2 approved") }
    }
}
