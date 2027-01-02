package nebrio.talk

import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import nebrio.platform.*
import androidx.compose.runtime.Immutable
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import nebrio.model.accounts.Caution
import nebrio.model.accounts.ModelsToPick
import nebrio.model.common.AgentKind
import nebrio.model.common.Confirmation
import nebrio.model.common.MessageId
import nebrio.model.common.ProviderId
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.TrustQuestion
import nebrio.model.common.UploadId
import nebrio.model.connection.Feature
import nebrio.model.connection.MachineCan
import nebrio.model.connection.ServerView
import nebrio.model.device.LastScreen
import nebrio.model.files.FolderToStartIn
import nebrio.model.sending.LastStart
import nebrio.model.sessions.AttachmentRef
import nebrio.model.wire.CreateProject
import nebrio.model.wire.JsonObject
import nebrio.model.wire.ListModels
import nebrio.model.wire.StartSession
import nebrio.model.wire.SuggestFolders
import nebrio.sending.AttachResult
import nebrio.sending.RequestIds

/**
 * The sheet for a new session: server, folder, agent, provider, model, effort,
 * caution, sealed, the first words and files; the trust question and the server's confirmations; failing with the words
 * kept. [picture] is null while the sheet is closed. The caution is never remembered (STORAGE.md): it opens on the
 * agent's usual one only if that one asks.
 */
class StartSheet internal constructor(private val talk: Talk) : NewSessions {
    private val flow = MutableStateFlow<SheetPicture?>(null)
    val picture: StateFlow<SheetPicture?> get() = flow
    @Volatile private var st = State()
    private val lock = Any()
    /** Every change of the sheet's state is whole: answers arriving together never undo each other. */
    private fun edit(f: (State) -> State) = synchronized(lock) {
        val was = st; val now = f(was)
        // The list of connected tools is one agent's, there and in that folder.
        st = if (now.server == was.server && now.agent == was.agent && now.folder == was.folder) now else now.copy(tools = null, toolsSays = null)
    }
    private var watching: Job? = null
    /** Closed sheets aren't drawn again by answers still on their way. */
    @Volatile private var isOpen = false
    /**
     * What each answer was asked for: an answer lands only if nothing newer was asked for since. Models for a
     * provider (or server, or sheet) left a moment ago, or folders of another server, never land on the one chosen now.
     */
    private var modelsAsked = 0L
    private var toolsAsked = 0L
    private var foldersAsked = 0L
    /** Each [begin] is a new sheet: a start answered for an older sheet doesn't close or fill this one. */
    private var opening = 0L
    /** How many [begin]s are choosing what their sheet opens on; nothing is drawn meanwhile. Under [lock]. */
    private var settingUp = 0
    /** Lets a test stand in between two steps: called in [publish] with the drawing of a picture already decided on; it must call it. */
    @Volatile internal var drawing: ((draw: () -> Unit) -> Unit)? = null
    /** Lets a test stand in between two steps: called first thing in [close]. */
    @Volatile internal var closing: (() -> Unit)? = null
    /** Lets a test stand in between two steps: called in [begin] once the sheet is open and before what it opens on is chosen. */
    @Volatile internal var beginning: (() -> Unit)? = null

    private data class State(
        val server: ServerKey? = null,
        val folder: String? = null,
        val folders: List<FolderToStartIn> = emptyList(),
        val folderSays: String? = null,
        val folderPress: Press = Press.Idle,
        val agent: AgentKind? = null,
        val provider: ProviderId? = null,
        /** Of the one list, where the server has it; [provider] is null then. Null: the one for new sessions, of an isolated one their own sign-in. */
        val runsOn: String? = null,
        val models: ModelsToPick? = null,
        val modelsSays: String? = null,
        val model: String? = null,
        val effort: String? = null,
        val caution: Caution = Caution.Ask,
        val cautionChosen: Boolean = false,
        val sealed: Boolean = false,
        val homeNetwork: Boolean = false,
        val readFolders: List<String> = emptyList(),
        /** Further folders a sealed session may change; each has its own yes at the start. */
        val writeFolders: List<String> = emptyList(),
        /** The schedule this sheet changes, and the files it already has on the server. */
        val scheduled: nebrio.model.schedules.Schedule? = null,
        val kept: List<AttachmentRef> = emptyList(),
        /** What was set for the schedule's sealed start and this sheet can't show or change yet: it goes back as it came. */
        val limits: nebrio.model.schedules.ScheduleWhat.Start.Sealed? = null,
        /** [limits] are what the person sees and changes in the form ([SheetPicture.isolated]), not only kept as they came. */
        val formUsed: Boolean = false,
        /** The first words were spoken. */
        val dictated: Boolean = false,
        val text: String = "",
        val files: List<LocalFileRef> = emptyList(),
        val press: Press = Press.Idle,
        val confirmation: Confirmation? = null,
        val confirmed: List<String> = emptyList(),
        val trust: TrustQuestion? = null,
        val trustYes: TrustQuestion? = null,
        val failed: String? = null,
        /** What the models are searched for. */
        val modelQuery: String = "",
        /** The `/` list for the first message: null until asked. */
        val commands: BoxPart.KnownCommands = BoxPart.KnownCommands.Unfetched,
        /** The first message, a command that signs out everywhere, was asked about: these words. */
        val sweeping: String? = null,
        /** The new project's name as typed; null before any. */
        val projectName: String? = null,
        /** The person's connected tools as the server listed them for this agent and folder; null: not asked. */
        val tools: List<String>? = null,
        val toolsSays: String? = null,
        /** What the last refusal was about. */
        val wrongAt: nebrio.isolated.FormField? = null,
        /** The first message as it went, while the server's question about that start is open. */
        val went: Went? = null,
    )

    /**
     * A first message as it went to [server], and what it was made of. The server takes a yes only for a request with exactly the same fields, so the
     * start goes again with the same message and the same uploads for as long as the person changed nothing of it.
     */
    private data class Went(val server: ServerKey, val text: String, val files: List<LocalFileRef>, val kept: List<AttachmentRef>, val command: String?, val attachments: List<AttachmentRef>, val first: StartSession.FirstMessage?)

    /**
     * Walking to a folder for the new session, or typing its path: folders only, hidden ones when
     * asked for; "Use this folder" makes it the session's folder.
     */
    val folderWalk: FolderWalk = FolderWalk(talk, FolderWalk.Mode.Folder, server = { st.server }, session = { null }, start = { null }, room = { 1 },
        chosen = { takeFolder(it.first()) }, changed = { publish() })
    private var commandsAsked = 0L

    // ---- opening

    override fun into(server: ServerKey, session: nebrio.model.common.SessionId, words: String?, files: List<LocalFileRef>) {
        talk.shareInto(server, session, files, words)
    }

    // ---- what was written for a new session and not sent

    /** Words and files of a sheet that was closed, for the folder they were meant for. [going]: its start was under way; answered, it is an ordinary one or gone. */
    private data class Aside(val server: ServerKey, val folder: String?, val text: String, val files: List<LocalFileRef>, val kept: List<AttachmentRef>, val dictated: Boolean, val sheet: Long, val going: State? = null)
    private val asideFlow = MutableStateFlow<List<Aside>>(emptyList())

    /** Under [lock], as a sheet goes. A start set for later is on the server as it was, and isn't one of these. */
    private fun putAside() {
        val s = st
        val server = s.server ?: return
        if (s.scheduled != null || s.text.isBlank() && s.files.isEmpty() && s.kept.isEmpty()) return
        val now = Aside(server, s.folder, s.text, s.files, s.kept, s.dictated, opening, s.takeIf { it.press == Press.OnItsWay })
        asideFlow.update { all ->
            // One for each folder: what lay there and wasn't looked at stands above what was written since.
            val had = if (now.going != null) null else all.firstOrNull { it.server == server && it.folder == s.folder && it.going == null }
            all - setOfNotNull(had) + (if (had == null) now else now.copy(text = listOf(had.text, now.text).filter { it.isNotBlank() }.joinToString("\n"),
                files = (had.files + now.files).distinctBy { it.ref }, kept = (had.kept + now.kept).distinct(), dictated = had.dictated || now.dictated))
        }
    }
    /** The start of [sheet], closed meanwhile, came to nothing: what was written waits as any other. */
    private fun landed(sheet: Long, f: (Aside) -> Aside = { it }) = asideFlow.update { all -> all.map { if (it.sheet == sheet) f(it).copy(going = null) else it } }
    internal fun forget(server: ServerKey) = asideFlow.update { all -> all.filter { it.server != server } }

    /** For the saved state: what waits, so that the system ending the app loses none of it. */
    internal val asideParts: kotlinx.coroutines.flow.Flow<nebrio.model.wire.JsonValue?> = asideFlow.map { all -> if (all.isEmpty()) null else J.value(all.map { a ->
        J.obj("server" to a.server.value, "folder" to a.folder, "text" to a.text, "dictated" to a.dictated, "files" to filesJson(a.files), "kept" to keptJson(a.kept)) }) }
    internal fun restoreAside(v: nebrio.model.wire.JsonValue, known: Set<ServerKey>): Unit = with(J) {
        val back = (v as? nebrio.model.wire.JsonArray)?.items.orEmpty().mapNotNull { it as? JsonObject }.mapNotNull { o ->
            Aside(ServerKey(o.s("server") ?: return@mapNotNull null), o.s("folder"), o.s("text") ?: "", filesOf(o), keptOf(o), o.b("dictated") ?: false, 0) }
        asideFlow.update { now -> back.filter { b -> b.server in known && now.none { it.server == b.server && it.folder == b.folder } } + now }
    }

    private fun filesJson(l: List<LocalFileRef>) = l.map { J.obj("ref" to it.ref, "name" to it.name, "type" to it.contentType, "kind" to it.kind.name) }
    private fun keptJson(l: List<AttachmentRef>) = l.mapNotNull { a -> when (a) { is AttachmentRef.Upload -> J.obj("id" to a.uploadId.value, "name" to a.name, "size" to a.size, "picture" to a.picture)
        is AttachmentRef.ServerFile -> J.obj("path" to a.path, "name" to a.name); is AttachmentRef.Unrecognised -> null } }
    /** Only those still there to read. */
    private fun filesOf(o: JsonObject): List<LocalFileRef> = with(J) { o.list("files").mapNotNull { it as? JsonObject }.mapNotNull { f ->
        LocalFileRef(f.s("ref") ?: return@mapNotNull null, f.s("name") ?: "", f.s("type") ?: "", LocalFileRef.Kind.entries.firstOrNull { it.name == f.s("kind") } ?: LocalFileRef.Kind.File)
    }.filter { talk.platform.photos.remains(it) } }
    private fun keptOf(o: JsonObject): List<AttachmentRef> = with(J) { o.list("kept").mapNotNull { it as? JsonObject }.mapNotNull { k -> k.s("path")?.let { p -> AttachmentRef.ServerFile(p, k.s("name") ?: p) }
        ?: k.s("id")?.let { id -> AttachmentRef.Upload(UploadId(id), k.s("name") ?: "", k.n("size") ?: 0, k.b("picture") ?: false) } } }

    override fun begin(server: ServerKey?, folder: String?, words: String?, files: List<LocalFileRef>, agent: AgentKind?, provider: ProviderId?, kept: List<AttachmentRef>) {
        val views = talk.connections.views.value
        // Opened with nothing to say: the last thing written and not sent, for that folder where one is asked for.
        val back = if (words != null || files.isNotEmpty() || kept.isNotEmpty()) null else synchronized(lock) {
            if (isOpen) { putAside(); isOpen = false }
            asideFlow.value.lastOrNull { a -> (server == null || a.server == server) && (folder == null || a.folder == folder) && views.any { it.record.key == a.server && it.live } }?.also { a -> asideFlow.update { it - a } }
        }
        val key = back?.server ?: server?.takeIf { k -> views.any { it.record.key == k } }
            ?: views.filter { it.live }.singleOrNull()?.record?.key
            ?: views.firstOrNull { it.live }?.record?.key
        folderWalk.close()
        // Nothing draws the sheet until what it opens on (server, agent, provider) is chosen. Before, a picture drawn
        // by anything else in between (a press, a watcher) showed it with no server.
        synchronized(lock) {
            if (isOpen) putAside()
            isOpen = true; settingUp++; opening++; modelsAsked++; foldersAsked++; commandsAsked++
            st = if (back != null) State(text = back.text, files = back.files.filter { talk.platform.photos.remains(it) }, kept = back.kept, dictated = back.dictated)
                else State(text = words ?: "", files = files, kept = kept)
        }
        try {
            beginning?.invoke()
            // Its start is still on its way: it is that very sheet again, and what comes back lands in it.
            if (back?.going != null) synchronized(lock) { st = back.going; opening = back.sheet }
            else if (key != null) {
                pickServer(key, keepFolder = folder ?: back?.folder)
                if (agent != null && ready(key, agent) && st.agent != agent) pickAgent(agent)
                if (provider != null && st.agent == AgentKind.ClaudeCode) pickProvider(provider)
            }
        } finally { synchronized(lock) { settingUp-- } }
        publish()
        watching?.cancel()
        watching = talk.scope.launch {
            launch { talk.speaking.changed.collect { if (flow.value != null) publish() } }
            talk.connections.views.collect { if (flow.value != null) publish() }
        }
    }

    // Under the lock: a picture already on its way (a watcher's, an answer's, a press's) is either drawn
    // before this or, seeing the sheet closed, not at all. Before, it could land after the sheet had gone, over the
    // session the sheet had just started.
    fun close() {
        closing?.invoke()
        if (talk.speaking.holds(spokenBox.key)) talk.speaking.drop()
        synchronized(lock) { if (isOpen) putAside(); isOpen = false; flow.value = null }
        folderWalk.close()
        watching?.cancel()
    }

    /** Closes the sheet that started a session, not a newer one opened meanwhile; its state goes too. */
    private fun closeStarted(sheet: Long) {
        closing?.invoke()
        val closed = synchronized(lock) { (opening == sheet).also { if (it) { isOpen = false; flow.value = null; st = State() } } }
        asideFlow.update { all -> all.filter { it.sheet != sheet } }
        if (closed) { watching?.cancel(); folderWalk.close() }
    }

    /** Only connected servers can be chosen: nothing is said to one that isn't (CS-62). */
    fun pickServer(key: ServerKey, keepFolder: String? = null) {
        val remembered = talk.store.choices(key)
        val agent = remembered?.agent?.takeIf { ready(key, it) } ?: readyAgents(key).singleOrNull() ?: readyAgents(key).firstOrNull()
        synchronized(lock) { modelsAsked++; foldersAsked++; commandsAsked++ }
        folderWalk.close()
        edit { it.copy(commands = BoxPart.KnownCommands.Unfetched, modelQuery = "", server = key, folder = keepFolder ?: remembered?.folder, folders = emptyList(), agent = agent,
            // With the one list a new session starts on what the list says, not on what the last one had.
            provider = remembered?.providerId?.takeIf { agent == AgentKind.ClaudeCode && nebrio.manage.Entries.of(talk.view(key)?.picture, agent) == null }, runsOn = null,
            // A new session starts at the server's standard model and effort, whatever the last one had.
            model = null, effort = null, models = null, sealed = false, limits = null, formUsed = false, cautionChosen = false, confirmation = null, trust = null, failed = null, wrongAt = null) }
        edit { it.copy(caution = openingCaution(key, agent)) }
        publish()
        if (talk.live(key)) { suggest(null); agent?.let { loadModels() } }
    }

    private fun view(): ServerView? = st.server?.let { talk.view(it) }

    private fun readyAgents(key: ServerKey): List<AgentKind> = talk.view(key)?.picture?.agents?.values.orEmpty()
        .filter { it.agent != AgentKind.Unknown && it.notReady == null }.map { it.agent }
        .filter { it != AgentKind.Codex || Feature.Codex in (talk.view(key)?.picture?.facts?.features ?: emptySet()) }

    private fun ready(key: ServerKey, a: AgentKind) = a in readyAgents(key)

    /** The agent's usual caution if it asks; one that stops asking is never chosen for the person. */
    private fun openingCaution(key: ServerKey, a: AgentKind?): Caution {
        val usual = a?.let { talk.view(key)?.picture?.agents?.get(it)?.usualCaution } ?: return Caution.Ask
        return if (Words.cautionWarning(usual) == null && usual != Caution.Unknown) usual else Caution.Ask
    }

    // ---- folder

    /** Folders the computer suggests for [query] (recent, projects, elsewhere). */
    fun suggest(query: String?) {
        val key = st.server ?: return
        val mine = synchronized(lock) { st = st.copy(folderPress = Press.OnItsWay); ++foldersAsked }; publish()
        talk.scope.launch {
            val r = talk.send(key, SuggestFolders(RequestIds.next(), query?.ifBlank { null }, null, null))
            edit { cur -> if (foldersAsked != mine) cur else when (r) {
                is Sent.Ok -> cur.copy(folders = r.value.recent + r.value.projects + r.value.elsewhere, folderSays = r.value.computerAsking, folderPress = Press.Idle)
                else -> cur.copy(folderPress = talk.pressOf(r, view()?.name ?: "", lost = WordsTalkPages.notRead) { Press.Idle })
            } }
            publish()
        }
    }

    fun takeFolder(path: String) { edit { it.copy(folder = path, trust = null, trustYes = null) }; publish() }

    /** The new project's name, as it is typed: the picture says at once what is wrong with it. */
    fun typeProjectName(text: String) { edit { it.copy(projectName = text) }; publish() }

    /** Makes the project's folder on the computer, if its name can be one ([projectNameProblem]). */
    fun createProject(name: String) {
        val key = st.server ?: return
        val n = name.trim()
        val bad = projectNameProblem(n)
        if (bad != null) { edit { it.copy(folderPress = Press.Failed(bad)) }; publish(); return }
        val mine = synchronized(lock) { st = st.copy(folderPress = Press.OnItsWay); ++foldersAsked }; publish()
        talk.scope.launch {
            val r = talk.send(key, CreateProject(RequestIds.next(), n))
            edit { cur -> if (foldersAsked != mine) cur else when (r) {
                is Sent.Ok -> cur.copy(folder = r.value.path, folderPress = Press.Idle)
                else -> cur.copy(folderPress = talk.pressOf(r, view()?.name ?: "") { Press.Idle })
            } }
            publish()
        }
    }

    // ---- agent, provider, model, effort, caution

    fun pickAgent(a: AgentKind) {
        val key = st.server ?: return
        if (!ready(key, a)) return
        edit { it.copy(agent = a, provider = if (a == AgentKind.ClaudeCode) it.provider else null, model = null, effort = null, models = null,
            caution = if (it.cautionChosen) it.caution else openingCaution(key, a), sealed = it.sealed, modelQuery = "", commands = BoxPart.KnownCommands.Unfetched) }
        publish(); loadModels()
    }

    /** The one list of the server the sheet is on; null: it has none, or the agent is another. */
    private fun list(s: State): nebrio.model.accounts.RunsOn? = nebrio.manage.Entries.of(talk.view(s.server ?: return null)?.picture, s.agent)
    /** What it runs on as chosen; what can't be used isolated counts for nothing while it is to be isolated. */
    private fun runsOn(s: State): String? = s.runsOn?.takeIf { id -> list(s)?.let { l -> if (id == nebrio.model.accounts.ISOLATED_SIGN_IN) s.sealed else l.entries.any { it.entryId == id && (!s.sealed || it.notIsolated == null) } } == true }
    /** The entry it starts on, chosen or not. Null: an isolated session's own sign-in, or no list. */
    private fun entry(s: State) = list(s)?.entries?.firstOrNull { e -> runsOn(s).let { id -> if (id == null) !s.sealed && e.forNew else e.entryId == id } }
    /** It runs on something with a key. */
    private fun byKey(s: State) = if (list(s) != null) entry(s)?.let(nebrio.manage.Entries::provider) == true else s.provider != null && s.provider.value != "subscription"
    fun pickRunsOn(entryId: String) { val l = list(st) ?: return; if (entryId != nebrio.model.accounts.ISOLATED_SIGN_IN && l.entries.none { it.entryId == entryId }) return
        edit { it.copy(runsOn = entryId, provider = null, model = null, models = null, modelQuery = "") }; publish(); loadModels() }

    fun pickProvider(p: ProviderId?) { if (list(st) != null) { p?.value?.takeIf { it != "subscription" }?.let(::pickRunsOn); return }; edit { it.copy(provider = p, model = null, models = null, modelQuery = "") }; publish(); loadModels() }

    /**
     * Searches the models: the list is narrowed at once; with a provider, its catalogue is searched
     * on the computer too (`models.list` `query`).
     */
    fun searchModels(query: String) {
        val q = query.trim()
        edit { it.copy(modelQuery = q) }; publish()
        if (byKey(st)) loadModels()
    }

    private fun loadModels() {
        val key = st.server ?: return
        val a = st.agent ?: return
        if (!talk.live(key)) return
        val (mine, provider) = synchronized(lock) { ++modelsAsked to (if (list(st) == null) st.provider else entry(st)?.takeIf(nebrio.manage.Entries::provider)?.let { ProviderId(it.entryId) }) }
        val query = st.modelQuery.ifEmpty { null }?.takeIf { provider != null && provider.value != "subscription" }
        talk.scope.launch {
            val r = talk.send(key, ListModels(RequestIds.next(), a, provider, query))
            edit { cur -> if (modelsAsked != mine) cur else when (r) {
                is Sent.Ok -> cur.copy(models = r.value, modelsSays = null, model = cur.model?.takeIf { m -> r.value.models.any { it.model.id == m } })
                is Sent.Refused -> cur.copy(modelsSays = Words.refusal(r.refusal))
                else -> cur.copy(modelsSays = Words.modelsNotRead())
            } }
            publish()
        }
    }

    /** null = the default. */
    fun takeModel(id: String?) { edit { it.copy(model = id) }; publish() }
    fun pickEffort(e: String?) { edit { it.copy(effort = e) }; publish() }
    fun pickCaution(c: Caution) { edit { it.copy(caution = c, cautionChosen = true) }; publish() }

    // ---- the sheet being described outlives the system ending the app

    /**
     * The open sheet as kept in the saved state (null: none open). Its choices, words and files; a caution that stops
     * asking is never kept (AS-19), so it comes back as the agent's usual one.
     */
    internal fun savedPart(): nebrio.model.wire.JsonValue? = synchronized(lock) {
        if (!isOpen || flow.value == null) return null
        val s = st
        val server = s.server ?: return null
        // A schedule being changed isn't kept: brought back it would pass for a new start. It is on the server as it was.
        if (s.scheduled != null) return null
        J.obj("server" to server.value, "folder" to s.folder, "agent" to s.agent?.wire, "provider" to s.provider?.value, "runsOn" to s.runsOn, "model" to s.model,
            "effort" to s.effort, "caution" to s.caution.takeIf { s.cautionChosen && it != Caution.SkipAsking }?.wire, "sealed" to s.sealed,
            "isolated" to s.limits?.takeIf { s.sealed && s.formUsed }?.let(nebrio.isolated.IsolatedStart::json), "homeNetwork" to s.homeNetwork, "readFolders" to s.readFolders, "writeFolders" to s.writeFolders,
            "kept" to keptJson(s.kept), "text" to s.text, "projectName" to s.projectName, "files" to filesJson(s.files))
    }

    /** Opens the sheet as it was kept, its shared files only while still there to read; one already open stays as it is. */
    internal fun restore(v: nebrio.model.wire.JsonValue): Unit = with(J) {
        val o = v as? JsonObject ?: return
        val server = ServerKey(o.s("server") ?: return)
        if (isOpen) return
        val agent = o.s("agent")?.let { w -> AgentKind.entries.firstOrNull { it.wire == w } }
        // Held until all of it is back. Drawn in between it was a start not sealed, and could be pressed as one.
        synchronized(lock) { settingUp++ }
        try {
            begin(server, o.s("folder"), o.s("text") ?: "", filesOf(o), agent, o.s("provider")?.let(::ProviderId))
            o.s("runsOn")?.let { id -> if (st.server == server) edit { it.copy(runsOn = id) } }
            if (st.server == server) {
                // What the start was to reach comes back whole, or it isn't isolated-as-chosen and can't be pressed as wider.
                val kept = o.o("isolated"); val limits = kept?.let(nebrio.isolated.IsolatedStart::read)
                val caution = o.s("caution")?.let { w -> Caution.entries.firstOrNull { it.wire == w && it != Caution.SkipAsking } }
                edit { it.copy(model = o.s("model") ?: it.model, effort = o.s("effort") ?: it.effort, caution = caution ?: it.caution, cautionChosen = caution != null || it.cautionChosen,
                    sealed = o.b("sealed") ?: false, homeNetwork = o.b("homeNetwork") ?: false,
                    readFolders = o.strings("readFolders").take(MaxReadFolders), writeFolders = if (writes().can) o.strings("writeFolders").take(MaxWriteFolders) else emptyList(),
                    limits = limits ?: if (kept != null) nebrio.isolated.IsolatedStart.reach(plainLimits(false), nebrio.isolated.IsolatedReach.NoInternet) else null, formUsed = kept != null,
                    kept = keptOf(o), projectName = o.s("projectName")) }
            }
        } finally { synchronized(lock) { settingUp-- } }
        publish()
    }

    // ---- sealed

    /** The switch for the internet of isolated sessions there is off (PROTOCOL §11.19). */
    private fun noInternetThere() = view()?.picture?.let { Feature.IsolatedInternet in it.facts.features && it.settings.isolatedInternet == false } == true
    /** What an isolated start begins with: the internet, or none where there is none to have. */
    private fun atFirst(home: Boolean) = plainLimits(home).let { if (noInternetThere()) iso.reach(it, nebrio.isolated.IsolatedReach.NoInternet) else it }
    fun sealed(on: Boolean) { edit { val first = on && it.limits == null && noInternetThere(); it.copy(limits = if (first) atFirst(false) else if (on || !it.formUsed) it.limits else null, formUsed = first || on && it.formUsed, sealed = on && sealedOffer().can, writeFolders = if (on) it.writeFolders else emptyList()) }; publish() }
    fun homeNetwork(on: Boolean) { edit { if (it.limits?.let(::ownNetwork) == true) it else it.copy(homeNetwork = on, limits = it.limits?.let { l -> if (it.formUsed) nebrio.isolated.IsolatedStart.notPreset(l) else l }?.copy(network = if (on) HomeNetwork else InternetOnly)) }; publish() }

    // ---- the isolated form ([SheetPicture.isolated]); none of it is remembered for the next start

    private fun plainLimits(home: Boolean) = nebrio.model.schedules.ScheduleWhat.Start.Sealed(if (home) HomeNetwork else InternetOnly, emptyList(), emptyList())
    private fun formOf(s: State) = (s.limits ?: plainLimits(s.homeNetwork)).copy(readFolders = s.readFolders, writeFolders = s.writeFolders)
    /**
     * As the form shows it: how long is always said there, and a start without minutes would run without any end (contract, `SealedStartMore.minutes`).
     * One that was set for later without an end keeps it ([SheetPicture.staysAsSet]), and the form marks no length.
     */
    private fun asShown(s: State, l: nebrio.model.schedules.ScheduleWhat.Start.Sealed): nebrio.model.schedules.ScheduleWhat.Start.Sealed {
        if (l.more?.minutes != null || keepsNoEnd(s) || !nebrio.isolated.IsolatedStart.known(l)) return l
        val shown = flow.value?.isolated?.minutes?.firstOrNull { it.chosen }?.minutes ?: return l
        return nebrio.isolated.IsolatedStart.more(l) { it.copy(minutes = shown) }
    }
    private fun keepsNoEnd(s: State) = s.limits != null && !s.formUsed && s.limits.more?.minutes == null
    /** A choice in the form: any yes given to the server's question was for another start, and goes. */
    private fun form(f: (nebrio.model.schedules.ScheduleWhat.Start.Sealed) -> nebrio.model.schedules.ScheduleWhat.Start.Sealed) {
        edit { s ->
            val now = formOf(s)
            if (!s.sealed || !nebrio.isolated.IsolatedStart.known(now)) s
            else f(now).let { n -> s.copy(limits = n, formUsed = true, homeNetwork = n.network == HomeNetwork, readFolders = n.readFolders, writeFolders = n.writeFolders, confirmed = emptyList(), confirmation = null, wrongAt = null) }
        }
        publish()
    }
    private inline fun offered(what: (nebrio.isolated.IsolatedForm) -> Offer?, then: () -> Unit) { if (flow.value?.isolated?.let(what)?.can == true) then() }
    private val iso get() = nebrio.isolated.IsolatedStart
    fun isolatedReach(r: nebrio.isolated.IsolatedReach) = offered({ f -> f.offerOf(r) }) { form { iso.notPreset(iso.reach(it, r)) } }
    /** No preset again: the form as it was before one was picked. */
    fun isolatedNoPreset() = form { if (it.more?.presetId == null) it else atFirst(false) }
    fun isolatedPreset(id: String) = offered({ f -> f.presets.firstOrNull { it.presetId == id }?.offer }) { view()?.picture?.isolatedChoices?.presets?.firstOrNull { it.presetId == id }?.let { p -> form { iso.preset(p) } } }
    fun isolatedMinutes(n: Int) { if (n in 1..nebrio.isolated.IsolatedLimits.MINUTES_MOST && flow.value?.isolated?.minutes?.isNotEmpty() == true) form { iso.notPreset(iso.more(it) { m -> m.copy(minutes = n) }) } }
    /** null: not by itself, until its time is up. */
    fun isolatedFinish(minutes: Int?) { if (flow.value?.isolated?.finish?.isNotEmpty() == true) form { iso.notPreset(iso.more(it) { m -> m.copy(finish = if (minutes == null) nebrio.model.sealed.SealedFinish.Never else nebrio.model.sealed.SealedFinish.After(minutes)) }) } }
    fun isolatedList(id: String, on: Boolean) = form { s -> iso.notPreset(iso.list(s, id, on)) }
    /** Adds a place by name; what is wrong with it is said and nothing added. */
    fun isolatedPlace(name: String): String? { val n = name.trim().lowercase(); (iso.wrongName(n) ?: iso.tooManyNames(flow.value?.isolated?.names.orEmpty(), n, nebrio.isolated.IsolatedLimits.NAMES_IN_A_START))?.let { return it }; form { s -> iso.notPreset(iso.places(s) { p -> p.copy(names = (p.names + n).distinct()) }) }; return null }
    fun removeIsolatedPlace(name: String) = form { s -> iso.notPreset(iso.places(s) { p -> p.copy(names = p.names - name) }) }
    fun isolatedCopy(on: Boolean) = offered({ it.onCopy.offer }) { form { iso.notPreset(iso.onCopy(it, on)) } }
    fun isolatedCleanStart(on: Boolean, withoutProject: Boolean = false) = offered({ it.cleanStart.offer }) { form { iso.notPreset(iso.clean(it, if (!on) nebrio.model.sealed.SealedLess.Clean.No else if (withoutProject) nebrio.model.sealed.SealedLess.Clean.ProjectLeftOutToo else nebrio.model.sealed.SealedLess.Clean.OwnLeftOut)) } }
    fun isolatedBrowser(on: Boolean) = offered({ it.browser.offer }) { form { iso.notPreset(iso.more(it) { m -> m.copy(browser = on) }) } }
    /** Which of the two images it runs in. */
    fun isolatedImage(i: nebrio.model.sealed.SealedImage) = offered({ f -> f.images.firstOrNull { it.image == i }?.offer }) { form { iso.notPreset(iso.image(it, i)) } }
    /** Another size on the disk for this one start; null: as the server is set. */
    fun isolatedDisk(size: nebrio.model.sealed.RoomSize?) = offered({ f -> f.disk.firstOrNull { it.size == size }?.offer }) { form { iso.notPreset(iso.more(it) { m -> m.copy(disk = size) }) } }
    /** Lists the person's connected tools ([nebrio.isolated.IsolatedForm.toolChoices]); those the project brings aren't theirs and stay as they are. */
    fun isolatedToolsShow() = offered({ it.toolsOffer }) {
        val key = st.server; val a = st.agent; val folder = st.folder
        if (key != null && a != null && talk.live(key)) {
            val mine = synchronized(lock) { st = st.copy(toolsSays = null); ++toolsAsked }
            talk.scope.launch {
                val r = talk.send(key, nebrio.model.wire.ReadSetup(RequestIds.next(), a, folder))
                edit { cur -> if (toolsAsked != mine || cur.server != key || cur.agent != a || cur.folder != folder) cur else when (r) {
                    is Sent.Ok -> cur.copy(tools = r.value.toolServers.filterNot { t -> folder != null && t.definedAt.startsWith(folder.trimEnd('/') + "/") }.map { it.name }.distinct(), toolsSays = null)
                    is Sent.Refused -> cur.copy(toolsSays = Words.refusal(r.refusal))
                    else -> cur.copy(toolsSays = Words.toolsNotRead())
                } }
                publish()
            }
        }
    }
    /** One of them inside or not. All of them is what an ordinary start has, and goes as that. */
    fun isolatedTool(name: String, on: Boolean) {
        val all = flow.value?.isolated?.toolChoices?.takeIf { l -> l.any { it.name == name } } ?: return
        val now = all.filter { if (it.name == name) on else it.chosen }.map { it.name }
        offered({ it.toolsOffer }) { form { iso.notPreset(iso.tools(it, if (now.size == all.size) null else now)) } }
    }
    private fun isolatedBlocked(s: State): String? {
        if (!s.sealed) return null
        // Nothing is started, now or later, before the agent's own questions are answered; and nothing answers them here.
        nebrio.isolated.OwnQuestions.blocks(view()?.picture, s.agent)?.let { return it }
        val l = s.limits ?: formOf(s)
        if (l.notAllKnown) return if (s.scheduled != null) null else Words.reachStays() // the schedule's form holds it, and says why
        val places = l.less?.places
        if (l.less?.network == nebrio.model.sealed.SealedLess.Network.Places && (places == null || places.lists.isEmpty() && places.names.isEmpty())) return nebrio.isolated.WordsIsolated.placesMissing
        if (noInternetThere() && iso.reach(formOf(s)) != nebrio.isolated.IsolatedReach.NoInternet) return nebrio.isolated.WordsIsolated.internetOff(view()?.name.orEmpty())
        // Never sent with another reach than chosen: with no internet another provider can't answer.
        if (l.less?.noInternet == true && byKey(s)) return nebrio.isolated.WordsIsolated.providerNeedsInternet
        return null
    }
    fun addReadFolder(path: String) { if (st.readFolders.size < MaxReadFolders && path !in st.readFolders && path !in st.writeFolders) { edit { it.copy(readFolders = it.readFolders + path) }; publish() } }
    fun removeReadFolder(path: String) { edit { it.copy(readFolders = it.readFolders - path) }; publish() }

    /**
     * A further folder the sealed session may change: at most four, only where the server takes
     * them; each is asked about by the server before the start. One it may already read is moved here from there.
     */
    fun addWriteFolder(path: String) {
        if (!writes().can || path.isBlank()) return
        edit { if (it.writeFolders.size >= MaxWriteFolders || path in it.writeFolders || it.limits?.onCopy == true) it else it.copy(writeFolders = it.writeFolders + path, readFolders = it.readFolders - path, confirmed = emptyList(), confirmation = null) }
        publish()
    }
    fun removeWriteFolder(path: String) { edit { it.copy(writeFolders = it.writeFolders - path, confirmed = emptyList(), confirmation = null) }; publish() }

    private fun writes(): Offer = if (st.limits?.onCopy == true) Offer.no(Words.copyChangesNoOther()) else Offer.Yes

    private fun sealedOffer(): Offer {
        val v = view() ?: return Offer(false, null)
        if (Feature.Sealed !in (v.picture?.facts?.features ?: emptySet())) return Offer.no(Words.notOnThisServer())
        return when (val s = v.picture?.facts?.can?.sealed) {
            is MachineCan.Sealed.Possible -> Offer.Yes
            is MachineCan.Sealed.Impossible -> Offer.no(Words.sealedImpossible(s.why))
            null -> Offer.no(Words.notOnThisServer())
        }
    }

    // ---- words and files

    /** The first words' box for the microphone (`talk.speaking`); one opened later is another box, and takes nothing of an earlier one's. */
    val spokenBox: nebrio.speaking.SpokenBox get() {
        val mine = opening
        return object : nebrio.speaking.SpokenBox {
            override val key = "start|$mine"
            override val server get() = st.server
            override fun read() = st.text
            override fun write(text: String) {
                synchronized(lock) { if (opening != mine || !isOpen) return; st = st.copy(text = text, dictated = text.isNotBlank(), sweeping = null) }
                publish()
            }
        }
    }
    /** The cursor is in the box: a computer that is to listen gets ready. */
    fun writing() = talk.speaking.opened(spokenBox)
    /** Where the person put the cursor, or what they selected: spoken words go there. */
    fun cursor(place: nebrio.speaking.TextPlace) = talk.speaking.cursor(spokenBox, place)
    /** The key that starts was held: speaks on, or asks when to start, as the device is set; or a line says why not. Nothing starts. */
    fun hold(later: () -> Unit) = talk.speaking.hold(spokenBox, nebrio.speaking.LaterWay({ laterOffer(startBlocked()).let { if (it.can) null else it.why ?: Words.laterNotOnServer() } }, later))

    fun type(text: String) {
        if (talk.speaking.edited(spokenBox, text)) return
        edit { it.copy(text = text, dictated = it.dictated && text.isNotBlank(), sweeping = it.sweeping?.takeIf { w -> w == text.trim() }) }; publish()
        if (text.startsWith("/") && st.commands == BoxPart.KnownCommands.Unfetched) loadCommands()
    }

    /** The `/` list while the first message is written: the commands of the agent in that folder. */
    private fun loadCommands() {
        val key = st.server ?: return
        val a = st.agent ?: return
        if (!talk.live(key)) return
        val (mine, folder) = synchronized(lock) { st = st.copy(commands = BoxPart.KnownCommands.Asking); ++commandsAsked to st.folder }
        publish()
        commandsLoad = talk.scope.launch {
            val r = talk.send(key, nebrio.model.wire.ListCommands(RequestIds.next(), a, null, folder))
            edit { cur -> if (commandsAsked != mine) cur else cur.copy(commands = when (r) {
                is Sent.Ok -> BoxPart.KnownCommands.Got(r.value.supported, r.value.commands).also { if (it.supported) talk.store.keepList(key, a, it.list) }
                is Sent.Refused -> BoxPart.KnownCommands.Failed(Words.refusal(r.refusal))
                else -> BoxPart.KnownCommands.Unfetched
            }) }
            publish()
        }
    }

    /** The newest reading of the `/` list (a start waits for it). */
    @Volatile private var commandsLoad: Job? = null

    /** Puts a command from the `/` list in the first message, written by the one function. */
    fun useCommand(name: String) = type(SlashCommands.typedOut(name))
    /** No to a first message that signs out everywhere: nothing is sent, the words stay. */
    fun keepSweeping() { edit { it.copy(sweeping = null, press = if (it.press == Press.OnItsWay) it.press else Press.Idle) }; publish() }

    /** The command of the list the first message begins with ([SlashCommands]). */
    private fun leadingCommand(s: State): SlashCommands.Found? {
        val read = (s.commands as? BoxPart.KnownCommands.Got)?.list
        val kept = if (read == null) s.server?.let { k -> s.agent?.let { a -> talk.store.lastList(k, a) } } else null
        return SlashCommands.find(s.text, SlashCommands.judgedBy(read, kept))
    }
    fun attach(file: LocalFileRef) { if (st.files.size + st.kept.size < BoxPart.MaxAttachments) { edit { it.copy(files = it.files + file) }; publish() } }
    fun removeFile(index: Int) { edit { it.copy(files = it.files.filterIndexed { i, _ -> i != index }) }; publish() }

    // ---- the same sheet, to start later

    /** What a sheet comes to when it is to start later: [what] with its files on the server already; [changing] when it was set before. */
    class ForLater internal constructor(val server: ServerKey, val what: nebrio.model.schedules.ScheduleWhat.Start, val changing: nebrio.model.schedules.Schedule?, internal val sheet: Long)

    private fun laterOffer(blocked: String?): Offer {
        if (view()?.picture == null) return Offer(false, null)
        if (st.caution == Caution.SkipAsking && !st.sealed) return Offer.no(nebrio.later.WordsLater.neverAsks)
        // A command that signs out everywhere asks each time; at night nobody would see it.
        if (leadingCommand(st)?.offer?.signsOutAll == true) return Offer.no(nebrio.later.WordsLater.signsOut)
        return if (blocked == null) Offer.Yes else Offer.no(blocked)
    }

    /** Takes the sheet as it is, sends its files up and hands it on to the form that asks when ([nebrio.later.ScheduleForm]). Nothing starts. */
    fun forLater(then: (ForLater) -> Unit) {
        val key = st.server ?: return
        val can = laterOffer(startBlocked())
        if (!can.can) { can.why?.let { w -> edit { it.copy(press = Press.Failed(w)) }; publish() }; return }
        val (s, sheet) = synchronized(lock) { st = st.copy(press = Press.OnItsWay, failed = null, wrongAt = null); st to opening }; publish()
        talk.scope.launch {
            val srv = talk.connections.server(key) ?: return@launch fail(Words.serverForgotten(desktop = talk.platform.device.desktop), sheet)
            val files = upload(srv, s.files) { fail(it, sheet) } ?: return@launch
            val what = nebrio.model.schedules.ScheduleWhat.Start(s.folder!!, s.agent!!, s.caution, s.provider?.value, s.model, s.effort, s.text, s.kept + files,
                if (!s.sealed) null else asShown(s, s.limits?.let { l -> l.copy(network = if (ownNetwork(l)) l.network else network(s), readFolders = s.readFolders, writeFolders = s.writeFolders) }
                    ?: nebrio.model.schedules.ScheduleWhat.Start.Sealed(network(s), s.readFolders, s.writeFolders)),
                // Said by name also where nothing was picked: without it the server would take the subscription in use, and the sheet shows the one for new sessions.
                if (s.sealed) runsOn(s) else entry(s)?.entryId)
            // The files are up: pressed again, they aren't sent a second time.
            val here = synchronized(lock) { (opening == sheet && isOpen).also { if (it) st = st.copy(press = Press.Idle, files = st.files - s.files.toSet(), kept = s.kept + files) } }
            if (!here) landed(sheet) { it.copy(files = it.files - s.files.toSet(), kept = s.kept + files) }
            publish()
            if (here) then(ForLater(key, what, s.scheduled, sheet))
        }
    }

    private fun network(s: State) = if (s.homeNetwork) HomeNetwork else InternetOnly
    /** Its network is neither of the two this sheet can choose between: `less`, or a word only a newer server knows. */
    private fun ownNetwork(l: nebrio.model.schedules.ScheduleWhat.Start.Sealed) = l.network != HomeNetwork && l.network != InternetOnly

    /** It was set: the sheet it came from closes (not a newer one). */
    fun laterSet(l: ForLater) = closeStarted(l.sheet)

    /** Opens the sheet on a start already set for later, to change it; saving goes through [forLater] again. */
    fun change(server: ServerKey, s: nebrio.model.schedules.Schedule) {
        val w = s.what as? nebrio.model.schedules.ScheduleWhat.Start ?: return
        begin(server, w.folder, w.firstText.orEmpty(), emptyList(), w.agent, w.providerId?.let(::ProviderId))
        if (st.server != server) return
        // What was set stays as set, also an agent that isn't ready just now: the sheet says so rather than choosing another.
        // On the one list it is said by its entry; one set without a word runs on the subscription in use, and that is what is shown then.
        val p = talk.view(server)?.picture; val listed = nebrio.manage.Entries.of(p, w.agent) != null
        val on = if (!listed) null else w.runsOn ?: w.providerId?.takeIf { it != "subscription" } ?: if (w.sealed != null) null else p?.accounts?.firstOrNull { it.agent == w.agent }?.accounts?.firstOrNull { it.inUse }?.accountId
        edit { it.copy(agent = w.agent, provider = if (listed) null else w.providerId?.let(::ProviderId), runsOn = on, model = w.model, effort = w.effort, caution = w.caution, cautionChosen = true, sealed = w.sealed != null,
            homeNetwork = w.sealed?.network == HomeNetwork, limits = w.sealed?.takeIf { l -> ownNetwork(l) || l.onCopy || l.less != null || l.more != null || l.notAllKnown }, readFolders = w.sealed?.readFolders.orEmpty(), writeFolders = w.sealed?.writeFolders.orEmpty(), scheduled = s, kept = w.firstAttachments) }
        publish()
    }
    fun removeKept(index: Int) { edit { it.copy(kept = it.kept.filterIndexed { i, _ -> i != index }) }; publish() }
    private fun attachmentName(a: AttachmentRef): String = Visible.line(when (a) { is AttachmentRef.Upload -> a.name; is AttachmentRef.ServerFile -> a.name; is AttachmentRef.Unrecognised -> a.kind })

    /** Sends [files] up; null (after [fail]) when one couldn't go. */
    private suspend fun upload(srv: nebrio.connection.Server, files: List<LocalFileRef>, fail: (String) -> Unit): List<AttachmentRef>? {
        val atts = ArrayList<AttachmentRef>()
        for (f in files) {
            val ready = talk.platform.photos.prepare(f) ?: run { fail(Words.fileUnreadable(f.name, desktop = talk.platform.device.desktop)); return null }
            val id: UploadId = when (val r = srv.outbox.attach(ready.ref, ready.name, ready.contentType)) {
                is AttachResult.Added -> r.id
                is AttachResult.PastLimit -> { fail(Words.fileTooLarge(f.name, r.size, r.limit)); return null }
                else -> { fail(Words.fileUnreadable(f.name, desktop = talk.platform.device.desktop)); return null }
            }
            val done = withTimeoutOrNull(UploadWait) { srv.outbox.uploads.first { l -> l.firstOrNull { it.id == id }?.let { it.done != null || it.refusal != null } ?: true } }
            val u = done?.firstOrNull { it.id == id }?.done ?: run { fail(Words.uploadFailedFirst()); return null }
            atts += AttachmentRef.Upload(id, u.name, u.size, u.picture)
        }
        return atts
    }

    // ---- starting

    fun start() = startChecked(listKnown = false)

    /**
     * A first message that begins as a command is judged by the `/` list, as in the box: the start waits for
     * the list when it is being read (or wasn't asked for, as after a share); one the terminal opens, or one without the
     * words it needs, is refused; one that signs out everywhere asks first.
     */
    private fun startChecked(listKnown: Boolean) {
        if (st.scheduled != null) return // This sheet changes what is set for later; it starts nothing now.
        val key = st.server ?: return
        val blocked = startBlocked()
        if (blocked != null) { edit { it.copy(press = Press.Failed(blocked)) }; publish(); return }
        if (!listKnown && SlashCommands.looksLikeOne(st.text)) {
            if (st.commands == BoxPart.KnownCommands.Unfetched) loadCommands()
            if (st.commands == BoxPart.KnownCommands.Asking) {
                val (sheet, load) = synchronized(lock) { st = st.copy(press = Press.OnItsWay, failed = null, wrongAt = null); opening to commandsLoad }; publish()
                talk.scope.launch {
                    load?.join()
                    val same = synchronized(lock) { (opening == sheet && isOpen).also { if (it) st = st.copy(press = Press.Idle) } }
                    if (same) startChecked(listKnown = true) else landed(sheet)
                }
                return
            }
        }
        val cmd = leadingCommand(st)
        if (cmd != null && cmd.offer.signsOutAll && st.sweeping != st.text.trim()) {
            edit { it.copy(sweeping = it.text.trim(), press = Press.Idle) }; publish(); return
        }
        val (s, sheet) = synchronized(lock) { st = st.copy(press = Press.OnItsWay, failed = null, wrongAt = null, sweeping = null); st to opening }; publish()
        talk.scope.launch { send(key, s, sheet, cmd?.takeIf { it.thenWords }) }
    }

    /** [thenWords]: the first message is a command that takes no words, with words after it: they follow it. */
    private suspend fun send(key: ServerKey, s: State, sheet: Long, thenWords: SlashCommands.Found? = null) {
        val fail = { says: String -> fail(says, sheet) }
        val srv = talk.connections.server(key) ?: return fail(Words.serverForgotten(desktop = talk.platform.device.desktop))
        // Files go up first; the first message names them.
        val again = s.went?.takeIf { it.server == key && it.text == s.text && it.files == s.files && it.kept == s.kept && it.command == thenWords?.written && it.first?.dictated == s.dictated.takeIf { d -> d } }
        val atts = again?.attachments ?: (s.kept + (upload(srv, s.files, fail) ?: return))
        val first = if (again != null) again.first else when {
            thenWords != null -> StartSession.FirstMessage(MessageId(RequestIds.next().value), thenWords.written, emptyList(), s.dictated.takeIf { it })
            s.text.isNotBlank() || atts.isNotEmpty() -> StartSession.FirstMessage(MessageId(RequestIds.next().value), s.text, atts, s.dictated.takeIf { it })
            else -> null
        }
        val req = StartSession(
            RequestIds.next(), s.folder!!, s.agent!!, s.caution, s.provider, s.model, s.effort, first,
            s.trustYes?.let { StartSession.Trust(it.id, it.digest) },
            if (s.sealed) asShown(s, formOf(s)).let { l -> StartSession.Sealed(l.network, l.readFolders, l.writeFolders, l.onCopy, l.less, l.more) } else null,
            s.confirmed, runsOn(s),
        )
        val r = talk.send(key, req)
        val asked = r is Sent.Refused && (r.refusal.cause == Refusal.Cause.NeedsConfirmation || r.refusal.cause == Refusal.Cause.NeedsTrust)
        if (r !is Sent.Ok) editIf(sheet) { it.copy(went = if (asked) Went(key, s.text, s.files, s.kept, thenWords?.written, atts, first) else null) }
        when (r) {
            is Sent.Ok -> {
                talk.store.saveChoices(key, LastStart(s.folder, s.agent, s.provider))
                talk.log.note("session.started", "chars" to s.text.length.toLong(), "files" to atts.size.toLong())
                // The words after a command that takes none go next, as a message of their own, with the files.
                if (thenWords != null) srv.outbox.send(r.value.sessionId, thenWords.rest, atts.filterIsInstance<AttachmentRef.Upload>().map { it.uploadId }, atts.filterIsInstance<AttachmentRef.ServerFile>().map { it.path })
                closeStarted(sheet)
                // Not begun yet: it stands in the line, and there is no page of it to open (PROTOCOL §11.20).
                val waits = r.value.waits
                if (waits != null) talk.notes.say(nebrio.isolated.WordsIsolated.startWaits(waits)) else talk.whereabouts.open(LastScreen.Screen.Session(key, r.value.sessionId))
            }
            is Sent.Refused -> when {
                r.refusal.cause == Refusal.Cause.NeedsConfirmation && r.refusal.confirmation != null -> { editIf(sheet) { it.copy(press = Press.Idle, confirmation = r.refusal.confirmation) }; publish() }
                r.refusal.cause == Refusal.Cause.NeedsTrust && r.refusal.trust != null -> { editIf(sheet) { it.copy(press = Press.Idle, trust = r.refusal.trust) }; publish() }
                else -> { editIf(sheet) { it.copy(wrongAt = nebrio.isolated.FormField.of(r.refusal.field)) }; fail(Words.startFailed(Words.refusal(r.refusal))) }
            }
            is Sent.NotKnown -> fail(Words.startNotKnown())
            is Sent.NotSent -> fail(talk.notSent(r.why, talk.view(key)?.name ?: ""))
        }
    }

    /** Fails with the words kept in the sheet; said as a passing note too, in case the sheet was closed. */
    private fun fail(says: String, sheet: Long) {
        val here = synchronized(lock) { (opening == sheet).also { if (it) st = st.copy(press = Press.Failed(says), failed = says) } && isOpen }
        if (!here) { landed(sheet); talk.notes.say(says) } else publish()
    }

    /** Changes the state only while the same sheet is open as when the request went. */
    private fun editIf(sheet: Long, f: (State) -> State) = synchronized(lock) { if (opening == sheet) st = f(st) }

    /** Less at stake for the same work, in place of a yes: the start becomes an isolated one, on a copy where that was chosen. Nothing starts by it. */
    fun saferInstead(way: nebrio.model.common.AtStake.Safer) {
        if (st.confirmation?.atStake?.safer?.contains(way) != true) return
        decline(); isolateInstead(way == nebrio.model.common.AtStake.Safer.Copy)
    }
    private fun isolateInstead(onCopy: Boolean) { sealed(true); if (onCopy && st.sealed) isolatedCopy(true) }
    /** The sheet opened on an isolated start, for whoever chose that in place of a session that stops asking. */
    internal fun beginIsolated(server: ServerKey, folder: String, agent: AgentKind, provider: ProviderId?, onCopy: Boolean) { begin(server, folder, null, emptyList(), agent, provider); if (st.server == server) isolateInstead(onCopy) }
    /** The start as chosen but without the internet, which is off for isolated sessions there; only on the person's word ([SheetPicture.withoutInternet]). */
    fun startWithoutInternet() { if (flow.value?.withoutInternet == null) return; form { iso.notPreset(iso.reach(it, nebrio.isolated.IsolatedReach.NoInternet)) }; start() }

    /** Yes to the server's question: the start goes again with this confirmation. */
    fun confirm() { val c = st.confirmation ?: return; edit { it.copy(confirmation = null, confirmed = it.confirmed + c.id) }; start() }
    /** No: nothing is sent; the sheet stays as it was. */
    fun decline() { edit { it.copy(confirmation = null, press = Press.Idle) }; publish() }
    /** Trusting the folder, for these very words (their digest). */
    fun trust(yes: Boolean) {
        val t = st.trust ?: return; val server = st.server
        edit { it.copy(trust = null, trustYes = if (yes) t else null, press = Press.Idle) }
        // The session is on the list and waits with this question: a no ends it.
        if (yes) start() else { publish(); if (server != null) talk.endAtTrust(server, t) }
    }
    /** Neither: the question waits, on the session's own page, for as long as it takes. Where the server kept no such session, it is a no. */
    fun trustLater() {
        val t = st.trust ?: return; val server = st.server
        val session = t.sessionId
        if (session == null || server == null) return trust(false)
        closeStarted(synchronized(lock) { opening })
        talk.whereabouts.open(LastScreen.Screen.Session(server, session))
    }

    private fun startBlocked(): String? {
        val key = st.server ?: return Words.pickServer()
        val v = talk.view(key) ?: return Words.serverForgotten(desktop = talk.platform.device.desktop)
        if (!v.live) return Words.notConnectedNothingSent(v.name)
        if (st.press == Press.OnItsWay) return Words.alreadyOnItsWay()
        if (talk.speaking.holds(spokenBox.key)) return nebrio.speaking.WordsSpeaking.stillListening
        if (st.folder.isNullOrBlank()) return Words.takeFolder()
        val a = st.agent ?: return Words.noAgentReady()
        if (!ready(key, a)) return Words.agentNotReady(a)
        // One kept or set for later as isolated is never started as an ordinary one because the server can't (any more).
        if (st.sealed) sealedOffer().let { if (!it.can) return it.why ?: Words.notOnThisServer() }
        if (st.files.size + st.kept.size > BoxPart.MaxAttachments) return Words.tooManyFiles(BoxPart.MaxAttachments)
        if (st.sealed && (st.files.isNotEmpty() || st.kept.isNotEmpty())) return Words.sealedNoFiles(desktop = talk.platform.device.desktop)
        if (st.caution == Caution.Unknown) return Words.pickCaution()
        isolatedBlocked(st)?.let { return it }
        leadingCommand(st)?.let(SlashCommands::refusal)?.let { return it }
        return null
    }

    // Under the lock: a publication begun from an older state (a watcher's) can't land after a newer one.
    private fun publish(): Unit = synchronized(lock) {
        if (!isOpen || settingUp > 0) return
        val s = st
        val views = talk.connections.views.value
        val v = view()
        val key = s.server
        val agents = v?.picture?.agents?.values.orEmpty().filter { it.agent != AgentKind.Unknown }.map { a ->
            AgentLine(a.agent, Words.agent(a.agent), if (key != null && ready(key, a.agent)) Offer.Yes else Offer.no(a.notReady?.says ?: Words.agentNotReady(a.agent)), a.agent == s.agent, a.notReady?.command)
        }
        val features = v?.picture?.facts?.features ?: emptySet()
        val providers = if (list(s) == null && s.agent == AgentKind.ClaudeCode && Feature.Providers in features) v?.picture?.providers.orEmpty() else emptyList()
        val cautions = Cautions.offered(s.agent, s.caution)
        val sealedOffer = sealedOffer()
        val blocked = startBlocked()
        val picture = SheetPicture(
            servers = views.filter { it.reachability !is nebrio.model.connection.Reachability.Unpaired }.map { ServerLine(it.record.key, it.name, if (it.live) Offer.Yes else Offer.no(Words.notConnectedNothingSent(it.name)), it.record.key == key) },
            server = key, folder = s.folder,
            folders = s.folders.map { FolderLine(it.path, it.name, it.repository, it.computerMayAsk) },
            folderSays = s.folderSays, folderPress = s.folderPress,
            agents = agents.takeIf { it.size > 1 } ?: emptyList(),
            agent = s.agent,
            providers = providers.map { ProviderLine(it.id, it.name, it.trouble?.let { t -> Words.providerTroubleShort(t.kind) }, it.id == s.provider) },
            runsOn = list(s)?.let { l -> nebrio.manage.Entries.toStartOn(l, s.sealed, runsOn(s)) }.orEmpty(),
            models = s.models?.let { m -> ModelSearch.view(m, s.modelQuery, s.model) }
                ?: s.modelsSays?.let { ModelsView(emptyList(), null, emptyList(), null, it) },
            model = s.model, effort = s.effort,
            cautions = cautions, caution = s.caution, cautionWarning = Words.cautionWarning(s.caution),
            sealedOffer = sealedOffer, sealed = s.sealed,
            homeNetwork = if (s.sealed) (if (s.limits?.let(::ownNetwork) == true) Offer.no(Words.reachStays()) else if ((v?.picture?.facts?.can?.sealed as? MachineCan.Sealed.Possible)?.homeNetworkPossible == true) Offer.Yes else Offer.no(Words.homeNetworkImpossible())) else Offer(false, null),
            homeNetworkOn = s.homeNetwork, readFolders = s.readFolders,
            sealedNote = if (s.sealed) Words.sealedNote(MaxReadFolders) else null,
            text = s.text, files = s.files.map { it.name },
            start = if (s.scheduled != null) Offer(false, null) else if (blocked == null) Offer.Yes else Offer.no(blocked),
            press = s.press,
            confirmation = s.confirmation?.let { c -> Confirms.view(c) },
            trust = s.trust?.let { TrustView(it.folder, it.words, Words.trustYes(), Words.trustNo(), if (s.sealed) nebrio.isolated.WordsIsolated.trustOnlyIsolated else null) },
            failed = s.failed,
            walk = folderWalk.picture.value,
            commands = commandsPicture(s),
            sweeping = s.sweeping?.let { Words.signsOutEverywhere(it) },
            projectName = s.projectName,
            projectNameProblem = s.projectName?.let { projectNameProblem(it.trim()) },
            writeFolders = if (s.sealed) s.writeFolders else emptyList(),
            writeOffer = if (s.sealed) writes() else Offer(false, null),
            writeNote = if (s.sealed && writes().can) nebrio.sealing.WordsSealing.writeFoldersNote else null,
            later = laterOffer(blocked), changesScheduled = s.scheduled != null,
            keptFiles = s.kept.map { attachmentName(it) },
            isolated = if (s.sealed) nebrio.isolated.IsolatedStart.form(formOf(s), features, v?.picture?.isolatedChoices, s.folder, if ((v?.picture?.facts?.can?.sealed as? MachineCan.Sealed.Possible)?.homeNetworkPossible == true) Offer.Yes else Offer.no(Words.homeNetworkImpossible()),
                !byKey(s), s.agent, v?.picture?.accounts?.firstOrNull { it.agent == s.agent }?.isolated, s.tools, s.toolsSays, v?.picture?.sealedStatus?.images, noEnd = keepsNoEnd(s),
                internet = v?.picture?.settings?.isolatedInternet?.takeIf { Feature.IsolatedInternet in features }, server = v?.name.orEmpty(), room = v?.picture?.settings?.isolatedRoom) else null,
            withoutInternet = if (s.sealed && s.scheduled == null && noInternetThere() && s.limits?.notAllKnown != true && iso.reach(formOf(s)) != nebrio.isolated.IsolatedReach.NoInternet) nebrio.isolated.WordsIsolated.startWithout else null,
            ownQuestions = if (s.sealed && s.agent != null) nebrio.isolated.OwnQuestions.blocks(v?.picture, s.agent)?.let { OwnQuestionsNeeded(s.agent, it, nebrio.isolated.WordsOwnQuestions.answerThem) } else null,
            wrongAt = s.wrongAt,
            speaking = talk.speaking.on(spokenBox),
            standardModel = s.models?.usual?.label?.takeIf { it.isNotBlank() }?.let { Words.standardNow(Visible.line(it)) }, standardEffort = s.models?.usualEffort?.let { Words.standardNow(nebrio.home.WordsHome.effortShort(it)) },
            staysAsSet = s.limits?.takeIf { s.sealed && !s.formUsed }?.let { if (ownNetwork(it)) Words.reachStays() else Words.restStays() },
        )
        drawing?.invoke { flow.value = picture } ?: run { flow.value = picture }
    }

    /** The `/` list for the first message, as the box words it. */
    private fun commandsPicture(s: State): CommandsPicture? = SlashCommands.picture(s.text, s.commands, s.server?.let { k -> s.agent?.let { talk.store.commands(k, it) } },
        notAsked = s.server?.let { k -> if (talk.live(k)) null else Words.notConnectedNothingSent(talk.view(k)?.name ?: "") })

    companion object {
        const val MaxReadFolders = nebrio.isolated.IsolatedLimits.READ_FOLDERS
        const val MaxWriteFolders = nebrio.isolated.IsolatedLimits.WRITE_FOLDERS
        private const val HomeNetwork = "home_network"
        private const val InternetOnly = "internet_only"
        /** How long a start waits for a file on its way: a full-sized photo over a slow mobile line takes about a minute, and nobody looks at a waiting sheet for longer than two. */
        const val UploadWait = 120_000L

        /** Why a project name can't be made, or null. */
        fun projectNameProblem(n: String): String? = when {
            n.isEmpty() -> Words.projectNameEmpty()
            n.length > nebrio.model.common.Limits.PROJECT_NAME -> Words.projectNameLong(nebrio.model.common.Limits.PROJECT_NAME)
            n.contains('/') || n.contains('\\') -> Words.projectNameSlash()
            n.startsWith(".") -> Words.projectNameDot()
            n.any { it.isISOControl() } -> Words.projectNameControl()
            else -> null
        }
    }
}

@Immutable
data class SheetPicture(
    val servers: List<ServerLine>,
    val server: ServerKey?,
    val folder: String?,
    val folders: List<FolderLine>,
    /** The computer may ask its owner before letting a folder be read (macOS). */
    val folderSays: String?,
    val folderPress: Press,
    /** Empty when there is only one agent: no choice is shown. */
    val agents: List<AgentLine>,
    val agent: AgentKind?,
    val providers: List<ProviderLine>,
    val models: ModelsView?,
    val model: String?,
    val effort: String?,
    val cautions: List<CautionLine>,
    val caution: Caution,
    val cautionWarning: String?,
    val sealedOffer: Offer,
    val sealed: Boolean,
    val homeNetwork: Offer,
    val homeNetworkOn: Boolean,
    val readFolders: List<String>,
    val sealedNote: String?,
    val text: String,
    val files: List<String>,
    val start: Offer,
    val press: Press,
    val confirmation: ConfirmView?,
    val trust: TrustView?,
    /** Why the start failed; the words stay in the sheet. */
    val failed: String?,
    /** Walking to a folder, or typing its path; null while not walking. */
    val walk: WalkPicture? = null,
    /** The `/` list while the first message begins with a command; null otherwise. */
    val commands: CommandsPicture? = null,
    /** A first message that signs out everywhere: asks first; start again to say yes, [StartSheet.keepSweeping] for no. */
    val sweeping: String? = null,
    /** The name of a new project as it is typed ([StartSheet.typeProjectName]); null before any. */
    val projectName: String? = null,
    /** Why that name can't be made (the server checks the same); null while it can. */
    val projectNameProblem: String? = null,
    /** Further folders the sealed session may change, whether they can be chosen, and what to say of them. */
    val writeFolders: List<String> = emptyList(),
    val writeOffer: Offer = Offer(false, null),
    val writeNote: String? = null,
    /** "Start later" ([StartSheet.forLater]); no button where it can't without a why. */
    val later: Offer = Offer(false, null),
    /** The sheet shows a start that is already set for later, to change it. */
    val changesScheduled: Boolean = false,
    val keptFiles: List<String> = emptyList(),
    /** The schedule's start has limits this sheet doesn't show one by one: a sentence that they stay. null: nothing to say. */
    val staysAsSet: String? = null,
    /** The form of an isolated start, while [sealed]: drawn in place of [homeNetwork] and [staysAsSet]; null: an ordinary start. */
    val isolated: nebrio.isolated.IsolatedForm? = null,
    /** The chosen reach can't be had, the internet being off there: the button that starts it without ([StartSheet.startWithoutInternet]). */
    val withoutInternet: String? = null,
    /** The agent's own questions stand before this start: `App.ownQuestions` opens their sheet. */
    val ownQuestions: OwnQuestionsNeeded? = null,
    /** What the refusal in [failed] is about: mark that field. */
    val wrongAt: nebrio.isolated.FormField? = null,
    /** Speaking into the first words. While its `shown` isn't null, that is what the box shows in place of [text]. */
    val speaking: nebrio.speaking.SpeakingBox? = null,
    /** What "the standard" means today (shown at [model] or [effort] null, which are then left to the server); null: not told. */
    val standardModel: String? = null, val standardEffort: String? = null,
    /** What it can run on, of the one list, drawn in place of [providers]; empty: the server has none, or the agent is another. */
    val runsOn: List<nebrio.manage.EntryPick> = emptyList(),
)

@Immutable data class ServerLine(val key: ServerKey, val name: String, val offer: Offer, val chosen: Boolean)
@Immutable data class FolderLine(val path: String, val name: String, val repository: String?, val computerMayAsk: Boolean)
@Immutable data class AgentLine(val agent: AgentKind, val label: String, val offer: Offer, val chosen: Boolean, val command: String?)
@Immutable data class ProviderLine(val id: ProviderId, val name: String, val trouble: String?, val chosen: Boolean)
/** [says]: why nothing starts yet; [label]: the button to the sheet with the questions of [agent]. */
@Immutable data class OwnQuestionsNeeded(val agent: AgentKind, val says: String, val label: String)
@Immutable data class TrustView(val folder: String, val words: String, val yes: String, val no: String,
    /** What a yes holds for, beside the agent's own words; null: nothing to add. */
    val note: String? = null)
