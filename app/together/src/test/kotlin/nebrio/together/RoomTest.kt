package nebrio.together

import nebrio.isolated.CopyGroup
import nebrio.manage.Press
import nebrio.model.common.ServerKey
import nebrio.model.sealed.RoomSize
import nebrio.model.sealed.SealedRunMore.OverBecause
import nebrio.model.sessions.SessionState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What isolated sessions take of the computer: disk near and at its limit, memory that has to be waited for, and the copies that stay. */
class RoomTest : Bed() {
    private fun repo(h: Host, name: String = "choirbook"): File = h.repo(name, "Begin" to mapOf("cut.py" to "x = 0\n".toByteArray())).also { File(it, ".git/config").appendText("[user]\n\tname = Priya Example\n\temail = priya@example.org\n") }
    private fun room(h: Host, vararg gb: Pair<String, Int>) { h.ask("room", *gb) }
    /** The counter beside each session finds this much written the next time it looks. */
    private fun written(h: Host, gb: Double) { h.ask("written", "gb" to gb) }

    @Test fun `near its limit on the disk one says so, at it it is held and ended, and given more it goes on`() {
        val h = host(Computer(docker = true)); repo(h)
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        val o = p.app.isolatedSettings(key)
        o.until("the sizes") { sizes?.disk?.offer?.can == true && sizes?.free != null }
        assertEquals(RoomSize.UpTo(10), o.picture.value.sizes!!.disk.choices.single { it.chosen }.value)
        o.disk(RoomSize.UpTo(5)); o.until("five at most") { sizes!!.disk.choices.single { it.chosen }.value == RoomSize.UpTo(5) }
        val said = h.cli("sealed", "room", "--json"); assertEquals(said.toString(), 0, said.code); assertTrue(said.out, said.out.contains("\"gb\":5"))
        val s = onACopy(h, p, key, "Cut the songs"); s.shows("its answer", 60) { says("Seen to: ") }
        val id = s.sessionId.value; val page = p.app.isolated(key, id)
        eventually("what it takes", more = { "${page.picture.value.room}" }) { page.picture.value.room.let { it != null && !it.near && it.sizes.isEmpty() } }
        written(h, 4.5)
        eventually("near its limit", 40, { "${page.picture.value.room}" }) { if (page.picture.value.room?.near != true) { h.later(5_000); Thread.sleep(400) }; page.picture.value.room!!.near && page.picture.value.room!!.sizes.isNotEmpty() }
        eventually("on its card too", more = { "${p.card(id)}" }) { p.card(id)!!.isolated!!.notes == listOf("4.5 of 5 GB") }
        assertEquals(null, p.session(key, id)!!.sealed!!.more!!.overBecause)
        written(h, 6.0)
        eventually("ended at it", 60, { "${p.session(key, id)}\n${h.log().takeLast(1500)}" }) { if (p.session(key, id)!!.sealed!!.more!!.overBecause == null) { h.later(5_000); Thread.sleep(400) }; p.session(key, id)!!.sealed!!.more!!.overBecause == OverBecause.RoomUsedUp }
        eventually("its page says so", more = { "${page.picture.value}" }) { page.picture.value.room!!.usedUp && page.picture.value.cameToEnd!!.contains("disk limit") }
        p.connected(key)
        // Words alone don't bring it back: first it has to be given more.
        s.write("and the ferry times as well"); s.shows("told what to do first", 30) { now.box.mine.singleOrNull().toString().contains("Give it more, then resume it.") }
        page.moreRoom(RoomSize.UpTo(20))
        eventually("given", 20, { "${page.picture.value.room}" }) { page.picture.value.room!!.press is Press.Done && p.session(key, id)!!.sealed!!.more!!.room!!.disk == RoomSize.UpTo(20) }
        s.changes.pickUp()
        s.shows("picked up, after the yes to an isolated start", 60) { now.changes.confirmation?.let { changes.confirm() }; now.changes.presses[nebrio.talk.ChangePart.Change.PickUp] is nebrio.talk.Press.Done || !now.changes.pickUp.can }
        s.box.recall(s.now.box.mine.single().messageId); s.shows("its words back in the box") { now.box.text == "and the ferry times as well" && now.box.send.can }
        s.box.send(); s.shows("goes on in the same conversation", 60) { says("Seen to: and the ferry times as well") && says("Seen to: Cut the songs") }
        assertEquals(null, p.session(key, id)!!.sealed!!.more!!.overBecause)
        val left = h.cli("sealed", "left", "--json"); assertEquals(left.toString(), 0, left.code)
        page.close(); o.close()
    }

    @Test fun `while the computer's own room on the disk is short nothing starts, and once there is more it does`() {
        val h = host(Computer(docker = true)); repo(h)
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        room(h, "diskFree" to 8)
        val o = p.app.isolatedSettings(key); o.until("the page says so") { sizes?.enough == false && sizes!!.says != null }; o.close()
        val sh = sheet(h, p, key, "choirbook", "Cut the songs"); sh.start()
        eventually("refused, the words kept", 30, { "${sh.picture.value}" }) { sh.picture.value!!.let { (it.failed != null || it.press is nebrio.talk.Press.Failed) && it.text == "Cut the songs" } }
        assertTrue(p.picture(key).sessions.isEmpty())
        room(h, "diskFree" to 400); sh.start()
        eventually("it runs", 60, { "${sh.picture.value}" }) { sh.picture.value?.confirmation?.let { sh.confirm() }; p.picture(key).sessions.values.any { it.lastWords?.text?.contains("Seen to: Cut the songs") == true } }
    }

    /** The sheet, filled in for an isolated start on a copy and ready to be pressed. */
    private fun sheet(h: Host, p: Phone, key: ServerKey, project: String, words: String): nebrio.talk.StartSheet {
        val sh = p.app.talk.sheet
        p.app.talk.newSessions.begin(key, "${h.projects}/$project", words, emptyList())
        eventually("isolation offered", more = { "${sh.picture.value}" }) { sh.picture.value?.sealedOffer?.can == true && sh.picture.value!!.text == words }
        sh.sealed(true); eventually("a copy offered") { sh.picture.value!!.isolated?.onCopy?.offer?.can == true }; sh.isolatedCopy(true)
        eventually("can be pressed", more = { "${sh.picture.value}" }) { sh.picture.value!!.start.can }
        return sh
    }

    @Test fun `with no memory for one more a start waits, the one that is done gives way, and words bring it back`() {
        val h = host(Computer(docker = true)); repo(h); repo(h, "songbook")
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        val s = onACopy(h, p, key, "Cut the songs"); s.shows("its answer", 60) { says("Seen to: ") }; val first = s.sessionId.value
        eventually("completed") { p.session(key, first)!!.state is SessionState.Resting }
        room(h, "memoryFree" to 2)
        val sh = sheet(h, p, key, "songbook", "Count the songs"); sh.start()
        fun line() = p.picture(key).sealedLine?.waiting.orEmpty()
        eventually("in the line", 30, { "${sh.picture.value}\n${p.picture(key).sealedLine}" }) { sh.picture.value?.confirmation?.let { sh.confirm() }; line().size == 1 }
        eventually("the first page says for what", more = { "${p.app.home.home.picture.value.line}" }) { p.app.home.home.picture.value.line.single().rows.single().state == "Waiting for memory" }
        // Whoever was just answered isn't sent off while they read.
        assertEquals(null, p.session(key, first)!!.sealed!!.more!!.overBecause)
        room(h, "memoryFree" to 4); h.later(125_000)
        eventually("the first gives way", 60, { "${p.session(key, first)}\n${p.picture(key).sealedLine}\n${h.log().takeLast(1500)}" }) { p.session(key, first)!!.sealed!!.more!!.overBecause == OverBecause.GaveWay }
        room(h, "memoryFree" to 60); p.connected(key)
        eventually("the second begins by itself, with its words", 60, { "${p.picture(key).sealedLine}\n${h.log().takeLast(1500)}" }) { line().isEmpty() && p.picture(key).sessions.values.any { it.id != first && it.lastWords?.text?.contains("Seen to: Count the songs") == true } }
        // It is shown as one at rest, and says nothing of an end.
        assertTrue(p.session(key, first)!!.state is SessionState.Resting)
        val page = p.app.isolated(key, first); assertEquals(null, page.picture.value.cameToEnd); page.close()
        s.write("one more"); s.shows("picked up first, and answered", 60) { says("Seen to: one more") }
    }

    @Test fun `the copies' page tells by where the work is which can go together, which only one by one, and which are in use`() {
        val h = host(Computer(docker = true)); for (n in listOf("choirbook", "songbook", "hymnal")) repo(h, n)
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        fun begin(project: String) = p.begin(key, "${h.projects}/$project", "Work on $project") { sh ->
            eventually("isolation offered") { sh.picture.value!!.sealedOffer.can }; sh.sealed(true)
            eventually("a copy offered") { sh.picture.value!!.isolated?.onCopy?.offer?.can == true }; sh.isolatedCopy(true)
        }.also { it.shows("its answer", 60) { says("Seen to: ") } }.sessionId.value
        val idle = begin("choirbook"); val works = begin("songbook")
        val copy = h.root.walkTopDown().first { it.name == "copy" && it.parentFile.name == works.value }
        h.order("repo", "dir" to copy.path, "commits" to arr(obj("message" to "Cut", "files" to obj("cut.py" to java.util.Base64.getEncoder().encodeToString("x = 1\n".toByteArray())))))
        over(h, p, key, idle); over(h, p, key, works)
        val runs = begin("hymnal")
        val o = p.app.isolatedSettings(key)
        fun group(k: CopyGroup.Kind) = o.picture.value.room?.groups?.firstOrNull { it.kind == k }?.copies.orEmpty()
        eventually("each where it belongs", 40, { "${o.picture.value.room} ${o.picture.value.roomSays}" }) {
            if (o.picture.value.room?.groups?.size != 3) { o.readRoom(); Thread.sleep(500) }
            group(CopyGroup.Kind.Done).map { it.sessionId } == listOf(idle) && group(CopyGroup.Kind.Only).map { it.sessionId } == listOf(works) && group(CopyGroup.Kind.InUse).map { it.sessionId } == listOf(runs)
        }
        assertTrue("${o.picture.value.room}", o.picture.value.room!!.throwAll.can && !group(CopyGroup.Kind.InUse).single().discard.can)
        // One yes takes only what is nowhere needed; the one with work is asked about by itself.
        o.throwTogether(); o.until("the idle one gone") { room!!.groups.none { it.kind == CopyGroup.Kind.Done } }
        assertTrue(copy.exists())
        o.throwOne(works); eventually("asked by itself", more = { "${o.picture.value}" }) { o.picture.value.question != null }
        assertTrue(copy.exists()); o.yes(); eventually("gone", 30, { "${o.picture.value.room}" }) { !copy.exists() && o.picture.value.room!!.groups.map { it.kind } == listOf(CopyGroup.Kind.InUse) }
        o.close()
    }
}
