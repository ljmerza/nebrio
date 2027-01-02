package nebrio.screens.manage

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.movableContentOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import nebrio.home.WordsHomeFrame
import nebrio.manage.SetupRow
import nebrio.model.accounts.KeptCurrent
import nebrio.model.common.AgentKind
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.wire.OpenWeb

/** Every page of the managing pages, as a place in the pane's own stack (one per pane; back walks it before leaving the pane). */
sealed interface Place {
    data class Folder(val server: ServerKey, val path: String?, val root: String?, val session: SessionId? = null) : Place
    data class File(val server: ServerKey, val path: String, val session: SessionId? = null) : Place
    /** A plan or a session's scratch file: view only. */
    data class Private(val server: ServerKey, val plan: Boolean, val agent: AgentKind, val name: String, val session: SessionId?) : Place
    data class Web(val server: ServerKey, val target: OpenWeb.Target) : Place
    data object Downloads : Place
    data class Agents(val server: ServerKey, val agent: AgentKind) : Place
    /** One agent's accounts and signing in to them. Never beside its allowance. */
    data class Accounts(val server: ServerKey, val agent: AgentKind) : Place
    data class Usage(val server: ServerKey?) : Place
    data class SigningIn(val server: ServerKey) : Place
    data class Providers(val server: ServerKey) : Place
    /** [adding]: what the person said it is, on a server with the one list. */
    data class ProviderEntry(val server: ServerKey, val id: ProviderId?, val adding: nebrio.model.accounts.EntryKind? = null) : Place
    data class Setup(val server: ServerKey, val agent: AgentKind, val section: SetupRow.Section? = null) : Place
    data class Update(val server: ServerKey, val program: KeptCurrent) : Place
    data class Health(val server: ServerKey) : Place
    data class Report(val server: ServerKey?) : Place
    data object Settings : Place
    /** What a server's own settings lead to, and speaking, which leads there: drawn by a joint of its own. */
    sealed interface OfServer : Place
    /** One server's own settings: isolated sessions, the newest model, what's new. */
    data class OnServer(val server: ServerKey) : OfServer
    data class Sealed(val server: ServerKey) : OfServer
    data class ToolServer(val server: ServerKey, val agent: AgentKind, val name: String) : OfServer
    data class ToolSignIn(val server: ServerKey, val agent: AgentKind, val name: String, val folder: String?) : OfServer
    data class AddTool(val server: ServerKey, val agent: AgentKind) : OfServer
    /** What's new in the server, or in the [app], as [server] tells it. */
    data class WhatsNew(val server: ServerKey, val app: Boolean) : OfServer
    data object Speaking : OfServer
    /** One server's recogniser. */
    data class ServerSpeech(val server: ServerKey) : OfServer
    data class Presets(val server: ServerKey) : OfServer
    data class PresetForm(val server: ServerKey, val id: String?) : OfServer
    data class ListForm(val server: ServerKey, val id: String?) : OfServer
    data class Kept(val server: ServerKey) : OfServer
    /** What agents asked before isolated sessions, and the answers given. */
    data class OwnAnswers(val server: ServerKey) : OfServer
    /** The person's own choices: text, font, Enter, the session's top line, the desktop's size. */
    data object Choices : Place
    /** What others made that is in the app. */
    data object Licences : Place
    /** The text of one of them; null: all of it as one. */
    data class LicenceText(val part: nebrio.manage.LicencePart?) : Place
}

/** Where a [LastScreen.Screen] starts in this pane (a server's page and the connection log are Home's). */
fun startOf(screen: LastScreen.Screen): Place? = when (screen) {
    is LastScreen.Screen.Folder -> Place.Folder(screen.server, screen.path.ifBlank { null }, if (screen.path.isBlank()) "projects" else null)
    is LastScreen.Screen.Accounts -> Place.Agents(screen.server, screen.agent)
    is LastScreen.Screen.AgentAccounts -> Place.Accounts(screen.server, screen.agent)
    LastScreen.Screen.Settings -> Place.Settings
    is LastScreen.Screen.ServerPage, is LastScreen.Screen.ConnectionLog, LastScreen.Screen.Home, is LastScreen.Screen.Session, is LastScreen.Screen.Waiting -> null
}

/** How a managing page moves: inside its pane, or out of it. Never the App. */
interface ManageNav {
    /** Opens [p] on top of the pane's stack. */
    fun go(p: Place) {}
    /** Puts [p] in the place of the page on top (another agent's tab). */
    fun swapTop(p: Place) {}
    /** Back pressed on a page's bar: inside the pane, else out of it. */
    fun leave() {}
    /** Whether [place]'s bar has a way back: not on the first page of a pane that is closed over it. */
    fun hasBack(place: Place): Boolean = true
    /** Where the page's list was left. */
    fun list(place: Place): LazyListState = LazyListState()
    /** A page's own back (a folder going up first). */
    fun ownBack(place: Place, handler: () -> Boolean) {}
    /** Whether [place] is the page in front: only that one asks a question two pages share a mind for. */
    fun onTop(place: Place): Boolean = true
    /** The connection log, a screen of its own ([server] null: every server's); Back is the navigator's. */
    fun connectionLog(server: ServerKey?) {}
    /** A server's own page, where it is updated: Home's. */
    fun serverPage(server: ServerKey) {}
    /** An agent's accounts, a screen of its own, never beside the page it is opened from. */
    fun accounts(server: ServerKey, agent: AgentKind) {}
}

/**
 * The pane's stack of places and the minds behind them. A mind lives while some place in the stack uses it, so going
 * back finds a page as it was left (its list where it was scrolled to), and leaving the pane closes every one.
 */
class ManageHost internal constructor(
    start: Place,
    private val onLeave: () -> Unit,
    private val onLog: (ServerKey?) -> Unit,
    private val onServer: (ServerKey) -> Unit = {},
    private val onAccounts: (ServerKey, AgentKind) -> Unit = { _, _ -> },
    private val closable: Boolean = true,
) : ManageNav {
    val stack = mutableStateListOf(start)
    private val minds = HashMap<Any, AutoCloseable>()
    private val uses = HashMap<Place, MutableSet<Any>>()
    private val lists = HashMap<Place, LazyListState>()
    private val backs = HashMap<Place, () -> Boolean>()
    private val goings = HashMap<Place, () -> Unit>()

    val top: Place get() = stack.last()

    @Suppress("UNCHECKED_CAST")
    fun <T : AutoCloseable> mind(place: Place, key: Any, make: () -> T): T {
        uses.getOrPut(place) { HashSet() } += key
        return minds.getOrPut(key, make) as T
    }

    override fun list(place: Place): LazyListState = lists.getOrPut(place) { LazyListState() }

    override fun ownBack(place: Place, handler: () -> Boolean) { backs[place] = handler }

    /** What is done when [place] is left for good, before its mind closes. */
    fun gone(place: Place, then: () -> Unit) { goings[place] = then }

    override fun go(p: Place) { if (stack.last() != p) { stack.remove(p); stack.add(p) } }

    override fun swapTop(p: Place) {
        val was = stack.last()
        if (was == p) return
        // Never twice in the stack: each place is drawn by one piece.
        stack.remove(p)
        stack[stack.size - 1] = p
        release(was)
    }

    override fun hasBack(place: Place) = closable || stack.first() != place

    override fun onTop(place: Place) = stack.last() == place

    override fun connectionLog(server: ServerKey?) { onLog(server) }
    override fun serverPage(server: ServerKey) { onServer(server) }
    override fun accounts(server: ServerKey, agent: AgentKind) { onAccounts(server, agent) }

    /** Back inside the pane; false when the pane itself should go. */
    fun back(): Boolean {
        val t = stack.last()
        if (backs[t]?.invoke() == true) return true
        if (stack.size <= 1) return false
        stack.removeAt(stack.size - 1)
        release(t)
        return true
    }

    override fun leave() { if (!back()) onLeave() }

    private fun release(p: Place) {
        if (p in stack) return
        val gone = uses.remove(p).orEmpty()
        lists.remove(p); backs.remove(p); goings.remove(p)?.invoke()
        val still = uses.values.flatten().toSet()
        for (k in gone - still) minds.remove(k)?.let { runCatching { it.close() } }
    }

    fun closeAll() { minds.values.forEach { runCatching { it.close() } }; minds.clear(); uses.clear() }
}

/**
 * The managing pages: a folder, a file, accounts, the app's settings, an agent's pages. On a wide window the page chosen
 * from stands beside what was chosen ([aside]: how wide the earlier one is, from [nebrio.screens.Panes], the one place widths are decided). [page] draws a place;
 * the joint gives it, with the core's pictures and functions.
 */
@Composable
fun ManagePane(host: ManageHost, aside: nebrio.screens.PaneEdge?, modifier: Modifier = Modifier, page: @Composable (Place) -> Unit) {
    val stack = host.stack
    // Each place is drawn by one movable piece of composition: when a file is opened beside its folder, the folder's
    // page moves into the side box whole (its rows, its scroll, what it held) instead of being made again there.
    val draw = rememberUpdatedState(page)
    val pieces = remember { HashMap<Place, @Composable () -> Unit>() }
    fun piece(p: Place) = pieces.getOrPut(p) { movableContentOf { draw.value(p) } }
    SideEffect { pieces.keys.retainAll(stack.toSet()) }
    // Accounts never stand beside an allowance, whatever opened them.
    val beside = if (aside != null && stack.size >= 2) stack[stack.size - 2].takeIf { it !is Place.Accounts && stack.last() !is Place.Accounts } else null
    Row(modifier.fillMaxSize()) {
        if (beside != null) {
            Box(Modifier.width(aside!!.width).fillMaxHeight()) { piece(beside)() }
            atlas.PaneDivider(aside.drag, WordsHomeFrame.detailsWidth)
        }
        Box(Modifier.weight(1f).fillMaxHeight()) { piece(stack.last())() }
    }
}
