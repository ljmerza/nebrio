package nebrio.manage

import nebrio.manage.testing.Bed
import nebrio.manage.testing.agentIn
import nebrio.manage.testing.fine
import nebrio.manage.testing.providers
import nebrio.model.accounts.ProviderKind
import nebrio.model.accounts.ProviderPicks
import nebrio.model.common.Limits
import nebrio.model.common.ProviderId
import nebrio.testing.Base
import nebrio.testing.jbool
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SignInProvidersTest : Base() {
    private fun Bed.signIn(): SignInScreen = m.signIn(key).closing().also { s -> until("page") { s.picture.value.stage == SignInPicture.Stage.OpenPage && s.picture.value.canPaste } }

    @Test fun `a code without its last part is caught here and the same page still works`() {
        val b = Bed().closing()
        val s = b.signIn()
        s.paste("A1b2C3d4".toCharArray())
        b.until("said") { s.picture.value.note == WordsAccounts.code(nebrio.model.accounts.CodeOutcome.Incomplete) }
        s.paste("A1b2C3d4#".toCharArray())
        assertTrue(b.requestsOf("signin.code").isEmpty())
        assertTrue(s.picture.value.canPaste)
    }

    @Test fun `AS-5 a pasted code is wiped once sent, and is never part of the picture`() {
        val b = Bed().closing()
        val s = b.signIn()
        b.answer("signin.code") { b.ok("signin.code.answer") }
        val code = "Q9w8E7r6#ab12".toCharArray()
        s.paste(code)
        assertTrue(code.all { it == '\u0000' })
        b.until("sent") { b.requestsOf("signin.code").size == 1 }
        assertEquals("at-7", b.requestsOf("signin.code").single().s("attemptId"))
        b.until("answered") { !s.picture.value.press.busy }
        assertFalse(s.picture.value.toString().contains("Q9w8E7r6"))
    }

    @Test fun `yesterday's code is refused at once and today's page is still good`() {
        val b = Bed().closing()
        val s = b.signIn()
        b.answer("signin.code") { b.ok("signin.code.answer~old-page") }
        s.paste("old#state".toCharArray())
        b.until("said") { s.picture.value.note == WordsAccounts.code(nebrio.model.accounts.CodeOutcome.OldPage) }
        assertEquals(SignInPicture.Stage.OpenPage, s.picture.value.stage)
        assertTrue(s.picture.value.canPaste)
    }

    @Test fun `a refused code ends that sign-in in the agent's words, nothing begins again by itself, and one press opens a new page of the same kind`() {
        val b = Bed().closing()
        val s = b.signIn()
        assertNull("nothing to begin again yet", s.picture.value.again)
        b.answer("signin.code") { b.live.event(b.fx("signin_changed~code-refused")); b.ok("signin.code.answer~refused") }
        s.paste("bad#state".toCharArray())
        b.until("said") { s.picture.value.stage == SignInPicture.Stage.Failed && !s.picture.value.press.busy }
        val p = s.picture.value
        assertTrue(p.words, p.words.startsWith("The code wasn't accepted, and its page has expired. Claude Code says: “"))
        assertNull("said once", p.note)
        assertNull(p.pageUrl); assertFalse(p.canPaste)
        assertEquals(WordsAccounts.newPage, p.again)
        never("a sign-in begun unasked") { b.requestsOf("signin.start").isNotEmpty() }
        s.again()
        b.until("begun") { b.requestsOf("signin.start").size == 1 }
        assertEquals(if (p.forPlan == true) "plan" else "api_billing", b.requestsOf("signin.start").single().s("kind"))
    }

    @Test fun `after any other end one can begin again too, only not where the account isn't let in`() {
        val b = Bed().closing()
        val s = b.signIn()
        for ((sample, key) in listOf("out-of-time" to WordsAccounts.startAgain, "agent-failed" to WordsAccounts.startAgain, "not-allowed" to null)) {
            b.live.event(b.fx("signin_changed~$sample"))
            b.until(sample) { s.picture.value.stage == SignInPicture.Stage.Failed && s.picture.value.again == key }
        }
    }

    @Test fun `a second phone starting a sign-in sees the one already running`() {
        val b = Bed().closing()
        val first = b.signIn()
        b.answer("signin.start") { b.ok("signin.start.answer") }
        first.start(forPlan = true)
        b.until("asked") { b.requestsOf("signin.start").size == 1 }
        b.until("same page") { first.picture.value.stage == SignInPicture.Stage.OpenPage && !first.picture.value.press.busy }
        // The app started again (another phone's view of the same attempt: nothing of the first screen is kept).
        b.restart()
        val second = b.m.signIn(b.key).closing()
        b.until("same attempt") { second.picture.value.pageUrl == first.picture.value.pageUrl && second.picture.value.pageUrl != null }
    }

    @Test fun `the server restarts during a sign-in, the phone says it isn't running any more and offers to start over`() {
        val b = Bed().closing()
        val s = b.signIn()
        val old = b.s.snapshotEdit
        b.s.snapshotEdit = { snap -> old(snap); snap["bootId"] = jstr("boot-new"); snap.members["signIn"] = nebrio.model.wire.JsonNull }
        b.s.lives.last().drop()
        b.until("reconnected") { b.link.view(b.key)!!.value.picture?.bootId == "boot-new" }
        b.until("gone") { s.picture.value.stage == SignInPicture.Stage.Gone }
        assertEquals(WordsAccounts.gone("attic-box"), s.picture.value.words)
        assertNull(s.picture.value.pageUrl)
    }

    @Test fun `signing in while signed in says first that it replaces the account, and a yes sends the confirmation`() {
        val b = Bed(edit = { it.agentIn()["account"] = fine(); it.members["signIn"] = nebrio.model.wire.JsonNull }).closing()
        val s = b.m.signIn(b.key).closing()
        b.until("choose") { s.picture.value.stage == SignInPicture.Stage.Choose && b.link.canAct(b.key) }
        assertEquals(WordsAccounts.replacing(), s.picture.value.replacing)
        b.refuse("signin.start") { req -> if (req.members["confirmed"] == null) b.refused("signin.start.answer~replaces") else null }
        s.start(forPlan = true)
        b.until("asked") { s.question.value != null }
        assertEquals("Signing in replaces the account p…a@quaver.example on attic-box, for every session there.", s.question.value!!.says)
        s.yes()
        b.until("confirmed") { b.requestsOf("signin.start").size == 2 }
        assertEquals("cf-replace-account-4", (b.requestsOf("signin.start").last().members["confirmed"] as nebrio.model.wire.JsonArray).items.single().let { (it as nebrio.model.wire.JsonString).value })
        assertEquals("plan", b.requestsOf("signin.start").last().s("kind"))
    }

    @Test fun `opening the sign-in on the computer is offered on a Mac only`() {
        val b = Bed().closing()
        val s = b.signIn()
        assertFalse(s.picture.value.canOnComputer)
        val mac = Bed("vestry-mac", edit = { snap -> snap.o("server")["machine"] = jstr("mac"); snap.o("server").o("can")["signInOnScreen"] = jbool(true); snap.o("signIn").o("step")["windowPossible"] = jbool(true) }).closing()
        val ms = mac.signIn()
        assertTrue(ms.picture.value.canOnComputer)
        ms.onComputer()
        mac.until("sent") { mac.requestsOf("signin.on_computer").size == 1 }
    }

    @Test fun `the sign-in can be called off at any moment`() {
        val b = Bed().closing()
        val s = b.signIn()
        s.cancel()
        b.until("sent") { b.requestsOf("signin.cancel").size == 1 }
        assertEquals("at-7", b.requestsOf("signin.cancel").single().s("attemptId"))
    }

    // ---- providers

    @Test fun `AS-4 a key with a line break at its end is saved without it, one with a space inside is refused here`() {
        val b = Bed().closing()
        val f = b.m.providerEntry(b.key).closing()
        f.setKind(ProviderKind.OpenRouter); f.setName("OpenRouter 2")
        f.setKey("sk-or-v1-heron\n".toCharArray())
        f.save()
        b.until("saved") { b.requestsOf("provider.save").size == 1 }
        assertEquals("sk-or-v1-heron", b.requestsOf("provider.save").single().o("key").s("key"))
        b.until("done") { !f.picture.value.press.busy }
        val g = b.m.providerEntry(b.key).closing()
        g.setName("Broken"); g.setKey("sk-or v1".toCharArray()); g.save()
        b.until("refused") { g.picture.value.problems["key"] == WordsAccounts.keyBad() }
        assertEquals(1, b.requestsOf("provider.save").size)
    }

    @Test fun `AS-1 the typed key is wiped from the form once sent and never appears in a picture`() {
        val b = Bed().closing()
        val f = b.m.providerEntry(b.key).closing()
        val typed = "sk-or-v1-SECRETSECRET".toCharArray()
        f.setName("Mine"); f.setKey(typed)
        assertTrue(typed.all { it == '\u0000' })
        b.until("typed") { f.picture.value.keyTyped }
        assertFalse(f.picture.value.toString().contains("SECRETSECRET"))
        f.save()
        b.until("saved") { f.picture.value.press is Press.Done }
        assertFalse(f.picture.value.keyTyped)
        assertTrue(f.picture.value.keyStored)
        assertTrue(b.m.debugLog.now.value.toString().let { !it.contains("SECRET") })
    }

    @Test fun `AS-1 AS-5 a typed key and code are in nothing the app wrote, closed in the middle of the form and after sending`() {
        val b = Bed().closing()
        val secrets = listOf("sk-or-v1-SECRETSECRET", "Q9w8E7r6#ab12", "tok-SECRETHEADER")
        fun written(): List<Pair<String, String>> =
            b.w.files.list().map { it to String(b.w.files.read(it)!!, Charsets.ISO_8859_1) } + b.w.blobs.list().map { it to String(b.w.blobs.read(it)!!, Charsets.ISO_8859_1) }
        fun nothingKept(whenever: String) {
            assertTrue("something was looked through", written().size > 1)
            for ((name, text) in written()) for (x in secrets) assertFalse("$whenever: $name holds a secret", text.contains(x))
        }
        b.m.debugLog.switchOn()
        b.answer("signin.code") { b.ok("signin.code.answer") }
        val s = b.signIn()
        fun typeAll() {
            val f = b.m.providerEntry(b.key).closing()
            f.setName("Mine"); f.setKey(secrets[0].toCharArray())
            b.until("typed") { f.picture.value.keyTyped }
            val setup = b.m.setup(b.key, nebrio.model.common.AgentKind.ClaudeCode).closing()
            val form = setup.addToolServer().closing()
            form.name("atlas"); form.address("https://tools.example/mcp"); form.addField(); form.field(0, "Authorization"); form.value(0, secrets[2].toCharArray())
            b.until("header typed") { form.picture.value.fields.singleOrNull()?.filled == true }
            assertFalse(form.picture.value.toString().contains(secrets[2]))
            nothingKept("while typing")
        }
        typeAll()
        s.paste(secrets[1].toCharArray())
        b.until("code sent") { b.requestsOf("signin.code").size == 1 }
        b.restart()
        nothingKept("closed in the middle")
        val again = b.m.providerEntry(b.key).closing()
        assertFalse("empty on return", again.picture.value.keyTyped)
        b.until("back on the line") { b.link.canAct(b.key) }
        again.setName("Mine"); again.setKey(secrets[0].toCharArray()); again.save()
        b.until("saved") { again.picture.value.press is Press.Done }
        nothingKept("after sending")
    }

    @Test fun `A-25 a new host throws the stored key away and asks for one, and the new host never receives the old one`() {
        val b = Bed().closing()
        b.until("live") { b.link.canAct(b.key) }
        val f = b.m.providerEntry(b.key, ProviderId("pv-basalt")).closing()
        b.until("drawn") { f.picture.value.keyStored }
        f.setAddress("https://api.elsewhere.example/anthropic")
        f.save()
        b.until("asks") { f.picture.value.problems["key"] == WordsAccounts.keyForNewHost() }
        f.check()
        never("anything sent") { b.requestsOf("provider.save").isNotEmpty() || b.requestsOf("provider.check").isNotEmpty() }
        // With the address as it was, the stored key stays without being typed again, and the form says so.
        val g = b.m.providerEntry(b.key, ProviderId("pv-basalt")).closing()
        b.until("drawn") { g.picture.value.keyStored }
        assertEquals(WordsAccounts.keepTyped(), g.picture.value.keyHint)
        g.setName("Basalt relay renamed"); g.save()
        b.until("saved") { b.requestsOf("provider.save").size == 1 }
        assertEquals("keep", b.requestsOf("provider.save").single().o("key").s("kind"))
    }

    @Test fun `A-26 a plain address on the public internet isn't saved, because the key could be read on the way`() {
        val b = Bed().closing()
        val f = b.m.providerEntry(b.key).closing()
        f.setKind(ProviderKind.AnthropicCompatible); f.setName("Gateway"); f.setAddress("http://203.0.113.9:4000")
        f.save()
        b.until("said") { f.picture.value.problems["address"] == WordsAccounts.addressPlain() }
        for (bad in listOf("https://priya:pear@lending.example", "ftp://lending.example")) { f.setAddress(bad); f.save(); b.until("bad $bad") { f.picture.value.problems["address"] != null } }
        // The home gateway on the private network needs no key.
        f.setAddress("http://172.21.6.40:8811")
        f.save()
        b.until("saved") { b.requestsOf("provider.save").size == 1 }
        assertEquals("none", b.requestsOf("provider.save").single().o("key").s("kind"))
    }

    @Test fun `a provider that doesn't answer is kept, and the key said to be untried`() {
        val b = Bed().closing()
        b.answer("provider.save") { b.ok("provider.save.answer").also { it["check"] = jobj("result" to jstr("not_tried"), "why" to jstr("no_answer")) } }
        val f = b.m.providerEntry(b.key).closing()
        f.setKind(ProviderKind.AnthropicCompatible); f.setName("Far"); f.setAddress("https://far.example/anthropic"); f.setKey("sk-1".toCharArray())
        f.save()
        b.until("saved") { f.picture.value.press is Press.Done }
        assertEquals(WordsAccounts.savedUnchecked(nebrio.model.accounts.KeyCheck.KeyUntried(nebrio.model.accounts.KeyCheck.KeyUntried.Why.NoAnswer, null, null)), (f.picture.value.press as Press.Done).says)
    }

    @Test fun `a refused key keeps the form open, and a check whose address changed meanwhile is dropped`() {
        val b = Bed().closing()
        b.answer("provider.save") { b.ok("provider.save.answer").also { it["check"] = jobj("result" to jstr("key_refused")) } }
        val f = b.m.providerEntry(b.key).closing()
        f.setName("Q"); f.setKey("sk-1".toCharArray()); f.save()
        b.until("refused") { f.picture.value.press is Press.Refused }
        assertFalse(f.picture.value.saved)
        val held = b.s.holdBack { it.s("type") == "provider.check" }
        val g = b.m.providerEntry(b.key).closing()
        g.setKind(ProviderKind.AnthropicCompatible); g.setName("G"); g.setAddress("https://a.example"); g.setKey("k".toCharArray())
        g.check()
        b.until("checking") { g.picture.value.check == WordsAccounts.checking && held.count == 1 }
        g.setAddress("https://b.example")
        // The change alone drops the old check: nothing at all is said of the new address, until the late answer comes and is no answer for it.
        b.until("no word of a check") { g.picture.value.check == null }
        held.let()
        b.until("the late answer is said to be for another address") { g.picture.value.check == WordsAccounts.checkDropped() && !g.picture.value.checking }
    }

    @Test fun `credit is read on opening, a failed reading keeps the last good one, and the subscription can't be removed`() {
        val b = Bed().closing()
        val p = b.m.providers(b.key).closing()
        b.until("credit read") { b.requestsOf("provider.credit").isNotEmpty() }
        b.until("rows") { p.picture.value.rows.size == 4 }
        val sub = p.picture.value.rows.first()
        assertTrue(sub.subscription); assertFalse(sub.removable)
        val q = p.picture.value.rows.first { it.name == "OpenRouter" }
        assertTrue(q.credit.toString(), "\$7.42 left before this key's limit" in q.credit)
        assertTrue(p.picture.value.rows.first { it.name == "Basalt relay" }.credit.isEmpty())
        b.refuse("provider.credit") { jobj("cause" to jstr("server_broke"), "says" to jstr("x"), "retry" to jstr("now")) }
        b.providers { l -> l.onEach { it.members.remove("credit") } }
        p.readCredit()
        b.until("asked again") { b.requestsOf("provider.credit").size >= 2 }
        assertTrue("\$7.42 left before this key's limit" in p.picture.value.rows.first { it.name == "OpenRouter" }.credit)
    }

    @Test fun `removing a provider asks first and says how many sessions stop`() {
        val b = Bed().closing()
        val p = b.m.providers(b.key).closing()
        b.until("rows") { p.picture.value.rows.size == 4 && b.link.canAct(b.key) }
        p.remove(ProviderId("subscription"))
        assertNull(p.question.value)
        p.remove(ProviderId("pv-basalt"))
        b.until("asked") { p.question.value != null }
        assertTrue(p.question.value!!.says.startsWith("Open the 2 sessions with "))
        assertTrue(b.requestsOf("provider.remove").isEmpty())
        p.yes()
        b.until("removed") { b.requestsOf("provider.remove").size == 1 && p.picture.value.press is Press.Done }
    }

    @Test fun `a name one character past the longest is held back, the longest isn't, and what is wrong with a list of models is said as the server says it`() {
        val b = Bed().closing()
        val f = b.m.providerEntry(b.key, ProviderId("pv-or")).closing()
        f.setName("x".repeat(Limits.PROVIDER_NAME + 1)); f.save()
        b.until("too long") { f.picture.value.problems["name"] == WordsAccounts.nameTooLong() }
        assertTrue(b.requestsOf("provider.save").isEmpty())
        val longest = "x".repeat(Limits.PROVIDER_NAME)
        f.setName(longest); f.save()
        b.until("the longest goes") { b.requestsOf("provider.save").singleOrNull()?.s("name") == longest }
        b.answer("models.list") { b.ok("models.list.answer").also { it["gap"] = jstr("There may be more than these.") } }
        f.listModels()
        b.until("models") { f.picture.value.modelChoices.isNotEmpty() }
        assertEquals("There may be more than these.", f.picture.value.modelNote)
        f.setModels(ProviderPicks("opus", null, null, null))
        b.until("model set") { f.picture.value.models.main == "opus" }
    }
}
