package nebrio.talk

import nebrio.model.wire.MoveAgent
import nebrio.manage.testing.Bed
import nebrio.model.common.AgentKind
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.sending.LastStart
import nebrio.model.accounts.Caution
import nebrio.model.common.SessionMove
import nebrio.model.wire.Decoded
import nebrio.model.wire.Json
import nebrio.model.wire.JsonObject
import nebrio.model.wire.Interpreter
import nebrio.platform.InMemoryFileStore
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** What the app says beside the contract's own samples, and the rules by which a chat is laid out. */
class SaidFromSamplesTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private fun refused(sample: String): Refusal = (Interpreter.readRefusal(Json.write(Fixtures.obj(sample).o("refused"))) as Decoded.Ok).value
    private fun bed(edit: (JsonObject) -> Unit = {}) = Bed(edit = { s -> everything()(s); edit(s) }).closing().also { b -> b.until("live") { b.app.connections.view(b.key)!!.value.live } }
    private fun Bed.part() = app.session(key, choirbook)
    private fun Bed.rows() = part().picture.value.chat.rows

    @Test fun `where a conversation went on is said in the contract's words, for every way there is`() {
        for ((sample, how) in listOf("moved-went-back" to SessionMove.How.WentBack, "moved-copied" to SessionMove.How.Copied, "moved-moved-provider" to SessionMove.How.MovedProvider,
            "moved-moved-account" to SessionMove.How.MovedAccount, "moved-cleared" to SessionMove.How.Cleared))
            assertEquals(refused("message.send.answer~$sample").says, Words.continuedAs(how))
        assertEquals("Codex has taken this over. Continue in its session.", Words.continuedAs(SessionMove.How.MovedAgent, AgentKind.Codex))
        assertEquals("The other agent has taken this over. Continue in its session.", Words.continuedAs(SessionMove.How.MovedAgent, AgentKind.Unknown))
    }

    @Test fun `VS-15 a folder in a larger repository - the computer's words line by line, then what to do there on a line of its own`() {
        val r = refused("session.start.answer~larger-repository"); val said = Words.refusal(r).lines()
        assertEquals(r.says.lines(), said.dropLast(1)); assertEquals(r.howAtTerminal, said.last())
        val b = bed(); b.refuse("session.start") { Fixtures.obj("session.start.answer~larger-repository").o("refused") }
        val sheet = b.app.talk.sheet; sheet.begin(b.key, "/home/priya/code/choirbook", "Tidy up", emptyList()); b.until("ready") { sheet.picture.value?.start?.can == true }
        sheet.start(); b.until("said") { sheet.picture.value?.failed != null }; assertTrue(sheet.picture.value!!.failed!!.lines().containsAll(said), sheet.picture.value!!.failed!!)
    }

    @Test fun `T-5·2 a settings file that couldn't be read is named above the rules, with why`() {
        val b = bed(); b.answer("session.rules") { Fixtures.obj("session.rules.answer~a-file-not-read").o("ok") }; b.part().rules.open()
        b.until("read") { b.part().picture.value.rules?.notRead?.isNotEmpty() == true }
        val n = b.part().picture.value.rules!!.notRead.single(); assertTrue("/home/priya/code/choirbook/.claude/settings.json" in n && n.endsWith("A comma is missing in line 14, so nothing in this file counts."), n)
    }

    @Test fun `a helper whose work went to an isolated session says how that stands, and opens it where there is one`() {
        val b = bed(); b.until("chat") { b.rows().isNotEmpty() }
        b.live.event(b.fx("chat_update~turned-helpers") { it["revision"] = jnum(2) }); b.until("helpers") { b.rows().count { it is ChatRow.Helper && it.turned != null } >= 4 }
        val h = b.rows().filterIsInstance<ChatRow.Helper>().associateBy { it.id }
        fun said(id: String) = h[id]!!.let { Triple(it.turned!!.says, it.state, it.turned.session != null) }
        assertEquals(Triple("In an isolated session", "working", true), said("t1"))
        assertEquals(Triple("Waiting to start as an isolated session", "working", false), said("t2"))
        assertEquals(Triple("Not done: no isolated session could be started", "not started", false), said("t3"))
        b.live.event(b.fx("chat_update~unknown-turned-outcome") { it["revision"] = jnum(3) }); b.until("newer than the app") { b.rows().any { it.id == "t5" } }
        assertEquals("In an isolated session" to "ended, without saying how", (b.rows().first { it.id == "t5" } as ChatRow.Helper).let { it.turned!!.says to it.state })
    }

    // ---- a model, an agent, a way of working

    @Test fun `how much the other agent may know goes out in the contract's words - all, from one of the person's own messages, or nothing`() {
        // Each from a session of its own: once handed over, this screen is at the new one.
        fun told(tell: (List<HandOverFromLine>) -> MoveAgent.Tell, model: String? = null, caution: nebrio.model.accounts.Caution? = null): Pair<nebrio.model.wire.JsonObject, List<HandOverFromLine>> {
            val b = bed(); b.until("offered") { b.part().picture.value.changes.moveAgent.can && b.part().picture.value.chat.rows.isNotEmpty() }; val ch = b.part().changes
            ch.openHandOver(); b.until("open") { b.part().picture.value.changes.handOver != null }
            val from = b.part().picture.value.changes.handOver!!.from
            ch.moveAgent(tell(from), model, caution); b.until("asked") { b.requestsOf("session.move_agent").size == 1 }
            return b.requestsOf("session.move_agent").single() to from
        }
        told({ MoveAgent.Tell.All }).first.let { m -> assertEquals("all", m.o("tell").s("what")); assertFalse("entryId" in m.o("tell").members || "model" in m.members || "caution" in m.members) }
        val (part, from) = told({ MoveAgent.Tell.From(it.last().entry) })
        assertEquals("Make one booklet for each voice, and give me the page counts.", from.last().words)
        assertEquals("from" to from.last().entry.value, part.o("tell").s("what") to part.o("tell").s("entryId"))
        val m = told({ MoveAgent.Tell.Nothing }, "gpt-made-up", nebrio.model.accounts.Caution.Ask).first
        assertEquals("nothing", m.o("tell").s("what")); assertEquals("ask", m.s("caution")); assertEquals("gpt-made-up", m.s("model"))
    }

    @Test fun `VS-15 a session whose folder asks for trust anew is set no more freely, and Restart is offered with the reason`() {
        val b = bed(); b.until("shown") { b.part().picture.value.summaryKnown() }; val before = b.part().picture.value.changes.restart.can
        b.refuse("session.set_caution") { jobj("cause" to jstr("busy"), "says" to jstr("The folder's own settings have changed. Restart the session: it asks for the folder again."), "retry" to jstr("no")) }
        b.part().changes.setCaution(Caution.AcceptEdits); b.until("refused") { b.requestsOf("session.set_caution").size == 1 }
        b.until("Restart") { b.part().picture.value.changes.restart.can }; assertFalse(before)
    }
    private fun ViewedPicture.summaryKnown() = changes.moveAgent.can

    @Test fun `VS-8 how freely an agent acts has one name everywhere, and says what it does without asking`() {
        for (c in Caution.entries.filter { it != Caution.Unknown }) {
            assertEquals(WordsFreedom.name(c), Words.caution(c)); assertEquals(WordsFreedom.name(c), nebrio.home.WordsHome.freedom(c))
            assertEquals(if (c == Caution.Ask) null else WordsFreedom.name(c), nebrio.home.WordsHome.caution(c)); assertTrue(WordsFreedom.does(c).let { "without asking" in it || "Never asks" in it }, "$c")
        }
        assertEquals(null, Words.caution(Caution.Unknown)); assertEquals(Caution.entries.size, Caution.entries.map(WordsFreedom::name).toSet().size)
    }

    // ---- laying out a chat

    @Test fun `a column stands where the line under the headings puts it, whatever is in its cells`() {
        fun sides(line: String, cell: String) = (Md.parse("| a | b | c | d |\n$line\n" + "| $cell | $cell | $cell | $cell |\n".repeat(3), false).single() as Block.Table).align
        for (cell in listOf("12", "3,000 ms", "2026-12-23", "words", "")) {
            assertEquals(listOf(Align.Left, Align.Left, Align.Centre, Align.Right), sides("|---|:---|:---:|---:|", cell), cell)
            assertEquals(List(4) { Align.Left }, sides("|---|---|---|---|", cell), cell)
        }
    }

    private fun tableOf(text: String) = (Md.parse(text, false).first() as Block.Table).rows.map { r -> r.map { Md.plain(it) } }

    @Test fun `every bar parts two cells, in code as anywhere, unless a backslash stands before it`() {
        assertEquals(listOf(listOf("alto `div", "2`")), tableOf("| part | bars |\n|---|---|\n| alto `div | 2` |"))
        assertEquals(listOf(listOf("alto div | 2", "14 | 15")), tableOf("| part | bars |\n|---|---|\n| alto `div \\| 2` | 14 \\| 15 |"))
        assertEquals(listOf(listOf("alto\\", "14")), tableOf("| part | bars |\n|---|---|\n| alto\\\\| 14 |"), "a backslash that is itself behind one keeps nothing")
    }

    @Test fun `a table ends at an empty line or where another block begins, and not at a line without bars`() {
        val head = "part | bars\n--- | ---\nalto | 14\n"
        assertEquals(listOf(listOf("alto", "14"), listOf("tenor", "")), tableOf(head + "tenor"))
        for (next in listOf("\ntenor | 9", "> tenor | 9", "# tenor | 9", "- tenor | 9", "```\ntenor | 9\n```", "***")) {
            val all = Md.parse(head + next, false)
            assertEquals(listOf(listOf("alto", "14")), tableOf(head + next), next); assertEquals(2, all.size, next)
        }
    }

    @Test fun `a table's rows have as many cells as its headings, and headings over a line with another number are no table`() {
        assertEquals(listOf(listOf("alto", ""), listOf("tenor", "9")), tableOf("| part | bars |\n|---|---|\n| alto |\n| tenor | 9 | lost |"))
        assertTrue(Md.parse("| part | bars |\n|---|\n| alto | 14 |", false).none { it is Block.Table })
    }

    @Test fun `a chart is shown as the text the computer sends for it`() {
        val b = bed(); b.until("chart") { b.rows().any { it is ChatRow.Chart } }
        val shown = b.rows().filterIsInstance<ChatRow.Chart>().first().fallback
        // Whatever chat the bed shows, the words are the sample's own.
        assertTrue(Fixtures.text("chat.follow.answer").contains(Json.write(jstr(shown)).trim('"')), shown)
    }

    @Test fun `a file is a picture by its ending, however it is written, and nothing else is`() {
        for (n in listOf("a.png", "B.JPG", "x.y.webp", "drawing.svg", "p.heic")) assertTrue(Pictures.named(n), n)
        for (n in listOf("png", "a.pngx", "notes.md", "a.png.txt", "")) assertFalse(Pictures.named(n), n)
    }

    // ---- beginning

    @Test fun `there are no prompts before the person has kept one, and none again once the last is taken away`() {
        val files = InMemoryFileStore(); val store = TalkStore(files)
        assertTrue(store.prompts.value.isEmpty())
        store.addPrompt("Verses", "List every song in the book without a second verse.")
        store.removePrompt(store.prompts.value.single().id)
        assertTrue(TalkStore(files).prompts.value.isEmpty())
    }

    @Test fun `a new session begins with the computer's standard - no model and no effort is kept of the last one`() {
        val files = InMemoryFileStore(); val key = ServerKey("s-1"); val store = TalkStore(files)
        store.saveChoices(key, LastStart("/home/priya/code/choirbook", AgentKind.ClaudeCode, null))
        val kept = String(files.read(TalkStore.choicesFile(key))!!); assertFalse("effort" in kept || "model" in kept, kept)
    }
}
