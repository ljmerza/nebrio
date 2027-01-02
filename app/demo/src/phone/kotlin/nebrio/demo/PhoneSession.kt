package nebrio.demo

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import nebrio.app.AppConfig
import nebrio.home.WelcomePicture
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingLink
import nebrio.model.device.LastScreen
import nebrio.phone.Kit
import nebrio.phone.PhoneActivity
import nebrio.phone.Phone
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.platform.VirtualClock
import nebrio.screens.parts.DiagramTags
import nebrio.screens.talk.BoxTags
import nebrio.screens.talk.ChangedTags
import nebrio.screens.talk.FactTags
import nebrio.screens.talk.SpeakTags
import nebrio.screens.talk.StartTags
import nebrio.model.speech.SpeechChoice
import nebrio.speaking.WordsSpeaking
import nebrio.talk.WordsTalkFrame
import nebrio.testing.eventually
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController

/** The real phone app, opened by a person who pairs it with both made-up computers and looks around. */
class PhoneSession(private val ui: ComposeTestRule, now: Long, made: (() -> Long) -> List<DemoServer> = DemoServer::both) : AutoCloseable {
    private val clock = VirtualClock(now)
    val servers = made(clock::now)
    private val workshop get() = servers[0]
    private val screen: ActivityController<PhoneActivity>
    val app: nebrio.app.App
    val taken = ArrayList<Taken>()

    init {
        // A phone in everyday use: its notifications are on, it has a microphone and a listener, and it stands still when a picture is taken.
        val context = Kit.context
        shadowOf(context).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS, android.Manifest.permission.RECORD_AUDIO)
        shadowOf(context.packageManager).setSystemFeature(android.content.pm.PackageManager.FEATURE_MICROPHONE, true)
        shadowOf(context.getSystemService(android.os.PowerManager::class.java)).setIgnoringBatteryOptimizations(context.packageName, true)
        android.provider.Settings.Global.putFloat(context.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        android.provider.Settings.Global.putFloat(context.contentResolver, android.provider.Settings.Global.TRANSITION_ANIMATION_SCALE, 0f)
        Phone.reset()
        Phone(Kit.parts(clock, InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8"))), listener = Listener), AppConfig()).let { p -> Phone.maker = { p } }
        app = Phone.of(context).app
        screen = Robolectric.buildActivity(PhoneActivity::class.java, Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java))
        screen.create(null).start().postCreate(null).resume().visible()
        until("the welcome") { app.home.welcome.picture.value.showing !is WelcomePicture.Showing.Nothing }
        servers.forEach(::pair)
    }

    fun until(what: String, cond: () -> Boolean) = try { eventually(what, 40) { shadowOf(Looper.getMainLooper()).idle(); ui.waitForIdle(); runCatching(cond).getOrDefault(false) } }
        catch (e: AssertionError) { runCatching { shoot("failed").save(Pictures.taken) }; saveFrames("failed", servers); throw AssertionError("${e.message}; pairing ${runCatching { app.connections.pairing.attempt.value }.getOrNull()}, at ${runCatching { app.screen.value }.getOrNull()}; the servers were asked ${servers.map { s -> s.fake.seen.map { it.path } }}; log ${runCatching { app.connections.log.entries.value.take(6) }.getOrNull()}", e) }
    fun seen(m: SemanticsMatcher) = ui.onAllNodes(m, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun pair(s: DemoServer) {
        val already = app.connections.views.value.size
        app.connections.pairing.offer(s.link, PairingLink.From.Pasted)
        until("paired with ${s.computer.name}") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired && app.connections.views.value.size == already + 1 }
        app.connections.pairing.dismiss()
        app.home.welcome.close()
        until("${s.computer.name} is live") { app.connections.views.value.first { it.name == s.computer.name }.live }
    }

    fun key(s: DemoServer): ServerKey = app.connections.views.value.first { it.name == s.computer.name }.record.key

    /** Presses what is called [m], brought into sight first, as a person does. */
    fun press(what: String, m: SemanticsMatcher) {
        until("$what to press") {
            if (!seen(m)) ui.onAllNodes(hasScrollToNodeAction()).fetchSemanticsNodes().indices.forEach { i -> runCatching { ui.onAllNodes(hasScrollToNodeAction())[i].performScrollToNode(m) } }
            seen(m)
        }
        runCatching { ui.onAllNodes(m, useUnmergedTree = true)[0].performScrollTo() }
        ui.onAllNodes(m, useUnmergedTree = true)[0].performClick()
    }

    /** Opens [session] and waits for its [last] words. */
    fun open(s: DemoServer, session: String, last: String) {
        app.home.nav.open(LastScreen.Screen.Session(key(s), SessionId(session)))
        until("the session $session") { seen(hasTestTag("session:$session")) && seen(hasText(last, substring = true)) }
    }

    fun back() { screen.get().onBackPressedDispatcher.onBackPressed(); shadowOf(Looper.getMainLooper()).idle(); ui.waitForIdle() }
    /** Time goes by. */
    fun later(millis: Long) { clock.advanceBy(millis); shadowOf(Looper.getMainLooper()).idle(); ui.waitForIdle() }
    fun home() {
        until("home again") { if (app.screen.value != LastScreen.Screen.Home) screen.get().onBackPressedDispatcher.onBackPressed(); app.screen.value == LastScreen.Screen.Home }
    }

    fun shoot(name: String): Taken {
        // What opens has opened, and what was pressed no longer shows it.
        ui.mainClock.advanceTimeBy(2_000)
        shadowOf(Looper.getMainLooper()).idle()
        ui.waitForIdle()
        val v = screen.get().window.decorView
        val b = Bitmap.createBitmap(v.width, v.height, Bitmap.Config.ARGB_8888)
        v.draw(Canvas(b))
        val argb = IntArray(v.width * v.height).also { b.getPixels(it, 0, v.width, 0, 0, v.width, v.height) }
        val words = ui.onAllNodes(isRoot(), useUnmergedTree = true).fetchSemanticsNodes().flatMap(::wordsUnder)
        return Taken(name, v.width, v.height, argb, words)
    }
    private fun take(name: String) { taken += shoot(name) }

    /** Every picture of [Pictures.phone], in its order. */
    fun walk() {
        until("no banner") { app.home.alerts.dismissBanner(); app.home.alerts.banner.value == null && !seen(hasTestTag("banner")) }
        app.home.servers.chooseAll()
        until("both computers' sessions") { servers.all { s -> s.computer.sessions.all { x -> app.home.home.picture.value.lists((x.members["id"] as nebrio.model.wire.JsonString).value) } } }
        take("home")
        // What works for one stands under it: three steps in, two sessions and two sub-agents.
        until("the lines") { seen(hasText("Compare them with the old")) || runCatching { ui.onNode(hasScrollToNodeAction() and hasTestTag("home-list")).performScrollToNode(hasTestTag("hanging-${Workshop.Offline}")) }.isSuccess }
        take("under")
        ui.onNode(hasScrollToNodeAction() and hasTestTag("home-list")).performScrollToIndex(0)
        open(workshop, Workshop.Tides, "start it again"); take("ask")
        open(servers[1], Shed.Frost, "Falling fast"); take("question")
        open(workshop, Workshop.Search, "Search is fast now")
        // The app draws a diagram away from its screens, and shows its source until then.
        until("the diagram is drawn") { seen(hasTestTag(DiagramTags.picture)) }
        take("answer")

        open(workshop, Workshop.Tides, "start it again")
        press("the details", hasContentDescription(WordsTalkFrame.aboutSession))
        press("what changed", hasTestTag(FactTags.changed))
        press("the file", hasTestTag(ChangedTags.file("src/local-time.js")))
        until("its comparison") { seen(hasTestTag(ChangedTags.diff)) && (seen(hasText("tideTable", substring = true)) || seen(hasContentDescription("tideTable", substring = true))) }
        take("changes"); home()

        open(workshop, Workshop.Offline, "Recipes open without")
        press("the details", hasContentDescription(WordsTalkFrame.aboutSession))
        press("its agents", hasText(WordsTalkFrame.partShort(nebrio.talk.SessionPart.Agents)) and hasAnyAncestor(hasTestTag(nebrio.screens.talk.DetailsTags.parts)))
        until("the sub-agents") { seen(hasText("Three places save", substring = true)) }
        take("helpers"); home()

        open(workshop, Workshop.Tides, "start it again")
        press("the terminal", hasContentDescription(WordsTalkFrame.iconTerminal))
        until("the terminal's channel") { workshop.fake.terminals.any { it.open } }
        val t = workshop.fake.terminals.last { it.open }
        val picture = app.session(key(workshop), SessionId(Workshop.Tides)).terminal.picture
        until("the terminal") { picture.value is nebrio.talk.TerminalPicture.Open }
        // The app may ask for its own size at any moment, and the made-up server answers that with the sample's screen: written again until it stands.
        val screenful = "\u001b[2J\u001b[3J\u001b[H" + workshop.computer.terminals.getValue(Workshop.Tides)
        var tries = 0
        until("its words") { (find(screen.get().window.decorView)?.contentDescription?.contains("Waiting for your approval") == true).also { if (!it && tries++ % 20 == 0) t.output(screenful) } }
        take("terminal"); home()

        press("a new session", hasContentDescription("New session"))
        until("the form") { seen(hasTestTag(StartTags.task)) }
        press("the folder", hasTestTag(StartTags.folder))
        press("a project", hasText("garden-lights"))
        until("the project is chosen") { seen(hasTestTag(StartTags.task)) && seen(hasText("garden-lights")) }
        ui.onNode(hasSetTextAction() and (hasTestTag(StartTags.task) or hasAnyAncestor(hasTestTag(StartTags.task))), useUnmergedTree = true).performTextInput("Turn the garden lights on at sunset, and off at eleven")
        take("new-session")
        until("the form is away") { screen.get().onBackPressedDispatcher.onBackPressed(); !seen(hasTestTag(StartTags.task)) }
        home()
        app.home.nav.open(LastScreen.Screen.AgentAccounts(key(workshop), nebrio.model.common.AgentKind.ClaudeCode))
        until("what it runs on") { seen(hasText(nebrio.manage.WordsRunsOn.intro)) && seen(hasText("Choir")) }
        take("runs-on"); home()
        app.home.nav.open(LastScreen.Screen.Settings)
        press("usage", hasText(nebrio.manage.WordsManageFrame.usage))
        until("what is left") { seen(hasText("57", substring = true)) }
        take("usage")
    }

    /** Holds Send on the empty box of a session, says who listens, and reads what then stands in the box. */
    fun speak(): String {
        open(workshop, Workshop.Search, "Search is fast now")
        val hold = SemanticsMatcher.keyIsDefined(SemanticsActions.OnLongClick) and hasTestTag(BoxTags.send)
        until("a box that says Send can be held") { seen(hold) && seen(hasContentDescription("Hold Send to dictate", substring = true)) }
        ui.onNode(hold).performSemanticsAction(SemanticsActions.OnLongClick)
        until("who listens is asked") { seen(hasText(WordsSpeaking.ask)) }
        app.talk.speaking.choose(SpeechChoice.PhoneOffline)
        press("the end of speaking", hasTestTag(SpeakTags.stop))
        val box = app.session(key(workshop), SessionId(Workshop.Search)).picture
        until("the words in the box") { box.value.box.text.isNotEmpty() && seen(hasTestTag(BoxTags.send)) }
        return box.value.box.text
    }

    /** What the system keeps of the window's four edges. */
    fun bars(): List<Int> = screen.get().window.decorView.rootWindowInsets.getInsets(android.view.WindowInsets.Type.systemBars()).let { listOf(it.left, it.top, it.right, it.bottom) }
    fun window(): List<Int> = ui.onAllNodes(isRoot(), useUnmergedTree = true).fetchSemanticsNodes().first().size.let { listOf(it.width, it.height) }

    private fun find(v: android.view.View): android.view.View? = v.takeIf { it.javaClass.simpleName == "TerminalCanvasView" } ?: (v as? android.view.ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { find(g.getChildAt(it)) } }

    override fun close() {
        runCatching { screen.pause().stop().destroy() }
        servers.forEach { it.close() }
        Kit.end()
        // The next session is of an app just put in: nothing of this one's stays. (The folder is Robolectric's, made for this test.)
        Kit.context.dataDir.listFiles().orEmpty().forEach { it.deleteRecursively() }
    }
}
