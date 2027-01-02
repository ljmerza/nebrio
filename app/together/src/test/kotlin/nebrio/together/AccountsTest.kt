package nebrio.together

import nebrio.manage.Acted
import nebrio.manage.Press
import nebrio.manage.act
import nebrio.model.accounts.EntryKind
import nebrio.model.accounts.ProviderKind
import nebrio.model.accounts.SharedPart
import nebrio.model.accounts.SignIn
import nebrio.model.common.AgentKind
import nebrio.model.common.ProviderId
import nebrio.model.wire.CancelSignIn
import nebrio.model.wire.ReadCredit
import nebrio.model.wire.SendSignInCode
import nebrio.model.wire.SignInOnComputer
import nebrio.model.wire.StartSignIn
import nebrio.talk.TerminalPicture
import nebrio.talk.TerminalPage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Who pays: the agent's accounts, other providers, what is used of it. */
class AccountsTest : Bed() {
    @Test fun `a provider is tried, saved, used by a session, moved away from and removed`() {
        val h = host { h -> h.play("claude", play(turn("hello", say("Over there.")), turn("here", say("Back home.")))) }
        val p = phone(); val key = p.pair(h); val dir = h.project("shop", "a.txt" to "one\n")
        val form = p.app.manage.providerEntry(key)
        form.setKind(ProviderKind.AnthropicCompatible); form.setName("Shed model"); form.setKey("sk-made-up-0123456789".toCharArray())
        form.save()
        eventually("an address is asked for before anything is sent") { form.picture.value.problems.containsKey("address") }
        form.setAddress(h.order("maker")!!.getString("address"))
        h.order("maker", "says" to 401)
        form.check()
        eventually("the key is refused", more = { "${form.picture.value}" }) { !form.picture.value.checking && form.picture.value.check != null }
        val no = form.picture.value.check
        h.order("maker", "says" to 0)
        form.check()
        eventually("the key works", more = { "${form.picture.value} $no" }) { !form.picture.value.checking && form.picture.value.check.let { it != null && it != no } }
        form.save()
        eventually("saved", 30, { "${form.picture.value}" }) { form.picture.value.saved }
        val list = p.app.manage.providers(key)
        eventually("on the list", more = { "${list.picture.value}" }) { list.picture.value.rows.size == 2 }
        val row = list.picture.value.rows.last(); assertEquals("Shed model", row.name)
        assertTrue("the key is on no list", !list.picture.value.toString().contains("sk-made-up") && !h.log().contains("sk-made-up"))
        // A session with it. What it charges, a plain address doesn't tell.
        val s = p.begin(key, dir.path, "hello") { it.pickProvider(row.id) }
        s.shows("an answer from there") { says("Over there.") }
        eventually("whose it is", more = { "${s.now.header}" }) { s.now.header.provider?.contains("Shed model") == true }
        eventually("counted there") { list.picture.value.rows.last().sessions.contains("1") }
        val credit = kotlinx.coroutines.runBlocking { p.app.manage.link.act(key) { id, c -> ReadCredit(id, row.id, c) } }
        assertTrue("$credit", credit is Acted.Refused)
        s.changes.moveProvider(ProviderId("subscription"))
        eventually("it goes on with the subscription", 40, { "${s.now.changes.presses} ${s.now.changes.confirmation} ${s.now.header}" }) { s.now.changes.confirmation?.let { s.changes.confirm() }; s.now.header.provider?.contains("Shed model") != true }
        s.write("and here?"); eventually("goes on there", 25, { "${h.screens()} ${h.log().takeLast(1500)}" }) { s.says("Back home.") }
        list.remove(row.id)
        eventually("asked first") { list.question.value != null }
        list.yes()
        eventually("gone", 30, { "${list.picture.value} ${list.question.value}" }) { list.question.value?.let { list.yes() }; list.picture.value.rows.size == 1 }
        form.close(); list.close()
    }

    @Test fun `what Claude Code runs on - a key is added by the form, new sessions start on it, and a session is moved back`() {
        val h = host { h -> h.play("claude", play(turn("hello", say("Over there.")), turn("here", say("Back home.")))) }
        val p = phone(); val key = p.pair(h); val dir = h.project("shop", "a.txt" to "one\n")
        val list = p.app.agentAccounts(key, AgentKind.ClaudeCode)
        eventually("the list", more = { "${list.picture.value}" }) { list.picture.value.entries != null && list.picture.value.accounts.size == 1 }
        val home = list.picture.value.accounts.single().accountId
        list.startAdding(); eventually("what is it") { list.picture.value.choosing != null }; assertTrue("it goes to the form", !list.choose(EntryKind.Service))
        val form = p.app.manage.providerEntry(key, null, EntryKind.Service)
        eventually("the services", more = { "${form.picture.value}" }) { form.picture.value.services?.isNotEmpty() == true }
        form.close()
        val own = p.app.manage.providerEntry(key, null, EntryKind.OwnAddress)
        own.setName("Shed model"); own.setAddress(h.order("maker")!!.getString("address")); own.setKey("sk-made-up-0123456789".toCharArray()); own.save()
        eventually("saved", 30, { "${own.picture.value}" }) { own.picture.value.saved }
        eventually("on the list", more = { "${list.picture.value}" }) { list.picture.value.entries!!.any { it.name == "Shed model" } }
        val shed = list.picture.value.entries!!.single { it.name == "Shed model" }.entryId
        list.use(shed)
        eventually("for new sessions", 30, { "${list.picture.value}" }) { list.picture.value.question?.let { list.yes() }; list.picture.value.entries!!.single { it.entryId == shed }.forNew }
        val s = p.begin(key, dir.path, "hello")
        s.shows("an answer from there") { says("Over there.") }
        eventually("what it runs on", more = { "${s.now.header}" }) { s.now.header.runsOn == "Shed model" }
        s.changes.moveTo(home)
        eventually("moved after a yes", 40, { "${s.now.changes.presses} ${s.now.changes.confirmation} ${s.now.header}" }) { s.now.changes.confirmation?.let { s.changes.confirm() }; s.now.header.runsOn.let { it != null && it != "Shed model" } }
        s.write("and here?"); eventually("goes on there", 25, { "${h.screens()} ${h.log().takeLast(1500)}" }) { s.says("Back home.") }
        list.use(home)
        eventually("the subscription again", 30, { "${list.picture.value}" }) { list.picture.value.question?.let { list.yes() }; !list.picture.value.entries!!.single { it.entryId == shed }.forNew }
        assertTrue("the key is nowhere", !list.picture.value.toString().contains("sk-made-up") && !h.log().contains("sk-made-up"))
        own.close(); list.close()
    }

    @Test fun `Codex keeps its accounts apart - a second is signed in to and used from now on`() {
        val h = host(Computer(codex = true)) { h -> h.play("codex", play(turn(null, say("Codex here.")))) }
        val p = phone(); val key = p.pair(h)
        val a = p.app.agentAccounts(key, AgentKind.Codex)
        eventually("the one there is", more = { "${a.picture.value}" }) { a.picture.value.accounts.size == 1 && a.picture.value.add.can }
        assertEquals("the one list isn't Codex's", null, a.picture.value.entries)
        val usual = a.picture.value.accounts.single().accountId
        a.startAdding(); assertEquals("nothing is asked but its name", null, a.picture.value.choosing); a.addName("Choir")
        eventually("can be added") { a.picture.value.adding?.add?.can == true }
        a.add()
        eventually("its sign-in in a terminal", 40, { "${a.picture.value}" }) { a.picture.value.terminal is TerminalPicture.Open && a.picture.value.accounts.any { it.signingIn?.page?.host == "auth.openai.com" } }
        a.terminal.type("right"); a.terminal.key(TerminalPage.Keys.Enter)
        eventually("signed in", 40, { "${a.picture.value} ${h.screens()}" }) { a.picture.value.question?.let { a.yes() }; a.picture.value.accounts.firstOrNull { it.name == "Choir" }?.let { !it.needsSigningIn && it.use.can } == true }
        val choir = a.picture.value.accounts.first { it.name == "Choir" }.accountId
        a.use(choir)
        eventually("used from now on", 30, { "${a.picture.value}" }) { a.picture.value.question?.let { a.yes() }; a.picture.value.accounts.first { it.accountId == usual }.use.can && !a.picture.value.accounts.first { it.accountId == choir }.use.can }
        a.close()
    }

    @Test fun `an account is added with its own sign-in, used, named, made the main one and taken away`() {
        val h = host { h -> h.play("claude", obj("account" to obj("signedIn" to true, "email" to "priya@quaver.example", "plan" to "max", "code" to "right"), "turns" to arr(turn(null, say("Hello."))))) }
        val p = phone(); val key = p.pair(h)
        val a = p.app.agentAccounts(key, AgentKind.ClaudeCode)
        eventually("the one there is", more = { "${a.picture.value}" }) { a.picture.value.accounts.size == 1 && a.picture.value.add.can }
        val usual = a.picture.value.accounts.single().accountId
        a.startAdding(); eventually("what is it") { a.picture.value.choosing != null }; assertTrue(a.choose(EntryKind.Subscription)); a.addName("Work"); a.share(SharedPart.entries.first { it != SharedPart.Unknown }, true)
        eventually("can be added") { a.picture.value.adding?.add?.can == true }
        a.add()
        eventually("the owner was asked") { p.owner.asked.isNotEmpty() }
        eventually("its sign-in in a terminal", 40, { "${a.picture.value.terminal} ${h.screens()}" }) { a.picture.value.terminal is TerminalPicture.Open }
        val work = a.picture.value.accounts.first { it.name == "Work" }.accountId
        eventually("the page to open", more = { "${a.picture.value}" }) { a.picture.value.accounts.first { it.accountId == work }.signingIn?.page != null }
        val page = a.picture.value.accounts.first { it.accountId == work }.signingIn!!.page!!
        assertEquals("claude.ai", page.host)
        a.openPage(page)
        assertEquals("the page was opened once", 1, p.outside.opened.size + p.outside.openedInApp.size)
        a.terminal.type("right#made-up"); a.terminal.key(TerminalPage.Keys.Enter)
        eventually("signed in", 40, { "${a.picture.value}" }) { a.picture.value.accounts.first { it.accountId == work }.let { !it.needsSigningIn && it.whose != null && it.use.can } }
        a.use(work)
        eventually("used from now on", 30, { "${a.picture.value}" }) { a.picture.value.question?.let { a.yes() }; a.picture.value.accounts.first { it.accountId == work }.marks.isNotEmpty() && a.picture.value.accounts.first { it.accountId == usual }.use.can }
        val dir = h.project("shop", "a.txt" to "one\n")
        val s = p.begin(key, dir.path, "hello"); s.shows("a session") { says("Hello.") }
        assertEquals("Work", p.session(key, s.sessionId.value)?.account?.name)
        a.rename(work, "Office")
        eventually("its name", more = { "${a.picture.value}" }) { a.picture.value.accounts.any { it.name == "Office" } }
        eventually("can be made the main one") { a.picture.value.accounts.first { it.accountId == work }.makeMain.can }
        a.makeMain(work)
        eventually("the main one", 30, { "${a.picture.value}" }) { a.picture.value.question?.let { a.yes() }; a.picture.value.accounts.first().accountId == work }
        // Signing in again, and thinking better of it.
        eventually("can sign in") { a.picture.value.accounts.first { it.accountId == usual }.signIn.can }
        a.signIn(usual)
        eventually("on its way", 30, { "${a.picture.value}" }) { a.picture.value.question?.let { a.yes() }; a.picture.value.accounts.first { it.accountId == usual }.signingIn?.stop?.can == true }
        a.stop(a.picture.value.accounts.first { it.accountId == usual }.signingIn!!.attemptId)
        eventually("stopped", 30, { "${a.picture.value}" }) { a.picture.value.accounts.first { it.accountId == usual }.signingIn?.over != false }
        eventually("can be the main one again", 20, { "${a.picture.value}" }) { a.picture.value.accounts.first { it.accountId == usual }.makeMain.can }
        a.makeMain(usual); eventually("main again", 30, { "${a.picture.value}" }) { a.picture.value.question?.let { a.yes() }; a.picture.value.accounts.first().accountId == usual }
        eventually("can be used again") { a.picture.value.accounts.first { it.accountId == usual }.use.can }
        a.use(usual); eventually("used again", 30, { "${a.picture.value}" }) { a.picture.value.question?.let { a.yes() }; a.picture.value.accounts.first { it.accountId == work }.use.can }
        assertTrue("not while a session runs with it", !a.picture.value.accounts.first { it.accountId == work }.remove.can)
        s.box.type("/exit"); s.box.send()
        eventually("nothing runs with it", 40, { "${a.picture.value}" }) { a.picture.value.accounts.first { it.accountId == work }.remove.can }
        a.remove(work)
        eventually("gone from the list", 40, { "${a.picture.value}\n${h.log().takeLast(1500)}" }) { a.picture.value.question?.let { a.yes() }; a.picture.value.accounts.size == 1 }
        a.close()
    }

    @Test fun `what is used is read, the account looked at again and signed out`() {
        val h = host { h -> h.play("claude", obj("account" to obj("signedIn" to true, "email" to "priya@quaver.example", "plan" to "max", "code" to "right"), "usage" to obj("session" to obj("percent" to 57, "resets" to "4:40am (UTC)"), "week" to obj("percent" to 38, "resets" to java.time.ZonedDateTime.now(java.time.ZoneOffset.UTC).plusDays(4).format(java.time.format.DateTimeFormatter.ofPattern("MMM d, '9am (UTC)'", java.util.Locale.US)))), "turns" to arr(turn(null, say("Hello."))))) }
        val p = phone(); val key = p.pair(h)
        val page = p.app.manage.agentAccount(key, AgentKind.ClaudeCode)
        eventually("whose it is", more = { "${page.picture.value}" }) { page.picture.value.whose.contains("Max") }
        val use = p.app.manage.usage(key); use.refresh()
        eventually("what is used, as the agent's own page has it", 60, { "${use.picture.value}\n${h.log().takeLast(800)}" }) { use.picture.value.parts.singleOrNull()?.lines?.size == 2 && !use.picture.value.refreshing }
        val lines = use.picture.value.parts.single().lines.joinToString { it.toString() }; assertTrue(lines, "57" in lines && "38" in lines)
        page.checkAgain()
        eventually("looked at again", 30, { "${page.picture.value.press}" }) { page.picture.value.press is Press.Done }
        val report = p.app.manage.report(key)
        eventually("the report", 30, { "${report.picture.value}" }) { !report.picture.value.loading && report.picture.value.headline != null }
        // An older app's own way to sign in, still in the contract: the app doesn't take it to a server that has accounts, so its requests are sent as they are.
        fun <T> send(make: (nebrio.model.common.RequestId, List<String>) -> nebrio.model.wire.Request<T>): Acted<T> = kotlinx.coroutines.runBlocking {
            var r = p.app.manage.link.act(key) { id, c -> make(id, c) }
            (r as? Acted.NeedsYes)?.let { q -> r = p.app.manage.link.act(key, listOf(q.confirmation.id)) { id, c -> make(id, c) } }
            r
        }
        val began = send { id, c -> StartSignIn(id, StartSignIn.Kind.Plan, c) }
        val at = (began as Acted.Ok).value.attemptId; assertTrue("${began.value}", began.value.step is SignIn.Step.Page)
        // What comes of each depends on the computer (a wrong code, no screen); that the server knows the request and answers it doesn't.
        fun answered(what: String, a: Acted<*>) = assertTrue("$what: $a", a is Acted.Ok || a is Acted.Refused)
        answered("the code", send { id, c -> SendSignInCode(id, at, "wrong#code".toCharArray(), c) })
        answered("at the computer", send { id, c -> SignInOnComputer(id, at, c) })
        answered("given up", send { id, c -> CancelSignIn(id, at, c) })
        page.signOut(); eventually("asked first") { page.question.value != null }; page.yes()
        eventually("signed out", 40, { "${page.picture.value}" }) { page.picture.value.trouble.isNotEmpty() || page.picture.value.notReady != null }
        listOf(page, use, report).forEach { it.close() }
    }
}
