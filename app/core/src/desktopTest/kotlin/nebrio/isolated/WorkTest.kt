package nebrio.isolated

import nebrio.manage.Press
import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.sealed.PushCommits
import nebrio.model.sessions.HangingLine
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** An isolated session's own page, its work, bringing, pushing and the board. */
class WorkTest : Base() {
    private val copy = SessionId("e7e7e7e7-copy")
    private val resting = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done"))
    private fun bed(session: String = "session_changed~finishes-soon", edit: (JsonObject) -> Unit = {}): Bed {
        val b = Bed(edit = everything()).closing()
        b.live.event(b.fx(session) { it.o("session")["id"] = jstr(copy.value); it.o("session")["state"] = resting; edit(it.o("session")) })
        b.until("listed") { b.app.connections.view(b.key)!!.value.picture!!.sessions.containsKey(copy) }
        return b
    }
    private fun Bed.work(name: String = "sealed.work.read.answer", edit: (JsonObject) -> Unit = {}) = answer("sealed.work.read") { ok(name).also(edit) }
    private fun Bed.page(): IsolatedScreen { val sc = app.isolated(key, copy); until("can read") { sc.picture.value.read.can }; sc.read(); until("read") { sc.picture.value.work != null }; return sc }
    private fun JsonObject.how() = o("how")

    @Test fun `T-1·4 marked files are first and out, and what is brought is what was on the screen, after the server's question`() {
        val b = bed(); b.work(); val sc = b.page()
        val w = sc.picture.value.work!!
        assertEquals(listOf("LICENSE", ".husky/pre-commit", "CLAUDE.md"), w.files.take(3).map { it.path }); assertTrue(w.files.take(3).all { it.leftOut && it.marks.isNotEmpty() })
        assertTrue(w.files.first { it.path == ".env" }.let { it.leftOut && !it.opens && !it.choice.can }); assertFalse(w.files.first { it.path == "recordings/cut.py" }.leftOut)
        assertEquals(BringWay.OnTop, w.way); assertTrue(w.bring.can)
        sc.leaveOut("CLAUDE.md", false); b.until("in") { sc.picture.value.work!!.files.first { it.path == "CLAUDE.md" }.leftOut.not() }
        b.refuse("sealed.work.bring") { r -> if (r.members["confirmed"] == null || r.a("confirmed").items.isEmpty()) b.refused("sealed.work.bring.answer~needs-confirmation") else null }
        b.answer("sealed.work.bring") { b.ok("sealed.work.bring.answer") }
        sc.bring(); b.until("asked") { sc.picture.value.question != null }
        assertTrue("on top of /home/priya/code/choirbook" in sc.picture.value.question!!.says && "Left out: LICENSE" in sc.picture.value.question!!.says)
        sc.yes(); b.until("brought") { sc.picture.value.work!!.bringPress is Press.Done }
        val (first, second) = b.requestsOf("sealed.work.bring")
        assertEquals(listOf("LICENSE", ".husky/pre-commit"), second.how().a("leaveOut").items.map { it.text().trim('"') })
        assertEquals("ede70afe13aa7886be3d01f921563385a130b5380d102d83e52ce611aa124df1", second.s("digest")); assertEquals("rm-1", second.s("realMark")); assertEquals(first.how().text(), second.how().text())
    }

    @Test fun `TS-10 the folder changing between the question and the yes brings nothing, reads again and says what differs`() {
        val b = bed(); b.work(); val sc = b.page()
        b.refuse("sealed.work.bring") { r -> if (r.members["confirmed"].let { it == null || r.a("confirmed").items.isEmpty() }) b.refused("sealed.work.bring.answer~needs-confirmation") else b.refused("sealed.work.bring.answer~same-files") }
        sc.leaveOut("CLAUDE.md", false); sc.bring(); b.until("asked") { sc.picture.value.question != null }
        b.work("sealed.work.read.answer~same-files") { w -> w.a("files").items.first { (it as JsonObject).s("path") == "CLAUDE.md" }.let { (it as JsonObject)["added"] = jnum(9) } }
        sc.yes(); b.until("read again") { sc.picture.value.differs.isNotEmpty() }
        val p = sc.picture.value
        assertEquals("Your folder has changes in recordings/cut.py too. Nothing was brought. It can be brought as a branch.", p.differs.first()); assertTrue(p.differs.any { "Changed further: CLAUDE.md" == it }, p.differs.toString())
        assertFalse(p.work!!.onTop.can); assertEquals(BringWay.Branch, p.work.way)
        assertEquals(2, b.requestsOf("sealed.work.bring").size)
        never("by itself") { b.requestsOf("sealed.work.bring").size > 2 }
        b.work(); sc.read(); b.until("as it was") { sc.picture.value.work!!.onTop.can }; sc.way(BringWay.OnTop)
        b.until("what was put in before it changed is out again") { sc.picture.value.work!!.files.first { it.path == "CLAUDE.md" }.leftOut }
    }

    @Test fun `a choice changed while the question is open makes the older yes worthless`() {
        val b = bed(); b.work(); val sc = b.page()
        b.refuse("sealed.work.bring") { b.refused("sealed.work.bring.answer~needs-confirmation") }
        sc.bring(); b.until("asked") { sc.picture.value.question != null }
        sc.way(BringWay.Branch); b.until("gone") { sc.picture.value.question == null }; sc.yes()
        never("sent") { b.requestsOf("sealed.work.bring").size > 1 }
    }

    @Test fun `TS-11 a mark only a newer server knows marks all the same, and only too many files may cut a look short and still bring something`() {
        val b = bed(); b.work("sealed.work.read.answer~unknown-words"); val sc = b.page()
        assertTrue(sc.picture.value.work!!.files.filter { it.marks.isNotEmpty() }.let { it.isNotEmpty() })
        assertFalse(sc.picture.value.work!!.onTop.can, "a state not known counts as can't tell")
        b.work("sealed.work.read.answer~unknown-words") { it.o("real")["state"] = jstr("as_it_was") }; sc.read(); b.until("left out") { sc.picture.value.work!!.let { w -> w.way == BringWay.OnTop && w.files.single().leftOut && !w.bring.can } }
        for (why in listOf("time", "too_large", "index_unreadable", "one_newer")) {
            b.work("sealed.work.read.answer~cut-short") { it.o("incomplete")["why"] = jstr(why); it.o("incomplete")["says"] = jstr("Stopped: $why.") }; sc.read(); b.until("cut by $why") { sc.picture.value.work!!.incomplete?.contains("Stopped: $why.") == true }
            for (way in BringWay.entries) { sc.way(way); b.until("$why, $way") { sc.picture.value.work!!.way == way }; assertFalse(sc.picture.value.work!!.bring.can, "$why, $way"); sc.bring() }
        }
        never("sent") { b.requestsOf("sealed.work.bring").isNotEmpty() }
    }

    @Test fun `too many files to look at can't be laid on the folder, but the whole of it comes as a branch`() {
        val b = bed(); b.work("sealed.work.read.answer~cut-short"); val sc = b.page(); val w = { sc.picture.value.work!! }
        val says = b.ok("sealed.work.read.answer~cut-short").o("incomplete").s("says")
        assertEquals("Stopped after 2,000 files; 39,208 not compared. These can't be laid on top of your folder from here; the whole work can still be brought as a new branch.", says)
        assertEquals(says, w().incomplete); assertEquals(BringWay.Branch, w().way); assertFalse(w().onTop.can); assertEquals(says, w().onTop.why); assertTrue(w().branch.can && w().bring.can)
        sc.way(BringWay.OnTop); b.until("laid on top it can't be") { !w().bring.can }; sc.way(BringWay.Branch); b.until("as a branch it can") { w().bring.can }
        b.answer("sealed.work.bring") { b.ok("sealed.work.bring.answer~branch") }; sc.bring(); b.until("brought") { w().bringPress is Press.Done }
        assertEquals("branch", b.requestsOf("sealed.work.bring").single().how().s("kind"))
    }

    @Test fun `too large to be laid on the folder, the branch is chosen and nothing goes by itself, and a taken name is said at its field`() {
        val b = bed(); b.work(); val sc = b.page(); val w = { sc.picture.value.work!! }
        b.refuse("sealed.work.bring") { b.fx("sealed.work.read.answer~busy").o("refused").also { it["cause"] = jstr("too_large"); it["says"] = jstr("Too much for the folder."); it["retry"] = jstr("no") } }
        sc.bring(); b.until("the branch") { w().way == BringWay.Branch }; b.until("why") { w().bringPress is Press.Refused }; never("by itself") { b.requestsOf("sealed.work.bring").size > 1 }
        b.refuse("sealed.work.bring") { b.refused("sealed.work.bring.answer~name-taken") }; sc.bring()
        b.until("at the name") { w().branchWrong == "There is a branch of that name already." }; assertFalse(w().bring.can); sc.branchName("nebrio/another"); b.until("gone") { w().branchWrong == null && w().bring.can }
    }

    @Test fun `work is read only while it rests, and one in the folder itself has none to bring`() {
        val b = bed(); val sc = b.app.isolated(b.key, copy); b.until("can") { sc.picture.value.read.can }
        b.live.event(b.fx("session_changed~finishes-soon") { it.o("session")["id"] = jstr(copy.value); it.o("session")["state"] = jobj("kind" to jstr("under_way"), "because" to jstr("main")) })
        b.until("at work") { sc.picture.value.read.why == "Its changes can be reviewed once it is completed." }
        b.live.event(b.fx("session_changed~finishes-soon") { it.o("session")["id"] = jstr(copy.value); it.o("session")["state"] = resting; it.o("session").o("sealed")["copy"] = null })
        b.until("none") { sc.picture.value.read.let { !it.can && it.why == null } }; assertEquals(null, sc.picture.value.push.why)
    }

    @Test fun `T-1·3 the patch is kept only if it is what the server said`() {
        val bytes = "From 5e1f\n+a line\n".toByteArray(); val b = bed("session_changed~left-a-patch")
        b.s.patch = bytes; val sc = b.app.isolated(b.key, copy); b.until("can") { sc.picture.value.left?.patch?.can == true }
        sc.patch(); b.until("handed on") { sc.picture.value.left!!.press is Press.Done }; assertEquals(1, b.p.outside.handed.size)
        b.s.patchSum = "ab".repeat(32)
        sc.patch(); b.until("refused") { sc.picture.value.left!!.press is Press.Refused }; assertEquals(1, b.p.outside.handed.size)
    }

    @Test fun `TS-49 TS-70 what it reached is said with the unusual first, as plain text`() {
        val b = bed(); val sc = b.app.isolated(b.key, copy); b.until("reached") { sc.picture.value.reached != null }
        val r = sc.picture.value.reached!!
        assertEquals("5 sites, 2.3 MB sent, blocked 7 times", r.words); assertEquals("docs.pyth⟨U+043E⟩n.org", r.lines.first().name.text)
        assertTrue(r.lines.takeWhile { it.unusual.isNotEmpty() }.size == 2)
        val places = b.app.connections.view(b.key)!!.value.picture!!.sessions[copy]!!.sealed!!.more.reached!!.places.associate { it.name.text to it.sentBytes }
        for (part in r.lines.partition { it.unusual.isNotEmpty() }.toList()) assertEquals(part.map { places[it.name.text]!! }.sortedDescending(), part.map { places[it.name.text]!! }, "by how much was sent")
        assertTrue(r.lines.first().name.cleaned)
        b.live.event(b.fx("session_changed~stopped-with-count-not-complete") { it.o("session")["id"] = jstr(copy.value) }); b.until("at least") { sc.picture.value.reached?.words?.startsWith("At least") == true || sc.picture.value.tried?.words?.contains("at least") == true }
    }

    @Test fun `TS-14 a question answered alone is said to be nobody's choice`() {
        val b = bed("session_changed~answered-alone"); val sc = b.app.isolated(b.key, copy); b.until("said") { sc.picture.value.answeredAlone.isNotEmpty() }
        assertTrue(sc.picture.value.answeredAlone.all { a -> listOf("decided beforehand", "nobody answered", "without you").any { it in a.how.lowercase() } }, sc.picture.value.answeredAlone.toString())
    }

    @Test fun `TS-68 the page gives more time once for a press, with the end that was seen`() {
        val b = bed(); val sc = b.app.isolated(b.key, copy); b.until("can") { sc.picture.value.more.can }
        b.answer("sealed.more_time") { b.ok("sealed.more_time.answer") }; sc.moreTime(); sc.moreTime(); b.until("given") { sc.picture.value.morePress is Press.Done }
        assertEquals("app", b.requestsOf("sealed.more_time").single().s("via"))
        val seen = b.app.connections.view(b.key)!!.value.picture!!.sessions[copy]!!.sealed!!.endsAt!!; assertEquals(seen.toString(), b.requestsOf("sealed.more_time").single().members["endsAt"]!!.text())
        b.refuse("sealed.more_time") { b.refused("sealed.more_time.answer~given-already") }; sc.moreTime(); b.until("somebody was first") { (sc.picture.value.morePress as? Press.Refused)?.says == WordsIsolated.moreStale }
        never("again by itself") { b.requestsOf("sealed.more_time").size > 2 }
    }

    @Test fun `TS-68 a refusal of more time is said in the server's words, and nothing more is asked by itself`() {
        for (n in listOf("no-end", "no-more", "ended")) {
            val b = bed(); val sc = b.app.isolated(b.key, copy); b.until("can") { sc.picture.value.more.can }; val r = b.refused("sealed.more_time.answer~$n"); b.refuse("sealed.more_time") { r }; sc.moreTime()
            b.until(n) { (sc.picture.value.morePress as? Press.Refused)?.says == r.s("says") }; assertFalse((sc.picture.value.morePress as Press.Refused).canRetry); never("again") { b.requestsOf("sealed.more_time").size > 1 }
        }
    }

    @Test fun `more time is there only while the server says how much, and never for one that has ended`() {
        val b = bed(); val sc = b.app.isolated(b.key, copy); b.until("can") { sc.picture.value.more.can }
        b.live.event(b.fx("session_changed~finishes-soon") { it.o("session")["id"] = jstr(copy.value); it.o("session")["state"] = resting; it.o("session").o("sealed").members.remove("moreMinutes") }); b.until("not said") { sc.picture.value.more == nebrio.talk.Offer(false, null) }
        b.live.event(b.fx("session_changed~finishes-soon") { it.o("session")["id"] = jstr(copy.value); it.o("session")["state"] = resting; it.o("session").o("sealed")["overBecause"] = jstr("time_up") }); b.until("ended") { sc.picture.value.cameToEnd == "Ended: out of time" }
        assertEquals(nebrio.talk.Offer(false, null), sc.picture.value.more); sc.moreTime(); never("sent") { b.requestsOf("sealed.more_time").isNotEmpty() }
    }

    @Test fun `one that broke off says why, in the words that came with its end`() {
        val b = bed("session_changed~in-place-beside"); val sc = b.app.isolated(b.key, copy); b.until("there") { sc.picture.value.words != null }; assertEquals(null, sc.picture.value.failure)
        b.live.event(b.fx("session_changed~in-place-beside") { it.o("session")["id"] = jstr(copy.value) }); b.until("why") { sc.picture.value.failure?.text == "The agent ended with an error." }; assertEquals("Failed", sc.picture.value.cameToEnd)
    }

    @Test fun `one that ended can be picked up, one that runs can't, and picked up it says its new end`() {
        val b = bed("session_changed~finishes-soon"); val sc = b.app.isolated(b.key, copy); val chat = b.app.session(b.key, copy); b.until("there") { sc.picture.value.words != null }
        fun now(f: String, edit: (JsonObject) -> Unit = {}) = b.live.event(b.fx("session_changed~$f") { it.o("session")["id"] = jstr(copy.value); edit(it.o("session")) })
        now("finishes-soon"); b.until("its end") { sc.picture.value.words?.ends != null }; assertEquals(nebrio.talk.Offer(false, null), chat.picture.value.changes.pickUp)
        for (f in listOf("time-up", "network-changed-from-outside")) { now(f); b.until(f) { chat.picture.value.changes.pickUp.can } }
        b.until("why it ended") { sc.picture.value.failure != null }; b.answer("session.pick_up") { jobj("sessionId" to jstr(copy.value)) }; chat.changes.pickUp(); b.until("asked") { b.requestsOf("session.pick_up").size == 1 }
        assertEquals(copy.value, b.requestsOf("session.pick_up").single().s("sessionId"))
        now("finishes-soon"); b.until("the new end") { sc.picture.value.words?.ends != null && sc.picture.value.cameToEnd == null && sc.picture.value.failure == null && !chat.picture.value.changes.pickUp.can }
    }

    @Test fun `throwing the work away needs the server's yes`() {
        val b = bed(); b.work(); val sc = b.page(); b.refuse("sealed.work.discard") { r -> if (r.members["confirmed"].let { it == null || r.a("confirmed").items.isEmpty() }) b.refused("sealed.work.discard.answer~needs-confirmation") else null }
        sc.discard(); b.until("asked") { sc.picture.value.question != null }; assertTrue("can't be undone" in sc.picture.value.question!!.says)
        sc.no(); never("gone") { b.requestsOf("sealed.work.discard").size > 1 }
        sc.discard(); b.until("again") { sc.picture.value.question != null }; sc.yes(); b.until("gone") { sc.picture.value.discardPress is Press.Done && sc.picture.value.work == null }
    }

    @Test fun `TS-84 a picture the session took starts left out and is never opened without the line that says whose it is`() {
        val b = bed(); b.work("sealed.work.read.answer~pictures-and-workflow"); val sc = b.page(); val taken = "nebrio-pictures/start-page.png"
        val f = sc.picture.value.work!!.files.first { it.path == taken }
        assertTrue(f.leftOut); assertEquals("A picture its browser took", f.picture)
        b.answer("sealed.work.diff") { b.ok("sealed.work.diff.answer") }
        sc.open(f.key); b.until("open") { sc.picture.value.diff?.path == taken }; assertEquals("A picture its browser took", sc.picture.value.diff!!.whose)
        b.until("answered") { sc.picture.value.diff!!.shown !is nebrio.changes.DiffShown.Opening }; assertEquals("A picture its browser took", sc.picture.value.diff!!.whose)
        sc.open(".github/workflows/test.yml"); b.until("another") { sc.picture.value.diff?.path == ".github/workflows/test.yml" }; assertEquals(null, sc.picture.value.diff!!.whose)
    }

    // ---- pushing

    private fun Bed.pushing(name: String = "sealed.work.proposal.answer", edit: (JsonObject) -> Unit = {}): PushScreen {
        answer("sealed.work.proposal") { ok(name).also(edit) }; work("sealed.work.read.answer~pictures-and-workflow")
        val sc = app.push(key, copy); until("read") { sc.picture.value.branch.isNotEmpty() || sc.picture.value.cannot != null }; return sc
    }

    @Test fun `TS-74 what is sent is what stands in the boxes, hidden characters taken out and shown, a title that looks like an option stays one`() {
        val b = bed(); val sc = b.pushing { it["title"] = jstr("--web \u202Etitle"); it["text"] = jstr("Thanks @everyone, closes #12\u200B.\nmail a@b.c") }
        val p = sc.picture.value
        assertEquals("--web title", p.title); assertEquals("Thanks @everyone, closes #12.\nmail a@b.c", p.text); assertEquals(listOf("@everyone", "#12"), p.names); assertTrue("⟨U+202E⟩" in p.hidden!! && "⟨U+200B⟩" in p.hidden!!)
        sc.text(p.text + "\nMy own line — naïve हिन्दी 👩\u200d🌾"); b.until("typed") { "My own line" in sc.picture.value.text }
        b.answer("sealed.work.push") { b.ok("sealed.work.push.answer") }; sc.push(); b.until("owner asked") { b.app.owner.question.value != null }
        never("sent before the owner") { b.requestsOf("sealed.work.push").isNotEmpty() }
        b.app.owner.yes(byEnter = true); never("Enter does nothing") { b.app.owner.question.value == null }
        b.app.owner.yes(); b.until("pushed") { sc.picture.value.press is Press.Done }
        val r = b.requestsOf("sealed.work.push").single()
        assertEquals(sc.picture.value.title, r.s("title")); assertEquals(sc.picture.value.text, r.s("text")); assertTrue(r.s("text")!!.endsWith("naïve हिन्दी 👩\u200d🌾"))
        assertEquals(listOf("LICENSE", ".husky/pre-commit", ".github/workflows/test.yml"), r.a("leaveOut").items.map { it.text().trim('"') }); assertEquals("pm-3", r.s("placeMark")); assertEquals("main", r.o("pull").s("base"))
        sc.openPull(); assertEquals("https://github.com/priya/choirbook/pull/41", sc.picture.value.pullAddress)
    }

    @Test fun `TS-69 without the owner nothing is pushed, and the server's question comes after`() {
        val b = bed(); val sc = b.pushing()
        sc.push(); b.until("owner") { b.app.owner.question.value != null }; b.app.owner.no(); never("sent") { b.requestsOf("sealed.work.push").isNotEmpty() }
        b.refuse("sealed.work.push") { r -> if (r.members["confirmed"].let { it == null || r.a("confirmed").items.isEmpty() }) b.refused("sealed.work.push.answer~needs-confirmation-runs-there") else null }
        b.answer("sealed.work.push") { b.ok("sealed.work.push.answer~pull-failed") }
        sc.leaveOut(".github/workflows/test.yml", false); b.until("said to run there") { sc.picture.value.runsThere?.contains(".github/workflows/test.yml") == true }
        sc.push(); b.until("owner again") { b.app.owner.question.value != null }; b.app.owner.yes(); b.until("server asks") { sc.picture.value.question != null }
        assertTrue("runs .github/workflows/test.yml by itself" in sc.picture.value.question!!.warning!!); sc.yes(); b.until("done") { sc.picture.value.press is Press.Done }
        assertTrue("branch" in (sc.picture.value.press as Press.Done).says)
    }

    @Test fun `a push goes on when its page is closed, is one, and not known is never sent again`() {
        val b = bed(); val sc = b.pushing(); val go = b.s.holdBack { it.s("type") == "sealed.work.push" }
        sc.push(); b.until("owner") { b.app.owner.question.value != null }; b.app.owner.yes(); b.until("on its way") { sc.picture.value.press == Press.OnItsWay }
        sc.close(); val again = b.app.push(b.key, copy); b.until("still on its way") { again.picture.value.press == Press.OnItsWay && again.picture.value.leave != null }; again.push()
        b.until("arrived") { go.count == 1 }; b.live.drop()
        b.w.until("not known", 600_000) { again.picture.value.press is Press.NotKnown }
        b.w.until("back", 600_000) { b.app.connections.canAct(b.key) }; never("sent again") { b.requestsOf("sealed.work.push").size > 1 }
    }

    @Test fun `with its own commits nothing can be left out, a place that can't take it says so, and one unknown isn't guessed`() {
        val b = bed(); val sc = b.pushing(); sc.commits(PushCommits.AsTheyAre)
        b.until("all go") { sc.picture.value.marked.all { !it.leftOut && !it.choice.can } }; assertEquals("Cut recordings at the pauses\n\nAlso names the songs.", sc.picture.value.messages.single().message.text)
        for (n in listOf("no-place", "address-not-allowed", "unknown-place", "no-git", "cannot-tell")) { val c = b.pushing("sealed.work.proposal.answer~$n"); assertFalse(c.picture.value.push.can, n); assertNotNull(c.picture.value.cannot, n); c.push(); c.close() }
        val d = b.pushing("sealed.work.proposal.answer~no-tool"); assertFalse(d.picture.value.pull.can); assertTrue(d.picture.value.push.can)
        never("sent") { b.requestsOf("sealed.work.push").isNotEmpty() }
    }

    // ---- the board

    @Test fun `T-2·6 the board shows all together and is asked again at most every three seconds`() {
        val b = Bed(edit = everything()).closing(); b.answer("session.board") { b.ok("session.board.answer") }
        val sc = b.app.board(b.key, SessionId("6b1f0e2a-choirbook")); b.until("shown") { sc.picture.value.rows.size == 5 }
        val r = sc.picture.value.rows
        assertEquals(WordsIsolated.boardTitle, sc.picture.value.title)
        // The order is the server's; whose helper one is stands on its own line and is heard.
        assertEquals(b.ok("session.board.answer").a("rows").items.map { ((it as JsonObject).o("name")).s("text") }, r.map { it.name!!.text }); assertEquals(1, r.count { it.under != null }); assertTrue(r[3].under!!.startsWith("under “") && r[3].under!! in r[3].spoken); assertEquals("ended, without saying how", r[3].state); assertTrue(r[1].use!!.endsWith(WordsIsolated.noPrice)); assertEquals("out of time", r[4].state); assertEquals(HangingLine.Opens.SessionPage(copy), r[1].opens)
        val asked = b.requestsOf("session.board").size
        repeat(5) { b.live.event(b.fx("session_changed") { e -> e.o("session")["id"] = jstr("6b1f0e2a-choirbook") }) }
        never("asked at once") { b.requestsOf("session.board").size > asked }
        b.w.clock.advanceBy(3_100); b.until("asked once") { b.requestsOf("session.board").size == asked + 1 }; b.w.clock.advanceBy(10_000); never("without news") { b.requestsOf("session.board").size > asked + 1 }
        b.answer("session.board") { b.ok("session.board.answer~unknown-row") }; b.live.event(b.fx("sealed_line_changed")); b.w.clock.advanceBy(3_100); b.until("newer row") { sc.picture.value.rows.any { it.state == WordsIsolated.rowUnknown } }
    }

    @Test fun `TS-34 the board says only what the session itself shows, and what the server covered stays covered`() {
        val b = Bed(edit = everything()).closing(); b.answer("session.board") { b.ok("session.board.answer").also { a -> (a.a("rows").items[0] as JsonObject)["last"] = jobj("text" to jstr("export KEY=⟦hidden⟧"), "cut" to jbool(true), "covered" to jbool(true), "cleaned" to jbool(false)) } }
        val sc = b.app.board(b.key, SessionId("6b1f0e2a-choirbook")); b.until("shown") { sc.picture.value.rows.size == 5 }; val r = sc.picture.value.rows[0]
        assertEquals("export KEY=⟦hidden⟧", r.last!!.text); assertTrue(r.last!!.covered && r.last!!.cut); assertTrue(b.s.requests.none { it.s("type") in setOf("helper.read", "files.read", "session.tool_calls") })
    }

    @Test fun `a computer that can't push for a person offers no push`() {
        val b = Bed(edit = everything("isolated_push")).closing()
        b.live.event(b.fx("session_changed~finishes-soon") { it.o("session")["id"] = jstr(copy.value); it.o("session")["state"] = resting }); val sc = b.app.isolated(b.key, copy); b.until("the rest is there") { sc.picture.value.read.can }
        assertEquals(nebrio.talk.Offer(false, null), sc.picture.value.push); b.app.push(b.key, copy).push(); never("sent") { b.requestsOf("sealed.work.push").isNotEmpty() }
    }
}
