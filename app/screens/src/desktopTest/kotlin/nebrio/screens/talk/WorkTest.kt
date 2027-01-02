package nebrio.screens.talk

import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.changes.WordsChanges
import nebrio.isolated.WordsIsolated
import nebrio.manage.WordsCommon
import nebrio.model.sealed.PushPlace
import nebrio.model.wire.JsonObject
import nebrio.screens.parts.OwnerTags
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Test

/** What an isolated session did, brought, pushed or thrown away. */
@OptIn(ExperimentalTestApi::class)
class WorkTest : Shots() {
    private val ended = "session_changed~left-a-patch"
    private fun ComposeUiTest.openWork(ui: PaneState) { ui.openDetails(); press(FactTags.work); until("the page") { has(WorkPageTags.page) }; until("read") { !says(WordsChanges.reading) } }
    private fun JsonObject.list(k: String) = a(k).items.map { nebrio.model.wire.Json.write(it).trim('"') }
    /** Asks once with [fixture], then does it. */
    private fun Bed.askOnce(type: String, fixture: String) { val before = s.policy
        s.policy = { r -> if (r.s("type") == type && (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.isNullOrEmpty()) FakeServer.Policy.Refuse(refusalOf(fixture)) else before(r) } }

    @Test fun `TS-10 TS-11 marked files come first and start left out, and what is brought is exactly what was read and chosen`() = isolatedBed(ended).use { b ->
        b.askOnce("sealed.work.bring", "sealed.work.bring.answer~needs-confirmation"); val ui = PaneState()
        screen(b, sessionIn(ended), ui = ui) {
            openWork(ui); shot("work-read")
            assertTrue(says("Agents follow it as instructions"), "a phrase alone in its line begins with a capital")
            press(WorkPageTags.bringOpen); until("sheet") { has(WorkPageTags.bring) }; shot("work-bring-sheet")
            pressText(nebrio.manage.WordsManageFrame.files); until("files") { has(WorkPageTags.take("CLAUDE.md")) }; shot("work-bring-files")
            assertFalse(has(WorkPageTags.take(".env")), "a closed file is never brought")
            press(WorkPageTags.take("CLAUDE.md")); press(WorkPageTags.bring)
            until("the server's question") { says("(4 files) are laid on top of") }; shot("work-bring-question")
            assertEquals(1, b.got("sealed.work.bring").size)
            pressText(WordsIsolated.bringYes); until("brought") { b.got("sealed.work.bring").size == 2 && !has(WorkPageTags.bring) }; shot("work-brought")
            val (first, second) = b.got("sealed.work.bring")
            for (q in listOf(first, second)) {
                assertEquals("on_top", q.o("how").s("kind")); assertEquals(setOf("LICENSE", ".husky/pre-commit"), q.o("how").list("leaveOut").toSet(), "a closed file is the server's to keep back, and isn't among what the person left out")
                assertEquals("rm-1", q.s("realMark") ?: q.s("mark")); assertEquals("ede70afe13aa7886be3d01f921563385a130b5380d102d83e52ce611aa124df1", q.s("digest"))
            }
            assertFalse(has(WorkPageTags.bringOpen), "it isn't offered twice")
        }
    }

    @Test fun `as a branch takes everything, and none without a name can be sent`() = isolatedBed(ended).use { b ->
        val ui = PaneState()
        screen(b, sessionIn(ended), ui = ui) {
            openWork(ui); press(WorkPageTags.bringOpen); pressText(WordsIsolated.branch); until("name") { has(WorkPageTags.branch) }
            typeInto(WorkPageTags.branch, " "); until("none without a name") { !enabled(WorkPageTags.bring) }; shot("work-bring-branch-wrong")
            typeInto(WorkPageTags.branch, "isolated/cut-recordings"); shot("work-bring-branch"); press(WorkPageTags.bring)
            until("sent") { b.got("sealed.work.bring").size == 1 }; assertEquals("isolated/cut-recordings", b.got("sealed.work.bring").single().o("how").let { it.s("name") ?: it.s("branch") })
        }
    }

    @Test fun `TS-10 a folder that changed meanwhile is read again and the person decides anew`() = isolatedBed(ended).use { b ->
        b.answer("sealed.work.bring", "sealed.work.bring.answer~moved-on"); val ui = PaneState()
        screen(b, sessionIn(ended), ui = ui) {
            openWork(ui); press(WorkPageTags.bringOpen); press(WorkPageTags.bring)
            until("read again") { b.got("sealed.work.read").size == 2 }
            until("the sheet is gone") { !has(WorkPageTags.bring) }
            assertEquals(1, b.got("sealed.work.bring").size); shot("work-stale"); assertTrue(enabled(WorkPageTags.bringOpen))
        }
    }

    @Test fun `what can't be laid on top is a branch only, and what can't be told is never fine`() {
        for ((f, name) in listOf("~same-files" to "same-files", "~moved-on" to "moved-on", "~nothing-changed" to "nothing", "~cut-short" to "cut-short", "~unknown-words" to "unknown-words", "~pictures-and-workflow" to "pictures", "~busy" to "busy", "~gone" to "gone", "~not-a-copy" to "not-a-copy"))
            isolatedBed(ended).use { b ->
                b.answer("sealed.work.read", "sealed.work.read.answer$f"); val ui = PaneState()
                screen(b, sessionIn(ended), ui = ui) {
                    openWork(ui); shot("work-$name")
                    if (name == "same-files") { press(WorkPageTags.bringOpen); until("sheet") { has(WorkPageTags.branch) }; shot("work-same-files-sheet") }
                    if (name == "cut-short") { press(WorkPageTags.bringOpen); until("only as a branch") { has(WorkPageTags.branch) }; assertTrue(enabled(WorkPageTags.bring)); shot("work-cut-short-sheet") }
                    if (name == "nothing") assertFalse(has(WorkPageTags.pushOpen), "it changed nothing: nothing to push")
                    if (name in setOf("nothing", "busy", "gone", "not-a-copy")) assertFalse(has(WorkPageTags.bringOpen) && enabled(WorkPageTags.bringOpen), name)
                }
            }
    }

    @Test fun `TS-84 one file's comparison, and a picture the session's browser took is always said to be one`() = isolatedBed(ended).use { b ->
        b.answer("sealed.work.read", "sealed.work.read.answer~pictures-and-workflow"); val ui = PaneState()
        val t = b.ticket("shot", pngOf(300, 200, 0xFF446688.toInt()))
        b.answer("sealed.work.diff", "sealed.work.diff.answer") { ok ->
            ok.members.clear(); for ((k, v) in Fixtures.obj("changes.diff.answer~picture").o("ok").members) ok[k] = v
            ok["path"] = jstr("nebrio-pictures/start-page.png"); ok["how"] = jstr("made"); ok.members.remove("before"); ok.o("after")["ticket"] = jstr(t)
        }
        screen(b, sessionIn(ended), ui = ui) {
            openWork(ui); press(ChangedTags.file("nebrio-pictures/start-page.png")); until("drawn") { has(ChangedTags.diff) && !says(nebrio.changes.WordsChanges.pictureFetching) && !says(nebrio.changes.WordsChanges.opening) }
            assertTrue(says(WordsIsolated.picture)); shot("work-picture-taken")
        }
    }

    @Test fun `a file's lines, a commit's page, and a stale answer reads again`() = isolatedBed(ended).use { b ->
        val ui = PaneState()
        screen(b, sessionIn(ended), ui = ui) {
            openWork(ui); press(ChangedTags.file("recordings/cut.py")); until("lines") { has(ChangedTags.diff) && says("at_pauses") }; shot("work-diff"); pressBack()
            press(ChangedTags.commit("a94a8fe")); until("commit") { has(ChangedTags.path) }; shot("work-commit"); press(ChangedTags.file("recordings/cut.py")); until("asked") { b.got("sealed.work.diff").size == 2 }
            assertEquals("a94a8fe5ccb19ba61c4c0873d391e987982fbbd3", b.got("sealed.work.diff").last().s("commit")); pressBack(); pressBack()
            b.answer("sealed.work.diff", "sealed.work.diff.answer~stale"); press(ChangedTags.file("recordings/cut.py")); until("said") { says(WordsChanges.changedSince) }; assertFalse(says("at_pauses"), "what is no longer so isn't shown"); shot("work-diff-stale")
            pressText(WordsChanges.readAgain); until("read again") { b.got("sealed.work.read").size == 2 && !has(ChangedTags.diff) }
        }
    }

    @Test fun `throwing it away asks in the server's words, and only when it has ended`() {
        isolatedBed("session_changed~places-at-work").use { b -> val ui = PaneState(); screen(b, sessionIn("session_changed~places-at-work"), ui = ui) { openWork(ui); assertFalse(enabled(WorkPageTags.discard)); assertTrue(says(WordsIsolated.waitsForEnd)) } }
        isolatedBed(ended).use { b ->
            b.askOnce("sealed.work.discard", "sealed.work.discard.answer~needs-confirmation"); val ui = PaneState()
            screen(b, sessionIn(ended), ui = ui) {
                openWork(ui); press(WorkPageTags.discard); until("asked") { says("This can't be undone") }; shot("work-discard-question")
                pressText(WordsIsolated.discardYes); until("gone") { says(WordsIsolated.discarded) }; assertEquals(2, b.got("sealed.work.discard").size); shot("work-discarded")
            }
        }
    }

    @Test fun `offline, large text and a wide window`() {
        isolatedBed(ended).use { b -> val ui = PaneState(); screen(b, sessionIn(ended), ui = ui) { openWork(ui); b.g.close(); until("offline") { b.app.connections.view(b.key)?.value?.live == false }; until("off") { !enabled(WorkPageTags.bringOpen) }; shot("work-offline") } }
        isolatedBed(ended).use { b -> val ui = PaneState(); screen(b, sessionIn(ended), 320, 700, 2f, ui = ui) { openWork(ui); shot("work-320-200", 320, 700); press(WorkPageTags.bringOpen); until("sheet") { has(WorkPageTags.bring) }; shot("work-bring-320-200", 320, 700) } }
        isolatedBed(ended).use { b -> val ui = PaneState(); screen(b, sessionIn(ended), 1200, 800, wide = true, ui = ui) { openWork(ui); shot("work-wide", 1200, 800) } }
    }

    // ---- pushing

    /** What the sheet says where nothing can be pushed, or the computer is busy. */
    private val cannot = PushPlace.Cannot.Why.entries.map(WordsIsolated::pushCannot) + WordsIsolated.pushUnknown + WordsCommon.tryAgain
    /** Until the answer is on screen, with its boxes or with why there are none: that it isn't being read would hold before it is, too. */
    private fun ComposeUiTest.openPush(ui: PaneState) { openWork(ui); press(WorkPageTags.pushOpen); until("the draft") { has(WorkPageTags.pushTitle) || cannot.any { says(it) } } }

    @Test fun `TS-74 exactly what stands in the boxes is pushed, after the owner's hand and the server's question`() = isolatedBed(ended).use { b ->
        b.askOnce("sealed.work.push", "sealed.work.push.answer~needs-confirmation-runs-there"); val ui = PaneState()
        b.answer("sealed.work.proposal", "sealed.work.proposal.answer") { ok -> ok["text"] = jstr("Cuts at each long pause.\u200B Closes #12, thanks @priya.") }
        screen(b, sessionIn(ended), h = 1000, ui = ui) {
            openPush(ui); assertTrue(says(WordsIsolated.draft)); assertTrue(says(WordsIsolated.hidden)); assertTrue(says("#12") && says("@priya"), "each mark by itself"); shot("push-form", h = 1000)
            typeInto(WorkPageTags.pushBranch, " "); assertFalse(enabled(WorkPageTags.push)); shot("push-no-branch", h = 1000); typeInto(WorkPageTags.pushBranch, "nebrio/Cut-the-rehearsal-recordings")
            typeInto(WorkPageTags.pushTitle, "Cut the recordings"); press(WorkPageTags.push)
            until("the owner is asked") { has(OwnerTags.yes) }; assertTrue(b.got("sealed.work.push").isEmpty()); shot("push-owner", h = 1000)
            press(OwnerTags.yes); until("the server asks") { says("Among them .github/workflows/test.yml.") }; shot("push-question", h = 1000)
            pressText(WordsIsolated.pushYes); until("pushed") { b.got("sealed.work.push").size == 2 && says("It is at ") }; shot("push-done", h = 1000)
            for (q in b.got("sealed.work.push")) {
                assertEquals("Cut the recordings", q.s("title")); assertEquals("Cuts at each long pause. Closes #12, thanks @priya.", q.s("text")); assertEquals("one", q.s("commits"))
                assertEquals(listOf("LICENSE", ".husky/pre-commit", ".github/workflows/test.yml"), q.list("leaveOut")); assertEquals("nebrio/Cut-the-rehearsal-recordings", q.s("branch"))
            }
        }
    }

    @Test fun `without the owner's hand it isn't offered, and a no sends nothing`() {
        isolatedBed(ended).use { b -> val ui = PaneState(); screen(b, sessionIn(ended), h = 1000, ui = ui, where = unlocked3) { openPush(ui); assertFalse(has(WorkPageTags.push)); assertTrue(says(WordsIsolated.ownerCannot)); shot("push-no-owner", h = 1000) } }
        isolatedBed(ended).use { b -> val ui = PaneState(); screen(b, sessionIn(ended), h = 1000, ui = ui) { openPush(ui); press(WorkPageTags.push); press(OwnerTags.no); waitForIdle(); assertTrue(b.got("sealed.work.push").isEmpty()) } }
    }

    @Test fun `its commits as they are, and every place it can't go to`() {
        isolatedBed(ended).use { b -> val ui = PaneState(); screen(b, sessionIn(ended), h = 1200, ui = ui) { openPush(ui); pressText(WordsIsolated.asTheyAre); until("messages") { says("Also names the songs") }; shot("push-as-they-are", h = 1200)
            press(WorkPageTags.push); press(OwnerTags.yes); until("sent") { b.got("sealed.work.push").size == 1 }; assertTrue(b.got("sealed.work.push").single().list("leaveOut").isEmpty()) } }
        for (f in listOf("no-place", "address-not-allowed", "no-git", "cannot-tell", "unknown-place", "no-tool", "gitlab-not-signed-in", "place-changed-since", "busy", "unknown-words")) isolatedBed(ended).use { b ->
            b.answer("sealed.work.proposal", "sealed.work.proposal.answer~$f"); val ui = PaneState()
            screen(b, sessionIn(ended), ui = ui) { openPush(ui); shot("push-$f"); if (f in setOf("no-place", "address-not-allowed", "no-git", "cannot-tell", "unknown-place", "busy")) assertFalse(has(WorkPageTags.push), f) }
        }
    }

    @Test fun `what became of a push`() {
        for (f in listOf("not-pushed", "branch-name", "pull-failed", "pull-no-answer", "branch-only", "cannot-be-told", "work-changed", "closed-file-in-commit", "unknown-failure")) isolatedBed(ended).use { b ->
            b.answer("sealed.work.push", "sealed.work.push.answer~$f"); val ui = PaneState()
            screen(b, sessionIn(ended), ui = ui) {
                openPush(ui); typeInto(WorkPageTags.pushTitle, "My words"); press(WorkPageTags.push); press(OwnerTags.yes)
                until("answered") { b.got("sealed.work.push").size == 1 && !says(WordsIsolated.pushing) }
                if (f == "work-changed") until("words stay") { says("My words") }
                shot("push-after-$f")
            }
        }
    }

    @Test fun `a push goes on when its page is left, and no answer is said as not known`() = isolatedBed(ended).use { b ->
        val held = b.s.holdBack { it.s("type") == "sealed.work.push" }; val ui = PaneState()
        screen(b, sessionIn(ended), ui = ui) {
            openPush(ui); press(WorkPageTags.push); press(OwnerTags.yes); until("on its way") { held.count == 1 && says(WordsIsolated.pushing) }; shot("push-going")
            runOnIdle { b.app.window.closePane() }; until("the chat") { has(BoxTags.field) }; held.let()
            openWork(ui); until("pushed") { says("It is at ") }
        }
    }

    /** a helper's page opens at its newest message every time, also out of a chat that was scrolled up. */
    @Test fun `a helper's page opens at its newest every time`() = Bed(edit = ::noAsks).use { b ->
        b.ready(Reports)
        screen(b, Reports, h = 420) {
            val sc = b.screen(Reports)
            repeat(2) {
                until("own chat") { sc.picture.value.chat.helper == null && sc.picture.value.chat.rows.any { r -> r is nebrio.talk.ChatRow.Helper } }
                sc.chat.scrolled(false); until("away from the end") { !sc.picture.value.chat.atEnd }
                val h = sc.picture.value.chat.rows.first { r -> r is nebrio.talk.ChatRow.Helper } as nebrio.talk.ChatRow.Helper
                nebrio.screens.SessionScreenDoes(b.app, sc, phone3, PaneState()).chat.openHelper(nebrio.model.common.HelperId(h.helperId))
                until("the helper, at its end") { sc.picture.value.chat.helper != null && sc.picture.value.chat.rows.isNotEmpty() && sc.picture.value.chat.atEnd }
                press(ChatTags.helperBack)
            }
        }
    }
}
