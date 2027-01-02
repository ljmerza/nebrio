package nebrio.screens.home

import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import atlas.Mark
import nebrio.home.NoticeAction
import nebrio.home.NoticeCard
import nebrio.model.common.ServerKey
import nebrio.model.device.LastScreen
import java.util.concurrent.atomic.AtomicLong
import androidx.compose.runtime.Immutable

/**
 * What these screens hold themselves, beside what the core holds: which of Home's own sheets is open, where its lists
 * were scrolled. One per app (in [HomeIn]), so the whole app's keys and Home's own keys open the same sheets.
 */
class HomeUi {
    /** The joint keeps one per app (`HomeUi.of(app)` in nebrio.screens). */
    companion object;
    enum class Sheet { Servers, Filter, Sort, Swipes, Usage }
    val sheet: MutableState<Sheet?> = mutableStateOf(null)
    /** How many [nebrio.screens.SessionChoices] are drawing the card menu now; Home doesn't draw it then. */
    val choicesOpen: MutableState<Int> = mutableStateOf(0)
    /** Whether the notices that aren't urgent are opened from their one line: folded at first. */
    val noticesOpen: MutableState<Boolean> = mutableStateOf(false)
    /** Where the pointer asked for a card's menu (in the pop-up layer), until the menu opens there. */
    var menuAt: androidx.compose.ui.geometry.Offset? = null
    /** Where the live list was scrolled: kept while a session is open over it, so Back returns to the same place. */
    val liveList = androidx.compose.foundation.lazy.LazyListState()
    val endedList = androidx.compose.foundation.lazy.LazyListState()
    /** The field that finds: asked for by a key, it takes the typing as soon as it is drawn. */
    val find = androidx.compose.ui.focus.FocusRequester()
    val findAsked: MutableState<Boolean> = mutableStateOf(false)
    /** The field is open, in place of the head: the key with the glass opens it, its cross and Back close it. */
    val searching: MutableState<Boolean> = mutableStateOf(false)
    /** The keys are in that field now. */
    var finding = false
    /** The last call back to the list's beginning that was followed. */
    var topSeen: Int? = null
    val settingsList = androidx.compose.foundation.lazy.LazyListState()
    val waitingList = androidx.compose.foundation.lazy.LazyListState()
}

object HomeTags {
    const val find = "home-find"
    const val offers = "home-find-offers"
    const val others = "home-others"
    const val computer = "home-computer"
    const val usage = "home-usage"
    const val filter = "home-filter"
    const val sort = "home-sort"
    const val search = "home-search"
    const val start = "home-new-session"
    const val pages = "home-pages"
    const val swipeLeft = "home-swipe-left"
    const val swipeRight = "home-swipe-right"
    const val swipes = "home-swipes"
    const val showUnder = "home-show-under"
    const val waiting = "home-waiting"
    const val keysNote = "home-keys-note"
    const val serverSettings = "server-settings"
}

/** The mark for a server of Home's frame, as the core says it is reached. */
fun markOf(s: nebrio.home.FrameServer?): Mark = when (s?.state) {
    nebrio.home.ServerMark.Linked -> Mark.Linked
    nebrio.home.ServerMark.Looking -> Mark.Looking
    nebrio.home.ServerMark.Unpaired -> Mark.NotPaired
    // Too far apart, waiting for the keychain, disconnected: none is reached; which it is, its words say.
    else -> Mark.Off
}

/** A button of a server's own page, which has no notice of its own: done as the same button on a notice would be. */
fun actOnPage(h: HomeIn, server: ServerKey, action: NoticeAction) {
    when (action.does) {
        NoticeAction.Does.TryNow -> h.does.servers.tryNow(server)
        NoticeAction.Does.ConnectionLog -> h.does.servers.openLog(server)
        NoticeAction.Does.Forget -> h.does.servers.confirmForget(server)
        NoticeAction.Does.PairAgain -> h.does.welcome.addAnother()
        NoticeAction.Does.OpenServerPage -> h.does.servers.openPage(server)
        NoticeAction.Does.OpenUpdate -> h.does.open(LastScreen.Screen.Settings)
        NoticeAction.Does.TryKeychain -> h.does.retryKeychain()
        NoticeAction.Does.Trouble -> action.trouble?.let { h.does.troubleAct(server, it) }
        NoticeAction.Does.RestartJobs -> Unit // only on a notice, which asks first (Home.act)
        NoticeAction.Does.MendInSystem -> action.hold?.let { h.does.mend(it) }
    }
}

/** A notice's button, wherever the notice is drawn: through Home, which asks first where it must. */
fun actOnNotice(h: HomeIn, n: NoticeCard, a: NoticeAction) = h.does.home.act(n, a)

/**
 * One item of a list as the core pictured it. The core's pictures hold lists, which Compose can't prove unchanging, so
 * every card would be drawn again on any news; held in this, an item that is equal to before is skipped.
 */
@Immutable
class Same<T>(val v: T) {
    override fun equals(other: Any?) = other is Same<*> && other.v == v
    override fun hashCode() = v.hashCode()
}

/** How many times a session's card was drawn (composed) since the process started: tests read it. */
val cardDraws = AtomicLong()
