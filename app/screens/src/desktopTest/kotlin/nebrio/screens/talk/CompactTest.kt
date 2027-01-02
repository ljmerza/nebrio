package nebrio.screens.talk


import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.manage.WordsAccounts
import nebrio.model.common.SessionId
import nebrio.screens.all
import nebrio.talk.Words
import nebrio.talk.WordsTalkFrame
import nebrio.testing.a
import nebrio.testing.eventually
import org.junit.Test

/**
 * What must be in one sight on a phone: the new session's sheet in one sight, a session's details in parts, an ask with what it would
 * do and its answers together, and what is at work and what waits, small. Each as a person sees it at 360dp.
 */
@OptIn(ExperimentalTestApi::class)
class CompactTest {
    private fun ComposeUiTest.rect(tag: String): Rect = onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
    /** The last node with these words: a sheet's comes after the screen behind it. */
    private fun ComposeUiTest.rectOfText(text: String): Rect = onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().last().boundsInRoot
    private fun inSight(r: Rect, h: Int) = r.height > 1f && r.top >= -0.5f && r.bottom <= h + 0.5f

    private fun beginSheet(b: Bed) {
        b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "fix the importer", emptyList())
        eventually("can start, models read") { b.app.talk.sheet.picture.value?.let { it.start.can && it.models != null } == true }
    }

    /** 800dp, and 460dp: the same phone with its keyboard up. */
    @Test fun theNewSessionSheetIsInSightAtOnceWithTheKeyboardUp() = Bed(edit = { noAsks(it); codexWithoutSignIn(it) }).use { b ->
        beginSheet(b)
        for (h in listOf(800, 460)) onScreen(360, h, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
            until("drawn") { onAllNodesWithText(WordsTalkFrame.start, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            for (tag in listOf(StartTags.task, StartTags.folder, StartTags.model, StartTags.effort, StartTags.caution, StartTags.start))
                assertTrue(inSight(rect(tag), h), "$tag not in sight at 360×$h: ${rect(tag)}")
            // Two to a row where they fit.
            assertEquals(rect(StartTags.model).top, rect(StartTags.effort).top, "model and effort side by side")
            // The model by its name alone, whole, and the effort with what it is.
            fun box(tag: String) = onNodeWithTag(tag).fetchSemanticsNode().config
            assertEquals(listOf("Opus 5.5"), box(StartTags.model)[SemanticsProperties.Text].map { it.text })
            assertEquals(listOf("Effort:", "Default"), box(StartTags.effort)[SemanticsProperties.Text].map { it.text })
            assertTrue("Default (Opus 5.5)" in box(StartTags.model)[SemanticsProperties.ContentDescription].single(), "the ear hears that it is the default")
            for (word in listOf("Opus 5.5", "Effort:", "Default")) {
                val lines = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
                onAllNodesWithText(word, useUnmergedTree = true).fetchSemanticsNodes().last().config[androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult].action!!(lines)
                assertTrue(lines.single().let { it.multiParagraph.intrinsics.maxIntrinsicWidth <= it.size.width + 0.5f }, "$word is whole")
            }
            // An odd one out takes both columns, and what it runs on always does (with the keyboard up it is a scroll away).
            for (tag in listOfNotNull(StartTags.caution, StartTags.provider.takeIf { h == 800 })) assertEquals(rect(StartTags.folder).run { left to right }, rect(tag).run { left to right }, tag)
            // Where, then what, then how.
            assertTrue(rect(StartTags.folder).bottom <= rect(StartTags.task).top, "the folder stands above the task")
            assertTrue(rect(StartTags.task).bottom <= rect(StartTags.model).top, "the choices stand below the task")
            // Effort is one button that says the present choice, not six.
            assertTrue(onAllNodesWithText(Words.effort("max"), useUnmergedTree = true).fetchSemanticsNodes().isEmpty(), "effort as six buttons")
            // Only one agent can be chosen on attic-box (Codex isn't signed in): no agent button. Three providers: one.
            onNodeWithTag(StartTags.agent).assertDoesNotExist()
            onNodeWithTag(StartTags.provider).fetchSemanticsNode()
        }
    }

    /** Agent and model, effort and mode, what it runs on across both: every box on one grid, as wide as the folder's; one column where the letters are twice as large. */
    @Test fun everyBoxOfTheNewSessionSheetStandsOnOneGrid() = Bed(edit = { partThree(it); noAsks(it) }).use { b ->
        beginSheet(b)
        for ((w, scale) in listOf(360 to 1f, 360 to 2f, 320 to 1f, 820 to 1f)) onScreen(w, 1400, fontScale = scale, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
            until("drawn") { onAllNodesWithText(WordsTalkFrame.start, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            val (agent, model, effort, mode, runs) = listOf(StartTags.agent, StartTags.model, StartTags.effort, StartTags.caution, StartTags.provider).map { rect(it) }
            val folder = rect(StartTags.folder); val all = listOf(agent, model, effort, mode, runs)
            assertEquals(1, all.map { it.height }.toSet().size, "all equally high: $all")
            fun same(a: Float, b: Float, what: String) = assertTrue(kotlin.math.abs(a - b) <= 1f, "$what at $w, $scale: $all")
            same(folder.left, runs.left, "the edge"); same(folder.right, runs.right, "the edge")
            if (scale == 2f) for (r in all) { same(folder.left, r.left, "one column"); same(folder.right, r.right, "one column") }
            else {
                for ((l, r) in listOf(agent to model, effort to mode)) { same(l.top, r.top, "a row"); same(l.width, r.width, "equal columns"); same(l.left, folder.left, "the edge"); same(r.right, folder.right, "the edge"); same(r.left - l.right, 8f, "the gap") }
                assertTrue(agent.bottom < effort.top && effort.bottom < runs.top)
            }
            val foot = listOf(StartTags.attach, StartTags.start).map { rect(it) }
            same(foot[0].left, folder.left, "the foot's edge"); same(foot[1].right, folder.right, "the foot's edge"); assertEquals(foot[0].run { top to bottom }, foot[1].run { top to bottom }, "the foot equally high")
            onNodeWithText("Account:", useUnmergedTree = true).fetchSemanticsNode()
        }
    }

    @Test fun startAttachingAndSpeakingStayInReachWhateverIsScrolled() = Bed(edit = { partThree(it); noAsks(it) }).use { b ->
        beginSheet(b)
        b.app.talk.sheet.type("Find out why the importer drops the last row of every file, fix it, and add a test. ".repeat(6))
        b.app.talk.sheet.sealed(true)
        eventually("sealed") { b.app.talk.sheet.picture.value?.sealed == true }
        onScreen(360, 460, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
            until("drawn") { onAllNodesWithText(WordsTalkFrame.start, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            for (tag in listOf(StartTags.start, StartTags.foot)) assertTrue(inSight(rect(tag), 460), "$tag out of reach: ${rect(tag)}")
            onNode(hasTestTag(StartTags.attach), useUnmergedTree = true).fetchSemanticsNode().let { assertTrue(inSight(it.boundsInRoot, 460)) }
            // Holding Start speaks: there is no key of its own for that.
            onAllNodes(hasContentDescription(WordsTalkFrame.iconDictate), useUnmergedTree = true).assertCountEquals(0)
            // The first time, who is to listen is asked; what is spoken then goes into the task (SpeakTest).
            onNodeWithTag(StartTags.start).performTouchInput { longClick() }
            until("who is to listen") { onAllNodesWithText(nebrio.speaking.WordsSpeaking.ask, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        }
    }

    @Test fun eachButtonOpensItsPickerAndTheChoiceIsSaid() = Bed(edit = ::noAsks).use { b ->
        beginSheet(b)
        onScreen(360, 800, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
            until("drawn") { onAllNodesWithText(WordsTalkFrame.start, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            onNodeWithTag(StartTags.effort).performClick()
            onNodeWithText(Words.effort("high")).performClick()
            until("effort picked") { b.app.talk.sheet.picture.value?.effort == "high" }
            until("the button shows it") { onAllNodesWithText(Words.effort("high"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            val said = onNodeWithTag(StartTags.effort).fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().joinToString()
            assertTrue(said.contains(WordsTalkFrame.bandEffort) && said.contains(Words.effort("high")), said)
            onNodeWithTag(StartTags.model).performClick()
            onNodeWithText("Sonnet 5.5").performClick()
            until("model picked") { b.app.talk.sheet.picture.value?.model == "sonnet" }
        }
    }

    @Test fun aSessionsDetailsOpenOnWhatIsAskedMostInParts() = Bed(edit = ::noAsks).use { b ->
        b.ready(Reports)
        val ui = PaneState()
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Reports), Modifier, ui) }) {
            until("rows") { b.screen(Reports).picture.value.chat.rows.isNotEmpty() }
            onNodeWithTag(SessionTags.band).performClick()
            until("details") { ui.details }
            until("use read") { b.screen(Reports).picture.value.changes.use != null }
            waitForIdle()
            for (part in nebrio.talk.SessionPart.entries) onAllNodesWithText(WordsTalkFrame.partShort(part))[0].fetchSemanticsNode()
            assertEquals(DetailsPart.Overview, ui.detailsPart)
            for (tag in listOf(DetailsTags.mode, DetailsTags.model)) onNodeWithTag(tag).fetchSemanticsNode()
            assertTrue(inSight(rectOfText(WordsTalkFrame.used), 800), "what it used is not in sight on opening")
            assertTrue(onAllNodesWithText(WordsTalkFrame.sheetRename).fetchSemanticsNodes().isEmpty(), "what can be done to the session has a part of its own")
            // Asked for (as the core's openOn does), the session's section is brought into sight.
            runOnIdle { ui.openDetails(DetailsPart.Session) }
            until("session part") { ui.detailsPart == DetailsPart.Session }
            until("rename") { onAllNodesWithText(WordsTalkFrame.sheetRename).fetchSemanticsNodes().isNotEmpty() }
        }
    }

    @Test fun anAsksCommandAndItsAnswersAreInSightTogether() = Bed().use { b ->
        b.ready(Choirbook)
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Choirbook), Modifier) }) {
            until("ask") { b.screen(Choirbook).picture.value.asks.cards.isNotEmpty() }
            Thread.sleep(300); waitForIdle()
            val card = b.screen(Choirbook).picture.value.asks.cards.first()
            val command = rectOfText(card.action!!.what)
            val allow = rectOfText(card.buttons.first { it.kind == nebrio.model.asks.AnswerKind.AllowOnce }.label)
            val refuse = rectOfText(card.buttons.first { it.kind == nebrio.model.asks.AnswerKind.Refuse }.label)
            for ((n, r) in listOf("command" to command, "allow" to allow, "refuse" to refuse)) assertTrue(inSight(r, 800), "$n not in sight: $r")
            val whole = rect(AskTags.card)
            // Two rows of answers with a finger's width between them, the no at the foot; more than half of the screen would push the reply it is about away.
            assertTrue(whole.height <= 400f, "the ask is ${whole.height}dp high")
            // What an answer does: not written out, but said to a screen reader and shown on asking.
            for (a in card.buttons) assertTrue(onAllNodesWithText(a.does, substring = true, useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
            val allowSaid = onRoot(useUnmergedTree = true).fetchSemanticsNode().all()
                .mapNotNull { it.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString() }
            assertTrue(allowSaid.any { it.contains(card.buttons.first().does) }, "what Allow does isn't said")
            onNode(hasContentDescription(WordsTalkFrame.whatAnswersDo)).performClick()
            for (a in card.buttons) onNodeWithText(a.does, substring = true, useUnmergedTree = true).fetchSemanticsNode()
            onNodeWithText(WordsTalkFrame.refuseWithWord).fetchSemanticsNode()
        }
    }

    @Test fun whatIsAtWorkIsSmallItsKeyIsSeenAndStopIsNotHeavier() = Bed(edit = ::noAsks).use { b ->
        b.ready(Spokes)
        val ui = PaneState()
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Spokes), Modifier, ui) }) {
            until("under_way") { b.screen(Spokes).picture.value.work.working }
            Thread.sleep(300); waitForIdle()
            val panel = rect(WorkTags.strip)
            // One row: two lines of what it is on and one of how far, at most.
            assertTrue(panel.height <= 80f, "the panel is ${panel.height}dp high when closed")
            val opener = rect(WorkTags.opener)
            val key = rectOfText(WordsTalkFrame.iconStop); val time = rect(WorkTags.time)
            // How long it has been at it stands beside what it is on, the key that ends it apart from both.
            assertTrue(key.left >= opener.right && time.right <= opener.right && time.bottom <= panel.bottom, "Stop is at $key, the time at $time, the words at $opener")
            // How far its list has come and how many work for it is said in words, and nothing else says it.
            val work = b.screen(Spokes).picture.value.work
            val far = work.todo!!.progress!!
            onNode(hasText(WordsTalkFrame.workForIt(work.helpers.count { it.running }, work.workflows.size)!!, substring = true) and hasAnyAncestor(hasTestTag(WorkTags.strip)), useUnmergedTree = true).fetchSemanticsNode()
            onNode(hasText(far, substring = true) and hasAnyAncestor(hasTestTag(WorkTags.strip)), useUnmergedTree = true).fetchSemanticsNode()
            assertEquals(0, onAllNodes(androidx.compose.ui.test.SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo) and hasAnyAncestor(hasTestTag(WorkTags.strip)), useUnmergedTree = true).fetchSemanticsNodes().size)
            assertTrue(panel.bottom < 400f, "the strip is at $panel")
            assertTrue(opener.height >= 48f && opener.width >= 150f, "the opener is $opener")
            // Stop isn't brighter than the words it stands beside.
            val px = onRoot().captureToImage().toPixelMap()
            fun brightest(r: Rect): Float {
                var m = 0f
                for (x in r.left.toInt().coerceAtLeast(0) until r.right.toInt().coerceAtMost(px.width)) for (y in r.top.toInt().coerceAtLeast(0) until r.bottom.toInt().coerceAtMost(px.height)) {
                    val c = px[x, y]; m = maxOf(m, (c.red + c.green + c.blue) / 3f)
                }
                return m
            }
            val stop = rectOfText(WordsTalkFrame.iconStop)
            val stopButton = onNodeWithText(WordsTalkFrame.iconStop).fetchSemanticsNode().boundsInRoot
            val words = rect(WorkTags.opener)
            assertTrue(brightest(stopButton) < brightest(words) - 0.1f, "Stop ${brightest(stopButton)} vs words ${brightest(words)} ($stop)")
            onNodeWithTag(WorkTags.opener).performClick()
            until("open") { ui.workOpen }
            // On its sheet (the chat's workflow row names the same agent); the strip itself stays as it was, and the talk under it.
            until("the helper") { onAllNodes(hasText("Check the dusk rule", substring = true) and hasAnyAncestor(hasTestTag(WorkTags.sheet)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            assertTrue(rect(WorkTags.strip) == panel, "the strip moved")
        }
    }

    @Test fun aHelpersTalkIsReachedFromTheSheetAndWithoutHelpersNoneAreCounted() {
        // The sample's workflow is over; of its two helpers one still works, and then neither.
        for (one in listOf(true, false)) Bed(edit = { s ->
            noAsks(s)
            val at = (s["activity"] as nebrio.model.wire.JsonObject)[Spokes] as nebrio.model.wire.JsonObject
            at.members["workflows"] = nebrio.testing.jarr()
            if (!one) for (h in at.a("helpers").items) (h as nebrio.model.wire.JsonObject).members["state"] = nebrio.testing.jstr("succeeded")
        }).use { b ->
            b.ready(Spokes)
            onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Spokes), Modifier) }) {
                until("under_way") { b.screen(Spokes).picture.value.work.working }
                waitForIdle()
                onAllNodes(hasText("1 agent", substring = true) and hasAnyAncestor(hasTestTag(WorkTags.strip)), useUnmergedTree = true).fetchSemanticsNodes().let { assertEquals(if (one) 1 else 0, it.size) }
                if (!one) return@onScreen
                onNodeWithTag(WorkTags.opener).performClick()
                val name = b.screen(Spokes).picture.value.work.helpers.first { it.running }.purpose.text
                until("the sheet") { onAllNodes(hasText(name, substring = true) and hasAnyAncestor(hasTestTag(WorkTags.sheet)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
                onNode(hasText(name, substring = true) and hasAnyAncestor(hasTestTag(WorkTags.sheet))).performClick()
                until("its talk") { b.screen(Spokes).picture.value.chat.helper != null }
            }
        }
    }

    @Test fun whatWaitsToBeSentIsOneSmallRowWithItsChoicesOnAsking() = Bed().use { b ->
        b.ready(Choirbook)
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Choirbook), Modifier) }) {
            until("queued") { b.screen(Choirbook).picture.value.box.queue.isNotEmpty() }
            waitForIdle()
            val row = rect(BoxTags.queued)
            assertTrue(row.height <= 84f, "the waiting message is ${row.height}dp high")
            onNodeWithText(WordsAccounts.remove).assertDoesNotExist()
            onNodeWithTag(BoxTags.queued).performClick()
            onNodeWithText(WordsTalkFrame.change).fetchSemanticsNode()
            onNodeWithText(WordsAccounts.remove).performClick()
            until("removed") { b.got("queue.remove").isNotEmpty() }
        }
    }
}
