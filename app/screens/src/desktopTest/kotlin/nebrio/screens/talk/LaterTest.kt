package nebrio.screens.talk

import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.later.WordsLater
import nebrio.testing.a
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Test

/** A message or a start that goes later, or again and again. */
@OptIn(ExperimentalTestApi::class)
class LaterTest : Shots() {
    private fun ComposeUiTest.openForm(b: Bed, ui: PaneState, words: String) {
        b.screen(Garden).box.type(words); until("typed") { b.screen(Garden).picture.value.box.text == words }
        b.screen(Garden).box.openLaterChoices(); waitForIdle()
        until("offered") { has(BoxTags.laterAgain) }
    }

    @Test fun `the box's words are set for every day, and leave the box once set`() = isolatedBed().use { b ->
        val ui = PaneState()
        screen(b, Garden, ui = ui) {
            openForm(b, ui, "Water the beds"); shot("later-box-sheet"); press(BoxTags.laterAgain)
            until("the form") { has(LaterTags.save) }; shot("later-form-once", check = true)
            assertFalse(enabled(LaterTags.save), "no time yet")
            pressText(WordsLater.daily); press(LaterTags.time); until("hours") { has(LaterTags.hours) }; shot("later-form-time")
            pressText("09"); pressText(nebrio.home.WordsHomeFrame.iconClose)
            until("can be set") { enabled(LaterTags.save) }; shot("later-form-daily")
            press(LaterTags.save); until("sent and gone") { b.got("schedule.put").size == 1 && b.app.scheduleForm.value == null }
            until("the box is empty") { b.screen(Garden).picture.value.box.text.isEmpty() }
            val q = b.got("schedule.put").single()
            assertEquals("daily", q.o("when").s("kind")); assertTrue(q.o("when").s("time")!!.startsWith("09:")); assertEquals("Water the beds", q.o("what").s("text"))
        }
    }

    @Test fun `a form closed without setting it lets the box's words be, also when another is set after it`() = isolatedBed().use { b ->
        val ui = PaneState()
        screen(b, Garden, ui = ui) {
            openForm(b, ui, "Water the beds"); press(BoxTags.laterAgain); until("the form") { has(LaterTags.save) }
            b.app.closeSchedule(); until("closed") { !has(LaterTags.save) }
            b.app.sendLater(b.key, nebrio.model.common.SessionId(Garden), "Feed the hens"); until("another form") { has(LaterTags.save) }
            val f = b.app.scheduleForm.value!!; f.kind(nebrio.later.Occasion.Daily); f.time("09:00"); until("can") { enabled(LaterTags.save) }; press(LaterTags.save)
            until("set") { b.got("schedule.put").size == 1 && b.app.scheduleForm.value == null }; waitForIdle()
            assertEquals("Water the beds", b.screen(Garden).picture.value.box.text)
        }
    }

    @Test fun `chosen days need one, a question asks now, and no sets nothing`() = isolatedBed().use { b ->
        b.answer("schedule.put", "schedule.put.answer~needs-confirmation"); val ui = PaneState()
        screen(b, Garden, ui = ui) {
            openForm(b, ui, "Water the beds"); press(BoxTags.laterAgain); until("the form") { has(LaterTags.save) }
            val f = b.app.scheduleForm.value!!
            pressText(WordsLater.chosenDays); f.time("09:00"); until("why") { says(WordsLater.noDays) }; shot("later-form-days-none")
            f.day(1, true); f.day(3, true); until("can") { enabled(LaterTags.save) }; shot("later-form-days")
            press(LaterTags.save); until("asked") { f.picture.value.question != null }; shot("later-form-question")
            f.no(); until("still there") { f.picture.value.question == null }; assertEquals("Water the beds", b.screen(Garden).picture.value.box.text); assertTrue(b.app.scheduleForm.value != null)
        }
    }

    @Test fun `a start its agent would ask before leads to those questions, and a start again that asks is asked here`() {
        isolatedBed(edit = ::nothingAnswered).use { b ->
            b.answer("schedule.put", "schedule.put.answer~own-questions")
            screen(b, Garden, h = 1000) {
                val s = b.app.connections.view(b.key)!!.value.picture!!.schedules!!.first { it.what is nebrio.model.schedules.ScheduleWhat.Start }
                b.app.changeSchedule(b.key, s); val sh = b.app.talk.sheet; until("its form") { sh.picture.value?.changesScheduled == true }; sh.sealed(false); if (sh.picture.value!!.keptFiles.isNotEmpty()) sh.removeKept(0); sh.type("Update them all."); sh.sealed(false); sh.pickCaution(nebrio.model.accounts.Caution.AcceptEdits)
                until("can") { sh.picture.value!!.later.can }; b.app.startLater(); until("the form") { has(LaterTags.save) && enabled(LaterTags.save) }
                press(LaterTags.save); until("the way") { has(LaterTags.wayOut) }; shot("later-form-way-out", h = 1000); press(LaterTags.wayOut); until("its questions") { has(OwnQuestionTags.yes) }; assertTrue(b.app.scheduleForm.value != null)
            }
        }
    }

    @Test fun `refused and stale keep the words, large text fits`() {
        for (f in listOf("~stale", "~too-many", "~would-ask", "~folder-gone")) isolatedBed().use { b ->
            b.answer("schedule.put", "schedule.put.answer$f"); val ui = PaneState()
            screen(b, Garden, ui = ui) {
                openForm(b, ui, "Water the beds"); press(BoxTags.laterAgain); until("the form") { has(LaterTags.save) }
                val form = b.app.scheduleForm.value!!; form.kind(nebrio.later.Occasion.Daily); form.time("09:00"); until("can") { enabled(LaterTags.save) }
                press(LaterTags.save); until("said") { form.picture.value.press is nebrio.manage.Press.Refused || form.picture.value.takeNew != null || form.picture.value.question != null }
                assertEquals("Water the beds", form.picture.value.text); shot("later-form$f")
            }
        }
        isolatedBed().use { b -> val ui = PaneState(); screen(b, Garden, w = 320, h = 700, scale = 2f, ui = ui) { openForm(b, ui, "Water the beds"); press(BoxTags.laterAgain); until("the form") { has(LaterTags.save) }; shot("later-form-320-200", 320, 700) } }
    }

    @Test fun `a new session is set for later from its sheet`() = isolatedBed().use { b ->
        screen(b, Garden, h = 900) {
            b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "", emptyList()); until("sheet") { has(StartTags.start) }
            val sh = b.app.talk.sheet; sh.takeFolder("/home/priya/code/choirbook"); sh.type("Tidy the fixtures")
            until("later can") { has(StartTags.later) && enabled(StartTags.later) }; shot("start-later-button", h = 900)
            press(StartTags.later); until("the form") { has(LaterTags.save) }; shot("start-later-form", h = 900)
            val f = b.app.scheduleForm.value!!; f.kind(nebrio.later.Occasion.Weekdays); f.time("07:30"); until("can") { enabled(LaterTags.save) }; press(LaterTags.save)
            until("both closed") { b.app.scheduleForm.value == null && sh.picture.value == null }
            assertEquals("start", b.got("schedule.put").single().o("what").s("kind"))
        }
    }

    @Test fun `folders it may also change, only for an isolated one`() = isolatedBed().use { b ->
        screen(b, Garden, h = 1000) {
            val sh = b.app.talk.sheet; b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "", emptyList()); until("sheet") { has(StartTags.start) }
            sh.takeFolder("/home/priya/code/choirbook"); assertFalse(has(StartTags.addWrite)); sh.sealed(true)
            until("offered") { sh.picture.value?.sealed == true && has(StartMoreTags.more) }; press(StartMoreTags.more)
            press(StartTags.addWrite); until("folders") { says(nebrio.sealing.WordsSealing.writeFolders) }; shot("start-write-folder-pick", h = 1000, check = false)
            sh.addWriteFolder("/home/priya/code/shared-fonts"); waitForIdle()
        }
        screen(b, Garden, h = 1000) { press(StartMoreTags.more); until("row") { says("shared-fonts") }; shot("start-write-folders", h = 1000) }
    }
}
