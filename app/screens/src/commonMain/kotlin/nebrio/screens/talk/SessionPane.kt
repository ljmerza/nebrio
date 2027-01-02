package nebrio.screens.talk
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.BandDivider
import atlas.BandFact
import atlas.Button
import atlas.ButtonKind
import atlas.CodeKind
import atlas.Dialog
import atlas.IconKey
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.StateTag
import atlas.boundsFor
import atlas.StatusBand
import atlas.Text
import atlas.TopBar
import atlas.WorkState
import atlas.codeStyle
import atlas.focusFrame
import atlas.rememberPress
import atlas.stateColor
import nebrio.home.SessionStateLine
import nebrio.home.WordsHome
import nebrio.home.WordsPairing
import nebrio.manage.WordsCommon
import nebrio.model.common.AskId
import nebrio.model.device.PaneContent
import nebrio.screens.Room
import nebrio.screens.Surroundings
import nebrio.screens.parts.LabelValue
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Sizes
import nebrio.screens.parts.takesTheFoot
import nebrio.talk.ChangePart
import nebrio.talk.ChatRow
import nebrio.talk.LinkCheck
import nebrio.talk.LinkTarget
import nebrio.talk.Press
import nebrio.talk.SessionPage
import nebrio.talk.SessionPart
import nebrio.talk.ViewedPicture
import nebrio.talk.WordsTalkFrame

/** What the session's screen holds for itself while it is shown: which sheet is open. */
class PaneState {
    var menuFor by mutableStateOf<ChatRow?>(null)
    var everyAsk by mutableStateOf(false)
    var alwaysFor by mutableStateOf<AskId?>(null)
    var refuseFor by mutableStateOf<AskId?>(null)
    var keepPlanningFor by mutableStateOf<AskId?>(null)
    val questionStep = mutableStateMapOf<AskId, Int>()
    var details by mutableStateOf(false)
    /** The details stood beside the session when it was last drawn. */
    internal var wasDocked = false
    /** Whether they stood open there, so they are again when what took their place goes. */
    internal var dockedOpen = true
    var choices by mutableStateOf(false)
    var sheet by mutableStateOf<ChangeSheet?>(null)
    var confirmHere by mutableStateOf<ChangePart.Change?>(null)
    var putBack by mutableStateOf<String?>(null)
    var workOpen by mutableStateOf(false)
    /** The pane open for this session now (the core's), beside it or, narrow, in its place; null: none. The joint puts it here. */
    var pane by mutableStateOf<PaneContent?>(null)
    /** The panes this session offers, as the core names them. The joint puts them here. */
    var panes by mutableStateOf<List<nebrio.window.PaneOffer>>(emptyList())
    /** Whether [p] can be opened for this session. */
    fun offers(p: PaneContent): Boolean = panes.any { it.pane::class == p::class && it.offer.can }
    /** The switch of an MCP server whose "for new sessions too" is asked for ([ToolServersView]). */
    internal val keepSwitch = mutableStateMapOf<String, Boolean>()
    /** An isolated session's own picture, beside the session's; null: an ordinary one. The joint puts it here. */
    var isolated by mutableStateOf<nebrio.isolated.IsolatedPicture?>(null)
    /** Everyone at work for it, while the details show them; null: not asked for. The joint puts it here. */
    var board by mutableStateOf<nebrio.isolated.BoardPicture?>(null)
    var attachSheet by mutableStateOf(false)
    var promptsSheet by mutableStateOf(false)
    internal val typed = Typed()
    /** Where the cursor stands in the box; null: nobody has been in it. */
    var caret by mutableStateOf<Int?>(null)
    /** The key that last had focus before a sheet took it: focus goes back there when the sheet closes. */
    internal var focusPlace: FocusRequester? = null
    /** Whether the key in [focusPlace] has focus now (so a return knows it landed). */
    internal var placeHeld = false
    internal val requesters = HashMap<String, FocusRequester>()
    /** The asks whose answers' meanings are shown. */
    val explained = mutableStateListOf<AskId>()
    /** The waiting message whose choices are open. */
    var queueMenu by mutableStateOf<nebrio.model.common.MessageId?>(null)
    /** Which part of the details is shown. */
    var detailsPart by mutableStateOf(DetailsPart.Overview)
    /** The details' sections opened by hand, or by opening the details on them ([Fold]). */
    var unfolded by mutableStateOf(setOf<String>())
    /** Opens the details, on what is asked most unless told otherwise. */
    fun openDetails(part: DetailsPart = DetailsPart.Overview) {
        detailsPart = part; details = true
    }
}

/** The parts of a session's details, chosen at the top by the core's names for them ([tab]). [pages]: the core's pages that stand in it, read only while it is shown. */
enum class DetailsPart(val tab: SessionPart, val pages: List<SessionPage> = emptyList()) {
    Overview(SessionPart.Overview), Side(SessionPart.Side), Permissions(SessionPart.Permissions, listOf(SessionPage.Refused, SessionPage.Rules)), Agents(SessionPart.Agents),
    ToolServers(SessionPart.ToolServers, listOf(SessionPage.ToolServers)), Commands(SessionPart.Commands, listOf(SessionPage.Background)), Session(SessionPart.Session);

    companion object {
        /** The part [page] stands in. */
        fun of(page: SessionPage): DetailsPart = entries.first { page in it.pages }
    }
}

object PageTags {
    const val again = "page-again"
    fun reconnect(name: String) = "page-reconnect-$name"
    fun letThrough(id: String) = "page-let-through-$id"
    fun putAway(id: String) = "page-put-away-$id"
    fun switch(name: String) = "page-switch-$name"
    fun keep(name: String) = "page-keep-$name"
    const val awaitedTick = "page-awaited-tick"
    fun awaited(id: String) = "page-awaited-$id"
    fun awaitedMenu(id: String) = "page-awaited-menu-$id"
}
object ConfirmTags { const val stakes = "confirm-stakes"; fun safer(w: nebrio.model.common.AtStake.Safer) = "confirm-safer-${w.name}" }

object SessionTags {
    const val name = "session-name"
    const val band = "session-band"
}

object AskTags { const val card = "ask-card"; const val below = "ask-below"; const val atSession = "ask-at-session"; const val allowMany = "ask-allow-many" }
object WorkTags { const val strip = "work-strip"; const val opener = "work-opener"; const val far = "work-far"; const val time = "work-time"; const val sheet = "work-sheet" }
object SideTags { const val field = "side-field"; const val ask = "side-ask" }

/**
 * A session's screen, for one shown alone or beside the list: its bar, the band of state and what is at work, the chat,
 * the asks and the terminal's menu, what it stands still for, the box, and every change. It draws the core's
 * [ViewedPicture] and calls [does]; nothing is decided here. [ui] holds what is open on it (the tests and the gallery
 * open sheets this way). The joint `nebrio.screens.SessionPane(app, …)` gives it the core's picture and functions.
 */
@Composable
fun SessionPane(p: ViewedPicture, does: SessionDoes, where: Surroundings, modifier: Modifier = Modifier, ui: PaneState = remember { PaneState() },
    docked: Boolean = false, /** The pane that takes the session's place in a narrow window ([PaneState.pane]), drawn by the joint; null: the session. */ page: (@Composable (Modifier) -> Unit)? = null) {
    val h = p.header
    val hasChoices = h.gone == null && h.name.text.isNotBlank()
    val own = remember { atlas.PaneBounds() }
    if (page != null) Column(modifier.boundsFor(own).fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) { page(Modifier.weight(1f)); News(p) }
    else Column(modifier.boundsFor(own).fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
        TopBar(
            onBack = if (where.room == Room.One) ({ does.back() }) else null,
            leading = { NameBlock(p, Modifier.focusPlace(ui), onName = { if (hasChoices) does.choices() else ui.openDetails() }) },
            keys = {
                if (h.gone == null && ui.offers(PaneContent.Terminal)) IconKey(AtlasIcon.Terminal, { if (ui.pane == PaneContent.Terminal) does.closePane() else does.openPane(PaneContent.Terminal) }, label = WordsTalkFrame.iconTerminal,
                    lit = ui.pane == PaneContent.Terminal)
                IconKey(AtlasIcon.Info, { if (docked) ui.details = !ui.details else ui.openDetails() }, Modifier.focusPlace(ui), label = WordsTalkFrame.aboutSession,
                    lit = docked && ui.details)
            },
        )
        Band(p, Modifier.focusPlace(ui)) { ui.openDetails() }
        WorkStrip(p.work, p.changes.presses, does, ui, apart = p.header.connection != null)
        News(p)
        val notices = listOfNotNull(h.connection?.let { NoteKind.Warning to it }, h.old?.let { NoteKind.Warning to it }, h.gone?.let { NoteKind.Info to it })
        if (notices.isNotEmpty()) Column(Modifier.padding(horizontal = Metrics.screenEdge, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for ((k, w) in notices) Note(k, w)
        }
        BoxWithConstraints(Modifier.weight(1f)) {
            val whole = maxHeight
            Column(Modifier.fillMaxSize()) {
                ChatList(does, p, ui, where.ownerAsks, Modifier.weight(1f))
                // What it stands still for and what is said around the box never take more than about 45% of it: on a short screen or with big
                // text it scrolls in itself, and the chat stays readable.
                val above: @Composable ColumnScope.() -> Unit = {
                    p.stop?.let { s -> Box(Modifier.padding(horizontal = Metrics.screenEdge, vertical = 4.dp)) { StopPanel(s, does) } }
                }
                if (p.chat.helper == null) Box(Modifier.takesTheFoot().padding(bottom = 8.dp)) { BoxArea(p.box, does, where, ui, { does.now() }, p.sendLater, whole * Sizes.BoxShare, above) }
                else Column(Modifier.fillMaxWidth().heightIn(max = whole * Sizes.BoxShare).verticalScroll(rememberScrollState())) { above() }
            }
        }
    }
    // Opened on a sheet from elsewhere (Home's menu): that sheet, once; the core forgets it at once.
    LaunchedEffect(p.sheet) {
        val want = p.sheet ?: return@LaunchedEffect
        when (want) {
            nebrio.talk.SessionSheet.Model, nebrio.talk.SessionSheet.Effort -> ui.sheet = ChangeSheet.Model
            nebrio.talk.SessionSheet.Freedom -> ui.sheet = ChangeSheet.Mode
            nebrio.talk.SessionSheet.Asks -> ui.everyAsk = true
        }
        does.closeSheet()
    }
    LinkDialog(p.chat.link, does)
    WorkSheet(p.work, does, ui)
    AllAsksSheet(p, does, ui)
    AskSheets(p, does, ui)
    PagesFollow(p, does, ui)
    DetailsSheet(p, does, ui, where, docked, own)
    ChangeSheets(p, does, ui)
    ForOneMessage(p, does, ui) { text -> where.copy(WordsTalkFrame.menuCopy, text) }
    // Whatever sheet closes, focus goes back to the key that opened it.
    val anyOpen = (ui.details && !docked) || ui.sheet != null || ui.alwaysFor != null || ui.refuseFor != null || ui.keepPlanningFor != null || ui.everyAsk || ui.workOpen ||
        ui.menuFor != null || ui.attachSheet || p.box.laterChoices || ui.promptsSheet || p.box.walk != null || p.box.laterPick != null || ui.queueMenu != null || ui.confirmHere != null ||
        ui.putBack != null || ui.choices || p.changes.confirmation != null || p.changes.goBackPreview != null || p.chat.link != null
    ReturnFocus(anyOpen, { ui.placeHeld }) { ui.focusPlace }
}

/** A helper's own conversation in the pane beside its session, read only. The session's asks stay in the session's part, once. */
@Composable
internal fun HelperPane(p: ViewedPicture, does: SessionDoes, where: Surroundings, ui: PaneState, modifier: Modifier = Modifier) {
    val alone = p.copy(asks = nebrio.talk.AsksPicture.None)
    Column(modifier.fillMaxSize().testTag("helper-pane")) { ChatList(does, alone, ui, where.ownerAsks, Modifier.weight(1f)) }
    LinkDialog(p.chat.link, does)
    ForOneMessage(alone, does, ui) { text -> where.copy(WordsTalkFrame.menuCopy, text) }
    ReturnFocus(ui.menuFor != null || p.chat.link != null, { ui.placeHeld }) { ui.focusPlace }
}

/** The one place news is said (a polite live region): an ask, a menu, why it stopped, the core's state; never the clock. */
internal fun newsOf(p: ViewedPicture): String {
    val h = p.header
    val a = p.asks
    val st = h.state
    return when {
        h.gone != null -> h.gone!!
        h.connection != null -> h.connection!!
        a.cards.isNotEmpty() -> WordsCommon.sentences(WordsTalkFrame.pickSpoken(WordsHome.stateLine(nebrio.home.SessionStateLine.Kind.YoursNow), a.cards.first().title), if (a.cards.size > 1) nebrio.home.WordsAlerts.widgetOthers(a.cards.size - 1) else null)
        a.menu != null -> WordsTalkFrame.pickSpoken(WordsHome.stateLine(nebrio.home.SessionStateLine.Kind.YoursNow), WordsTalkFrame.shown(a.menu!!.question))
        p.stop != null -> p.stop!!.title
        // At work: what it is doing, without the clock (`spokenState`), so it is said when that changes.
        p.work.working && p.work.spokenState.isNotBlank() -> p.work.spokenState
        else -> st?.let { it.word ?: it.words } ?: ""
    }
}

@Composable
private fun News(p: ViewedPicture) {
    val news = newsOf(p)
    Box(Modifier.size(1.dp).semantics { liveRegion = LiveRegionMode.Polite; contentDescription = news })
}

/** The session's name (it opens the session's choices, rename first) and where it is. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun NameBlock(p: ViewedPicture, modifier: Modifier, onName: () -> Unit) {
    val c = Atlas.colors
    val t = Atlas.type
    val h = p.header
    val (source, press) = rememberPress()
    val name = h.pendingName ?: WordsTalkFrame.shown(h.name)
    Column(
        modifier.heightIn(min = Atlas.target).testTag(SessionTags.name)
            .focusFrame(press.focused)
            .combinedClickable(source, null, onClickLabel = WordsTalkFrame.sessionChoices, role = Role.Button, onClick = onName)
            .semantics(mergeDescendants = true) { heading(); contentDescription = h.spoken },
        verticalArrangement = Arrangement.Center,
    ) {
        Text(name.ifBlank { h.server }, style = t.title)
        if (h.where.isNotBlank()) Text(h.where, style = t.body, color = c.second)
    }
}

/** The look's mark for the core's state (the state itself and its words are the core's, as on Home's card). */
internal fun bandState(k: SessionStateLine.Kind?): WorkState = when (k) {
    SessionStateLine.Kind.YoursNow -> WorkState.Ask
    SessionStateLine.Kind.Working -> WorkState.Run
    SessionStateLine.Kind.HeldBack -> WorkState.Wait
    SessionStateLine.Kind.Ended -> WorkState.End
    SessionStateLine.Kind.Failed -> WorkState.Err
    SessionStateLine.Kind.Review -> WorkState.Review
    SessionStateLine.Kind.Stopped -> WorkState.Stopped
    SessionStateLine.Kind.OutOfReach -> WorkState.Off
    SessionStateLine.Kind.Resting, SessionStateLine.Kind.Unknown, null -> WorkState.Idle
}

/** The band of state under the bar: the state, memory, mode, model, effort and more; it opens what it says in full. */
@Composable
private fun Band(p: ViewedPicture, modifier: Modifier, onOpen: () -> Unit) {
    val c = Atlas.colors
    val h = p.header
    val line = h.state
    val st = bandState(line?.kind)
    val (source, press) = rememberPress()
    Box(
        modifier.fillMaxWidth().heightIn(min = Atlas.target).testTag(SessionTags.band).focusFrame(press.focused)
            .combinedClickable(source, null, onClickLabel = WordsTalkFrame.aboutSession, role = Role.Button, onClick = onOpen),
    ) {
        // The line at the top as the person chose it (the core's band): in their order, each with its short key and
        // said whole; the state first wherever it was put, with its mark. What only this session has to say follows.
        StatusBand(Modifier.heightIn(min = Atlas.target)) {
            h.band.forEachIndexed { i, item ->
                if (i > 0) BandDivider()
                val said = Modifier.semantics { contentDescription = item.spoken }
                when (item.part) {
                    nebrio.manage.BandPart.State -> Row(said, horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        // The tag alone says the state; beside it stands only what it doesn't say: what for.
                        StateTag(st, short = true); h.stateSays?.let { BandFact(null, it, valueColor = c.second) }
                    }
                    nebrio.manage.BandPart.Freedom -> h.mode?.let { nebrio.screens.parts.ModeNamed(it, item.value, said) } ?: BandFact(null, item.value, said)
                    // After its key "Memory" the share alone: "58%"; heard whole, in the core's words.
                    nebrio.manage.BandPart.Memory -> BandFact(item.short.ifBlank { null }, item.brief.ifBlank { item.value }, said)
                    else -> BandFact(item.short.ifBlank { null }, item.value, said)
                }
            }
            h.control?.let { BandDivider(); BandFact(null, it, valueColor = c.yoursNow) }
            h.pendingWords?.let { BandDivider(); BandFact(null, it, valueColor = c.second) }
        }
    }
}

/** How much of its memory is used, as short as the core says it: "58%", "about 58%". */
internal fun memoryBrief(u: nebrio.talk.MemoryPicture): String? =
    u.percent?.let { nebrio.talk.Words.memoryBrief(it, certain = u.memory == nebrio.talk.Words.memoryShare(it, true)) }

/** A link pressed in the chat or the terminal: nothing opens before the whole address and the real site are seen. */
@Composable
private fun LinkDialog(l: LinkCheck?, does: SessionDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    Dialog(l != null, { does.chat.cancelLink() }, title = WordsTalkFrame.linkTitle) {
        if (l != null) {
            Text(WordsTalkFrame.linkTitle, style = t.title, heading = true)
            Text(WordsTalkFrame.linkWhole, style = t.body, color = c.quiet)
            Text(l.url.let { (l.target as? LinkTarget.Web)?.whole ?: (l.target as? LinkTarget.OnComputer)?.whole ?: it }, style = codeStyle(CodeKind.Path, big = true))
            when (val target = l.target) {
                is LinkTarget.Web -> {
                    Text(WordsTalkFrame.linkSite, style = t.body, color = c.quiet)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(target.registrable, style = t.title, color = c.words)
                        if (target.site != target.registrable) Text(target.site, style = codeStyle(CodeKind.Path), color = c.second)
                    }
                    target.shownHost?.let { LabelValue(WordsTalkFrame.linkShown, it, valueColor = c.yoursNow) }
                    target.notTheSite?.let { Note(NoteKind.Warning, WordsTalkFrame.linkNotSite, body = it) }
                    if (target.plain) Text(WordsTalkFrame.linkPlain, color = c.yoursNow)
                }
                is LinkTarget.OnComputer -> Text(WordsTalkFrame.linkComputer, color = c.second)
                else -> Unit
            }
            PressNote(l.press)
            nebrio.screens.parts.Answers(
                no = { Button(WordsPairing.cancel, { does.chat.cancelLink() }, Modifier.fillMaxWidth()) },
                yes = { Button(WordsHome.open, { does.chat.openLink() }, Modifier.fillMaxWidth(), kind = ButtonKind.Main, icon = AtlasIcon.External,
                    enabled = l.target is LinkTarget.Web || l.target is LinkTarget.OnComputer, busy = l.press == Press.OnItsWay) },
            )
        }
    }
}

