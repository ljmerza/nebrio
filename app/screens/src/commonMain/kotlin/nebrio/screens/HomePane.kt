package nebrio.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.stateIn
import nebrio.app.App
import nebrio.home.MenuItem
import nebrio.home.NoticeAction
import nebrio.home.NoticeCard
import nebrio.home.Press
import nebrio.manage.TroubleAction
import nebrio.model.common.AgentKind
import nebrio.model.common.AskId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.device.SwipeAction
import nebrio.model.sessions.Group
import nebrio.screens.home.AlertsDoes
import nebrio.screens.home.ArrivalsDoes
import nebrio.screens.home.CardChoices
import nebrio.screens.home.HomeAllDoes
import nebrio.screens.home.HomeDoes
import nebrio.screens.home.HomeIn
import nebrio.screens.home.HomePictures
import nebrio.screens.home.HomePage
import nebrio.screens.home.HomeUi
import nebrio.screens.home.ServersDoes
import nebrio.screens.home.WaitingDoes
import nebrio.screens.home.WelcomeDoes
import nebrio.screens.home.linesOf
import nebrio.home.HangingRow
import nebrio.later.WaitingScreen

/** Home: groups, cards with allow and refuse, notices, narrowing, arranging, searching, the ended side, settings. */
@Composable
fun HomePane(app: App, where: Surroundings, modifier: Modifier) = HomePage(homeIn(app, where), where, modifier)

/**
 * What a long press on a session's card opens, rename first in it; the session's name opens it too. Gone when
 * [onGone] is called: when the person closed it or a choice in it was done (the rename box and the server's demand for
 * a yes included), or at once when the session isn't known.
 */
@Composable
fun SessionChoices(app: App, where: Surroundings, server: ServerKey, session: SessionId, onGone: () -> Unit) {
    val h = homeIn(app, where)
    val ui = h.ui
    val gone = rememberUpdatedState(onGone)
    DisposableEffect(app) {
        ui.choicesOpen.value += 1
        onDispose { ui.choicesOpen.value -= 1 }
    }
    LaunchedEffect(server, session) {
        if (app.connections.server(server)?.view?.value?.picture?.sessions?.get(session) == null) gone.value()
        else app.home.home.longPress(server, session)
    }
    val p by app.home.home.picture.collectAsState()
    var seen by remember { mutableStateOf(false) }
    // Only this session's menu, its rename box, and a yes asked after it: another SessionChoices (or Home) may hold
    // another session's.
    val up = p.menu?.let { it.server == server && it.sessionId == session }
        ?: p.renaming?.let { it.server == server && it.sessionId == session }
        ?: (p.confirming != null && seen)
    LaunchedEffect(up) { if (up) seen = true else if (seen) gone.value() }
    // Drawn outside the whole app (a session's pane alone), Back still reaches the menu through the core's navigator.
    val held = nebrio.screens.parts.LocalHoldBack.current
    val holdBack = remember(app, held) { if (held !== nebrio.screens.parts.HoldsNothing) held else { handler: () -> Boolean -> app.home.nav.holdBack(handler) } }
    if (up) androidx.compose.runtime.CompositionLocalProvider(nebrio.screens.parts.LocalHoldBack provides holdBack) { CardChoices(h) }
}

/** The one [HomeIn] of the whole app ([WholeApp] provides it); a pane drawn alone makes its own. */
internal val LocalHomeIn = compositionLocalOf<HomeIn?> { null }

/** Home's pictures and functions for [app]: the one the whole app holds, else one for as long as the caller stays. */
@Composable
internal fun homeIn(app: App, where: Surroundings): HomeIn {
    LocalHomeIn.current?.let { return it }
    return rememberHomeIn(app, where)
}

@Composable
internal fun rememberHomeIn(app: App, where: Surroundings): HomeIn {
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    DisposableEffect(app) { onDispose { HomeUis.drop(app) } }
    return remember(app) { makeHomeIn(app, scope, HomeUi.of(app)) { DebugLog(app, where) } }
}

/** What Home's screens hold for themselves, one per app while it is drawn (tests reach it before drawing). */
private object HomeUis {
    private val byApp = HashMap<App, HomeUi>()
    fun of(app: App): HomeUi = synchronized(this) { byApp.getOrPut(app) { HomeUi() } }
    fun drop(app: App) = synchronized(this) { byApp.remove(app) }
}

/** The one [HomeUi] of [app]. */
fun HomeUi.Companion.of(app: App): HomeUi = HomeUis.of(app)

/** Makes Home's input from the app: its pictures as they are and its functions by the core's names. */
internal fun makeHomeIn(app: App, scope: CoroutineScope, ui: HomeUi, debugLog: @Composable () -> Unit): HomeIn {
    val h = app.home
    val pics = HomePictures(
        home = h.home.picture,
        servers = h.servers.picture,
        welcome = h.welcome.picture,
        arrival = h.arrivals.picture,
        sharing = h.arrivals.sharing,
        banner = h.alerts.banner,
        note = h.notes.now,
        usage = { k -> app.manage.standing.usage(k) },
        line = kotlinx.coroutines.flow.combine(app.connections.views, h.home.picture, ::linesOf)
            .stateIn(scope, SharingStarted.WhileSubscribed(), linesOf(app.connections.views.value, h.home.picture.value)),
    )
    return HomeIn(pics, AppHomeDoes(app), ui, debugLog)
}

/** Home's functions: each is the core's own, by its own name. */
internal class AppHomeDoes(private val app: App) : HomeAllDoes {
    private val h = app.home
    override val home: HomeDoes = object : HomeDoes {
        val m = h.home
        override fun side(s: HomeArrangement.Side) { m.side(s) }
        override fun open(server: ServerKey, sessionId: SessionId) = m.open(server, sessionId)
        override fun openAsks(server: ServerKey, sessionId: SessionId) = m.openAsks(server, sessionId)
        override fun markRead(server: ServerKey, sessionId: SessionId) = m.markRead(server, sessionId)
        override fun answer(server: ServerKey, askId: AskId, allow: Boolean) = m.answer(server, askId, allow)
        override fun swipe(server: ServerKey, sessionId: SessionId, left: Boolean) = m.swipe(server, sessionId, left)
        override fun swipes(left: SwipeAction, right: SwipeAction) { m.swipes(left, right) }
        override fun longPress(server: ServerKey, sessionId: SessionId) = m.longPress(server, sessionId)
        override fun closeMenu() = m.closeMenu()
        override fun choose(item: MenuItem) = m.choose(item)
        override fun openRefused(server: ServerKey, sessionId: SessionId) = m.openRefused(server, sessionId)
        override fun renameText(text: String) = m.renameText(text)
        override fun saveName() = m.saveName()
        override fun confirm(yes: Boolean) = m.confirm(yes)
        override fun fold(g: Group, folded: Boolean) { m.fold(g, folded) }
        override fun order(o: HomeArrangement.Order) { m.order(o) }
        override fun find(text: String) { m.find(text) }
        override fun keep() = m.keep()
        override fun take(word: nebrio.home.FindWord) = m.take(word)
        override fun takeOut(word: nebrio.home.FindWord) { m.takeOut(word) }
        override fun widen() { m.widen() }
        override fun filter(word: nebrio.home.FindWord, on: Boolean) { m.filter(word, on) }
        override fun unfilter() { m.unfilter() }
        override fun touched(down: Boolean) { m.touched(down) }
        override fun moreEnded() = m.moreEnded()
        override fun putAway(key: String): Boolean = m.putAway(key)
        override fun bringBack(key: String): Boolean = m.bringBack(key)
        override fun act(notice: NoticeCard, action: NoticeAction) = m.act(notice, action)
        override fun newSession() = m.newSession()
        override fun hanging(on: Boolean) { m.hanging(on) }
        override fun hangingFor(server: ServerKey, sessionId: SessionId, on: Boolean) { m.hangingFor(server, sessionId, on) }
        override fun foldHanging(server: ServerKey, sessionId: SessionId, folded: Boolean) { m.foldHanging(server, sessionId, folded) }
        override fun open(row: HangingRow) { m.open(row) }
        override fun removeWaiting(server: ServerKey, waitId: String) = m.removeWaiting(server, waitId)
        override fun chooseAccount(accountId: String) = m.chooseAccount(accountId)
        override fun accountYes(drawn: nebrio.talk.AccountQuestion) = m.accountYes(drawn)
        override fun accountNo() = m.accountNo()
    }
    override val servers: ServersDoes = object : ServersDoes {
        val m = h.servers
        override fun choose(k: ServerKey) = m.choose(k)
        override fun chooseAll() = m.chooseAll()
        override fun stepToNext() = m.stepToNext()
        override fun addAnother() = m.addAnother()
        override fun openPage(k: ServerKey) = m.openPage(k)
        override fun tryNow(k: ServerKey) { m.tryNow(k) }
        override fun update(k: ServerKey, on: Boolean) { m.update(k, on) }
        override fun serverLog(k: ServerKey, on: Boolean) { m.serverLog(k, on) }
        override fun takeBack(k: ServerKey, folder: String) { m.takeBack(k, folder) }
        override fun openLog(k: ServerKey?) = m.openLog(k)
        override fun openAgent(k: ServerKey, agent: AgentKind) { m.openAgent(k, agent) }
        override fun closeLog() = m.closeLog()
        override fun copyLog() { m.copyLog() }
        override fun clearLog() = m.clearLog()
        override fun confirmForget(k: ServerKey) = m.confirmForget(k)
        override fun answer(yes: Boolean) = m.answer(yes)
    }
    override val welcome: WelcomeDoes = object : WelcomeDoes {
        val m = h.welcome
        override fun scan() = m.scan()
        override fun scanned(text: String) = m.scanned(text)
        override fun cameraFailed() = m.cameraFailed()
        override fun paste() = m.paste()
        override fun type(text: String) = m.type(text)
        override fun submit() = m.submit()
        override fun showAllAddresses() = m.showAllAddresses()
        override fun agree() { m.agree() }
        override fun decline() { m.decline() }
        override fun cancel() = m.cancel()
        override fun retry() { m.retry() }
        override fun close() = m.close()
        override fun leave() = m.leave()
        override fun toSessions() = m.toSessions()
        override fun notifications(allow: Boolean) { m.notifications(allow) }
        // Scanning where the device can: the core's Servers knows which device this is.
        override fun addAnother() = h.servers.addAnother()
    }
    override val alerts: AlertsDoes = object : AlertsDoes {
        override fun dismissBanner() { h.alerts.dismissBanner() }
        override fun openBanner() = h.alerts.openBanner()
        override fun press(arrival: String, press: Press) { h.alerts.press(arrival, press) }
        override fun moreTime(arrival: String) { h.alerts.moreTime(arrival) }
    }
    override fun waiting(server: ServerKey?): WaitingDoes = WaitingMindDoes(app.waiting(server))
    override val arrivals: ArrivalsDoes = object : ArrivalsDoes {
        val m = h.arrivals
        override fun cancel() = m.cancel()
        override fun shareServer(k: ServerKey) = m.shareServer(k)
        override fun shareToSession(sessionId: SessionId) = m.shareToSession(sessionId)
        override fun shareToNew(folder: String?) = m.shareToNew(folder)
        override fun cancelShare() = m.cancelShare()
    }
    override fun open(screen: LastScreen.Screen) = h.nav.open(screen)
    override fun openWaiting(of: ServerKey?) = h.nav.openWaiting(of)
    override fun back() { h.nav.back() }
    override fun noteAction() = h.notes.act()
    override fun troubleAct(server: ServerKey, a: TroubleAction) { app.manage.act(server, a) }
    override fun retryKeychain() { app.connections.retryKeychain() }
    override fun mend(hold: nebrio.platform.SystemHold) { app.platform.notifications.openMend(hold) }
}

/** The page of what waits, done by the core's mind of it. */
private class WaitingMindDoes(private val m: WaitingScreen) : WaitingDoes {
    override val picture get() = m.picture
    override fun change(key: String) = m.change(key)
    override fun runNow(key: String) = m.runNow(key)
    override fun pause(key: String) = m.pause(key)
    override fun startAgain(key: String) = m.startAgain(key)
    override fun remove(key: String) = m.remove(key)
    override fun wayOut(key: String) = m.wayOut(key)
    override fun yes() = m.yes()
    override fun no() = m.no()
    override fun close() = m.close()
}
