package nebrio.screens.talk

import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import nebrio.isolated.IsolatedReach
import nebrio.isolated.WordsIsolated
import nebrio.manage.WordsCommon
import nebrio.model.sealed.SealedImage
import nebrio.model.wire.JsonObject
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jstr
import nebrio.testing.n
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Test

/** The isolated part of the form for a new session (DESIGN §10.16, and §12): what is chosen on the screen is what goes. */
@OptIn(ExperimentalTestApi::class)
class StartIsolatedTest : Shots() {
    private val folder = "/home/priya/code/choirbook"
    private fun withPresets(snap: JsonObject) { snap["isolatedChoices"] = Fixtures.obj("isolated_choices_changed").o("choices") }
    private fun Bed.form() = app.talk.sheet.picture.value!!.isolated!!
    private fun Bed.reach() = form().reach.first { it.chosen }.reach
    private fun Bed.minutes() = form().minutes.first { it.chosen }.minutes

    private fun ComposeUiTest.form(b: Bed, sealed: Boolean = true) {
        b.app.talk.newSessions.begin(b.key, folder, "Mend the importer", emptyList()); until("sheet") { has(StartTags.start) }
        val sh = b.app.talk.sheet; sh.takeFolder(folder); if (sealed) { sh.sealed(true); until("isolated") { sh.picture.value?.isolated != null } }
        until("can start") { sh.picture.value?.start?.can == true }
    }
    private fun Bed.sent(): JsonObject = got("session.start").last()

    @Test fun `three lines, nothing chosen, and the usual start says so itself`() = isolatedBed(edit = ::withPresets).use { b ->
        screen(b, Garden, h = 900) {
            form(b); until("lines") { has(StartMoreTags.preset) && has(StartMoreTags.minutes) && has(StartMoreTags.reach) }
            assertFalse(has(StartMoreTags.copy)); assertFalse(has(StartMoreTags.unusual)); assertTrue(says(b.form().sends)); shot("start-isolated", h = 900)
            press(StartTags.start); until("sent") { b.got("session.start").isNotEmpty() }
            assertNull(b.sent().o("sealed").members["less"]); assertEquals("internet_only", b.sent().o("sealed").s("network"))
        }
    }

    @Test fun `a preset fills in the form, is named while nothing is changed, and is sent as the contract has it`() = isolatedBed(edit = ::withPresets).use { b ->
        screen(b, Garden, h = 1000) {
            form(b); press(StartMoreTags.preset); until("presets") { has(StartMoreTags.presetRow("ps-choirbook-fix")) }
            shot("start-isolated-presets", h = 1000)
            assertFalse(enabled(StartMoreTags.presetRow("ps-look")), "a broken one can't be chosen")
            press(StartMoreTags.presetRow("ps-choirbook-fix")); until("filled in") { b.form().presets.any { it.chosen && it.presetId == "ps-choirbook-fix" } && b.app.talk.sheet.picture.value?.readFolders?.size == 1 }
            assertTrue(says(b.form().sends)); assertTrue(has(StartMoreTags.unusual)); shot("start-isolated-preset", h = 1000)
            press(StartTags.start); until("sent") { b.got("session.start").isNotEmpty() }
            val s = b.sent().o("sealed"); val want = Fixtures.obj("session.start.request~places").o("sealed")
            for (k in listOf("network", "less", "minutes", "finish", "presetId", "onCopy")) assertEquals(want.members[k].toString(), s.members[k].toString(), k)
            assertEquals(listOf("/home/priya/code/shared-fonts"), s.a("readFolders").items.map { (it as nebrio.model.wire.JsonString).value })
            until("the session is open") { b.app.talk.sheet.picture.value == null }
        }
    }

    private fun withTwelveLists(snap: JsonObject) { withPresets(snap); val c = snap.o("isolatedChoices"); val one = c.a("lists").items.first() as JsonObject
        c["lists"] = nebrio.model.wire.JsonArray(ArrayList<nebrio.model.wire.JsonValue>((1..12).map { n -> one.copyDeep().also { it["listId"] = jstr("sl-$n"); it["name"] = jstr("List $n") } })) }

    @Test fun `with ten lists chosen no other can be ticked, and the form says why`() = isolatedBed(edit = ::withTwelveLists).use { b ->
        screen(b, Garden, h = 1000) {
            form(b); b.app.talk.sheet.isolatedReach(IsolatedReach.Places); for (n in 1..9) b.app.talk.sheet.isolatedList("sl-$n", true)
            until("the lists") { has(StartMoreTags.list("sl-10")) }; assertFalse(says(WordsIsolated.listsFull)); press(StartMoreTags.list("sl-10")); until("full") { says(WordsIsolated.listsFull) }
            assertFalse(enabled(StartMoreTags.list("sl-11"))); assertTrue(enabled(StartMoreTags.list("sl-1"))); onNodeWithTag(StartMoreTags.placeAdd).performScrollTo(); shot("start-isolated-lists-full", h = 1000)
            press(StartMoreTags.list("sl-1")); until("room for one") { !says(WordsIsolated.listsFull) && enabled(StartMoreTags.list("sl-11")) }
        }
    }

    @Test fun `no preset is the first of them, and chosen it is the plain form again`() = isolatedBed(edit = ::withPresets).use { b ->
        screen(b, Garden, h = 1000) {
            form(b); press(StartMoreTags.preset); press(StartMoreTags.presetRow("ps-choirbook-fix")); until("filled in") { b.form().unusual != null }
            press(StartMoreTags.preset); until("the rows") { has(StartMoreTags.noPreset) }; press(StartMoreTags.noPreset); until("plain") { b.form().presets.none { it.chosen } && b.form().unusual == null }
            assertTrue(says(WordsIsolated.presetNone))
        }
    }

    @Test fun `which image it runs in is chosen under more, and one that isn't made can't be`() = isolatedBed(edit = ::withPresets).use { b ->
        screen(b, Garden, h = 1000) {
            form(b); pressText(b.form().more); press(StartMoreTags.image); until("both") { SealedImage.entries.filter { it != SealedImage.Unknown }.all { has(StartMoreTags.imageRow(it)) } }; shot("start-isolated-image", h = 1000)
            val other = b.form().images.first { !it.chosen }
            if (other.offer.can) { press(StartMoreTags.imageRow(other.image)); until("the other") { b.form().images.first { it.image == other.image }.chosen } } else assertFalse(enabled(StartMoreTags.imageRow(other.image)))
        }
    }

    @Test fun `TS-103 the agent's own questions are answered from the form, whole, with no look chosen beforehand`() = isolatedBed(edit = { withPresets(it); nothingAnswered(it) }).use { b ->
        screen(b, Garden, h = 1000) {
            val sh = b.app.talk.sheet; b.app.talk.newSessions.begin(b.key, folder, "Mend the importer", emptyList()); until("sheet") { has(StartTags.start) }; sh.takeFolder(folder); sh.sealed(true)
            until("the way to them") { has(StartTags.ownQuestions) }; assertFalse(enabled(StartTags.start)); shot("own-questions-needed", h = 1000)
            press(StartTags.ownQuestions); until("the first") { has(OwnQuestionTags.yes) }; val card = b.app.askingOwn.value!!.picture.value.card!!
            assertTrue(says(card.words)); assertTrue(says(card.says)); assertFalse(enabled(OwnQuestionTags.yes), "none is chosen beforehand"); shot("own-questions-first", h = 1000)
            press(OwnQuestionTags.choice(card.choices.first().id)); until("can") { enabled(OwnQuestionTags.yes) }; press(OwnQuestionTags.yes); until("given") { b.got("isolated_answers.give").size == 1 }
            assertEquals(card.digest, b.got("isolated_answers.give").single().s("digest")); assertEquals(card.choices.first().id, b.got("isolated_answers.give").single().s("choice"))
            press(OwnQuestionTags.notNow); until("closed") { b.app.askingOwn.value == null }; Thread.sleep(200); assertEquals(1, b.got("isolated_answers.give").size); assertTrue(b.got("session.start").isEmpty()); assertTrue(sh.picture.value != null, "the form stands as it was")
        }
    }

    @Test fun `changed by hand a preset isn't named any more`() = isolatedBed(edit = ::withPresets).use { b ->
        screen(b, Garden, h = 1000) {
            form(b); until("read") { b.form().presets.isNotEmpty() }
            press(StartMoreTags.preset); press(StartMoreTags.presetRow("ps-choirbook-fix")); until("chosen") { b.form().presets.any { it.chosen } }
            press(StartMoreTags.minutes); pressText(WordsCommon.duration(3_600)); until("changed") { b.form().presets.none { it.chosen } && b.minutes() == 60 }; waitForIdle(); shot("start-isolated-preset-changed", h = 1000)
            press(StartTags.start); until("sent") { b.got("session.start").isNotEmpty() }; assertNull(b.sent().o("sealed").members["presetId"]); assertEquals(60L, b.sent().o("sealed").n("minutes"))
        }
    }

    @Test fun `what it may reach, a list with its warnings, and no internet`() = isolatedBed(edit = ::withPresets).use { b ->
        screen(b, Garden, h = 1000) {
            form(b); press(StartMoreTags.reach); until("the ways") { has(StartMoreTags.reachRow(IsolatedReach.Places)) }; shot("start-isolated-reach", h = 1000)
            press(StartMoreTags.reachRow(IsolatedReach.Places)); until("the lists stand on the form") { has(StartMoreTags.list("ls-docs")) }; press(StartMoreTags.list("ls-docs"))
            until("warned") { b.form().lists.first { it.listId == "ls-docs" }.let { l -> l.chosen && l.warns.isNotEmpty() && says(l.warns.first()) } }; shot("start-isolated-places", h = 1000)
            press(StartMoreTags.list("ls-docs")); until("nothing left") { b.reach() == IsolatedReach.Places && !b.app.talk.sheet.picture.value!!.start.can }
            press(StartMoreTags.reach); press(StartMoreTags.reachRow(IsolatedReach.NoInternet)); until("none") { b.reach() == IsolatedReach.NoInternet }; shot("start-isolated-no-internet", h = 1000)
            b.answer("session.start", "session.start.answer~less-needs-confirmation"); press(StartTags.start); until("asked") { b.app.talk.sheet.picture.value?.confirmation != null }
            waitForIdle(); shot("start-isolated-question", h = 1000)
            val c = Fixtures.obj("session.start.answer~less-needs-confirmation").o("refused").o("confirmation"); assertTrue(says(c.s("says")!!))
            b.answer("session.start", "session.start.answer~not-shut"); b.app.talk.sheet.confirm(); until("refused") { b.app.talk.sheet.picture.value?.press is nebrio.talk.Press.Failed }
            assertEquals(c.s("id"), (b.sent().a("confirmed").items.single() as nebrio.model.wire.JsonString).value)
            assertEquals("maker_only", b.sent().o("sealed").o("less").s("network")); assertEquals(IsolatedReach.NoInternet, b.reach(), "never offered the internet instead"); assertEquals("Mend the importer", b.app.talk.sheet.picture.value!!.text)
            waitForIdle(); shot("start-isolated-not-shut", h = 1000)
        }
    }

    @Test fun `everything under more, and one line above it says what is not usual`() = isolatedBed(edit = ::withPresets).use { b ->
        screen(b, Garden, h = 1700) {
            form(b); pressText(b.form().more); until("more") { has(StartMoreTags.copy) }; shot("start-isolated-more", h = 1700)
            press(StartMoreTags.copy); until("a copy") { b.form().onCopy.on }; assertFalse(has(StartTags.addWrite), "a copy changes no other folder")
            press(StartMoreTags.browser); press(StartMoreTags.clean); press(StartMoreTags.home); until("home too") { b.reach() == IsolatedReach.Internet && b.form().home.on }; shot("start-isolated-more-home", h = 1700)
            press(StartMoreTags.finish); pressText("Stay open until its time is up")
            until("all of it") { b.form().let { f -> f.browser.on && f.cleanStart.on && f.finish.first { it.chosen }.minutes == null } }
            press(StartMoreTags.reach); press(StartMoreTags.reachRow(IsolatedReach.Places)); until("a field for a name") { has(StartMoreTags.place) }
            // Less than the internet has no browser beside it, and says so (P §11: `sealed.browser`).
            until("let go of") { !b.form().browser.on && !b.form().home.on }; assertFalse(enabled(StartMoreTags.browser)); assertTrue(says("Needs the internet."))
            typeInto(StartMoreTags.place, "10.0.0.1"); press(StartMoreTags.placeAdd); until("wrong") { says("A list takes names. This is an address in numbers.") }; assertTrue(b.form().names.isEmpty())
            typeInto(StartMoreTags.place, "Docs.Example.org:8443"); press(StartMoreTags.placeAdd); until("added") { b.form().names == listOf("docs.example.org:8443") }
            waitForIdle(); shot("start-isolated-more-chosen", h = 1700)
            for (w in listOf("n a copy", "clean start", "stays open for more messages")) assertTrue(w in b.form().unusual!!, "$w: ${b.form().unusual}")
            press(StartTags.start); until("sent") { b.got("session.start").isNotEmpty() }
            val s = b.sent().o("sealed"); assertEquals("places", s.o("less").s("network")); assertEquals("own_left_out", s.o("less").s("clean")); assertEquals("never", s.o("finish").s("kind")); assertTrue("true" !in s.members["browser"].toString().lowercase())
        }
    }

    @Test fun `the picks behind the lines, and which of the connected tools it gets`() = isolatedBed(edit = ::withPresets).use { b ->
        screen(b, Garden, h = 900) {
            form(b); press(StartMoreTags.minutes); until("how long") { says(WordsCommon.duration(900)) }; shot("start-isolated-minutes", h = 900); pressText(WordsCommon.duration(900)); until("15") { b.minutes() == 15 }
            pressText(b.form().more)
            press(StartMoreTags.finish); until("finish") { says("Stay open until its time is up") }; shot("start-isolated-finish", h = 900); pressText("Stay open until its time is up")
            press(StartMoreTags.tools); until("answered") { b.form().toolChoices.isNotEmpty() || b.form().toolsSays != null }; waitForIdle(); shot("start-isolated-tools", h = 900)
            b.form().toolChoices.firstOrNull()?.let { t -> press(StartMoreTags.tool(t.name)); until("one less") { b.form().toolChoices.first { it.name == t.name }.chosen == !t.chosen } }
        }
    }

    @Test fun `each part is on the form only where the server has it`() {
        isolatedBed(without = setOf("sealed_less", "isolated_choices", "isolated_browser")).use { b -> screen(b, Garden, h = 900) { form(b); assertFalse(has(StartMoreTags.preset)); assertFalse(has(StartMoreTags.minutes)); shot("start-isolated-short", h = 900) } }
        isolatedBed(without = setOf("isolated_choices", "isolated_browser")).use { b -> screen(b, Garden, h = 900) {
            form(b); pressText(b.form().more); until("more") { has(StartMoreTags.copy) }
            assertFalse(has(StartMoreTags.minutes)); assertFalse(has(StartMoreTags.browser)); assertFalse(has(StartMoreTags.tools)); assertTrue(has(StartMoreTags.reach)) } }
        isolatedBed(without = setOf("sealed_less", "isolated_choices", "isolated_browser")).use { b -> screen(b, Garden, h = 900) {
            form(b); pressText(b.form().more); until("more") { has(StartMoreTags.copy) }; assertFalse(has(StartMoreTags.clean)) } }
    }

    @Test fun `it opens at the standard model whatever the last one had`() {
        isolatedBed().use { b -> screen(b, Garden) {
            form(b, sealed = false); val sh = b.app.talk.sheet; until("models") { sh.picture.value?.models?.models?.isNotEmpty() == true }
            sh.takeModel(sh.picture.value!!.models!!.models.first().id); sh.start(); until("started") { sh.picture.value == null }
            form(b, sealed = false); Thread.sleep(300); waitForIdle()
            assertNull(sh.picture.value!!.model)
        } }
    }

    @Test fun `one press, one start`() = isolatedBed(edit = ::withPresets).use { b ->
        screen(b, Garden) {
            form(b); b.s.policy = { r -> if (r.s("type") == "session.start") FakeServer.Policy.Hold else FakeServer.Policy.Answer }
            press(StartTags.start); until("sent") { b.got("session.start").isNotEmpty() }
            // Pressed at once as it is, awake or not.
            onNodeWithTag(StartTags.start).performClick(); Thread.sleep(200); assertEquals(1, b.got("session.start").size)
        }
    }

    @Test fun `large text and a long name of a list`() = isolatedBed(edit = { s -> withPresets(s)
        ((s.o("isolatedChoices").a("lists").items[2]) as JsonObject)["name"] = nebrio.testing.jstr("Documentation of all it was built on") }).use { b ->
        screen(b, Garden, w = 320, h = 900, scale = 2f) { form(b); shot("start-isolated-320-200", 320, 900); press(StartMoreTags.reach); shot("start-isolated-reach-320-200", 320, 900)
            press(StartMoreTags.reachRow(IsolatedReach.Places)); press(StartMoreTags.list("ls-docs")); until("chosen") { b.form().lists.any { it.chosen } }; waitForIdle(); shot("start-isolated-places-320-200", 320, 900) }
    }
}
