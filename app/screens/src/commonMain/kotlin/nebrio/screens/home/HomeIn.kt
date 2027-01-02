package nebrio.screens.home

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.home.ArrivalPicture
import nebrio.home.Banner
import nebrio.home.FindWord
import nebrio.home.HangingRow
import nebrio.home.HomePicture
import nebrio.later.WaitingPicture
import nebrio.talk.AccountQuestion
import nebrio.home.MenuItem
import nebrio.home.NoticeAction
import nebrio.home.NoticeCard
import nebrio.home.PassingNote
import nebrio.home.ServersPicture
import nebrio.home.SharePicture
import nebrio.home.WelcomePicture
import nebrio.manage.TroubleAction
import nebrio.model.common.AgentKind
import nebrio.model.common.AskId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.device.SwipeAction
import nebrio.model.sessions.Group
import nebrio.home.Press
import nebrio.home.ChooserPicture

// What these screens take in: the core's pictures (as flows, so each part reads only what it draws and a card is
// drawn again only when its own picture changed) and its functions ("functions out"), by the core's own names. A
// screen never sees the App; the joint in nebrio.screens makes these from it. Each function does nothing by default:
// `HomePage(HomeIn(HomePictures(homePicture)), where)` draws Home in a test.

/** The core's pictures Home draws. */
class HomePictures(
    val home: StateFlow<HomePicture>,
    val servers: StateFlow<ServersPicture> = MutableStateFlow(ServersPicture(ChooserPicture("", emptyList(), null, false, ""), null, null, null)),
    val welcome: StateFlow<WelcomePicture> = MutableStateFlow(WelcomePicture(WelcomePicture.Showing.Nothing, false)),
    val arrival: StateFlow<ArrivalPicture?> = MutableStateFlow(null),
    val sharing: StateFlow<SharePicture?> = MutableStateFlow(null),
    val banner: StateFlow<Banner?> = MutableStateFlow(null),
    val note: StateFlow<PassingNote?> = MutableStateFlow(null),
    /** What the usage sheet shows of a server, a block for each agent. */
    val usage: (ServerKey) -> StateFlow<List<nebrio.manage.UsageBlock>> = { MutableStateFlow(emptyList()) },
    /** Each server's line of isolated sessions, for the page of what waits. */
    val line: StateFlow<List<LinePart>> = MutableStateFlow(emptyList()),
)

/** Home's own functions (the core's Home). */
interface HomeDoes {
    fun side(s: HomeArrangement.Side) {}
    fun open(server: ServerKey, sessionId: SessionId) {}
    /** …with everything listed that is asked in it and under it. */
    fun openAsks(server: ServerKey, sessionId: SessionId) {}
    fun markRead(server: ServerKey, sessionId: SessionId) {}
    fun answer(server: ServerKey, askId: AskId, allow: Boolean) {}
    fun swipe(server: ServerKey, sessionId: SessionId, left: Boolean) {}
    fun swipes(left: SwipeAction, right: SwipeAction) {}
    fun longPress(server: ServerKey, sessionId: SessionId) {}
    fun closeMenu() {}
    fun choose(item: MenuItem) {}
    fun openRefused(server: ServerKey, sessionId: SessionId) {}
    fun renameText(text: String) {}
    fun saveName() {}
    fun confirm(yes: Boolean) {}
    fun fold(g: Group, folded: Boolean) {}
    fun order(o: HomeArrangement.Order) {}
    /** The one field that finds and narrows: what is typed, Enter, a whole word chosen or taken out, all of it emptied. */
    fun find(text: String) {}
    fun keep() {}
    fun take(word: FindWord) {}
    fun takeOut(word: FindWord) {}
    fun widen() {}
    /** The filter's sheet: a word of it on or off, and all of it as it is by itself. */
    fun filter(word: FindWord, on: Boolean) {}
    fun unfilter() {}
    /** A finger is on the list, or has gone up. */
    fun touched(down: Boolean) {}
    fun moreEnded() {}
    fun putAway(key: String): Boolean = false
    fun bringBack(key: String): Boolean = false
    fun act(notice: NoticeCard, action: NoticeAction) {}
    fun newSession() {}
    /** A project's files, in the folder screen. */
    /** Whether lists show what works under a session. */
    fun hanging(on: Boolean) {}
    /** One session against that setting, or with it again. */
    fun hangingFor(server: ServerKey, sessionId: SessionId, on: Boolean) {}
    fun foldHanging(server: ServerKey, sessionId: SessionId, folded: Boolean) {}
    /** Opens a helper's page or an isolated session. */
    fun open(row: HangingRow) {}
    /** Takes a start out of [server]'s line. */
    fun removeWaiting(server: ServerKey, waitId: String) {}
    /** Which account a session started afresh goes on with ([HomePicture.account]). */
    fun chooseAccount(accountId: String) {}
    fun accountYes(drawn: AccountQuestion) {}
    fun accountNo() {}
}

/** The servers' functions (the core's Servers). */
interface ServersDoes {
    fun choose(k: ServerKey) {}
    fun chooseAll() {}
    fun stepToNext() {}
    fun addAnother() {}
    fun openPage(k: ServerKey) {}
    fun tryNow(k: ServerKey) {}
    fun update(k: ServerKey, on: Boolean) {}
    fun serverLog(k: ServerKey, on: Boolean) {}
    fun takeBack(k: ServerKey, folder: String) {}
    fun openLog(k: ServerKey?) {}
    /** An agent of the server's page, to its account. */
    fun openAgent(k: ServerKey, agent: AgentKind) {}
    fun closeLog() {}
    fun copyLog() {}
    fun clearLog() {}
    fun confirmForget(k: ServerKey) {}
    fun answer(yes: Boolean) {}
}

/** The welcome's functions (the core's Welcome). */
interface WelcomeDoes {
    fun scan() {}
    fun scanned(text: String) {}
    fun cameraFailed() {}
    fun paste() {}
    fun type(text: String) {}
    fun submit() {}
    /** Every address of the link from outside, before agreeing. */
    fun showAllAddresses() {}
    fun agree() {}
    fun decline() {}
    fun cancel() {}
    fun retry() {}
    fun close() {}
    fun leave() {}
    /** On from the page that says it is paired. */
    fun toSessions() {}
    fun notifications(allow: Boolean) {}
    /** Pairs another server, by scanning where this device can. */
    fun addAnother() {}
}

/** The banner's functions (the core's Alerts). */
interface AlertsDoes {
    fun dismissBanner() {}
    fun openBanner() {}
    fun press(arrival: String, press: Press) {}
    /** Gives an isolated session that ends soon the time its notice offers. */
    fun moreTime(arrival: String) {}
}

/** An arrival's and a share's functions (the core's Arrivals). */
interface ArrivalsDoes {
    fun cancel() {}
    fun shareServer(k: ServerKey) {}
    fun shareToSession(sessionId: SessionId) {}
    fun shareToNew(folder: String?) {}
    fun cancelShare() {}
}

/** All Home can do: its own, the servers', the welcome's, the banner's, the arrivals', and where to go. */
interface HomeAllDoes {
    val home: HomeDoes get() = object : HomeDoes {}
    val servers: ServersDoes get() = object : ServersDoes {}
    val welcome: WelcomeDoes get() = object : WelcomeDoes {}
    val alerts: AlertsDoes get() = object : AlertsDoes {}
    val arrivals: ArrivalsDoes get() = object : ArrivalsDoes {}
    /** What waits to go, on one server or (null) on all; made when the page opens. */
    fun waiting(server: ServerKey?): WaitingDoes? = null

    /** Opens another screen (the core's navigator). */
    fun open(screen: LastScreen.Screen) {}
    /** What waits to go, of one server or (null) of all. */
    fun openWaiting(of: ServerKey?) {}
    /** Back (the core's navigator). */
    fun back() {}
    /** The passing note's action (the core's notes). */
    fun noteAction() {}
    /** An account trouble's button. */
    fun troubleAct(server: ServerKey, a: TroubleAction) {}
    /** Tries the keychain again (the core's connections). */
    fun retryKeychain() {}
    /** The system's own page where [hold] is mended (the platform's). */
    fun mend(hold: nebrio.platform.SystemHold) {}
}

/**
 * What these screens take in: the core's pictures, its functions, and what the screens hold for themselves ([ui]).
 * One per app; the joint makes it.
 */
class HomeIn(
    val pics: HomePictures,
    val does: HomeAllDoes = object : HomeAllDoes {},
    val ui: HomeUi = HomeUi(),
    /** The app's one debug log, drawn on the settings side. */
    val debugLog: @androidx.compose.runtime.Composable () -> Unit = {},
)

/** The page of what waits, as the core's mind of it does it (`nebrio.later.WaitingScreen`), made on opening and closed on leaving. */
interface WaitingDoes {
    val picture: StateFlow<WaitingPicture>
    fun change(key: String) {}
    fun runNow(key: String) {}
    fun pause(key: String) {}
    fun startAgain(key: String) {}
    fun remove(key: String) {}
    /** What helps after a refusal: the agent's providers or its own questions. */
    fun wayOut(key: String) {}
    fun yes() {}
    fun no() {}
    fun close() {}
}

/**
 * Pages of another area that Home leads to, hung in by the joint ([nebrio.screens.WholeApp]); null: that way isn't there,
 * and no row for it is drawn.
 */
class HomeWays(
    /** What changed in a session's folder (`App.changes(server, folder)`). */
    val changes: ((ServerKey, String) -> Unit)? = null,
    /** A server's isolated sessions and what they need. */
    val isolated: ((ServerKey) -> Unit)? = null,
    /** What is new in a server's version (`App.whatsNew(server, app)`). */
    val whatsNew: ((ServerKey) -> Unit)? = null,
    /** A server's own settings: the newest model, its presets, its speech. */
    val settings: ((ServerKey) -> Unit)? = null,
    /** Whether that server has any: no row leads to an empty page. */
    val hasSettings: (ServerKey) -> Boolean = { true },
    /** Whether cards are swiped here: on a phone and a tablet. On the desktop they never are ([atlas.Swipeable]), so there is nothing to choose about it. */
    val swipes: Boolean = true,
)

/** Set around the whole app by the joint; none by default. */
val LocalHomeWays = androidx.compose.runtime.staticCompositionLocalOf { HomeWays() }
