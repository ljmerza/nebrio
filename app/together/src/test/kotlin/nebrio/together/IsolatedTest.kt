package nebrio.together

import nebrio.isolated.BringWay
import nebrio.isolated.IsolatedScreen
import nebrio.manage.Press
import nebrio.model.common.SessionId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Isolated sessions with the made-up container program: turned on, set, started, waited for, ended, and their work brought, pushed or thrown away. */
class IsolatedTest : Bed() {
    private val https = "[remote \"origin\"]\n\turl = https://github.com/priya/choirbook.git\n[user]\n\tname = Priya Example\n\temail = priya@example.org\n"
    private val begun = mapOf("LICENSE" to "MIT\n".toByteArray(), "cut.py" to "def cut(track):\n    return [track]\n".toByteArray())

    private fun repo(h: Host): File = h.repo("choirbook", "Begin" to begun).also { File(it, ".git/config").appendText(https) }
    private fun Host.work(vararg commits: Pair<String, Map<String, ByteArray>>, dir: File) = commits.forEach { (m, f) -> order("repo", "dir" to dir.path, "commits" to arr(obj("message" to m, "files" to obj(*f.map { it.key to java.util.Base64.getEncoder().encodeToString(it.value) }.toTypedArray())))) }
    /** Where a session's copy lies on the computer. */
    private fun copyOf(h: Host, id: SessionId): File = h.root.walkTopDown().first { it.name == "copy" && it.parentFile.name == id.value }
    private fun IsolatedScreen.look(): nebrio.isolated.WorkPicture { eventually("work to be read", 30, { "${picture.value}" }) { picture.value.read.can }; read()
        // One that fell into a leap of the time is said to be not known, and is pressed again.
        eventually("its work", 40, { "${picture.value}" }) { if (picture.value.readPress is Press.NotKnown && picture.value.read.can) read(); picture.value.work != null && picture.value.readPress !is Press.OnItsWay }; return picture.value.work!! }
    @Test fun `turned on, a session on a copy runs and ends, and its work is read, compared and laid on the folder`() {
        val h = host(Computer(docker = true)) { }
        val real = repo(h)
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        val s = onACopy(h, p, key, "Cut the songs")
        s.shows("its answer", 60) { says("Seen to: ") }
        assertEquals("Cut the songs", p.session(key, s.sessionId.value)!!.name.text)
        // It belongs to the project the copy was made from: where the copy lies is the server's own affair.
        assertEquals(real.path to "choirbook", p.session(key, s.sessionId.value)!!.let { it.projectFolder to it.projectName })
        val copy = copyOf(h, s.sessionId.value)
        h.work("Cut at the pauses" to begun + ("cut.py" to "def cut(track):\n    return at_pauses(track)\n".toByteArray()) + ("NEW.md" to "New.\n".toByteArray()), dir = copy)
        over(h, p, key, s.sessionId.value)
        val page = p.app.isolated(key, s.sessionId.value)
        val w = page.look()
        assertTrue("$w", w.commits.any { it.words.text.contains("Cut at the pauses") } && w.files.map { it.path }.containsAll(listOf("cut.py", "NEW.md")))
        page.open("cut.py"); eventually("the comparison", more = { "${page.picture.value.diff}" }) { page.picture.value.diff.toString().contains("at_pauses") }
        page.closeDiff()
        page.way(BringWay.OnTop); eventually("can be laid on it", more = { "${page.picture.value}" }) { page.picture.value.work!!.let { it.way == BringWay.OnTop && it.bring.can } }
        page.bring(); eventually("the question", 30, { "${page.picture.value}" }) { page.picture.value.question != null }
        assertTrue(File(real, "cut.py").readText().contains("[track]")); page.yes()
        eventually("brought", 30, { "${page.picture.value}" }) { page.picture.value.brought != null }
        assertTrue(File(real, "cut.py").readText().contains("at_pauses")); assertEquals("New.\n", File(real, "NEW.md").readText())
        page.close()
    }

    @Test fun `more time is given, what wasn't committed is had as a patch, and the work is pushed with a pull request`() {
        val h = host(Computer(docker = true)); repo(h)
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        val s = onACopy(h, p, key, "Cut the songs"); val id = s.sessionId.value
        s.shows("its answer", 60) { says("Seen to: ") }
        val page = p.app.isolated(key, id)
        val end = { p.session(key, id)!!.sealed!!.endsAt!! }
        val was = end()
        eventually("more time offered", more = { "${page.picture.value}" }) { page.picture.value.more.can }
        page.moreTime(); eventually("more time", more = { "${page.picture.value}" }) { end() > was }
        val copy = copyOf(h, id)
        h.work("Cut at the pauses" to begun + ("cut.py" to "def cut(track):\n    return at_pauses(track)\n".toByteArray()), dir = copy)
        File(copy, "loose.txt").writeText("Not committed.\n")
        over(h, p, key, id)
        eventually("a patch", 20, { "${page.picture.value}" }) { page.picture.value.left?.patch?.can == true }
        eventually("the patch", 20, { "${page.picture.value}" }) { if (page.picture.value.left?.press is Press.NotKnown || page.picture.value.left?.press == Press.Ready) page.patch(); page.picture.value.left?.press is Press.Done }
        val patch = p.outside.handed.last(); assertTrue(patch.name, patch.name.endsWith(".patch")); assertTrue(String(patch.bytes!!).contains("+Not committed."))
        val push = p.app.push(key, id)
        eventually("what would go", 30, { "${push.picture.value}" }) { if (push.picture.value.again != null) push.read(); push.picture.value.place != null && push.picture.value.state == null }
        assertTrue("${push.picture.value}", push.picture.value.place!!.contains("priya/choirbook"))
        push.branch("cut-at-pauses"); push.title("Cut at the pauses"); push.text("Each song begins after a pause."); push.pull(true)
        eventually("can be pushed", more = { "${push.picture.value}" }) { push.picture.value.push.can && push.picture.value.pullOn }
        push.push()
        eventually("pushed", 40, { "${push.picture.value}\n${h.log().takeLast(1500)}" }) { push.picture.value.question?.let { push.yes() }; push.picture.value.press is Press.Done }
        val there = h.order("forge")!!
        assertTrue("$there", there.toString().let { it.contains("cut-at-pauses") && it.contains("at_pauses") && it.contains("Each song begins after a pause.") })
        eventually("its page says so", more = { "${page.picture.value}" }) { page.picture.value.pushed != null }
        push.openPull(); assertEquals(listOf("https://github.com/priya/choirbook/pull/41"), p.outside.opened.toList())
        page.discard(); eventually("thrown away", 30, { "${page.picture.value}" }) { page.picture.value.question?.let { page.yes() }; !copy.exists() }
        push.close(); page.close()
    }

    @Test fun `how many run, what agents know, lists, presets and kept copies are set, and one that waits for a place is taken out of the line`() {
        val h = host(Computer(docker = true)); repo(h); h.project("shop", "a.txt" to "1"); h.project("office", "b.txt" to "1")
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key); p.turnInternetOn(key)
        val o = p.app.isolatedSettings(key)
        o.until("settings") { limit?.offer?.can == true && note?.offer?.can == true && add.can }
        o.limit(1); o.until("the limit is one") { limit!!.choices.first { it.chosen }.value == 1 }
        o.agentsMost(60); o.until("an hour at most") { agentsMost!!.choices.firstOrNull { it.chosen }?.value == 60 }
        o.oldCopies(7); o.until("a week") { oldCopies!!.choices.firstOrNull { it.chosen }?.value == 7 }
        o.until("a switch for no internet") { agentsNoInternet?.offer?.can == true }
        val before = o.picture.value.agentsNoInternet!!.on
        o.agentsNoInternet(!before); o.until("agents without internet") { agentsNoInternet!!.on == !before }
        o.newList(); o.name("Song books"); assertEquals(null, o.addPlace("songs.example")); o.until("a list to save") { editingList?.save?.can == true }
        o.save(); o.until("the list") { lists!!.any { it.name == "Song books" } && editingList == null }
        val list = o.picture.value.lists!!.first { it.name == "Song books" }
        o.newPreset(); o.name("Quick look"); o.until("a preset's form") { editing?.form != null }
        o.reach(nebrio.isolated.IsolatedReach.Places); o.list(list.listId, true); o.minutes(15); o.until("a preset to save") { editing?.save?.can == true }
        o.save(); o.until("the preset") { presets!!.any { it.name == "Quick look" } && editing == null }
        // The sheet for a new session has it, and starts with it.
        val s = p.begin(key, "${h.projects}/shop", "Look at the books") { sh ->
            eventually("isolation offered") { sh.picture.value!!.sealedOffer.can }; sh.sealed(true)
            eventually("the preset", more = { "${sh.picture.value?.isolated}" }) { sh.picture.value!!.isolated?.presets?.any { it.name == "Quick look" && it.offer.can } == true }
            sh.isolatedPreset(sh.picture.value!!.isolated!!.presets.first { it.name == "Quick look" }.presetId)
            eventually("chosen", more = { "${sh.picture.value?.isolated}" }) { sh.picture.value!!.isolated!!.presets.first { it.name == "Quick look" }.chosen }
        }
        s.shows("its answer", 60) { says("Seen to: ") }
        p.session(key, s.sessionId.value)!!.sealed!!.let { assertTrue("$it", it.less?.places?.lists == listOf(list.listId) && it.more!!.mayReach.toString().contains("songs.example")) }
        assertEquals("Quick look", p.session(key, s.sessionId.value)!!.sealed!!.more!!.preset)
        // The one place for those started at the computer is taken: a second one joins the line, and is taken out of it from here.
        h.order("cliBegin", "as" to "runs", "args" to arr("sealed", "Name the songs"), "cwd" to "${h.projects}/office", "answers" to arr(true, true, true))
        eventually("the first at the computer", 30, { "${h.order("cliSaid", "as" to "runs")}" }) { p.picture(key).sealedLine?.running == 1 }
        h.order("cliBegin", "as" to "waits", "args" to arr("sealed", "Count the songs", "--wait"), "cwd" to "${h.projects}/choirbook", "answers" to arr(true, true, true))
        fun line() = p.picture(key).sealedLine?.waiting.orEmpty()
        eventually("one in the line", 30, { "${p.session(key, s.sessionId.value)}\n${p.picture(key).sealedLine} ${p.picture(key).settings} ${h.order("cliSaid", "as" to "waits")}" }) { line().size == 1 }
        eventually("the line on the first page", more = { "${p.app.home.home.picture.value}" }) { p.app.home.home.picture.value.toString().contains("Count the songs") }
        p.app.home.home.removeWaiting(key, line().single().waitId)
        eventually("out of the line", 30, { "${line()}" }) { line().isEmpty() }
        eventually("the one at the computer hears of it", 20, { "${h.order("cliSaid", "as" to "waits")}" }) { h.order("cliSaid", "as" to "waits")!!.let { !it.isNull("code") } }
        o.removePreset(o.picture.value.presets!!.first { it.name == "Quick look" }.presetId); o.until("no preset") { presets!!.none { it.name == "Quick look" } }
        eventually("a list that can go") { o.picture.value.lists!!.first { it.name == "Song books" }.remove.can }
        o.removeList(list.listId); o.until("no list") { lists!!.none { it.name == "Song books" } }
        o.limit(null); o.until("no limit") { limit!!.choices.none { it.chosen && it.value == 1 } }
        // A copy that is kept, and thrown away here.
        h.cli("sealed", "stop", h.order("cliSaid", "as" to "runs")!!.getString("out").substringAfter("started ").substringBefore(";"))
        val c = onACopy(h, p, key, "Cut the songs"); c.shows("its answer", 60) { says("Seen to: ") }; val copy = copyOf(h, c.sessionId.value)
        h.work("Cut" to begun + ("cut.py" to "x = 1\n".toByteArray()), dir = copy)
        over(h, p, key, c.sessionId.value)
        eventually("the copy among those kept", 30, { "${o.picture.value.room} ${o.picture.value.roomSays}" }) { if (o.picture.value.room?.groups?.flatMap { it.copies }?.any { it.discard.can } != true) { o.readRoom(); Thread.sleep(500) }; o.picture.value.room?.groups?.flatMap { it.copies }?.any { it.sessionId == c.sessionId.value && it.discard.can } == true }
        o.throwOne(c.sessionId.value); o.until("thrown away") { !copy.exists() && room?.groups?.isEmpty() == true }
        // One with no work of its own goes with the others like it, by one yes.
        val e = onACopy(h, p, key, "Look at the songs"); e.shows("its answer", 60) { says("Seen to: ") }; val idle = copyOf(h, e.sessionId.value)
        over(h, p, key, e.sessionId.value)
        eventually("a copy nobody needs", 30, { "${o.picture.value.room} ${o.picture.value.roomSays}" }) { if (o.picture.value.room?.throwAll?.can != true) { o.readRoom(); Thread.sleep(500) }; o.picture.value.room?.throwAll?.can == true }
        o.throwTogether(); o.until("they are gone") { !idle.exists() && room?.groups?.isEmpty() == true }
        o.close()
    }

    @Test fun `what the agent asks once is answered in the app, the folder is trusted in the sheet, and both can be taken back`() {
        val h = host(Computer(docker = true)) { h ->
            File(h.root, "questions.json").writeText(obj("questions" to arr(
                obj("question" to "welcome", "words" to "Choose the text style that looks best with your terminal", "choices" to arr(obj("id" to "dark", "label" to "Dark mode"), obj("id" to "light", "label" to "Light mode"))),
                obj("question" to "works_unasked", "words" to "WARNING: it will not ask for your approval before running commands.")),
                "trust" to "Trust this folder?\n/tmp/nebrio-asks/the-folder\nIt will be able to read, edit and execute files here.").toString())
        }
        h.project("shop", "a.txt" to "1")
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        p.app.askOwn(key, nebrio.model.common.AgentKind.ClaudeCode)
        val sheet = p.app.askingOwn.value!!
        eventually("the first question", 30, { "${sheet.picture.value}" }) { sheet.picture.value.card?.words?.contains("text style") == true }
        sheet.choose("light"); eventually("chosen") { sheet.picture.value.card!!.let { c -> c.give.can && c.choices.first { it.chosen }.id == "light" } }
        sheet.yes(sheet.picture.value.card!!)
        eventually("asked once more, with the warning", 20, { "${sheet.picture.value}" }) { sheet.picture.value.card?.let { it.words.contains("WARNING") && it.give.can } == true }
        sheet.yes(sheet.picture.value.card!!)
        eventually("all answered", 20, { "${sheet.picture.value}" }) { sheet.picture.value.card == null && sheet.picture.value.done != null }
        p.app.closeOwn()
        val s = p.begin(key, "${h.projects}/shop", "Look") { sh -> eventually("isolation offered") { sh.picture.value!!.sealedOffer.can }; sh.sealed(true) }
        s.shows("its answer", 60) { says("Seen to: ") }
        val a = p.app.ownAnswers(key); val claude = nebrio.model.common.AgentKind.ClaudeCode
        eventually("the answers", more = { "${a.picture.value}" }) { a.picture.value.agents.firstOrNull()?.let { it.answers.size == 2 && it.folders.map { f -> f.folder } == listOf("${h.projects}/shop") } == true }
        assertEquals("Light mode", a.picture.value.agents[0].answers[0].answer)
        a.askAgainFor(claude, "${h.projects}/shop"); eventually("the folder not trusted", more = { "${a.picture.value}" }) { a.picture.value.agents[0].folders.isEmpty() }
        a.askAnew(claude, nebrio.model.sealed.OwnQuestion.Welcome); eventually("asks again", more = { "${a.picture.value}" }) { a.picture.value.agents[0].answers[0].askAnew.can.not() && a.picture.value.agents[0].answer.can }
        a.close()
    }

    @Test fun `one inside asks to run a command and asks a question, what it left that runs by itself is set aside and put back, and without Docker nothing starts`() {
        val h = host(Computer(docker = true)); val shop = h.project("shop", "a.txt" to "1")
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        val s = p.begin(key, shop.path, "QUESTION for you") { sh -> eventually("isolation offered") { sh.picture.value!!.sealedOffer.can }; sh.sealed(true) }
        s.shows("its question", 60) { now.asks.cards.isNotEmpty() }
        s.now.asks.cards.first().let { c -> s.asks.pick(c.id, c.questions.first().id, 1); s.shows("can be answered") { now.asks.cards.first().canAnswer.can }; s.asks.sendAnswers(c.id) }
        s.shows("what it was answered", 30) { says("Answered: ") }
        s.write("leave it")
        s.shows("done", 30) { says("Seen to: leave it") }
        over(h, p, key, s.sessionId.value)
        eventually("something set aside", 20, { "${p.session(key, s.sessionId.value)}" }) { p.session(key, s.sessionId.value)!!.sealed!!.setAside.isNotEmpty() }
        assertTrue(!File(shop, ".envrc").exists())
        val f = p.session(key, s.sessionId.value)!!.sealed!!.setAside.single(); assertEquals(".envrc", f.path)
        s.changes.putBack(f.id)
        eventually("put back", 30, { "${s.now}".take(3000) }) { s.changes.confirm(); File(shop, ".envrc").exists() }
        h.order("docker", "down" to true)
        val page = p.app.sealed(key); eventually("no Docker said", 40, { "${page.picture.value}" }) { if (page.picture.value.lookOnceMore.can && page.picture.value.canStart) { page.lookOnceMore(); Thread.sleep(300) }; !page.picture.value.canStart }
        h.order("docker", "down" to false)
        eventually("Docker back", 40, { "${page.picture.value}" }) { if (page.picture.value.lookOnceMore.can && !page.picture.value.canStart) { page.lookOnceMore(); Thread.sleep(300) }; page.picture.value.canStart }
        page.close()
    }

    @Test fun `with always, an agent's helper becomes an isolated session under it, and the agent hears what came of it`() {
        val h = host(Computer(docker = true)) { h ->
            h.play("claude", obj("goBetween" to "follows", "turns" to arr(turn("Count", obj("helper" to obj("description" to "count the tests", "prompt" to "Count the tests", "steps" to arr(say("Not to be seen.")))), say("All counted.")), turn(null, say("Fine.")))))
        }
        repo(h)
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        val o = p.app.isolatedSettings(key); o.until("settings") { note?.offer?.can == true }
        o.note(nebrio.model.sealed.IsolatedNote.Always); o.until("always") { always != null }
        o.workflows(nebrio.model.sealed.IsolatedWorkflows.Off); o.until("no workflows") { always!!.workflows!!.choices.first { it.chosen }.value == nebrio.model.sealed.IsolatedWorkflows.Off }
        o.close()
        val s = p.begin(key, "${h.projects}/choirbook", "Count them")
        eventually("the isolated session in the helper's place", 60, { "${s.rows}\n${h.screens()}\n${h.log().takeLast(1500)}" }) { p.picture(key).sessions.values.any { it.sealed?.inPlaceOf != null } }
        val inside = p.picture(key).sessions.values.first { it.sealed?.inPlaceOf != null }
        assertEquals("nobody turned the internet on, so it has none", true, inside.sealed!!.less?.noInternet)
        val page = p.app.isolated(key, inside.id)
        eventually("its page says who asked", more = { "${page.picture.value}" }) { page.picture.value.asHelper?.askedAs?.text?.contains("count the tests") == true }
        val there = p.app.session(key, inside.id); there.shows("its answer", 60) { says("Seen to: ") }
        over(h, p, key, inside.id)
        s.shows("the agent goes on", 60) { says("All counted.") }
        val r = h.cli("isolated", "report", inside.id.value, "--json"); assertEquals(r.out + r.err, 0, r.code); assertTrue(r.out, r.out.contains("Seen to: "))
        page.close()
    }
}
