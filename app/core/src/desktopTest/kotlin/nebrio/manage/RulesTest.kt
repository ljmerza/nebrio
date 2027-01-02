package nebrio.manage

import nebrio.manage.testing.Bed
import nebrio.manage.testing.agentIn
import nebrio.manage.testing.fine
import nebrio.manage.testing.session
import nebrio.model.accounts.ProviderKind
import nebrio.model.common.AgentKind
import nebrio.model.common.SessionId
import nebrio.model.files.Download
import nebrio.model.setup.Level
import nebrio.model.setup.SetupChange
import nebrio.model.wire.Json
import nebrio.testing.Base
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The rules this piece keeps, each by number, each with a try at breaking it (SAFETY.md). */
class RulesTest : Base() {
    private val reports = SessionId("0d9e8f7a-reports")

    @Test fun `CS-42 a locked file is listed by name only - opening it sends nothing, and nothing offers to download it`() {
        val b = Bed().closing()
        b.answer("files.list") { b.ok("files.list.answer") }
        val f = b.m.folder(b.key, path = "/home/priya/code/choirbook").closing()
        b.until("listed") { f.picture.value.rows.isNotEmpty() }
        val env = f.picture.value.rows.single { it.name == ".env" }
        assertTrue(env.locked)
        assertEquals(ListedFile.LeadsTo.Explanation, env.leadsTo)
        f.open(env)
        b.until("explained") { f.picture.value.explanation != null }
        never("asked for it") { b.requestsOf("files.open").isNotEmpty() || b.s.seen.any { it.path.contains(".env") } }
    }

    @Test fun `CS-43 a scratch picture can't be listed, downloaded or handed on, and its ticket is used once`() {
        val b = Bed().closing()
        b.s.pictures["shot.png"] = byteArrayOf(1, 2, 3)
        b.answer("files.view_private") { b.ok("files.view_private.answer") }
        val v = b.m.scratch(b.key, AgentKind.ClaudeCode, "shot.png", SessionId("77aa01c4-spokes")).closing()
        b.until("shown") { (v.picture.value.shown as? FileShown.Picture)?.blob != null }
        for (p in Download.Purpose.values()) assertNull(v.handOn(p))
        assertTrue(b.requestsOf("files.list").isEmpty())
        assertTrue(b.s.seen.none { it.path.startsWith("/v1/files/content") })
        val asked = b.s.seenAt("/v1/view/").single()
        val again = kotlinx.coroutines.runBlocking { b.app.connections.server(b.key)!!.routes.privateView(asked.path.removePrefix("/v1/view/")) }
        assertTrue("used once: $again", again is nebrio.connection.RouteResult.TurnedDown)
    }

    @Test fun `CS-55 AS-6 no log holds a sign-in code, its page address or a provider key`() {
        val b = Bed().closing()
        b.m.debugLog.switchOn()
        val s = b.m.signIn(b.key).closing()
        b.until("page") { s.picture.value.canPaste }
        s.openPage()
        s.paste("CODESECRET1#statepart".toCharArray())
        b.until("code sent") { b.requestsOf("signin.code").isNotEmpty() }
        val f = b.m.providerEntry(b.key).closing()
        f.setKind(ProviderKind.OpenRouter); f.setName("Q"); f.setKey("sk-or-KEYSECRET2".toCharArray()); f.save()
        b.until("saved") { b.requestsOf("provider.save").isNotEmpty() && !f.picture.value.press.busy }
        b.m.debugLog.note(AppDebugLog.Kind.SignIn, AppDebugLog.Result.Done)
        val settings = b.m.appSettings().closing()
        settings.sendLog(b.key)
        b.until("sent") { settings.picture.value.press is Press.Done }
        val logs = String(b.s.appLogs.single().bytes) + b.app.connections.log.copy("0.9.0")
        for (secret in listOf("CODESECRET1", "statepart", "KEYSECRET2", "oauth", "state=ab12")) assertFalse(secret, logs.contains(secret))
    }

    @Test fun `CS-61 a forgotten server's account page sends nothing anywhere, and its line and card go`() {
        val b = Bed(edit = { it.agentIn()["account"] = fine() }).closing()
        val page = b.m.agentAccount(b.key, AgentKind.ClaudeCode).closing()
        b.until("drawn") { page.picture.value.switches.isNotEmpty() && b.link.canAct(b.key) }
        kotlinx.coroutines.runBlocking { b.app.connections.forget(b.key) }
        b.m.forget(b.key)
        val before = b.s.requests.size
        page.setSwitch("continue_after_signin", false)
        page.checkAgain()
        b.until("said") { page.picture.value.press is Press.CantNow || page.picture.value.switches.isEmpty() }
        never("sent", 200) { b.s.requests.size > before }
        b.until("line gone") { b.m.standing.allowance(b.key).value == null }
    }

    @Test fun `VS-17 a covered session name is shown as the server covered it, in the notice too`() {
        val b = Bed().closing()
        b.until("live") { b.link.canAct(b.key) }
        b.session(reports.value) { s ->
            s["name"] = jobj("text" to jobj("text" to jstr("Deploy with ⟦hidden⟧"), "cut" to jbool(false), "covered" to jbool(true), "cleaned" to jbool(false)), "source" to jstr("agent"))
            s.o("stop")["whatNext"] = jobj("kind" to jstr("ready"), "says" to jstr("You can start it again."), "lapsesAt" to jnum(b.w.clock.now() + 3_600_000))
        }
        b.until("notice") { b.posted.any { it.title.contains("Deploy with ⟦hidden⟧") || it.text.contains("Deploy with ⟦hidden⟧") } }
    }

    @Test fun `AS-33 signed in is said only when Claude Code said so`() {
        val b = Bed().closing()
        val s = b.m.signIn(b.key).closing()
        b.until("page") { s.picture.value.canPaste }
        b.answer("signin.code") { jobj("kind" to jstr("odd_new_outcome")) }
        s.paste("c#s".toCharArray())
        b.until("answered") { s.picture.value.note != null }
        assertFalse(s.picture.value.note!!.contains("Signed in"))
        assertFalse(s.picture.value.stage == SignInPicture.Stage.SignedIn)
        b.live.event(b.fx("signin_changed~done"))
        b.until("done") { s.picture.value.stage == SignInPicture.Stage.SignedIn }
        assertEquals("Signed in.", s.picture.value.words)
    }

    @Test fun `AS-10 a hidden value is never sent as its cover - keeping it sends no value at all`() {
        val b = Bed().closing()
        val s = b.m.setup(b.key, AgentKind.ClaudeCode).closing()
        b.until("read") { s.picture.value.rows.isNotEmpty() }
        s.change(Level.User, SetupChange.SetEnv("ANTHROPIC_AUTH_TOKEN", null, keep = true))
        b.until("sent") { b.requestsOf("setup.change").isNotEmpty() }
        val sent = Json.write(b.requestsOf("setup.change").single())
        assertFalse(sent, sent.contains("hidden"))
        assertFalse(s.picture.value.toString().contains("⟦"))
    }

    @Test fun `AS-15 AS-16 a risky change and an undo both wait for an explicit yes, and a no sends nothing`() {
        val b = Bed().closing()
        val s = b.m.setup(b.key, AgentKind.ClaudeCode).closing()
        b.until("read") { s.picture.value.rows.isNotEmpty() && !s.picture.value.press.busy }
        b.refuse("setup.undo") { req -> if ((req.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.isNullOrEmpty())
            b.refused("setup.change.answer~needs-confirmation") else null }
        s.undo()
        b.until("asked") { s.question.value != null }
        s.no()
        never("sent again") { b.requestsOf("setup.undo").size > 1 }
        assertNull(s.question.value)
    }
}
