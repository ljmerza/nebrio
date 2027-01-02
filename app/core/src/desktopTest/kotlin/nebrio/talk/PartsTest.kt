package nebrio.talk

import nebrio.platform.*
import nebrio.platform.InMemoryFileStore
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.Caution
import nebrio.model.accounts.ProviderHindrance
import nebrio.model.asks.AnswerKind
import nebrio.model.chat.ChatCopy
import nebrio.model.chat.ChatEntry
import nebrio.model.chat.ConversationRef
import nebrio.model.chat.StepState
import nebrio.model.chat.WorkKind
import nebrio.model.common.AgentKind
import nebrio.model.common.AskSettlement
import nebrio.model.common.Confirmation
import nebrio.model.common.Money
import nebrio.model.common.ProviderId
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.SessionMove
import nebrio.model.common.SettledBy
import nebrio.model.common.SettledOutcome
import nebrio.model.connection.MachineCan
import nebrio.model.sending.LastStart
import nebrio.model.sending.OutboxMessage
import nebrio.model.sessions.WhatNext
import nebrio.model.sessions.HelperState
import nebrio.model.sessions.Later
import nebrio.model.sessions.SideQuestion
import nebrio.model.sessions.Wall
import nebrio.model.sessions.PutRightFirst
import nebrio.model.wire.ChangeTaken
import nebrio.model.wire.Decoded
import nebrio.model.wire.FollowChat
import nebrio.model.wire.Interpreter
import nebrio.model.common.RequestId
import nebrio.testing.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

class MarkdownTest {
    @Test fun `headings, lists, quotes, code, diffs, tables and rules become typed blocks`() {
        val md = "# The orchard\n\n- prune the pears\n- [x] water the seedlings\n\n> Before the frost.\n\n```kotlin\nval rows = 14\n```\n\n```diff\n+quince\n-medlar\n```\n\n| Tree | Baskets |\n|---|--:|\n| Pear | 31 |\n\n---\n"
        val b = Md.parse(md)
        assertTrue(b[0] is Block.Heading)
        val list = b[1] as Block.Bullets
        assertEquals(true, list.items[1].checked)
        assertTrue(b[2] is Block.Quote)
        assertEquals("val rows = 14", (b[3] as Block.Code).text)
        assertEquals(DiffLine.Kind.Added, (b[4] as Block.Diff).lines.first().kind)
        val table = b[5] as Block.Table
        assertEquals(Align.Right, table.align[1])
        assertEquals("Tree\tBaskets\nPear\t31", table.copyText)
        assertTrue(b[6] is Block.Rule)
    }

    @Test fun `text still being written never flickers - an open fence is open code, an unclosed marker waits`() {
        val open = Md.parse("Here:\n```py\nprint(1)", writing = true)
        assertTrue((open.last() as Block.Code).open)
        val bold = Md.parse("This is **impor", writing = true).first() as Block.Paragraph
        assertFalse(Md.plain(bold.spans).contains("**"))
        val done = Md.parse("This is **impor", writing = false).first() as Block.Paragraph
        assertTrue(Md.plain(done.spans).contains("**"))
        // A table's first line waits until it is recognisable.
        val head = Md.parse("| Bell | Ringer |", writing = true)
        assertTrue(head.none { it is Block.Paragraph && Md.plain(it.spans).contains("|") })
    }

    @Test fun `V-25 a link labelled as another site is marked as misleading`() {
        val p = Md.parse("See [www.mybank.com](https://evil.example.net/login)").first() as Block.Paragraph
        val link = p.spans.filterIsInstance<Span.Link>().single()
        assertTrue(link.labelMisleads)
        assertEquals("https://evil.example.net/login", link.url)
        val fine = (Md.parse("See [docs.example.net](https://docs.example.net/a)").first() as Block.Paragraph).spans.filterIsInstance<Span.Link>().single()
        assertFalse(fine.labelMisleads)
    }

    @Test fun `a table is a line of headings over a line of dashes with a bar in it and as many cells - anything else is what it says`() {
        fun table(md: String) = Md.parse(md).filterIsInstance<Block.Table>().singleOrNull()
        assertEquals(listOf(Align.Left, Align.Centre, Align.Right), table("voice | sings | bars\n:-|:-:|-:\nalto | hums | 16")!!.align)
        assertEquals("one column", 1, table("| Trees |\n| --- |\n| 118 |")!!.header.size)
        assertNull("no bar", table("Trees\n---\n118"))
        assertNull("fewer cells than headings", table("| Row | Tree | Grafted |\n|---|---|\n| 7 | quince | in March |"))
        assertNull("words among the dashes", table("| Psalm | Tune |\n|---|- slow|\n| 23 | Crimond |"))
        assertNull("an empty cell", table("| Psalm | Tune |\n|---| |\n| 23 | Crimond |"))
        assertNull("words with bars", table("ls | wc -l\ncat a | sort"))
    }

    @Test fun `a link's address is whole - brackets that pair up belong to it, what stands between angles too, a title doesn't`() {
        fun link(md: String) = (Md.parse(md).single() as Block.Paragraph).spans.filterIsInstance<Span.Link>().single().let { it.label to it.url }
        fun said(md: String) = Md.plain((Md.parse(md).single() as Block.Paragraph).spans)
        assertEquals("hubs" to "https://wiki.example.net/Hub_(wheel)", link("See [hubs](https://wiki.example.net/Hub_(wheel)) first"))
        assertEquals("See hubs, then ride", said("See [hubs](https://wiki.example.net/Hub_(wheel)), then ride"))
        assertEquals("a (b)" to "https://a.example.net/x", link("[a (b)](https://a.example.net/x)"))
        assertEquals("plan" to "https://a.example.net/two words (1).pdf", link("[plan](<https://a.example.net/two words (1).pdf>)"))
        for (title in listOf("\"The hub (rear)\"", "'rear'", "(rear)")) assertEquals("hubs" to "https://a.example.net/h", link("[hubs](https://a.example.net/h $title)"))
        assertEquals("a)b" to "https://a.example.net/a)b", link("[a)b](https://a.example.net/a\\)b)"))
        for (none in listOf("[hubs](https://a.example.net/(h", "[hubs](https://a.example.net/h and more)", "[hubs] (https://a.example.net/h)")) assertTrue(none, said(none).startsWith("[hubs]"))
    }

    @Test fun `a picture in an answer is a link with its words, for nothing is fetched by itself`() {
        val p = (Md.parse("Done: ![the rear wheel](https://a.example.net/w.png) as asked!").single() as Block.Paragraph).spans
        assertEquals("Done: the rear wheel as asked!", Md.plain(p)); assertEquals("https://a.example.net/w.png", p.filterIsInstance<Span.Link>().single().url)
        assertEquals("one without words: its address", "https://a.example.net/w.png", Md.plain((Md.parse("![](https://a.example.net/w.png)").single() as Block.Paragraph).spans))
        assertEquals("no picture", "Wait![1] is a note", Md.plain((Md.parse("Wait![1] is a note").single() as Block.Paragraph).spans))
        assertFalse("while it is written", Md.plain(Md.parse("Done: ![the rear wh", writing = true).filterIsInstance<Block.Paragraph>().flatMap { it.spans }).contains("!"))
    }

    @Test fun `long text and long lists parse whole`() {
        val md = (1..3000).joinToString("\n") { "- item $it with some words" }
        val b = Md.parse(md).single() as Block.Bullets
        assertEquals(3000, b.items.size)
        val wide = "| " + (1..60).joinToString(" | ") { "tree $it" } + " |\n|" + "---|".repeat(60) + "\n| " + (1..60).joinToString(" | ") { "${it * 3} kg" } + " |"
        assertEquals(60, (Md.parse(wide).single() as Block.Table).header.size)
    }
}

class LinksTest {
    @Test fun `VS-28 only web addresses open, the real site is the one after any at sign, look-alike names in ASCII`() {
        val w = Links.judge("https://paypal.com@phish.example.org/x") as LinkTarget.Web
        assertEquals("phish.example.org", w.site)
        assertEquals("example.org", w.registrable)
        assertEquals("paypal.com", w.notTheSite)
        val idn = Links.judge("https://pаypal.com/") as LinkTarget.Web // Cyrillic а
        assertTrue(idn.site.startsWith("xn--"))
        assertEquals(LinkTarget.Nothing, Links.judge("javascript:alert(1)"))
        assertEquals(LinkTarget.Nothing, Links.judge("ftp://example.com/file"))
        assertEquals("bbc.co.uk", Links.registrable("news.bbc.co.uk"))
    }

    @Test fun `VS-29 the computer's own addresses and loopback are opened through the app`() {
        assertTrue(Links.judge("http://localhost:3000/") is LinkTarget.OnComputer)
        assertTrue(Links.judge("http://172.26.3.20:8811/a", setOf("172.26.3.20")) is LinkTarget.OnComputer)
        assertTrue(Links.judge("/home/priya/shot.png") is LinkTarget.PictureOnComputer)
        assertEquals(LinkTarget.Nothing, Links.judge("/home/priya/notes.txt"))
    }

    @Test fun `bare addresses in text are found without trailing punctuation`() {
        val t = "see https://example.com/a, then stop."
        val r = Links.findIn(t).single()
        assertEquals("https://example.com/a", t.substring(r))
    }
}

class VisibleTest {
    @Test fun `VS-2 hidden and direction-changing characters are made visible`() {
        val r = Visible.reveal("rm -rf \u202edlrow\u202c zero\u200bwidth")
        assertTrue(r.found)
        assertTrue(r.text.contains("⟨U+202E⟩"))
        assertTrue(r.text.contains("⟨U+200B⟩"))
        assertFalse(Visible.reveal("plain text").found)
    }

    @Test fun `VS-2 accents and vowel signs read as they are written, and only a pile of them is shown`() {
        for (t in listOf("caf\u0065\u0301.txt", "Vi\u0065\u0323\u0302t", "\u0939\u093f\u0928\u094d\u0926\u0940", "\u0e17\u0e35\u0e48", "\u0643\u064e\u062a\u0651\u064e\u0628", "\u05e9\u05c1\u05b8\u05dc\u05d5\u05b9\u05dd",
            "\u1019\u103c\u103d\u1031\u1037", "\u0ba4\u0bae\u0bbf\u0bb4\u0bcd", "1\ufe0f\u20e3", "\u2764\ufe0f")) assertEquals(Visible.Shown(t, false), Visible.reveal(t))
        assertEquals("e\u0301\u0302⟨U+0303⟩⟨U+0304⟩", Visible.reveal("e\u0301\u0302\u0303\u0304").text)
        assertEquals("\u0e01" + "\u0e4a".repeat(4) + "⟨U+0E4A⟩", Visible.reveal("\u0e01" + "\u0e4a".repeat(5)).text)
    }

    @Test fun `VS-2 what draws nothing is shown by its number, whatever kind it is`() {
        // A return, a filler, a tag, a selector of rare forms, an isolate, a joiner of words, half of a character.
        for (cp in listOf(0x0D, 0x1B, 0x85, 0xAD, 0x3164, 0xE0041, 0xE0100, 0x2067, 0x2060, 0xFFF9, 0xDC80))
            assertEquals("a⟨U+${"%04X".format(cp)}⟩b", Visible.reveal("a" + String(Character.toChars(cp)) + "b").text)
        assertFalse(Visible.reveal("one\n\ttwo").found)
    }
}

class WordsTest {
    private val now = 1_797_238_800_000L
    private val local: (Long) -> Long = { it }
    private val ref = nebrio.model.accounts.ModelRef("opus", "Opus 5.5")

    /** A sample of every word function a session's screens have, with sample inputs. */
    private fun all(): List<String> {
        Words.zone = ZoneId.of("UTC")
        val r = Refusal(Refusal.Cause.Busy, "busy", "", Refusal.Retry.Now, null, null, null, null, null, null, null, null, null, null, null, null, null)
        val settled = AskSettlement(SettledOutcome.Refused, SettledBy.Computer, null, now)
        val out = ArrayList<String?>()
        out += listOf(Words.seconds(5), Words.seconds(185), Words.seconds(7300), Words.seconds(200_000), Words.clockTime(now, now), Words.clockTime(now - 86_400_000 * 3, now),
            Words.bytes(999), Words.bytes(2_000_000), Words.chars(12_345), Words.tokens(1_840), Words.written(0), Words.tokensUsed(1, 2, 3, 4),
            Words.cost(Money(412_000), true, false), Words.cost(Money(412_000), false, false), Words.cost(Money(1), false, true))
        out += listOf("other_provider", "codex", "no_price").map(Words::costMissing)
        out += listOf(Words.serverForgotten(), Words.notConnectedNothingSent("attic-box"), Words.notSent(NotSentWhy.Forgotten, "a"), Words.notLive("attic-box", now - 60_000, now),
            Words.notKnownTryAgain(), Words.notOnThisServer(), Words.loading(), Words.copied(), Words.cantChangeNow(), Words.nothingChanged(), Words.confirmationExpired())
        out += Refusal.Cause.entries.map { Words.refusal(r.copy(cause = it)) }
        out += AgentKind.entries.map(Words::agent) + listOf("low", "xhigh", "some_new").map(Words::effort)
        out += Caution.entries.flatMap { listOf(Words.caution(it), Words.cautionDoes(it), Words.cautionWarning(it)) }
        out += listOf(Words.onlyWatched(), Words.controlUnknown(), Words.nameComing("Winter tariffs 2"), Words.headerSpoken("Fix", "choirbook", "attic-box", null),
            Words.sessionInHistory(true), Words.sessionGone(), Words.sessionNotOnList(), Words.sessionLooking(), Words.background(2, 1), Words.stillToCome(3, true), Words.stillToCome(3, false), Words.andMore(2))
        out += HelperState.entries.map(Words::helperState) + listOf("running", "ended_unknown", "new").map(Words::helperStateWord)
        out += listOf(Words.helperReadOnly(), Words.workflow(6, 4, 1), Words.workflow(0, 0, 0), Words.workSpoken("Noodling…", "Preview", 300), Words.stopAtTerminal(), Words.alreadyStopped(),
            Words.chatNotHeld("a"), Words.chatCouldNotFetch(), Words.chatEmpty(), Words.chatAsItWas(now, now), Words.chatAsItWas(null, now), Words.atStart(), Words.olderNotFetched(), Words.newBelow(3))
        out += listOf("terminal", "other_device", "x").map(Words::from)
        out += listOf(Words.personSpoken("hi"), Words.replySpoken("hi", true), Words.thought(7), Words.thought(null), Words.attachmentUnknown())
        out += StepState.entries.map(Words::stepState) + listOf(Words.readAmount(10, 2_000), Words.changeCounts(3, 1), Words.foldCounts(WorkKind.entries.associateWith { 2 }), Words.foldSpoken(mapOf(WorkKind.Read to 3)))
        out += listOf(Words.askStillOpen(), Words.askEnded(), Words.settledRecord(settled), Words.settledElsewhere(settled))
        out += SettledOutcome.entries.map { Words.settledRecord(settled.copy(outcome = it)) }
        out += listOf("stopped", "condensed", "limit_reached", "limit_lifted", "message_returned", "started_again", "retrying", "account_notice", "set_aside", "copied_from", "moved_from", "model_changed", "went_back_here", "new_thing")
            .flatMap { listOf(Words.event(it, "person", null), Words.event(it, "agent_software", "It said so."), Words.event(it, "other_session", null)) }
        out += listOf(Words.askWhy("because", true), Words.actionRun(), Words.actionEdit(), Words.actionWrite("2 KB"), Words.actionFetch(), Words.actionRead(), Words.actionUnknown("Grep"))
        out += AnswerKind.entries.map(Words::answerLabel)
        out += listOf(Words.leftStack(), Words.answerAtTerminal(), Words.askFromNewer(), Words.answerEveryQuestion(), Words.answeredElsewhereShort(), Words.askGone(), Words.askMovedOn(),
            Words.answerNotOffered(), Words.alreadyOnItsWay(), Words.answerNotKnown(), Words.lastingNotHere(), Words.openToAnswer(), Words.cutAtTerminal(), Words.notWholeCantAllow(), Words.desktopOpenToAllow(),
            Words.allowManyLabel(3, 1), Words.allowedMany(2, 1), Words.menuChanged(), Words.menuNotKnown(), Words.menuAtTerminalWatched(), Words.menuUnreadable(), Words.menuMore())
        out += AnswerKind.entries.map(Words::answerTaken)
        out += listOf(nebrio.model.asks.Silence.Refused(now + 60_000), nebrio.model.asks.Silence.TerminalKeeps(now), nebrio.model.asks.Silence.Waits).map { Words.silence(it, now, now - 60_000, local) }
        out += listOf(Words.nothingToSend(), Words.messageTooLong(10), Words.tooManyFiles(10), Words.attachNeedsConnection("a"), Words.fileUnreadable("a.png"), Words.fileEmpty("a"), Words.fileTooLarge("a", 3_000_000, 1_000_000),
            Words.uploadFailedFirst(), Words.uploadFailed("x."), Words.uploadUnknown(), Words.uploaded(), Words.uploading(50, 100), Words.sharedWaits(), Words.onComputer(), Words.sessionEndedStartNew(),
            Words.watchedCantType(), Words.laterNotOnServer(), Words.commandAtTerminal("login"), Words.signsOutEverywhere("/logout"), Words.noCommandsHere(), Words.noCommandMatches(),
            Words.willWaitForComputer("a"), Words.lostByComputer(), Words.conversationMoved(), Words.terminalHasWords("check why the build"))
        out += listOf(OutboxMessage.State.Waiting, OutboxMessage.State.Sending, OutboxMessage.State.NotKnown, OutboxMessage.State.KeptByServer, OutboxMessage.State.Refused(r),
            OutboxMessage.State.SessionGone(null), OutboxMessage.State.Moved(SessionId("x")), OutboxMessage.State.TerminalHasWords("w", "d")).flatMap { listOf(Words.outboxState(it, true, false), Words.outboxState(it, false, true)) }
        out += listOf(Later.NextRest, Later.LimitLifts, Later.AtTime(now)).map { Words.later(it, local, now) }
        out += listOf(Words.queueEditNotOnServer(), Words.queueAgentHasIt(), Words.queueNotChangeable(), Words.queueHeldBy("tablet"), Words.sideNotOnServer(), Words.sideOneAtATime(), Words.promptsFull())
        out += SideQuestion.State.entries.map(Words::sideState)
        out += listOf(Words.nameRule(100), Words.nameLater(), Words.goBackPreview(listOf("the running turn"), true), Words.bothRemain(),
            Words.tellTitle, Words.tellAll, Words.tellFrom, Words.tellNothing, Words.tellNothingMeans, Words.tellMeans, Words.tellFromOlder, Words.tellFromSpoken("Print it."), Words.movedAsCopy(), Words.stillInTerminal(), Words.endOnlyJobs(), Words.watchedPickUpFirst(), Words.providersClaudeOnly(),
            Words.defaultModel("Opus"), Words.modelsNotRead(), Words.confirmNo())
        out += ChangeTaken.TurnUnderway.entries.mapNotNull(Words::applies)
        out += Confirmation.Kind.entries.map(Words::confirmYes)
        out += SessionMove.How.entries.flatMap { listOf(Words.continuedAs(it), Words.cameFrom(it)) }
        out += listOf(Words.memoryShare(72, true), Words.memoryShare(72, false), Words.memoryUnknown("just_condensed"), Words.memoryUnknown("not_known"), Words.usesPlanWindows())
        out += (AccountHindrance.Wait.Window.entries.flatMap { listOf(AccountHindrance.Wait(it, now + 3_600_000), AccountHindrance.Wait(it, null)) } + AccountHindrance.Pay.Errand.entries.map { AccountHindrance.Pay(it, null) } +
            AccountHindrance.SignIn.Why.entries.map { AccountHindrance.SignIn(it, false) } + AccountHindrance.Held.By.entries.map { AccountHindrance.Held(it, null) } + AccountHindrance.Other).flatMap { listOf(Words.accountSays(AgentKind.ClaudeCode, it, null, local, now), Words.accountSays(AgentKind.Codex, it, "Under review.", local, now)) }
        out += listOf(Words.troubleUnknown(AgentKind.ClaudeCode), Words.signIn(), Words.openAccounts(), Words.modelWallTitle("Opus"), Words.otherModel(), Words.byAnotherProvider(), Words.providerWallTitle("Basalt relay"),
            Words.providerGoneTitle("Oldhost"), Words.providerGone(), Words.stopUnknown(), Words.startNow(), Words.callOff(), Words.arrange(), Words.stopSpoken("t", listOf("a"), "c"))
        out += Wall.Model.Why.entries.map { Words.modelWall(it, now + 86_400_000, now) }
        out += ProviderHindrance.Kind.entries.flatMap { listOf(Words.providerTroubleShort(it), Words.providerSays(it, now + 600_000, now)) }
        out += WhatNext.After.entries.flatMap { WhatNext.ByItself(it, null).let { c -> listOf(Words.willGoOn(c, now + 600_000, now), Words.willGoOn(c, null, now)) } }
        out += listOf(Words.ready(WhatNext.Ready("Nothing is in its way any more.", 0), now + 3_600_000, now)) + PutRightFirst.entries.map(Words::somethingFirst)
        out += listOf(Words.notFromHere(null), Words.notFromHere("It goes on at six."))
        out += listOf(Words.pickServer(), Words.takeFolder(), Words.pickCaution(), Words.noAgentReady(), Words.agentNotReady(AgentKind.Codex), Words.sealedNoFiles(), Words.sealedNote(8),
            Words.homeNetworkImpossible(), Words.trustYes(), Words.trustNo(), Words.startFailed("The folder is gone."), Words.startNotKnown(), Words.projectNameEmpty(), Words.projectNameLong(100),
            Words.projectNameSlash(), Words.projectNameDot(), Words.projectNameControl())
        out += MachineCan.Sealed.Impossible.Why.entries.map(Words::sealedImpossible)
        out += listOf(Words.terminalDidntOpen(), Words.terminalClosed()) + listOf("session_ended", "device_removed", "closed_unwatched", "server_stopping", "x").map(Words::terminalEnded) +
            listOf("this_device", "computer", "other_device").map(Words::sizeFrom)
        return out.filterNotNull()
    }

    private val wireWords = Regex("""\b[a-z]+_[a-z_]+\b""")

    @Test fun `no word blames the person, shows a wire code word, or says successfully`() {
        val words = all()
        assertTrue(words.size > 300)
        val blame = listOf("you failed", "your fault", "you didn't", "you did not", "your mistake", "wrong input", "invalid", "you must", "error:")
        for (w in words) {
            assertFalse(w, w.contains("successful", ignoreCase = true))
            assertFalse(w, blame.any { w.contains(it, ignoreCase = true) })
            assertFalse(w, wireWords.containsMatchIn(w))
            assertFalse(w, w.contains("Unknown") || w.contains("null"))
        }
    }

    @Test fun `AS-32 an estimate is marked as one, exact sums aren't`() {
        Words.zone = ZoneId.of("UTC")
        assertEquals("$0.41", Words.cost(Money(412_000), true, false))
        assertTrue(Words.cost(Money(412_000), false, false).contains("bout"))
        assertTrue(Words.cost(Money(412_000), true, true).contains("more than"))
        assertTrue(Words.memoryShare(40, false).contains("bout"))
    }

    @Test fun `durations read as a person says them`() {
        assertEquals("45 s", Words.seconds(45))
        assertEquals("3 min", Words.seconds(185))
        assertEquals("3 min 5 s", Words.running(185)); assertEquals("5 min", Words.running(300))
        assertEquals("2 h 1 min", Words.seconds(7_260))
        assertEquals("2 days", Words.seconds(200_000))
    }
}

class StoreTest {
    private val key = ServerKey("s-1")

    @Test fun `AS-19 choices are remembered without a caution, and forgotten with the server`() {
        val files = InMemoryFileStore()
        val st = TalkStore(files)
        st.saveChoices(key, LastStart("/a", AgentKind.Codex, ProviderId("prv")))
        val again = TalkStore(files).choices(key)!!
        assertEquals("/a", again.folder)
        assertEquals(AgentKind.Codex, again.agent)
        assertFalse(String(files.read(TalkStore.choicesFile(key))!!).contains("caution"))
        st.forget(key)
        assertNull(TalkStore(files).choices(key))
    }

    @Test fun `a damaged file is set aside, not a crash`() {
        val files = InMemoryFileStore()
        files.write(TalkStore.choicesFile(key), "{not json".toByteArray())
        assertNull(TalkStore(files).choices(key))
    }

    @Test fun `on a full disk a prompt is kept while the app runs, and the next change writes it`() {
        val files = InMemoryFileStore()
        val st = TalkStore(files)
        files.full = true
        assertTrue(st.addPrompt("Prune", "Prune the old pear"))
        assertTrue(st.prompts.value.any { it.title == "Prune" })
        assertFalse(TalkStore(files).prompts.value.any { it.title == "Prune" })
        files.full = false
        assertTrue(st.addPrompt("Graft", "Graft the quince"))
        assertEquals(listOf("Prune", "Graft"), TalkStore(files).prompts.value.map { it.title })
    }

    @Test fun `commands - kept and recent per server and agent`() {
        val st = TalkStore(InMemoryFileStore())
        st.usedCommand(key, AgentKind.ClaudeCode, "review"); st.usedCommand(key, AgentKind.ClaudeCode, "compact")
        st.keepCommand(key, AgentKind.ClaudeCode, "review", true)
        val m = st.commands(key, AgentKind.ClaudeCode)
        assertEquals(listOf("review"), m.kept)
        assertEquals("compact", m.recent.first())
        assertTrue(st.commands(key, AgentKind.Codex).kept.isEmpty())
    }

    @Test fun `drafts follow their conversation`() {
        val d = Drafts()
        d.update(key, SessionId("a")) { it.copy(text = "the oboe part, but") }
        d.move(key, SessionId("a"), SessionId("b"))
        assertEquals("the oboe part, but", d.get(key, SessionId("b")).text)
        assertEquals("", d.get(key, SessionId("a")).text)
        assertEquals("kept over Android closing the app", d.all.value, SavedDrafts.decode(SavedDrafts.encode(d.all.value)!!))
    }

    @Test fun `a box that comes to another brings everything it holds, each file once`() {
        val d = Drafts()
        val photo = LocalFileRef("r1", "a.jpg", "image/jpeg", LocalFileRef.Kind.Photo); val note = LocalFileRef("r2", "b.txt", "text/plain", LocalFileRef.Kind.File)
        d.update(key, SessionId("a")) { Drafts.Box("wrens", listOf(photo, note), listOf(nebrio.model.common.UploadId("up-1")), listOf("/p/x.kt" to "x.kt"), true) }
        d.update(key, SessionId("b")) { Drafts.Box("larks", listOf(photo), listOf(nebrio.model.common.UploadId("up-2")), listOf("/p/y.kt" to "y.kt")) }
        d.move(key, SessionId("a"), SessionId("b"))
        assertEquals(Drafts.Box("larks\nwrens", listOf(photo, note), listOf(nebrio.model.common.UploadId("up-2"), nebrio.model.common.UploadId("up-1")), listOf("/p/y.kt" to "y.kt", "/p/x.kt" to "x.kt"), true), d.get(key, SessionId("b")))
    }

    @Test fun `a prompt kept without a title is called by its first words, never by half a letter`() {
        assertEquals("Look at the tests", TalkStore.nameFrom("\n   \n  Look at the tests  \nand mend them"))
        assertEquals("a".repeat(39), TalkStore.nameFrom("a".repeat(39) + "\uD83D\uDE42 and more"))
        assertEquals("a".repeat(38) + "\uD83D\uDE42", TalkStore.nameFrom("a".repeat(38) + "\uD83D\uDE42"))
    }

    @Test fun `a branch is said as one, and none as none`() {
        fun repo(branch: String?, up: nebrio.model.changes.RepoFacts.Upstream? = null) = nebrio.changes.FilesAndCommitsScreen.facts(nebrio.model.changes.RepoFacts(branch = branch, head = "a1b2c3d", isMain = false, worktree = false, upstream = up, uncommittedAdded = 0, uncommittedRemoved = 0))
        assertTrue(repo("main").spoken.startsWith("On branch main. "))
        assertTrue(repo(null).spoken, repo(null).spoken.startsWith("On no branch, at a1b2c3d. "))
        fun up(ahead: Int, behind: Int) = repo("main", nebrio.model.changes.RepoFacts.Upstream("origin/main", ahead, behind)).upstream
        assertEquals(listOf("The same as origin/main", "1 commit ahead of origin/main", "2 commits behind origin/main", "3 commits ahead of origin/main, 1 behind"), listOf(up(0, 0), up(1, 0), up(0, 2), up(3, 1)))
    }

    @Test fun `what wasn't sent says which device it was`() {
        assertEquals(Words.serverForgotten(desktop = true), Words.notSent(NotSentWhy.Forgotten, "attic-box", desktop = true))
        assertEquals(Words.serverForgotten(), Words.notSent(NotSentWhy.Forgotten, "attic-box"))
    }

    @Test fun `the chat cache reads back exactly what the codec read, entry by entry`() {
        val text = Fixtures.text("chat.follow.answer")
        val ref = ConversationRef(SessionId("6b1f0e2a-choirbook"), null)
        val rid = Fixtures.obj("chat.follow.answer").members["requestId"].let { (it as nebrio.model.wire.JsonString).value }
        val r = (Interpreter.readAnswer(text, FollowChat(RequestId(rid), ref, null)) as Decoded.Ok).value.ok!!
        val copy = ChatCopy(key, ref, r.entries, r.reachedStart, nebrio.model.chat.ChatCursor(r.epoch, r.revision, r.entries.maxOf { it.order }), true, ChatCopy.State.Ready)
        val files = InMemoryFileStore()
        val cache = ChatCache(files)
        cache.save(copy, 1_000)
        val back = cache.load(key, ref, 2_000)!!
        assertEquals(copy.entries, back.entries)
        assertEquals(copy.cursor, back.cursor)
        assertFalse(back.live)
        assertNull(cache.load(key, ref, 2_000 + ChatCache.KeepMillis))
        assertNotNull(back.entries.filterIsInstance<ChatEntry.Chart>().single().spec)
    }

    @Test fun `what comes next counts what is left, each piece of a workflow once, and never more than there is`() {
        assertEquals("3 more after this", Words.stillToCome(3, true)); assertEquals("3 pending", Words.stillToCome(3, false)); assertEquals(null, Words.stillToCome(0, true))
        assertEquals("6 working, 4 completed, 1 failed", Words.workflow(6, 4, 1)); assertEquals("4 completed", Words.workflow(0, 4, 0)); assertEquals("not started yet", Words.workflow(0, 0, 0))
        assertEquals("Weighing parcels, then 3 more", nebrio.home.WordsHome.todo("Weighing parcels", 3)); assertEquals("Weighing parcels", nebrio.home.WordsHome.todo("Weighing parcels", 0))
    }
}
