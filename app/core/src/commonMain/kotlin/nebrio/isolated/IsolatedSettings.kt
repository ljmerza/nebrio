package nebrio.isolated

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.*
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.Feature
import nebrio.model.connection.ServerView
import nebrio.model.schedules.ScheduleWhat.Start.Sealed
import nebrio.model.sealed.*
import nebrio.model.wire.*
import nebrio.platform.Ticker
import nebrio.sending.Announced
import nebrio.talk.Offer
import nebrio.talk.Visible

object WordsIsolatedSettings {
    const val title = "Isolated sessions"
    const val limit = "Most at once, started by command"
    const val limitSays = "Any more wait in line. Those you start from a device don't count."
    fun limit(l: SealedLimit) = when (l) { is SealedLimit.UpTo -> "${l.count}"; SealedLimit.NoLimit -> "No limit"; is SealedLimit.Unrecognised -> WordsIsolated.setByNewer }
    const val noLimitAsk = "Remove the limit?"
    const val noLimitYes = "Remove limit"
    const val note = "What agents are told about isolated sessions"
    fun note(n: IsolatedNote) = when (n) { IsolatedNote.NotTold -> "Nothing"; IsolatedNote.MayOffer -> "That they may offer one"; IsolatedNote.Always -> "To always use one"; IsolatedNote.Unknown -> WordsIsolated.setByNewer }
    fun noteSays(n: IsolatedNote) = when (n) { IsolatedNote.NotTold -> "Agents aren't told about isolated sessions."; IsolatedNote.MayOffer -> "An agent may ask whether you want to start one."
        IsolatedNote.Always -> "When Claude Code starts a sub-agent that could change something, an isolated session does that work instead, without asking you. Sub-agents that only read aren't affected, and inside an isolated session nothing changes."; IsolatedNote.Unknown -> "Choose one of these, or leave it as the newer app has set it." }
    const val noteAsk = "Always use isolated sessions?"
    const val noteYes = "Always use"
    /** What "always" can't catch, for as long as it is on: the same words as the question before it (TS-137). */
    const val cantCatch = "It can't catch an agent that does the work itself, the agents of a workflow, a skill that starts agents of its own, or a Claude Code started with its own switches for leaving settings out. For a sub-agent in the background, Claude Code also shows that sub-agent's own words; Nebrio's record stands beside them, and that one counts."
    const val notCodex = "Doesn't apply to Codex: its sub-agents run as before."
    const val workflows = "Workflows that agents write"
    const val workflowsSays = "A workflow starts its agents by itself, on your computer and not isolated."
    fun workflows(w: IsolatedWorkflows) = when (w) { IsolatedWorkflows.Ask -> "Ask me each time"; IsolatedWorkflows.Off -> "None"; IsolatedWorkflows.Unknown -> WordsIsolated.setByNewer }
    const val workflowsAsk = "Allow agents to write workflows?"
    const val workflowsYes = "Ask me each time"
    const val fromNow = "Applies to new sessions."
    const val noInternet = "No internet for those that agents start"
    const val noInternetSays = "No list and no preset they name changes that. What you start yourself has the reach you give it."
    const val presets = "Presets"
    const val lists = "Lists of sites"
    const val agentsMay = "Agents may use it on their own"
    const val agentsMayNot = "For you alone"
    const val widerAsk = "Allow agents to do this without asking?"
    const val widerYes = "Allow"
    const val copiesAsk = "Delete old copies automatically?"
    const val copiesYes = "Turn on"
    const val saved = "Saved."
    const val stale = "Not saved: this was changed meanwhile. Your version is still here. Check the current one, then save."
    const val takeNew = "Show current version"
    const val most = "Longest time limit an agent may set"
    const val old = "Delete finished copies"
    const val oldOn = "Copies whose work was applied, or that changed nothing. Others stay."
    const val nameWrong = "The name takes one line, 1 to ${nebrio.model.common.Limits.PRESET_NAME} characters."
    const val nameTaken = "There is one with this name already."
    const val listEmpty = "Add a site first."
    const val putBack = "Restore the original"
    const val remove = "Remove"
    const val putBackAsk = "Restore the original?"
    const val removed = "Removed."
    const val removeAsk = "Remove it?"
    fun removeSays(name: String, uses: List<String>) = "“$name” is removed for good." + if (uses.isEmpty()) "" else " ${nebrio.home.WordsHome.names(uses.map { "“$it”" })} can't be used without it."
    fun putBackSays(name: String) = "“$name” goes back to the version that came with Nebrio. Your changes are lost."
    fun setBy(s: StartedBy?) = when (s) { null -> "Comes with Nebrio"; is StartedBy.Device -> "Set on ${Visible.line(s.deviceName)}"; else -> "Set at the computer" }
    const val unknown = "This contains something from a newer app. Change it there."
    fun kept(n: Int, bytes: Long) = if (n == 0) "No copy is kept." else "${WordsCommon.plural(n.toLong(), "copy", "copies")}, ${WordsCommon.size(bytes)}"
    fun packages(p: KeptRoom.Packages) = if (p.count == 0) "No package is kept." else "${WordsCommon.plural(p.count.toLong(), "package")}, ${WordsCommon.size(p.bytes)} of at most ${WordsCommon.size(p.mostBytes)}"
    const val packagesAsk = "Delete the kept packages?"
    const val fetchOnly = "may fetch there, not send"
    const val open = "may fetch and send there"
    const val howUnknown = "a newer app can say how"
    const val never = "Never"
    const val notMore = "There are more copies than are shown here."
}

/** None of a [SettingOf]'s choices is [chosen]: it is set to what only a newer server knows. */
@Immutable data class ChoiceOf<T>(val value: T, val label: String, val says: String, val chosen: Boolean, /** false: shown, with [says] telling why not. */ val can: Boolean = true)
@Immutable data class SettingOf<T>(val title: String, val says: String, val now: String, val choices: List<ChoiceOf<T>>, val offer: Offer, val press: Press, val spoken: String)
@Immutable data class PresetLine(val presetId: String, val name: String, val says: String, val forFolder: String?, val agentsMay: Boolean, val agents: String, val setBy: String, val broken: String?, val edit: Offer, val remove: Offer, val press: Press)
@Immutable data class ListedPlace(val name: String, val how: String, val warns: List<String>)
@Immutable data class PlaceListLine(val listId: String, val name: String, val forFolder: String?, val places: List<ListedPlace>, val agentsMay: Boolean, val agents: String, val setBy: String, val edit: Offer, val remove: Offer, val removeLabel: String, val press: Press)
@Immutable data class PresetEditing(val presetId: String, val name: String, val forFolder: String?, val agentsMay: Boolean, val readFolders: List<String>, val form: IsolatedForm, val save: Offer, val press: Press, val takeNew: String?,
    /** What the refusal in [press] is about: mark that field. Gone with the next change. */ val wrongAt: FormField? = null)
@Immutable data class ListEditing(val listId: String, val name: String, val forFolder: String?, val agentsMay: Boolean, val places: List<ListedPlace>, val placeWrong: String?, val save: Offer, val press: Press, val takeNew: String?, /** As [PresetEditing.wrongAt]. */ val wrongAt: FormField? = null)
@Immutable data class CopyLine(val sessionId: SessionId, val name: nebrio.model.common.ShortText, val project: String, val size: String, val work: String, val ended: String?, /** Goes with the others, by one yes. */ val together: Boolean, /** By itself, after a question of its own. */ val discard: Offer, val press: Press)
/** [Done]: judged by where the work is, never by age. Only those of [Done] go by one yes. */
@Immutable data class CopyGroup(val kind: Kind, val title: String, val copies: List<CopyLine>) { enum class Kind { Done, Only, InUse } }
@Immutable data class RoomPicture(/** Empty ones aren't there. */ val groups: List<CopyGroup>, val total: String, val throwAll: Offer, val throwLabel: String?, val throwPress: Press, val packages: String, val emptyPackages: Offer, val packagesPress: Press, val readAt: String, val more: String?)
@Immutable data class IsolatedSettingsPicture(val title: String, val serverName: String, val state: String?, val limit: SettingOf<Int?>?, val note: SettingOf<IsolatedNote>?, val agentsNoInternet: FormSwitch?, val noInternetPress: Press,
    val presets: List<PresetLine>?, val lists: List<PlaceListLine>?, val add: Offer, val agentsMost: SettingOf<Int>?, val oldCopies: SettingOf<Int?>?, val editing: PresetEditing?, val editingList: ListEditing?, val room: RoomPicture?, val roomSays: String?, val question: YesQuestion?,
    /** While isolated sessions are always used, else null. */ val always: AlwaysPicture? = null,
    /** null: a server that doesn't count. */ val sizes: SizesPicture? = null)
/** Disk and memory: the two sizes, and how the computer stands ([free], [memory], [says]: null until it said so). */
@Immutable data class SizesPicture(val title: String, val disk: SettingOf<RoomSize>, val memorySize: SettingOf<RoomSize>, val free: String?, val memory: String?, /** The memory is that of Docker's own machine. */ val ownMachine: String?, val says: String?, val enough: Boolean)
/** What stands beside "always" for as long as it is on. [workflows] null: the server doesn't say how they are set. */
@Immutable data class AlwaysPicture(val cantCatch: String, val codex: String, val workflows: SettingOf<IsolatedWorkflows>?)

/** One server's settings about isolated sessions. Every part is there only where the server knows it. */
class IsolatedSettings internal constructor(private val link: ServerLink, val server: ServerKey, private val ticker: Ticker, private val newId: () -> String, parent: CoroutineScope) : ScreenMind(parent) {
    /** Being written; [basedOn] is the revision the person saw, and stays until they looked again (TS-65). */
    private data class P(val id: String, val name: String, val folder: String?, val agents: Boolean, val what: Sealed, val basedOn: String)
    private data class L(val id: String, val name: String, val folder: String?, val agents: Boolean, val places: List<String>, val basedOn: String, val wrong: String? = null)
    private data class S(val preset: P? = null, val list: L? = null, val room: KeptRoom? = null, val roomSays: String? = null, val stale: Boolean = false, val wrongAt: FormField? = null, val stands: IsolatedRoom? = null)
    private val st = MutableStateFlow(S())
    private val doing = Doing(scope, link, server)
    private val view = link.viewOrNull(server)
    val picture: StateFlow<IsolatedSettingsPicture> = combine(view, st, doing.presses, doing.question, ticker.now) { v, s, _, q, now -> draw(v, s, q, now) }.stateIn(scope, SharingStarted.Eagerly, draw(view.value, st.value, null, ticker.now.value))

    init {
        // How the computer stands, for as long as the page is open (PROTOCOL §11.20). One that fails leaves the last numbers, and the next asks again.
        scope.launch {
            var last: LocalAt? = null
            combine(view, ticker.now) { v, now -> (v?.live == true && Feature.IsolatedRoom in v.picture?.facts?.features.orEmpty()) to now }.collect { (can, now) ->
                if (!can || last?.let { now - it < STANDS_EVERY } == true) return@collect
                last = now; ticker.at(now + STANDS_EVERY)
                launch { (link.act(server) { id, y -> ReadIsolatedRoom(id, y) } as? Acted.Ok)?.let { a -> st.update { it.copy(stands = a.value) } } }
            }
        }
    }

    private val W get() = WordsIsolatedSettings
    private fun choices() = view.value?.picture?.isolatedChoices
    /** The switch for the internet; null: a server without it. */
    private fun internet() = view.value?.picture?.settings?.isolatedInternet
    private fun has(f: Feature) = f in view.value?.picture?.facts?.features.orEmpty()
    private fun ask(title: String, yes: String) = { _: nebrio.model.common.Confirmation -> Triple(title, yes, WordsCommon.keepAsIs) }

    // ---- the three settings

    /** null: no limit, after the server's question. */
    fun limit(n: Int?) { if (picture.value.limit?.offer?.can == true && (n == null || n in SealedLimit.Places)) doing.go("limit", { W.saved }, ask(W.noLimitAsk, W.noLimitYes)) { c -> link.act(server, c) { id, y -> SetSealedLimit(id, if (n == null) SealedLimit.NoLimit else SealedLimit.UpTo(n), y) } } }
    fun note(n: IsolatedNote) { if (picture.value.note?.offer?.can == true && n != IsolatedNote.Unknown) doing.go("note", { W.saved + " " + W.fromNow }, ask(W.noteAsk, W.noteYes)) { c -> link.act(server, c) { id, y -> SetIsolatedNote(id, n, confirmed = y) } } }
    /** What agents' own workflows do while isolated sessions are always used. Taking them away asks nothing; giving them back does. */
    fun workflows(w: IsolatedWorkflows) { if (w != IsolatedWorkflows.Unknown && picture.value.always?.workflows?.offer?.can == true) doing.go("workflows", { W.saved + " " + W.fromNow }, ask(W.workflowsAsk, W.workflowsYes)) { c -> link.act(server, c) { id, y -> SetIsolatedNote(id, IsolatedNote.Always, w, y) } } }
    fun agentsNoInternet(on: Boolean) { if (picture.value.agentsNoInternet?.offer?.can == true) doing.go("noInternet", { W.saved }, ask(W.noInternet, WordsCommon.keepAsIs)) { c -> link.act(server, c) { id, y -> ChangeSetting(id, Announced.AgentsNoInternet, on, y) } } }

    /** One of the two sizes; it asks for no yes, and what runs keeps the memory it has. */
    fun disk(s: RoomSize) { if (picture.value.sizes?.disk?.choices?.any { it.value == s && !it.chosen } == true && picture.value.sizes?.disk?.offer?.can == true) size("disk", RoomChange.Disk(s)) }
    fun memory(s: RoomSize) { if (picture.value.sizes?.memorySize?.choices?.any { it.value == s && !it.chosen && it.can } == true && picture.value.sizes?.memorySize?.offer?.can == true) size("memory", RoomChange.Memory(s)) }
    private fun size(key: String, c: RoomChange) = doing.go(key, { _: Any? -> W.saved }, ask("", "")) { y -> link.act(server, y) { id, ok -> SetIsolatedRoom(id, c, ok) } }

    // ---- presets and lists

    private fun change(key: String, basedOn: String, c: ChoicesChange, title: String, yes: String, done: String = W.saved, after: () -> Unit = {}) =
        doing.go(key, { done }, ask(title, yes), ended = { a -> if (a is Acted.Ok) after() else if (a is Acted.Refused && a.refusal.cause == nebrio.model.common.Refusal.Cause.Stale) { st.update { it.copy(stale = true) }; doing.put(key, Press.Refused(W.stale, false)) } else if (a is Acted.Refused && key == "save") st.update { it.copy(wrongAt = FormField.of(a.refusal.field)) } }) { y -> link.act(server, y) { id, ok -> ChangeIsolatedChoices(id, basedOn, c, ok) } }
    fun agentsMost(minutes: Int) { val c = choices() ?: return; if (minutes in 1..IsolatedLimits.MINUTES_MOST && picture.value.agentsMost?.offer?.can == true) change("most", c.revision, ChoicesChange.AgentsMostMinutes(minutes), W.widerAsk, W.widerYes) }
    /** null: never by themselves. */
    fun oldCopies(days: Int?) { val c = choices() ?: return; if ((days == null || days in 1..OLD_COPIES_MOST) && picture.value.oldCopies?.offer?.can == true) change("old", c.revision, ChoicesChange.OldCopies(days), W.copiesAsk, W.copiesYes) }

    fun newPreset(forFolder: String? = null) { val c = choices() ?: return; edit { S(P("ps-" + newId(), "", forFolder, false, Sealed(IsolatedStart.Internet, emptyList(), emptyList(), more = SealedStartMore(minutes = IsolatedLimits.MINUTES)).let { w -> if (internet() == false) IsolatedStart.reach(w, IsolatedReach.NoInternet) else w }, c.revision), null, it.room, it.roomSays) } }
    fun editPreset(id: String) { val c = choices() ?: return; val p = c.presets.firstOrNull { it.presetId == id } ?: return; if (picture.value.presets?.firstOrNull { it.presetId == id }?.edit?.can == true) edit { S(P(p.presetId, p.name, p.forFolder, p.agentsMay, IsolatedStart.notPreset(IsolatedStart.preset(p)), c.revision), null, it.room, it.roomSays) } }
    fun newList(forFolder: String? = null) { val c = choices() ?: return; edit { S(null, L("ls-" + newId(), "", forFolder, false, emptyList(), c.revision), it.room, it.roomSays) } }
    fun editList(id: String) { val c = choices() ?: return; val l = c.lists.firstOrNull { it.listId == id } ?: return; edit { S(null, L(l.listId, l.name, l.forFolder, l.agentsMay, l.places.map { it.name }, c.revision), it.room, it.roomSays) } }
    /** Anything changed: a question about how it was goes. */
    private fun edit(f: (S) -> S) { st.update { f(it).copy(wrongAt = null) }; doing.no(); doing.clear("save") }
    private fun preset(f: (Sealed) -> Sealed) = edit { s -> s.copy(preset = s.preset?.let { it.copy(what = f(it.what)) }) }

    fun name(t: String) = edit { s -> s.copy(preset = s.preset?.copy(name = t), list = s.list?.copy(name = t)) }
    /** null: for every project. */
    fun forFolder(path: String?) = edit { s -> s.copy(preset = s.preset?.copy(folder = path), list = s.list?.copy(folder = path)) }
    fun agentsMay(on: Boolean) = edit { s -> s.copy(preset = s.preset?.copy(agents = on), list = s.list?.copy(agents = on)) }
    fun reach(r: IsolatedReach) { if (picture.value.editing?.form?.offerOf(r)?.can == true) preset { IsolatedStart.reach(it, r) } }
    fun minutes(n: Int) { if (n in 1..IsolatedLimits.MINUTES_MOST) preset { IsolatedStart.more(it) { m -> m.copy(minutes = n) } } }
    fun finish(minutes: Int?) = preset { IsolatedStart.more(it) { m -> m.copy(finish = if (minutes == null) SealedFinish.Never else SealedFinish.After(minutes)) } }
    fun onCopy(on: Boolean) { if (picture.value.editing?.form?.onCopy?.offer?.can == true) preset { IsolatedStart.onCopy(it, on) } }
    fun cleanStart(on: Boolean, withoutProject: Boolean = false) { if (picture.value.editing?.form?.cleanStart?.offer?.can == true) preset { IsolatedStart.clean(it, if (!on) SealedLess.Clean.No else if (withoutProject) SealedLess.Clean.ProjectLeftOutToo else SealedLess.Clean.OwnLeftOut) } }
    fun browser(on: Boolean) { if (picture.value.editing?.form?.browser?.offer?.can == true) preset { IsolatedStart.more(it) { m -> m.copy(browser = on) } } }
    /** Which of the two images. */
    fun image(i: SealedImage) { if (picture.value.editing?.form?.images?.firstOrNull { it.image == i }?.offer?.can == true) preset { IsolatedStart.image(it, i) } }
    fun readFolder(path: String, on: Boolean) = preset { it.copy(readFolders = if (on) (it.readFolders + path).distinct().take(IsolatedLimits.READ_FOLDERS) else it.readFolders - path) }
    fun list(id: String, on: Boolean) = preset { IsolatedStart.list(it, id, on) }
    /** Adds a place to the preset or the list being written; what is wrong with it is said and nothing added. */
    fun addPlace(name: String): String? {
        val n = name.trim().lowercase(); val s0 = st.value
        val wrong = IsolatedStart.wrongName(n) ?: s0.list?.let { IsolatedStart.tooManyNames(it.places, n, IsolatedLimits.NAMES_IN_A_LIST) } ?: s0.preset?.let { IsolatedStart.tooManyNames(it.what.less?.places?.names.orEmpty(), n, IsolatedLimits.NAMES_IN_A_START) }
        edit { s -> if (wrong != null) s.copy(list = s.list?.copy(wrong = wrong)) else s.copy(list = s.list?.let { it.copy(places = (it.places + n).distinct(), wrong = null) }, preset = s.preset?.let { it.copy(what = IsolatedStart.places(it.what) { p -> p.copy(names = (p.names + n).distinct()) }) }) }
        return wrong
    }
    fun removePlace(name: String) = edit { s -> s.copy(list = s.list?.let { it.copy(places = it.places - name, wrong = null) }, preset = s.preset?.let { it.copy(what = IsolatedStart.places(it.what) { p -> p.copy(names = p.names - name) }) }) }
    fun closeEditing() = edit { it.copy(preset = null, list = null, stale = false) }
    /** The person has seen how it stands now: what they wrote may replace it. */
    fun takeNew() { val c = choices() ?: return; edit { s -> s.copy(preset = s.preset?.copy(basedOn = c.revision), list = s.list?.copy(basedOn = c.revision), stale = false) } }
    fun save() {
        val p = picture.value; val s = st.value; val shut = { st.update { it.copy(preset = null, list = null, stale = false) } }
        s.preset?.takeIf { p.editing?.save?.can == true }?.let { e -> val w = e.what; change("save", e.basedOn, ChoicesChange.PutPreset(e.id, e.name.trim(), e.folder, PresetWhat(w.network, w.readFolders, w.onCopy, w.less, w.more?.minutes, w.more?.finish, w.more?.browser, w.more?.image), e.agents), W.widerAsk, W.widerYes, after = shut) }
        s.list?.takeIf { p.editingList?.save?.can == true }?.let { e -> change("save", e.basedOn, ChoicesChange.PutList(e.id, e.name.trim(), e.folder, e.places, e.agents), W.widerAsk, W.widerYes, after = shut) }
    }
    fun removePreset(id: String) {
        val c = choices() ?: return; val p = c.presets.firstOrNull { it.presetId == id } ?: return; if (picture.value.presets?.firstOrNull { it.presetId == id }?.remove?.can != true) return
        first("preset-$id", W.removeAsk, W.removeSays(Visible.line(p.name), emptyList()), W.remove) { change("preset-$id", c.revision, ChoicesChange.RemovePreset(id), W.removeAsk, W.remove, W.removed) }
    }
    fun removeList(id: String) {
        val c = choices() ?: return; val l = c.lists.firstOrNull { it.listId == id } ?: return; if (picture.value.lists?.firstOrNull { it.listId == id }?.remove?.can != true) return
        val back = l.kind == PlaceList.Kind.Packages || l.kind == PlaceList.Kind.ProjectCode
        first("list-$id", if (back) W.putBackAsk else W.removeAsk, if (back) W.putBackSays(Visible.line(l.name)) else W.removeSays(Visible.line(l.name), c.presets.filter { id in it.what.less?.places?.lists.orEmpty() }.map { Visible.line(it.name) }), if (back) W.putBack else W.remove) { change("list-$id", c.revision, ChoicesChange.RemoveList(id), W.widerAsk, W.widerYes, if (back) W.saved else W.removed) }
    }
    private fun first(key: String, asks: String, says: String, yes: String, then: () -> Unit) { if (!doing.of(key).busy) doing.keeper.onceAgreed(YesQuestion(asks, says, null, null, emptyList(), yes, WordsCommon.keepAsIs)) { then() } }

    // ---- old copies and packages

    /** Looks at every copy now. */
    fun readRoom() { if (has(Feature.IsolatedKept)) doing.go<KeptRoom>("room", { "" }, ask("", ""), ended = { a -> if (a is Acted.Ok) st.update { it.copy(room = a.value, roomSays = null) } else st.update { it.copy(roomSays = (doing.of("room") as? Press.Refused)?.says ?: nebrio.talk.WordsTalkPages.notRead) } }) { c -> link.act(server, c) { id, y -> ReadKeptRoom(id, y) } } }
    /** Those that aren't needed any more, by one yes: never one whose work isn't back or can't be told (TS-81). */
    fun throwTogether() {
        val r = st.value.room ?: return; if (picture.value.room?.throwAll?.can != true) return
        kept("together", r, KeptDiscard.Copies(r.copies.filter { it.mayGoTogether }.map { it.sessionId }), WordsIsolated.throwAsk, WordsIsolated.throwYes)
    }
    fun emptyPackages() { val r = st.value.room ?: return; if (picture.value.room?.emptyPackages?.can == true) kept("packages", r, KeptDiscard.Packages, W.packagesAsk, WordsIsolated.emptyPackages) }
    private fun kept(key: String, r: KeptRoom, what: KeptDiscard, title: String, yes: String) = doing.go<KeptDiscarded>(key, { WordsIsolated.freed(it) }, ask(title, yes), ended = { readRoom() }) { c -> link.act(server, c) { id, y -> DiscardKept(id, r.revision, what, y) } }
    /** One by itself, after the server's own question about what is lost. */
    fun throwOne(id: SessionId) { if (picture.value.room?.groups?.flatMap { it.copies }?.firstOrNull { it.sessionId == id }?.discard?.can == true) doing.go("copy-${id.value}", { WordsIsolated.discarded }, ask(WordsIsolated.discardAsk, WordsIsolated.discardYes), ended = { if (it is Acted.Ok) readRoom() }) { c -> link.act(server, c) { rid, y -> DiscardSealedWork(rid, id, y) } } }

    fun yes() = doing.yes()
    fun no() = doing.no()

    // ---- drawn

    private fun draw(v: ServerView?, s: S, q: YesQuestion?, now: LocalAt): IsolatedSettingsPicture {
        val doing = doing.still()
        val name = v?.name ?: WordsCommon.theServer; val f = v?.picture?.facts?.features.orEmpty(); val set = v?.picture?.settings; val live = v?.live == true
        fun act(key: String): Offer = if (!live) Offer.no(WordsCommon.notConnected(name)) else if (doing.of(key).busy) Offer(false, null) else Offer.Yes
        fun <T> setting(key: String, title: String, says: String, nowSays: String, c: List<ChoiceOf<T>>) = SettingOf(title, says, nowSays, c, act(key), doing.of(key), "$title: $nowSays. $says")
        val limit = set?.sealedLimit?.let { l -> setting("limit", W.limit, W.limitSays, W.limit(l), SealedLimit.Places.map { n -> ChoiceOf<Int?>(n, "$n", "", (l as? SealedLimit.UpTo)?.count == n) } + ChoiceOf<Int?>(null, W.limit(SealedLimit.NoLimit), "", l == SealedLimit.NoLimit)) }
        val note = set?.isolatedNote?.let { n -> setting("note", W.note, W.fromNow, W.note(n), listOf(IsolatedNote.NotTold, IsolatedNote.MayOffer, IsolatedNote.Always).map { ChoiceOf(it, W.note(it), W.noteSays(it), it == n) }) }
        val always = if (set?.isolatedNote != IsolatedNote.Always) null else AlwaysPicture(W.cantCatch, W.notCodex, set.isolatedWorkflows?.let { w ->
            setting("workflows", W.workflows, W.workflowsSays, W.workflows(w), listOf(IsolatedWorkflows.Ask, IsolatedWorkflows.Off).map { ChoiceOf(it, W.workflows(it), "", it == w) }) })
        val none = set?.agentsNoInternet?.takeIf { Feature.SealedLess in f }?.let { FormSwitch(W.noInternet, W.noInternetSays, it, act("noInternet")) }
        val c = v?.picture?.isolatedChoices?.takeIf { Feature.IsolatedChoices in f }
        val presets = c?.presets?.map { p -> val known = IsolatedStart.known(IsolatedStart.preset(p)); val a = act("preset-${p.presetId}")
            PresetLine(p.presetId, Visible.line(p.name), IsolatedStart.says(p.what, c), p.forFolder?.let(Visible::line), p.agentsMay, if (p.agentsMay) W.agentsMay else W.agentsMayNot, W.setBy(p.setBy), p.broken?.let(Visible::line), if (!a.can || known) a else Offer.no(W.unknown), a, doing.of("preset-${p.presetId}")) }
        val lists = c?.lists?.map { l -> val a = act("list-${l.listId}"); val came = l.kind == PlaceList.Kind.Packages || l.kind == PlaceList.Kind.ProjectCode
            PlaceListLine(l.listId, Visible.line(l.name), l.forFolder?.let(Visible::line), l.places.map(::place), l.agentsMay, if (l.agentsMay) W.agentsMay else W.agentsMayNot, W.setBy(l.setBy), a, if (came && l.setBy == null) Offer(false, null) else a, if (came) W.putBack else W.remove, doing.of("list-${l.listId}")) }
        val most = c?.let { x -> setting("most", W.most, "", WordsCommon.duration(x.agentsMostMinutes * 60L), (IsolatedStart.Minutes + x.agentsMostMinutes).distinct().sorted().map { ChoiceOf(it, WordsCommon.duration(it * 60L), "", it == x.agentsMostMinutes) }) }
        val old = c?.takeIf { Feature.IsolatedKept in f }?.let { x -> setting("old", W.old, W.oldOn, WordsIsolated.oldCopies(x.oldCopiesAfterDays), (OldCopies + x.oldCopiesAfterDays).distinct().sortedBy { it ?: 0 }.map { ChoiceOf(it, if (it == null) W.never else WordsCommon.plural(it.toLong(), "day"), "", it == x.oldCopiesAfterDays) }) }
        fun save(blocked: String?): Offer = if (s.stale) Offer.no(W.stale) else if (blocked != null) Offer.no(blocked) else act("save")
        fun nameWrong(n: String, id: String, others: List<Pair<String, String>>): String? { val t = n.trim(); return if (t.isEmpty() || t.length > nebrio.model.common.Limits.PRESET_NAME || t.any { it == '\n' } || t.codePoints().anyMatch { Visible.hidden(it) }) W.nameWrong else if (others.any { it.first != id && it.second.equals(t, true) }) W.nameTaken else null }
        val editing = s.preset?.let { e ->
            val form = IsolatedStart.form(e.what, f, c, e.folder, Offer.Yes, true, images = v?.picture?.sealedStatus?.images, internet = set?.isolatedInternet, server = name)
            PresetEditing(e.id, e.name, e.folder, e.agents, e.what.readFolders, form.copy(presets = emptyList()), save(nameWrong(e.name, e.id, c?.presets.orEmpty().map { it.presetId to it.name }) ?: form.namesWrong ?: form.fixed), doing.of("save"), if (s.stale) W.takeNew else null, s.wrongAt)
        }
        val editingList = s.list?.let { e ->
            val known = c?.lists?.flatMap { it.places }.orEmpty().associateBy { it.name }
            ListEditing(e.id, e.name, e.folder, e.agents, e.places.map { n -> known[n]?.let(::place) ?: ListedPlace(IsolatedStart.shown(n), "", emptyList()) }, e.wrong, save(nameWrong(e.name, e.id, c?.lists.orEmpty().map { it.listId to it.name }) ?: if (e.places.isEmpty()) W.listEmpty else null), doing.of("save"), if (s.stale) W.takeNew else null, s.wrongAt)
        }
        val room = s.room?.takeIf { Feature.IsolatedKept in f }?.let { r -> val may = r.copies.filter { it.mayGoTogether }
            RoomPicture(groups(r) { k -> val key = "copy-${k.sessionId.value}"; CopyLine(k.sessionId, k.name, Visible.line(k.real), WordsCommon.size(k.bytes), WordsIsolated.copyWork(k.work), k.endedAt?.let { WordsCommon.ago(v!!.local(it), now) }, k.mayGoTogether, if (k.work == CopyWork.Running) Offer(false, null) else act(key), doing.of(key)) },
                W.kept(r.copiesTotal, r.copiesBytes), if (may.isEmpty()) Offer(false, null) else act("together"), if (may.isEmpty()) null else WordsIsolated.throwAll(may.size, may.sumOf { it.bytes }), doing.of("together"),
                W.packages(r.packages), if (r.packages.count == 0) Offer(false, null) else act("packages"), doing.of("packages"), WordsCommon.ago(v!!.local(r.readAt), now), if (r.copiesTotal > r.copies.size) W.notMore else null) }
        val stands = s.stands
        val sizes = set?.isolatedRoom?.takeIf { Feature.IsolatedRoom in f }?.let { z ->
            fun choices(offered: List<Int>, now: RoomSize) = (offered.map { RoomSize.UpTo(it) } + RoomSize.NoLimit + now).filter { it !is RoomSize.Unrecognised }.distinct().sortedBy { (it as? RoomSize.UpTo)?.gb ?: Int.MAX_VALUE }
            SizesPicture(WordsIsolated.roomTitle, setting("disk", WordsIsolated.roomDisk, WordsIsolated.roomDiskSays, WordsIsolated.size(z.disk), choices(RoomSize.Disk, z.disk).map { ChoiceOf(it, WordsIsolated.size(it), "", it == z.disk) }),
                setting("memory", WordsIsolated.roomMemory, WordsIsolated.roomMemorySays, WordsIsolated.size(z.memory), choices(RoomSize.Memory, z.memory).map { d ->
                    val fits = stands?.memory?.sizes?.firstOrNull { it.gb == (d as? RoomSize.UpTo)?.gb }?.fits
                    ChoiceOf(d, WordsIsolated.size(d), fits?.let(WordsIsolated::fits).orEmpty(), d == z.memory, fits != 0) }),
                stands?.let { WordsIsolated.diskFree(it.disk.freeBytes, it.disk.keptFreeBytes) }, stands?.let { WordsIsolated.memoryFree(it.memory) }, if (stands?.memory?.ownMachine == true) WordsIsolated.roomOwnMachine else null,
                stands?.says?.takeIf { it.isNotBlank() }?.let(Visible::line), stands?.roomForOne != false) }
        val nothing = sizes == null && limit == null && note == null && none == null && c == null && Feature.IsolatedKept !in f
        return IsolatedSettingsPicture(W.title, name, if (v == null) WordsCommon.forgotten() else if (nothing) WordsCommon.needsUpdating(name) else if (!live) WordsCommon.notConnected(name) else null, limit, note, none, doing.of("noInternet"), presets, lists, if (c == null) Offer(false, null) else act("save"), most, old, editing, editingList, room, s.roomSays, q, always, sizes)
    }
    private fun groups(r: KeptRoom, line: (KeptCopy) -> CopyLine): List<CopyGroup> = r.copies.groupBy { when { it.work == CopyWork.Running -> CopyGroup.Kind.InUse; it.mayGoTogether -> CopyGroup.Kind.Done; else -> CopyGroup.Kind.Only } }.let { by ->
        listOf(CopyGroup.Kind.Done to WordsIsolated.copiesDone, CopyGroup.Kind.Only to WordsIsolated.copiesOnly, CopyGroup.Kind.InUse to WordsIsolated.copiesInUse).mapNotNull { (k, title) -> by[k]?.let { CopyGroup(k, title, it.sortedByDescending { c -> c.bytes }.map(line)) } } }
    private companion object {
        /** While the page is open (PROTOCOL §11.20). */
        const val STANDS_EVERY = 10_000L
        /** A year is as good as never (`old_copies.days`). */
        const val OLD_COPIES_MOST = 365
        /** Days offered: a week, as long as a copy is kept without this; longer than a holiday; a month; a quarter of a year. */
        val OldCopies = listOf<Int?>(null, 7, 14, 30, 90)
    }
    private fun place(p: PlaceList.Place) = ListedPlace(IsolatedStart.shown(p.name), when (p.how) { PlaceList.How.FetchOnly -> W.fetchOnly; PlaceList.How.Open -> W.open; PlaceList.How.Unknown -> W.howUnknown }, p.warns.map { IsolatedStart.warn(p.name, it) })
}
