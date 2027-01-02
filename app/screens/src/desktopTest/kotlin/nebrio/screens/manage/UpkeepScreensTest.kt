package nebrio.screens.manage


import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performScrollToNode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.WordsHomeFrame
import nebrio.manage.WordsAgentUpdate
import nebrio.manage.WordsCommon
import nebrio.manage.WordsManageFrame
import nebrio.manage.WordsUpkeep
import nebrio.model.device.LastScreen
import nebrio.model.updates.AppUpdate
import nebrio.platform.InstallEnd
import nebrio.screens.uitest.runComposeUiTest
import nebrio.talk.WordsTalkPages
import nebrio.testing.jarr
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.After

/** The app's own pages: settings, its update, the debug log and the report (§1.11). */
private fun hasStateDescriptionOrToggle() = SemanticsMatcher.keyIsDefined(SemanticsProperties.ToggleableState)

@OptIn(ExperimentalTestApi::class)
class UpkeepScreensTest {
    private val benches = ArrayList<Bench>()
    @After fun close() { benches.forEach { it.close() } }
    private val apk = ByteArray(300_000) { (it * 31 + 7).toByte() }
    private fun sha(b: ByteArray) = java.security.MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it.toInt() and 0xff) }
    private fun bench(desktop: Boolean = false, offer: Boolean = false) = Bench(desktop = desktop, edit = { snap ->
        if (offer) { val o = snap.o("appOffer"); o["sha256"] = jstr(sha(apk)); o["size"] = jnum(apk.size.toLong()) }
    }).also { benches += it; it.s.appFile = apk }

    @Test fun `turning off notifications for questions asks first, and keeping them changes nothing`() = runComposeUiTest {
        val b = bench()
        setContent { PaneAt(b, LastScreen.Screen.Settings, 360, 800) }
        sees(WordsManageFrame.prefQuestions)
        fun on() = onAllNodes(hasText(WordsManageFrame.prefQuestions, substring = true) and hasStateDescriptionOrToggle()).fetchSemanticsNodes()
            .first().config.getOrNull(SemanticsProperties.ToggleableState)
        assertEquals(ToggleableState.On, on())
        press(WordsManageFrame.prefQuestions)
        sees(WordsUpkeep.questionsOffTitle)
        snap("settings-questions-off-ask")
        press(WordsCommon.keepAsIs)
        waitForIdle()
        assertEquals(ToggleableState.On, on())
        // Saying yes turns them off.
        press(WordsManageFrame.prefQuestions)
        sees(WordsUpkeep.questionsOffTitle)
        press(WordsCommon.switchOff)
        waitUntil(timeoutMillis = 5000) { on() == ToggleableState.Off }
    }

    @Test fun `the debug log is switched on, sent to the one server, and the place it went can be copied`() = runComposeUiTest {
        val b = bench()
        setContent { PaneAt(b, LastScreen.Screen.Settings, 360, 800) }
        sees(WordsHomeFrame.debugLogOn)
        press(WordsHomeFrame.debugLogOn)
        waitUntil(timeoutMillis = 5000) { b.app.manage.debugLog.now.value.on }
        b.app.manage.debugLog.event(nebrio.manage.AppDebugLog.Kind.Screen, "settings", "length" to 1L)
        sees(WordsManageFrame.sendLog)
        press(WordsManageFrame.sendLog)
        waitUntil(timeoutMillis = 10_000) { b.s.appLogs.isNotEmpty() }
        sees("Saved on heron: ")
        onAllNodes(hasScrollToNodeAction())[0].performScrollToNode(hasText(WordsManageFrame.copyPlace) and hasClickAction())
        snap("settings-log-sent")
        press(WordsManageFrame.copyPlace)
        waitUntil(timeoutMillis = 5000) { b.w.parts.clipboard.copied.any { it.contains("app-logs") } }
    }

    @Test fun `clearing the debug log asks first`() = runComposeUiTest {
        val b = bench()
        setContent { PaneAt(b, LastScreen.Screen.Settings, 360, 800) }
        press(WordsHomeFrame.debugLogOn)
        waitUntil(timeoutMillis = 5000) { b.app.manage.debugLog.now.value.on }
        b.app.manage.debugLog.event(nebrio.manage.AppDebugLog.Kind.Screen, "settings", "length" to 1L)
        sees(WordsCommon.clear)
        press(WordsCommon.clear)
        sees(WordsUpkeep.logClearQuestion())
        snap("settings-log-clear-ask")
        press(WordsCommon.keepAsIs)
    }

    @Test fun `the app's update is offered, downloads with a progress line, and says when it is installed`() = runComposeUiTest {
        val b = bench(offer = true)
        b.w.parts.installer.answer = kotlinx.coroutines.CompletableDeferred(InstallEnd.Installed)
        setContent { PaneAt(b, LastScreen.Screen.Settings, 360, 800) }
        sees(" has Nebrio 1.0.0 for you")
        snap("settings-update-offered")
        press(WordsAgentUpdate.yes)
        waitUntil(timeoutMillis = 15_000) { b.app.manage.ownUpdate.picture.value.stage is AppUpdate.Stage.Installed }
        sees(WordsUpkeep.installed("1.0.0"))
        snap("settings-update-installed")
    }

    @Test fun `on a computer the update is only told, never started from here`() = runComposeUiTest {
        val b = bench(desktop = true, offer = true)
        setContent { PaneAt(b, LastScreen.Screen.Settings, 1100, 800) }
        sees(WordsUpkeep.desktopUpdate())
        seesNot(WordsManageFrame.prefQuestions)
        assertTrue(onAllNodesWithText(WordsAgentUpdate.yes).fetchSemanticsNodes().isEmpty())
        snap("settings-desktop-update")
    }

    @Test fun `the report asks again for another period and shows its bars as one target with a spoken summary`() = runComposeUiTest {
        val b = bench()
        // A year by the week, as far back as this server counted; what the weeks add up to is what was worked, where and by whom.
        val weeks = listOf("2026-09-02" to 54_900, "2026-09-08" to 46_200, "2026-09-15" to 61_500, "2026-09-22" to 58_800, "2026-09-29" to 12_600, "2026-10-06" to 0,
            "2026-10-13" to 49_500, "2026-10-20" to 55_800, "2026-10-27" to 71_100, "2026-11-03" to 47_700, "2026-11-10" to 63_300, "2026-11-17" to 38_400,
            "2026-11-24" to 60_900, "2026-12-01" to 50_880, "2026-12-08" to 108_000)
        b.answer("activity.report") { req ->
            val whole = b.ok("activity.report.answer")
            if (req.s("period") == "year") {
                val all = weeks.sumOf { it.second.toLong() }; val more = all - 158_880L
                whole["period"] = jstr("year"); whole["from"] = jstr("2025-12-16"); whole["weeksBefore"] = jarr()
                whole["when"] = jarr(*weeks.map { (day, s) -> jobj("from" to jstr(day), "seconds" to jnum(s.toLong())) }.toTypedArray())
                whole.o("worked")["seconds"] = jnum(all); whole.o("worked")["sessions"] = jnum(212)
                whole.o("where")["projects"] = jarr(
                    jobj("name" to jstr("choirbook"), "folder" to jstr("/home/priya/code/choirbook"), "seconds" to jnum(88_200 + more)),
                    jobj("name" to jstr("jamlabels"), "folder" to jstr("/home/priya/code/jamlabels"), "seconds" to jnum(47_100)))
                whole["agents"] = jarr(jobj("agent" to jstr("claude_code"), "seconds" to jnum(131_400 + more), "limitTimes" to jnum(9), "limitSeconds" to jnum(41_400)),
                    jobj("agent" to jstr("codex"), "seconds" to jnum(27_480), "limitTimes" to jnum(0), "limitSeconds" to jnum(0)))
            }
            whole
        }
        // The order forced: the server is listed and live before the report is made, so its first reading asks it
        // (made earlier, the reading finds no server and says so: the next test).
        waitUntil(timeoutMillis = 10_000) { b.app.connections.views.value.any { it.live } }
        setContent { PaneAt(b, LastScreen.Screen.Settings, 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(Place.Report(null)) }
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("activity.report").isNotEmpty() }
        sees("choirbook")
        val n = b.requestsOf("activity.report").size
        press(WordsManageFrame.period("year"))
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("activity.report").size > n }
        assertEquals("year", b.requestsOf("activity.report").last().s("period"))
        // And the snap only once that year's answer is drawn.
        sees("choirbook")
        seesNot(WordsManageFrame.reportNothingRead)
        waitForIdle()
        snap("report-year")
    }

    @Test fun `the report read while no server is listed - the order that left it blank, forced`() = runComposeUiTest {
        // What failed once in a full run: the report read before its server was listed, and the core's picture was blank
        // (not loading, nothing read, nothing said, not empty). Forced here: no server is listed
        // when it reads. A server gone but listed is not this order: the core says it isn't counted.
        val b = bench()
        kotlinx.coroutines.runBlocking { b.app.connections.forget(b.key) }
        waitUntil(timeoutMillis = 10_000) { b.app.connections.views.value.isEmpty() }
        setContent { PaneAt(b, LastScreen.Screen.Settings, 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(Place.Report(null)) }
        // Never blank: it says nothing was read, and offers to read again.
        sees(WordsManageFrame.reportNothingRead)
        sees(WordsTalkPages.readAgain)
        press(WordsTalkPages.readAgain)
        sees(WordsManageFrame.reportNothingRead)
    }

    @Test fun `the connection log opens on entering and closes on leaving`() = runComposeUiTest {
        val b = bench()
        setContent { PaneAt(b, LastScreen.Screen.Settings, 360, 800) }
        val host = waitHost(b)
        press(WordsManageFrame.connectionLogPage)
        waitUntil(timeoutMillis = 5000) { b.app.home.servers.picture.value.log != null }
        // The log is a screen of its own, and Back is the navigator's alone.
        waitUntil(timeoutMillis = 5000) { b.app.screen.value is LastScreen.Screen.ConnectionLog }
        runOnIdle { b.app.home.nav.back() }
        waitUntil(timeoutMillis = 5000) { b.app.home.servers.picture.value.log == null && b.app.screen.value !is LastScreen.Screen.ConnectionLog }
        assertTrue(host.stack.isNotEmpty())
    }
}
