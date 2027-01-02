package nebrio.manage

import androidx.compose.runtime.Immutable
import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.connection.News
import nebrio.model.accounts.HealthReport
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.Feature
import nebrio.model.setup.EnvItem
import nebrio.model.setup.Level
import nebrio.model.setup.Risk
import nebrio.model.setup.SetupChange
import nebrio.model.setup.SetupFile
import nebrio.model.setup.SetupView
import nebrio.model.wire.ChangeSetup
import nebrio.model.wire.FindPlugins
import nebrio.model.wire.ReadHealth
import nebrio.model.wire.ReadSetup
import nebrio.model.wire.ReadSetupText
import nebrio.model.wire.ServerEvent
import nebrio.model.wire.UndoSetup

/** One row of the setup page, as drawn. [changeable] false says why in [note]. */
data class SetupRow(
    val section: Section,
    val key: String,
    val label: String,
    val value: String?,
    val choices: List<String>,
    val level: String,
    val counts: String?,
    val note: String?,
    val changeable: Boolean,
    val asks: Boolean,
    val spoken: String,
    /** Where it is set, as a value ([level] says it in words); null where there is no such place (plugins, skills, tool servers). */
    val at: nebrio.model.setup.Level? = null,
    /**
     * The value handed back in a change, never shown: a rule's list (`allow`, `ask`, `deny`), a skill's or a
     * tool server's state. [label] or [value] says it in words. null for other rows.
     */
    val handBack: String? = null,
    /** Why this agent has no way to change it at all, said before the person tries; null: it has, or it isn't known. */
    val cannot: String? = null,
    /** What else is told of it: its cost in memory, whether a tool server is signed in, that a switch is for every folder. */
    val more: List<String> = emptyList(),
    /** Its two values where one means off and only one other is offered: drawn as a switch. null: a list of [choices]. */
    val turn: Turn? = null,
) {
    @Immutable data class Turn(val on: String, val off: String)
    enum class Section { Everyday, Settings, Rules, Env, ToolServers, Plugins, Skills }
}

data class SetupPicture(
    val serverName: String,
    val agentName: String,
    val known: Boolean,
    val loading: Boolean,
    val version: String?,
    val account: String?,
    val allowance: AllowanceLine?,
    val rows: List<SetupRow>,
    val files: List<Pair<String, String?>>,
    val leftOut: String?,
    val undo: String?,
    val text: Text?,
    val found: List<String>,
    val note: String?,
    val press: Press,
    val question: YesQuestion?,
    val old: Boolean,
    /** Looking for plugins to add (`setup.find_plugins`): what was asked, what came, waiting, empty, refused, offline, old. */
    val plugins: PluginSearch? = null,
    /** Which folder the setup is seen from, said on the page ("As seen from …"). */
    val seenFrom: String = "",
    /** The folders it can be seen from; the first is the home folder (no project). */
    val folders: List<SetupFolder> = emptyList(),
    /** What can be done beyond single changes; null until the setup was read. */
    val second: SetupMore? = null,
    /** Whose setup this is, where the agent has more than one account; null: there is only the usual one. */
    val ofAccount: String? = null,
    /** The parts that follow the usual folder, and that they are changed there; null: none. */
    val follows: String? = null,
) {
    /** The settings file as text at one level; [canChange] false for a link, read-only or broken file. */
    data class Text(val level: String, val path: String, val text: String, val canChange: Boolean)
}

/**
 * The rest of an agent's setup. [cannot]: what this agent has no way to do, in the server's words, by
 * the change's name. Each [Offer] is the button: none without a why when it can't be.
 */
data class SetupMore(val cannot: Map<String, String>, val add: nebrio.talk.Offer, val forget: nebrio.talk.Offer, val forgetLabel: String, val forgetWhy: String,
    val updateAll: nebrio.talk.Offer, val updateAllLabel: String, val marketplaces: List<MarketplaceLine>, val updateNote: String?,
    /** For the person or for one project ([AgentSetupScreen.installPlugin]); a project only with one chosen. */
    val installForProject: nebrio.talk.Offer, val options: List<PluginOptionLine>,
    /** Letting a project's tool server run, and turning one on or off: for the folder the setup is seen from (Codex: for all of them). */
    val approveTool: nebrio.talk.Offer, val switchTool: nebrio.talk.Offer)
data class MarketplaceLine(val name: String, val label: String, val offer: nebrio.talk.Offer,
    /** Where it comes from, somebody else's words; null: not told. */ val source: nebrio.model.common.ShortText? = null, val updated: String? = null)
/** An option of a plugin. A secret one's [value] is never here, only that it is [hidden]. */
data class PluginOptionLine(val plugin: String, val pluginName: String, val key: String, val value: String?, val hidden: String?, val can: nebrio.talk.Offer, val spoken: String) {
    override fun toString() = "PluginOptionLine($plugin, $key)"
}

/**
 * Looking for plugins in the known marketplaces. [found]
 * holds what the last search found; [empty] says it found nothing; [press] is the search on its way or what became of it;
 * [can] false with [why] when nothing can be searched now (not connected, the server without the setup).
 */
data class PluginSearch(val query: String, val found: List<PluginFound>, val empty: String?, val press: Press, val can: Boolean, val why: String?, val spoken: String)

/** One plugin found: its name, its marketplace and what it says it does. */
data class PluginFound(val id: String, val name: String, val marketplace: String, val description: String?, val spoken: String)

/**
 * An agent's own setup on one server: everyday choices, every setting, rules, variables, tool servers,
 * plugins, skills and the file as text. Each change names the file state it was based on; a stale one is refused and
 * the page reads again. Choices that never ask are never offered (AS-13).
 */
class AgentSetupScreen(
    private val link: ServerLink,
    private val server: ServerKey,
    private val agent: AgentKind,
    folder: String?,
    private val standing: Standing,
    private val ticker: Ticker,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    private val parentScope = parent
    private data class S(val view: SetupView?, val loading: Boolean, val query: String, val text: SetupPicture.Text?, val found: List<String>, val note: String?, val press: Press, val known: Boolean,
        /** The plugin search, as its own press (a search isn't a change of the file). */
        val pluginQuery: String = "", val plugins: List<FindPlugins.Found>? = null, val pluginPress: Press = Press.Ready, val pluginsOld: Boolean = false,
        /** The folder the setup is seen from (null = the home folder), and the folders offered to see it from. */
        val folder: String? = null, val folders: List<String> = emptyList())

    private val st = MutableStateFlow(S(null, true, "", null, emptyList(), null, Press.Ready, true, folder = folder))
    /** The folder the setup is seen from now; null = the home folder (the user level only). */
    private val folder: String? get() = st.value.folder
    private val yes = YesKeeper()
    private val serverView = link.viewOrNull(server)

    /** Each reading is numbered: a reading from before a change, coming back last, doesn't hide the change. */
    private val readings = java.util.concurrent.atomic.AtomicLong()
    val picture: StateFlow<SetupPicture> = scope.picture(st, yes.question, serverView, standing.allowance(server)) { s, q, v, al -> draw(s, q, v?.name ?: "", v?.live != true, al) }

    init {
        read()
        suggestFolders()
        scope.launch {
            link.news(server).collect { n ->
                val changed = n is News.Replaced || ((n as? News.Event)?.event as? ServerEvent.SetupFilesChanged)?.agent == agent
                if (changed) { read(); st.update { it.copy(note = WordsSetup.reread()) } }
                if (n is News.Replaced && st.value.folders.isEmpty()) suggestFolders()
            }
        }
    }

    /**
     * Sees the setup as [path] sees it: the project and local levels are that folder's; null is the
     * home folder. Read again from there; a settings file shown as text is closed (it was the other folder's).
     */
    fun chooseFolder(path: String?) {
        st.update { it.copy(folder = path, text = null, view = if (it.folder == path) it.view else null) }
        read()
    }

    /** The folders to see it from: where sessions have run and the projects (`folders.suggest`). */
    private fun suggestFolders() {
        scope.launch {
            val r = link.act(server) { id, c -> nebrio.model.wire.SuggestFolders(id, null, null, null, c) }
            if (r is Acted.Ok) st.update { it.copy(folders = (r.value.recent + r.value.projects).map { f -> f.path }.distinct()) }
        }
    }

    fun read(): Unit {
        val mine = readings.incrementAndGet()
        scope.launch {
            val features = serverView.value?.picture?.facts?.features
            if (features != null && Feature.AgentSetup !in features) { st.update { it.copy(loading = false, known = false) }; return@launch }
            st.update { if (readings.get() != mine) it else it.copy(loading = true) }
            val r = link.act(server) { id, c -> ReadSetup(id, agent, folder, c) }
            st.update { cur -> if (readings.get() != mine) cur else when (r) {
                is Acted.Ok -> cur.copy(view = r.value, loading = false)
                is Acted.Refused -> cur.copy(loading = false, known = r.refusal.cause != Refusal.Cause.ServerTooOld, note = if (r.refusal.cause == Refusal.Cause.ServerTooOld) null else WordsCommon.refusal(r.refusal, picture.value.serverName))
                else -> cur.copy(loading = false, press = r.press(picture.value.serverName, ""))
            } }
        }
    }

    private fun draw(s: S, q: YesQuestion?, name: String, old: Boolean, al: AllowanceLine?): SetupPicture = drawPage(s, q, name, old, al).copy(plugins = pluginSearch(s, name, old),
        seenFrom = WordsSetup.seenFrom(s.folder),
        folders = (listOf<String?>(null) + (listOfNotNull(s.folder) + s.folders).distinct()).map { SetupFolder(it, WordsSetup.folderName(it), it == s.folder) }, second = more(s, name, old),
        ofAccount = s.view?.accountName?.let { WordsSetup.ofAccount(nebrio.talk.Visible.line(it)) }, follows = s.view?.follows?.takeIf { it.isNotEmpty() }?.let { WordsSetup.follows(it.map(WordsAgentAccounts::part)) })

    // ---- the rest of an agent's setup

    /** The contract's name of what [c] does, as `cannot` names it. */
    private fun nameOf(c: SetupChange): String? = when (c) {
        is SetupChange.SkillSet -> "skill_set"; is SetupChange.ToolServerApprove -> "tool_server_approve"; SetupChange.ApprovalsForget -> "approvals_forget"
        is SetupChange.ToolServerPut -> "tool_server_put"; is SetupChange.ToolServerSwitch -> "tool_server_switch"; is SetupChange.ToolServerRemove -> "tool_server_remove"; is SetupChange.ToolServerAdd -> "tool_server_add"
        is SetupChange.ToolServerSignIn -> "tool_server_sign_in"; is SetupChange.ToolServerSignOut -> "tool_server_sign_out"
        is SetupChange.PluginInstall -> "plugin_install"; is SetupChange.PluginUpdate -> "plugin_update"; is SetupChange.PluginSwitch -> "plugin_switch"; is SetupChange.PluginRemove -> "plugin_remove"; is SetupChange.PluginOption -> "plugin_option"
        is SetupChange.MarketplaceAdd -> "marketplace_add"; is SetupChange.MarketplaceRemove -> "marketplace_remove"; is SetupChange.MarketplaceUpdate -> "marketplace_update"
        else -> null
    }
    private fun cannot(name: String?): String? = name?.let { n -> st.value.view?.cannot?.firstOrNull { it.change == n } }?.let { nebrio.tools.WordsTools.cannot(it.says, WordsCommon.agent(agent)) }

    private fun more(s: S, name: String, offline: Boolean): SetupMore? {
        val v = s.view ?: return null
        val w = nebrio.tools.WordsTools
        fun offer(change: String, blocked: String? = null): nebrio.talk.Offer = when {
            cannot(change) != null -> nebrio.talk.Offer.no(cannot(change)!!)
            offline -> nebrio.talk.Offer.no(WordsCommon.notConnected(name))
            s.press.busy -> nebrio.talk.Offer(false, null)
            blocked != null -> nebrio.talk.Offer.no(blocked)
            else -> nebrio.talk.Offer.Yes
        }
        val noFolder = if (s.folder == null) w.noFolder else null
        return SetupMore(v.cannot.orEmpty().associate { it.change to w.cannot(it.says, WordsCommon.agent(agent)) }, offer("tool_server_add"), offer("approvals_forget", noFolder), w.forgetApprovals, w.forgetWhy,
            offer("marketplace_update"), w.updateMarketplaces,
            // The server's own list has those too that nothing was installed from.
            v.marketplaces?.map { m -> MarketplaceLine(m.name, w.updateMarketplace(nebrio.talk.Visible.line(m.name)), offer("marketplace_update"), m.source, m.updatedAt?.let { at -> link.view(server)?.value?.let { x -> WordsSetup.marketplaceUpdated(WordsCommon.ago(x.local(at), ticker.now.value)) } }) }
                ?: v.plugins.filter { !it.builtin }.map { it.marketplace }.filter { it.isNotBlank() }.distinct().map { MarketplaceLine(it, w.updateMarketplace(it), offer("marketplace_update")) },
            if (agent == AgentKind.Codex) w.updateMovesPlugins else null, offer("plugin_install", noFolder),
            v.plugins.flatMap { p -> p.options.map { o ->
                val hidden = if (o.sensitive) w.secretOption else null
                val value = if (o.sensitive) null else o.valueJson?.let(::plainOption)
                PluginOptionLine(p.id, p.name, o.key, value, hidden, offer("plugin_option"), "${p.name}, ${o.key}: ${hidden ?: value ?: "not set"}.")
            } }, offer("tool_server_approve", noFolder), offer("tool_server_switch", noFolder.takeIf { agent != AgentKind.Codex }))
    }

    private fun plainOption(json: String): String = try { (nebrio.model.wire.Json.parse(json) as? nebrio.model.wire.JsonString)?.value ?: json } catch (_: Exception) { json }

    /** The states a skill can be given: Codex has only on and off. */
    val skillStates: List<String> get() = if (agent == AgentKind.Codex) listOf("on", "off") else listOf("on", "name_only", "user_only", "off")
    fun switchSkill(name: String, state: String) { if (state in skillStates) change(personal(), SetupChange.SkillSet(name, state)) }
    /**
     * A tool server on or off. Claude Code keeps that for a folder only, for everyone in it or for the person there; Codex in its
     * one file for all of them.
     */
    fun switchToolServer(name: String, on: Boolean, scope: nebrio.tools.ToolScope) {
        if (agent != AgentKind.Codex && (folder == null || scope == nebrio.tools.ToolScope.User)) { noFolder(); return }
        change(levelOf(scope), SetupChange.ToolServerSwitch(name, on, scope.wire.takeIf { agent != AgentKind.Codex }))
    }
    /**
     * An environment switch on or off where it stands, written as it is written there ("true", "yes", …); where the server names no
     * such words, as "1" and "0".
     */
    fun switchEnv(name: String, level: Level, on: Boolean) {
        val e = st.value.view?.env?.firstOrNull { it.name == name && it.level == level } ?: return
        val x = e.value as? EnvItem.Value.Switch ?: return
        if (e.risk == Risk.NeverOn && on || x.on == on) return
        change(level, SetupChange.SetEnv(name, if (on) x.written?.on ?: "1" else x.written?.off ?: "0", false))
    }
    fun signOutToolServer(name: String) = change(personal(), SetupChange.ToolServerSignOut(name))
    fun installPlugin(id: String, marketplace: String, forProject: Boolean) {
        if (forProject && folder == null) { noFolder(); return }
        change(if (forProject) levelOf(nebrio.tools.ToolScope.Project) else personal(), SetupChange.PluginInstall(id, marketplace, if (forProject) "project" else "user"))
    }
    /** Lets a project's tool server run in this folder, or refuses it there. The answer belongs to the person and the folder. */
    fun approveToolServer(name: String, approve: Boolean) {
        if (folder == null) { noFolder(); return }
        change(levelOf(nebrio.tools.ToolScope.Local), SetupChange.ToolServerApprove(name, approve))
    }
    private fun noFolder() = st.update { it.copy(press = Press.Refused(nebrio.tools.WordsTools.noFolder, false)) }
    /** One marketplace, or all ([name] null). */
    fun updateMarketplace(name: String?) = change(personal(), SetupChange.MarketplaceUpdate(name))
    fun forgetApprovals() {
        if (folder == null) { noFolder(); return }
        change(if (agent == AgentKind.Codex) Level.CodexConfig else Level.Local, SetupChange.ApprovalsForget)
    }
    /** Sets a plugin's option as written: a yes/no or a number where it was one, otherwise words. A secret one is only ever written. */
    fun setPluginOption(plugin: String, key: String, text: CharArray) {
        val o = st.value.view?.plugins?.firstOrNull { it.id == plugin }?.options?.firstOrNull { it.key == key }
        val was = o?.valueJson?.trim()?.takeIf { !o.sensitive }
        val t = String(text); text.fill('\u0000')
        val plain = (was == "true" || was == "false") && (t == "true" || t == "false") || was != null && was.toBigDecimalOrNull() != null && Regex("-?(0|[1-9]\\d*)(\\.\\d+)?").matches(t)
        change(personal(), SetupChange.PluginOption(plugin, key, if (plain) t else StringBuilder().also { nebrio.model.wire.Json.quote(it, t) }.toString()))
    }
    internal fun addToolServer(name: String, scope: nebrio.tools.ToolScope, form: nebrio.model.setup.ToolServerForm, done: () -> Unit) = send(levelOf(scope), SetupChange.ToolServerAdd(name, scope.wire, form), emptyList(), done)
    /** The form for a new tool server; it goes through this page's own yes and says how it went there. */
    fun addToolServer(): nebrio.tools.AddToolScreen = nebrio.tools.AddToolScreen(this, agent == AgentKind.Codex, parentScope)
    /** What a tool server offers, from a session that runs it. */
    fun toolServer(name: String, session: nebrio.model.common.SessionId? = null) = nebrio.tools.ToolDetailsScreen(link, server, agent, name, folder, session, ticker, parentScope)

    private fun personal(): Level = if (agent == AgentKind.Codex) Level.CodexConfig else Level.User
    private fun levelOf(s: nebrio.tools.ToolScope): Level = if (agent == AgentKind.Codex) Level.CodexConfig else when (s) { nebrio.tools.ToolScope.User -> Level.User; nebrio.tools.ToolScope.Project -> Level.Project; nebrio.tools.ToolScope.Local -> Level.Local }

    /** The plugin search's picture: [old] here is "not connected" (what is shown is as it was). */
    private fun pluginSearch(s: S, name: String, offline: Boolean): PluginSearch {
        val why = when {
            !s.known || s.pluginsOld -> WordsCommon.needsUpdating(name)
            offline -> WordsCommon.notConnected(name)
            else -> null
        }
        val found = s.plugins.orEmpty().map { p -> PluginFound(p.id, p.name, p.marketplace, p.description, WordsSetup.pluginFoundSpoken(p.name, p.marketplace, p.description)) }
        val empty = if (s.plugins?.isEmpty() == true) WordsSetup.noPlugins(s.pluginQuery) else null
        return PluginSearch(s.pluginQuery, found, empty, s.pluginPress, why == null && !s.pluginPress.busy, why,
            listOfNotNull(WordsSetup.pluginSearchTitle, empty, why, found.size.takeIf { it > 0 }?.let(WordsSetup::pluginsFound)).joinToString(". "))
    }

    private fun drawPage(s: S, q: YesQuestion?, name: String, old: Boolean, al: AllowanceLine?): SetupPicture {
        val v = s.view
        val agentName = WordsCommon.agent(agent)
        if (!s.known) return SetupPicture(name, agentName, false, false, null, null, null, emptyList(), emptyList(), null, null, null, emptyList(), WordsCommon.needsUpdating(name), s.press, q, old)
        if (v == null) return SetupPicture(name, agentName, true, s.loading, null, null, al, emptyList(), emptyList(), null, null, s.text, s.found, s.note, s.press, q, old)
        val rows = ArrayList<SetupRow>()
        val writable = { l: Level -> v.files.firstOrNull { it.level == l }?.let { it.state == SetupFile.State.Ok || it.state == SetupFile.State.Missing } ?: true }
        val why = { l: Level -> v.files.firstOrNull { it.level == l }?.let(WordsSetup::fileState) }
        for (e in v.everyday) {
            val choices = e.choices.filter { !neverOn(it) }
            val label = WordsSetup.everyday(e.key, e.model)
            rows += SetupRow(SetupRow.Section.Everyday, e.key + (e.model?.let { "/$it" } ?: ""), label, e.value, choices, WordsSetup.level(e.level), WordsSetup.counts(e.counts),
                why(e.level), writable(e.level) && !old, false, "$label: ${e.value ?: "not set"}. ${WordsSetup.counts(e.counts)}", at = e.level,
                // A list of two with no word for off isn't a switch: which of them is on would be a guess.
                turn = e.off?.takeIf { it in choices && choices.size == 2 }?.let { off -> SetupRow.Turn(choices.first { it != off }, off) })
        }
        val query = s.query.trim().lowercase()
        for (x in v.settings.filter { query.isEmpty() || it.key.lowercase().contains(query) || it.description?.lowercase()?.contains(query) == true }) {
            val note = listOfNotNull(if (x.unknownToApp) WordsSetup.unknownSetting() else null, if (x.risk == Risk.NeverOn) WordsSetup.neverOn() else null, why(x.level)).joinToString(" ").ifEmpty { null }
            val value = if (x.hidden) WordsSetup.hidden else x.valueJson
            rows += SetupRow(SetupRow.Section.Settings, x.key, x.description ?: x.key, value, emptyList(), WordsSetup.level(x.level), WordsSetup.counts(x.counts), note,
                writable(x.level) && !old, x.risk != Risk.Harmless, "${x.key}: ${value ?: "not set"}.", at = x.level)
        }
        for (r in v.rules) rows += SetupRow(SetupRow.Section.Rules, r.id, WordsSetup.ruleList(r.list), r.rule.text, emptyList(), WordsSetup.level(r.level), null,
            if (r.wouldBeIgnored) WordsSetup.wouldBeIgnored else why(r.level), writable(r.level) && !old, r.list == "allow", "${WordsSetup.ruleList(r.list)}: ${r.rule.text}.", at = r.level, handBack = r.list)
        for (e in v.env) {
            val value = when (val x = e.value) { EnvItem.Value.Hidden -> WordsSetup.hidden; is EnvItem.Value.Switch -> if (x.on) "on" else "off"; EnvItem.Value.Empty -> "" }
            rows += SetupRow(SetupRow.Section.Env, e.name, e.name, value, if (e.value is EnvItem.Value.Switch) listOf("on", "off") else emptyList(), WordsSetup.level(e.level), null,
                WordsSetup.envWins(e.wins), writable(e.level) && !old && e.risk != Risk.NeverOn, e.risk != Risk.Harmless, "${e.name}. ${WordsSetup.envWins(e.wins)}", at = e.level)
        }
        for (t in v.toolServers) rows += SetupRow(SetupRow.Section.ToolServers, t.name, t.name, WordsSetup.toolServerState(t.state), emptyList(), t.definedAt, null,
            t.tools.joinToString(", ") { it.first }.ifEmpty { null }, !old, true, "${t.name}: ${WordsSetup.toolServerState(t.state)}.", handBack = t.state,
            cannot = cannot("tool_server_switch"), more = listOfNotNull(t.signedIn?.let { if (it) nebrio.tools.WordsTools.signedIn else nebrio.tools.WordsTools.notSignedIn }))
        for (p in v.plugins) rows += SetupRow(SetupRow.Section.Plugins, p.id, p.name, if (p.on) "on" else "off", emptyList(), p.marketplace, null,
            listOfNotNull(WordsSetup.pluginBrings(p.commands, p.skills, p.helpers, p.toolServers), WordsSetup.pluginTokens(p.contextTokens), if (p.updateAvailable) WordsSetup.updateAvailable else null).joinToString(" ").ifEmpty { null },
            !old && !p.builtin, true, "${p.name}, ${if (p.on) "on" else "off"}.", cannot = cannot("plugin_switch"))
        for (k in v.skills) rows += SetupRow(SetupRow.Section.Skills, k.name, k.name, WordsSetup.skillState(k.state), skillStates, "", null, k.fixedBy?.let(WordsSetup::fixedBy), k.fixedBy == null && !old && cannot("skill_set") == null, false, "${k.name}: ${WordsSetup.skillState(k.state)}.", handBack = k.state,
            cannot = cannot("skill_set"), more = listOfNotNull(k.contextTokens?.let(nebrio.tools.WordsTools::cost), if (agent == AgentKind.Codex && cannot("skill_set") == null) nebrio.tools.WordsTools.skillsEverywhere else null))
        return SetupPicture(name, agentName, true, s.loading, v.version, v.account, al, rows, v.files.map { it.path to WordsSetup.fileState(it) }, WordsSetup.leftOut(v.leftOut), v.undo,
            s.text, s.found, s.note, s.press, q, old)
    }

    val question: StateFlow<YesQuestion?> get() = yes.question
    fun yes() = scope.launch { st.first { !it.press.busy }; yes.yes() }
    fun no() = yes.no()

    /** Narrows "all settings" by name or description. */
    fun search(q: String) = st.update { it.copy(query = q) }

    /** Sends one change to the file at [level] (as last read); Codex has one file for all. A broken, linked or read-only file isn't written. */
    fun change(level: Level, change: SetupChange): Unit = send(if (agent == AgentKind.Codex) Level.CodexConfig else level, change, emptyList())

    fun setEveryday(key: String, value: String?, model: String? = null) {
        val v = st.value.view ?: return
        if (value != null && neverOn(value)) { st.update { it.copy(press = Press.Refused(WordsSetup.neverOn(), false)) }; return }
        val e = v.everyday.firstOrNull { it.key == key && it.model == model } ?: return
        change(e.level, SetupChange.SetEveryday(key, value, model))
    }

    private fun send(level: Level, change: SetupChange, confirmed: List<String>, done: () -> Unit = {}): Unit {
        val v = st.value.view ?: return
        // What the agent has no way to do is said, never tried.
        cannot(nameOf(change))?.let { says -> st.update { it.copy(press = Press.Refused(says, false)) }; return }
        val file = v.files.firstOrNull { it.level == level }
        if (file != null && file.state != SetupFile.State.Ok && file.state != SetupFile.State.Missing) {
            st.update { it.copy(press = Press.Refused(WordsSetup.fileState(file) ?: WordsSetup.brokenFile(), false)) }; return
        }
        if (st.value.press.busy) return
        st.update { it.copy(press = Press.OnItsWay, note = null) }
        scope.launch {
            val name = picture.value.serverName
            val r = link.act(server, confirmed) { id, c -> ChangeSetup(id, agent, level.wire, folder, file?.revision ?: "none", change, c) }
            val p = when (r) {
                is Acted.NeedsYes -> { yes.ask(r.confirmation, WordsSetup.riskyTitle, WordsSetup.riskyYes) { c -> send(level, change, c, done) }; Press.Ready }
                is Acted.Ok -> { done(); read(); Press.Done(WordsSetup.changed(nebrio.model.setup.Counts.values().firstOrNull { it.wire == r.value.counts } ?: nebrio.model.setup.Counts.Unknown)) }
                is Acted.Refused -> if (r.refusal.cause == Refusal.Cause.Stale) { read(); Press.Refused(WordsSetup.stale(), false) } else r.press(name, "")
                else -> r.press(name, "")
            }
            st.update { it.copy(press = p) }
        }
    }

    /** Undoes the last change, judged like any change (AS-16): a never-asks level isn't brought back. */
    fun undo(confirmed: List<String> = emptyList()): Unit {
        val v = st.value.view ?: return
        if (v.undo == null || st.value.press.busy) return
        val basedOn = v.files.firstOrNull { it.level == Level.User }?.revision ?: v.files.firstOrNull()?.revision ?: "none"
        st.update { it.copy(press = Press.OnItsWay) }
        scope.launch {
            val r = link.act(server, confirmed) { id, c -> UndoSetup(id, agent, folder, basedOn, c) }
            val p = when (r) {
                is Acted.NeedsYes -> { yes.ask(r.confirmation, WordsSetup.riskyTitle, WordsSetup.riskyYes) { c -> undo(c) }; Press.Ready }
                is Acted.Ok -> { read(); Press.Done(WordsSetup.undone) }
                is Acted.Refused -> if (r.refusal.cause == Refusal.Cause.Stale) { read(); Press.Refused(WordsSetup.stale(), false) } else r.press(picture.value.serverName, "")
                else -> r.press(picture.value.serverName, "")
            }
            st.update { it.copy(press = p) }
        }
    }

    /** Shows the settings file as text at one level (Claude Code). */
    fun showText(level: Level) {
        scope.launch {
            val r = link.act(server) { id, c -> ReadSetupText(id, agent, level.wire, folder, c) }
            if (r is Acted.Ok) {
                val f = st.value.view?.files?.firstOrNull { it.level == level }
                st.update { it.copy(text = SetupPicture.Text(r.value.level, r.value.path, r.value.text, f == null || f.state == SetupFile.State.Ok || f.state == SetupFile.State.Missing)) }
            } else st.update { it.copy(press = r.press(picture.value.serverName, "")) }
        }
    }

    fun replaceText(level: Level, text: String) = change(level, SetupChange.ReplaceText(text))

    /**
     * Looks for plugins in the known marketplaces (with its waiting, empty, refused, offline and old states in
     * [SetupPicture.plugins]). Nothing is sent while not connected, while one is on its way, or to a server without this.
     */
    fun findPlugins(query: String) {
        val cur = st.value
        if (cur.pluginPress.busy || !cur.known || cur.pluginsOld) return
        if (serverView.value?.live != true) { st.update { it.copy(pluginPress = Press.CantNow(WordsCommon.notConnected(picture.value.serverName))) }; return }
        st.update { it.copy(pluginQuery = query, pluginPress = Press.OnItsWay) }
        scope.launch {
            val name = picture.value.serverName
            val r = link.act(server) { id, c -> FindPlugins(id, agent, query, c) }
            st.update { when (r) {
                is Acted.Ok -> it.copy(pluginPress = Press.Ready, plugins = r.value.plugins,
                    found = r.value.plugins.map { p -> p.name + (p.description?.let { d -> ": $d" } ?: "") }.ifEmpty { listOf(WordsSetup.noPlugins(query)) })
                is Acted.Refused -> if (r.refusal.cause == Refusal.Cause.ServerTooOld) it.copy(pluginPress = Press.Ready, pluginsOld = true, plugins = null)
                    else it.copy(pluginPress = r.press(name, ""), plugins = null)
                else -> it.copy(pluginPress = r.press(name, ""))
            } }
        }
    }

    companion object {
        /** Values that never ask: never offered, and refused here before sending (AS-13). */
        val NeverAsk = setOf("bypassPermissions", "bypass_permissions", "skip_asking", "danger-full-access", "never", "yolo")
        fun neverOn(value: String) = value in NeverAsk
    }
}

// =====================================================================================================================

data class HealthPicture(
    val serverName: String,
    val known: Boolean,
    val reading: Boolean,
    val summary: String?,
    val problems: List<HealthReport.Problem>,
    val facts: List<String>,
    val age: String?,
    val note: String?,
    val old: Boolean,
)

/** What Claude Code reports about itself. Opening it takes the server's last report where that is fresh; [read] is the person's tap and reads anew. A failed read keeps the last. */
class HealthScreen(
    private val link: ServerLink,
    private val server: ServerKey,
    private val ticker: Ticker,
    private val platform: AppPlatform,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    private data class S(val report: HealthReport?, val at: LocalAt?, val reading: Boolean, val failed: Boolean, val known: Boolean)
    private val st = MutableStateFlow(S(null, null, false, false, true))
    private val view = link.viewOrNull(server)

    val picture: StateFlow<HealthPicture> = scope.picture(st, ticker.now, view) { s, now, v ->
        val r = s.report
        val name = v?.name ?: ""
        if (!s.known) return@picture HealthPicture(name, false, false, null, emptyList(), emptyList(), null, WordsCommon.needsUpdating(name), v?.live != true)
        val summary = r?.let { if (it.canReport) WordsSetup.problems(it.problems.size, it.moreProblems) else WordsSetup.cantReport(it.version) }
        val facts = r?.let { listOfNotNull(WordsSetup.healthVersion(it.version), it.signIn, it.model?.let(WordsSetup::healthModel)) + it.settingsInForce.map { (l, p) -> WordsSetup.healthSettings(l, p) } + it.toolServers.map { (n, x) -> "$n: $x" } }.orEmpty()
        val at = s.at
        HealthPicture(name, true, s.reading, summary, if (r?.canReport == true) r.problems else emptyList(), facts,
            at?.let { WordsSetup.healthAge(it, now) }, if (s.reading) WordsSetup.reading else if (s.failed && at != null) WordsSetup.healthKept(at, now) else null, v?.live != true)
    }

    init {
        read(refresh = false)
    }

    fun read(refresh: Boolean = true) {
        if (st.value.reading) return
        st.update { it.copy(reading = true) }
        scope.launch {
            val features = view.value?.picture?.facts?.features
            if (features != null && Feature.Health !in features) { st.update { it.copy(reading = false, known = false) }; return@launch }
            val r = link.act(server, untilKnown = false) { id, c -> ReadHealth(id, AgentKind.ClaudeCode, refresh, c) }
            st.update { s ->
                if (r is Acted.Ok) S(r.value, view.value?.local(r.value.readAt) ?: ticker.read(), false, false, true)
                else s.copy(reading = false, failed = true)
            }
        }
    }

    /** Copies a problem's file path. */
    fun copyPath(p: HealthReport.Problem): Boolean { val f = p.file ?: return false; platform.clipboard.copy(f); return true }
}

/** A folder the setup can be seen from: [path] null = the home folder. */
data class SetupFolder(val path: String?, val name: String, val chosen: Boolean)
