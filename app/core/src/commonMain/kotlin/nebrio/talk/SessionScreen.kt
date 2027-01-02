package nebrio.talk

import nebrio.platform.*
import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.connection.Server
import nebrio.connection.News
import nebrio.manage.TroubleCard
import nebrio.model.accounts.Caution
import nebrio.model.common.AgentKind
import nebrio.model.common.At
import nebrio.model.common.ClockOffset
import nebrio.model.common.HelperId
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.connection.Feature
import nebrio.model.connection.Reachability
import nebrio.model.connection.ServerView
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Control
import nebrio.model.sessions.HelperState
import nebrio.model.sessions.Lookup
import nebrio.model.sessions.SessionActivity
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.LookUpSession
import nebrio.model.wire.ServerEvent
import nebrio.sending.RequestIds

/**
 * One session's screen: one immutable [picture] of all
 * it shows, and functions for all that can be done, gathered in its parts: [chat], [asks], [box], [changes] and the
 * terminal ([terminal]). It is bound to its server (CS-61) and says nothing to it unless it is connected (CS-62). When the
 * conversation becomes another (going back, clearing, moving), the screen follows it, with its box.
 */
class ViewedSession internal constructor(internal val talk: Talk, val server: ServerKey, first: SessionId,
    /** Only this helper's conversation, for the pane beside the session: the session's own screen looks after where it goes. */
    internal val helper: HelperId? = null) {
    /** The one helper this screen is about; null: the session itself. */
    val about: HelperId? get() = helper
    internal val scope = CoroutineScope(talk.scope.coroutineContext + SupervisorJob(talk.scope.coroutineContext[Job]))
    internal val idFlow = MutableStateFlow(first)
    /** The session shown now: changes when the conversation moves to another. */
    val sessionId: StateFlow<SessionId> get() = idFlow

    internal val lookupFlow = MutableStateFlow<Lookup?>(null)
    private val pictureFlow = MutableStateFlow(ViewedPicture.empty(talk.view(server)?.name ?: ""))
    /** A counter, not events: the collector always sees the latest, even one poked before it started. */
    private val pokes = MutableStateFlow(0L)

    val chat = ChatPart(this)
    val asks = AskPart(this)
    val box = BoxPart(this)
    val changes = ChangePart(this)
    /** The agent's own terminal shown to the phone. */
    val terminal = TerminalPage(this)
    /** The permission rules in force for this session (`session.rules`). */
    val rules = RulesPart(this)
    /** Its tool servers as they are in it now, and connecting one again (`session.tool_servers`). */
    val toolServers = ToolServersPart(this)
    /** Commands left running in the background (`session.background_commands`). */
    val background = BackgroundPart(this)
    /** What this session set going and waits for (`session.awaited`): the first part of the sheet [SessionPage.Background] opens. */
    val awaited = AwaitedPart(this)
    /** The calls to tool servers that run now: the second part of that sheet (`session.tool_calls`). */
    val runningCalls = RunningCallsPart(this)
    /** Calls refused while nobody looked: let through or put away (`refused.list`). */
    val refused = RefusedPart(this)
    private val sheetFlow = MutableStateFlow<SessionSheet?>(null)
    /** Opens the screen on one of its sheets: the model (its list is read), the effort, or how freely it acts. */
    fun openSheet(sheet: SessionSheet) {
        sheetFlow.value = sheet
        if (sheet == SessionSheet.Model || sheet == SessionSheet.Effort) changes.loadModels()
    }
    fun closeSheet() { sheetFlow.value = null }
    /** Opens the screen on one of its parts: a sheet ([openSheet]) or a page ([show]), as [SessionOpener] does from elsewhere. */
    fun openOn(on: SessionOn) = when (on) {
        SessionOn.Model -> openSheet(SessionSheet.Model)
        SessionOn.Effort -> openSheet(SessionSheet.Effort)
        SessionOn.Freedom -> openSheet(SessionSheet.Freedom)
        SessionOn.Asks -> openSheet(SessionSheet.Asks)
        SessionOn.Rules -> show(SessionPage.Rules)
        SessionOn.ToolServers -> show(SessionPage.ToolServers)
        SessionOn.Refused -> show(SessionPage.Refused)
        SessionOn.Background -> show(SessionPage.Background)
    }
    /** Opens a plan or a scratch file of [ViewedPicture.privateFiles] in the app's viewer, view only. */
    fun openPrivate(line: PrivateFileLine) {
        if (!line.offer.can || !talk.live(server)) return
        val agent = nebrio.model.common.AgentKind.ClaudeCode // the paths are Claude Code's, as the chat's links
        val target = when (line.kind) { PrivateKind.Plan -> FileTarget.Plan(agent, line.name); PrivateKind.Scratch -> FileTarget.Scratch(agent, line.name) }
        talk.viewer?.open(server, target, idFlow.value)
    }
    /** Goes to a session of [ViewedPicture.family], the one that started this or one it started, or to the isolated one that does a helper's work here. */
    fun openRelative(id: SessionId) {
        val f = pictureFlow.value.family
        if (pictureFlow.value.asks.below.none { it.session == id } && f?.startedBy?.session != id && f?.started.orEmpty().none { it.session == id } && pictureFlow.value.chat.rows.none { r -> (r as? ChatRow.Helper)?.turned?.session == id }) return
        talk.whereabouts.open(nebrio.model.device.LastScreen.Screen.Session(server, id))
    }

    /** Goes to the one this conversation goes on in: the server names the newest, however many lie between. */
    fun openContinued() {
        val to = input().summary?.continuedAs?.to ?: return
        talk.whereabouts.open(LastScreen.Screen.Session(server, to))
    }

    /** The project's files: the folder screen on the session's folder, when it can be browsed. */
    fun openFiles() {
        val i = input()
        val s = i.summary ?: return
        if (!ProjectFiles.offer(s, i.live, i.serverName).can) return
        talk.whereabouts.open(LastScreen.Screen.Folder(server, s.projectFolder))
    }

    /** Opens one of the pages ([rules], [toolServers], [background], [refused]). */
    fun show(page: SessionPage) = part(page).open()
    internal fun part(page: SessionPage): PagePart<*, *> = when (page) {
        SessionPage.Rules -> rules; SessionPage.ToolServers -> toolServers; SessionPage.Background -> background; SessionPage.Refused -> refused
    }

    /** Everything the session screen shows. */
    val picture: StateFlow<ViewedPicture> get() = pictureFlow

    internal val srv: Server? get() = talk.connections.server(server)

    // What the listeners below use, made before they begin: another thread may run one before the constructor is through.

    @Volatile internal var troubleCard: TroubleCard? = null
    /** A starter not on the list, asked after once (`session.lookup`): what came back, by its id (null = nothing known). */
    private val starterLookups = MutableStateFlow<Map<SessionId, Lookup?>>(emptyMap())
    /**
     * The sessions this screen has gone on from, on this connection. A move to the session itself, or back to one of these, is
     * no way on: it is kept as "gone" and not asked about again before the next connection.
     */
    private val movedFrom = HashSet<SessionId>()
    /** The session a server refused to look up: asked again on the next connection. */
    @Volatile private var notTold: SessionId? = null
    /**
     * The connection the last question went out on. A server is live a moment before its new picture is told: that news is no
     * reason to ask once more what was asked on this very connection.
     */
    private var askedOn: Reachability.Connected? = null
    /** A question where the session is, is on its way. */
    @Volatile private var looking = false

    init {
        fun <T> watch(f: Flow<T>) = scope.launch { f.collect { poke() } }
        val s = srv
        if (s != null) {
            watch(s.view)
            watch(s.outbox.messages); watch(s.outbox.uploads); watch(s.outbox.returned); watch(s.outbox.results)
            // Listening before the screen is handed out. News isn't kept for those who come later: begun whenever a
            // thread got to it, a conversation moved meanwhile was never followed.
            scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { s.connection.news.collect { n -> news(n) } }
        }
        watch(idFlow); watch(lookupFlow); watch(talk.ticks); watch(talk.answers.onTheWay); watch(talk.answers.ends)
        watch(talk.drafts.all); watch(talk.store.prompts); watch(sheetFlow); watch(talk.personal)
        @OptIn(ExperimentalCoroutinesApi::class)
        scope.launch { idFlow.flatMapLatest { id -> srv?.view?.value?.picture?.sessions?.get(id)?.agent?.let { talk.standing.trouble(server, it) } ?: emptyFlow<TroubleCard?>() }.collect { troubleCard = it; poke() } }
        chat.start(); asks.start(); box.start(); changes.start(); terminal.start()
        rules.start(); toolServers.start(); background.start(); awaited.start(); awaited.follow(); runningCalls.start(); refused.start()
        scope.launch { pokes.collect { rebuild() } }
        poke()
    }

    internal fun poke() { pokes.update { it + 1 } }

    /** Ends what the screen started: the chat is no longer followed, and its copy is kept on disk. */
    fun close() {
        chat.stop()
        terminal.close()
        scope.cancel()
    }

    /** What the connection tells. Open to tests, which choose the moment. */
    internal fun news(n: News) {
        val e = (n as? News.Event)?.event
        when {
            helper == null && e is ServerEvent.SessionGone && e.sessionId == idFlow.value && e.moved != null -> followTo(e.moved.to)
            e is ServerEvent.SideAnswer && e.sessionId == idFlow.value -> box.sideAnswer(e)
            n is News.Replaced -> { synchronized(this) { if (connected() !== askedOn) forgetMoves(null) }; poke() }
        }
        poke()
    }

    /** The conversation became another: the screen, its box and its waiting messages go there (PROTOCOL.md §3.5). [from]: only while it is still there. */
    internal fun followTo(to: SessionId, from: SessionId? = null) {
        // The box's words, the chat and the screen's conversation change in one step for the redraw, which runs
        // under the same monitor. Before, a redraw between the words moving and the conversation changing drew the old
        // conversation with an empty box (V-20, "expected the draft but was empty").
        synchronized(this) {
            val at = idFlow.value
            if (at == to || from != null && from != at) return
            talk.drafts.move(server, at, to)
            movedFrom += at
            following?.invoke()
            chat.turnTo(to)
            idFlow.value = to
            lookupFlow.value = null
        }
        talk.whereabouts.open(LastScreen.Screen.Session(server, to))
        poke()
    }

    /** For tests only: called while the screen follows its conversation to another, after the box's words have moved. */
    @Volatile internal var following: (() -> Unit)? = null

    // ---- the session that started this one, and those it started

    private fun family(i: Input): Family? {
        val sessions = i.view?.picture?.sessions ?: return null
        fun relative(s: nebrio.model.sessions.SessionSummary): Relative {
            val state = nebrio.home.SessionStates.of(s, i.live, i.serverName)
            return Relative(server, s.id, s.name.text, state.words, Words.relativeSpoken(s.name.text, state.words), box = nebrio.isolated.boxOf(s, state))
        }
        val by = i.summary?.let(nebrio.home.StartedBys::session)?.takeIf { it != i.id }?.let { id ->
            sessions[id]?.let(::relative) ?: starterElsewhere(i, id)
        }
        val started = sessions.values.filter { it.id != i.id && nebrio.home.StartedBys.session(it) == i.id }
            .sortedWith(compareBy({ it.name.text.lowercase() }, { it.id.value })).map(::relative)
        return if (by == null && started.isEmpty()) null else Family(by, started)
    }

    /** A starter not on the list: ended and in history, named; asked after once while connected. Not known: none. */
    private fun starterElsewhere(i: Input, id: SessionId): Relative? {
        val asked = starterLookups.value
        if (id !in asked) {
            if (i.live && starterLookups.compareAndSet(asked, asked + (id to null))) scope.launch {
                val r = talk.send(server, LookUpSession(RequestIds.next(), id))
                if (r is Sent.Ok) { starterLookups.update { it + (id to r.value) }; poke() }
            }
            return null
        }
        return when (val l = asked[id]) {
            is Lookup.History -> nebrio.home.SessionStates.of(null, i.live, i.serverName, ended = true).words.let { w ->
                Relative(server, id, l.item.name.text, w, Words.relativeSpoken(l.item.name.text, w)) }
            is Lookup.Listed -> Relative(server, id, l.session.name.text, null, Words.relativeSpoken(l.session.name.text, null))
            else -> null
        }
    }

    private fun connected() = srv?.view?.value?.reachability as? Reachability.Connected

    /** What was learnt on another connection counts no more. Called under the monitor. */
    private fun forgetMoves(on: Reachability.Connected?) { movedFrom.clear(); notTold = null; lookupFlow.value = null; askedOn = on }

    private fun leadsBack(to: SessionId): Boolean = synchronized(this) { to == idFlow.value || to in movedFrom }

    // ---- where a session not on the list is now

    /** Asks for it (`session.lookup`), once per connection. */
    private fun lookUpIfMissing(view: ServerView?, id: SessionId) {
        if (helper != null || view == null || !view.live || view.picture?.sessions?.containsKey(id) == true || lookupFlow.value != null || looking || notTold == id) return
        // All of it once more under the lock: the answer may have come, and the screen gone on, while this waited for it.
        synchronized(this) {
            if (looking || lookupFlow.value != null || notTold == id || idFlow.value != id) return
            connected().let { if (it !== askedOn) forgetMoves(it) }
            looking = true
        }
        scope.launch {
            // Free again only once what came is kept; a redraw in between asked a second time.
            try { lookedUp(id, talk.send(server, LookUpSession(RequestIds.next(), id))) } finally { looking = false }
            poke()
        }
    }
    /** Judged under the monitor [followTo] holds: when the news led the screen on in between, the answer is about the conversation before, and says nothing of the one it is at now. */
    private fun lookedUp(id: SessionId, r: Sent<Lookup>) {
        val on = synchronized(this) {
            if (idFlow.value != id) return
            if (r is Sent.Refused) notTold = id
            val l = (r as? Sent.Ok)?.value ?: return
            if (l is Lookup.Moved && !leadsBack(l.moved.to)) l.moved.to else { lookupFlow.value = if (l is Lookup.Moved) Lookup.Gone else l; return }
        }
        followTo(on, from = id)
    }

    // =================================================================================================================

    internal fun input(): Input {
        val view = srv?.view?.value
        val id = idFlow.value
        val summary = view?.picture?.sessions?.get(id)
        lookUpIfMissing(view, id)
        val now = talk.ticks.value.coerceAtLeast(talk.clock.now())
        val offset = view?.picture?.clock
        return Input(
            server = server, view = view, live = view?.live == true, id = id, summary = summary,
            activity = view?.picture?.activity?.get(id), now = now, offset = offset, serverNow = now + (offset?.millis ?: 0),
            features = view?.picture?.facts?.features ?: emptySet(), lookup = lookupFlow.value,
            several = talk.connections.views.value.size > 1,
        )
    }

    /** All that is asked here and under it ([nebrio.home.HangingTree.needs]); nothing in a sub-agent's own conversation, which is only read. */
    internal fun needs(i: Input): List<nebrio.home.Need> {
        if (helper != null || i.view?.picture == null) return emptyList()
        // One that is off the list is known to the tree as it was told here, where Home hasn't asked for it.
        val here = (i.lookup as? Lookup.History)?.item?.let { mapOf(it.sessionId to it) }.orEmpty()
        return nebrio.home.HangingTree(i.view, here + talk.starters(server)).needs(i.id)
    }

    internal fun rebuild() = synchronized(this) {
        val i = input()
        val p = ViewedPicture(
            header = header(i).let { h -> h.copy(band = band(i, h)) },
            work = work(i),
            stop = changes.stopPicture(i),
            chat = chat.build(i),
            asks = asks.build(i),
            box = box.build(i),
            changes = changes.build(i),
            terminal = terminal.picture.value,
            pages = pageLinks(i),
            rules = rules.build(i),
            toolServers = toolServers.build(i),
            background = background.build(i),
            awaited = awaited.build(i),
            runningCalls = runningCalls.build(i),
            refused = refused.build(i),
            files = i.summary?.let { ProjectFiles.offer(it, i.live, i.serverName) } ?: Offer(false, null),
            sheet = sheetFlow.value,
            parts = SessionPart.entries.map { PartTab(it, WordsTalkFrame.partName(it), WordsTalkFrame.partShort(it), WordsTalkFrame.partName(it)) },
        )
        pictureFlow.value = p.copy(privateFiles = chat.privateFiles(i), family = family(i), facts = facts(i), look = nebrio.sealing.Looks.of(i.summary?.sealed, true, i.now, i::local),
            filesAndCommits = if (i.summary == null) Offer(false, null) else Offer.Yes, sendLater = sendLater(i))
        chat.afterBuild(i, p.chat)
    }

    // ---- the session's facts, and what else of the second part can be opened from it

    private fun facts(i: Input): SessionFacts? {
        val s = i.summary ?: return null
        val w = nebrio.changes.WordsChanges
        val by = nebrio.home.StartedBys.words(s, i.view?.picture?.schedules)
        val started = s.startedAt?.let { w.started(nebrio.manage.WordsCommon.moment(i.local(it), i.now, talk.platform.device.zone)) }
        val worked = s.agentSeconds?.let { w.agentWorked(nebrio.manage.WordsCommon.workTime(it)) }
        val branch = s.repo?.let(nebrio.changes.FilesAndCommitsScreen::facts)
        val folders = s.sealed?.writeFolders.orEmpty().map(Visible::line)
        val ends = s.sealed?.endsAt?.let { i.local(it) }?.takeIf { it > i.now && s.sealed.more.overBecause == null }?.let { nebrio.sealing.WordsSealing.ends(nebrio.manage.WordsCommon.countdown(it, i.now)) }
            ?: s.sealed?.takeIf { it.more.overBecause == null }?.minutesLeft?.let { nebrio.isolated.WordsIsolated.standsStill(it).replaceFirstChar(Char::uppercase) }
        val account = if (nebrio.manage.Entries.of(i.view?.picture, s.agent) != null) nebrio.manage.Entries.name(s, i.view?.picture, always = true)?.let(nebrio.manage.WordsRunsOn::on) else SessionAccounts.name(s, i.view?.picture)?.let(WordsSessionAccounts::with)
        if (by == null && started == null && worked == null && branch == null && folders.isEmpty() && ends == null && account == null) return null
        return SessionFacts(by, started, worked, branch, folders, if (folders.isEmpty()) null else nebrio.sealing.WordsSealing.writeFolders, ends,
            listOfNotNull(by, started, worked, branch?.spoken, folders.takeIf { it.isNotEmpty() }?.let { nebrio.sealing.WordsSealing.writeFolders + ": " + it.joinToString(", ") }, ends, account).joinToString(". "), account)
    }

    private fun sendLater(i: Input): Offer = when {
        i.summary == null -> Offer(false, null)
        i.summary.control == Control.Watches -> Offer.no(Words.onlyWatched())
        !i.live -> Offer.no(Words.notConnectedNothingSent(i.serverName))
        else -> Offer.Yes
    }

    // ---- the links to the pages

    /** The links to the pages, with what the session's summary tells of them (the same words as Home's card and the work line). */
    private fun pageLinks(i: Input): List<PageLink> {
        val s = i.summary ?: return emptyList()
        return listOf(
            PageLink(SessionPage.Refused, WordsTalkPages.refusedTitle, if (s.refusedCalls > 0) WordsTalkPages.refusedLink(s.refusedCalls) else null,
                if (refused.featureMissing(i)) Offer.no(WordsTalkPages.notWhileOld()) else Offer.Yes, WordsTalkPages.refusedTitle),
            PageLink(SessionPage.Background, if (s.awaited != null) WordsAwaited.title else WordsTalkPages.backgroundTitle,
                beside(s), Offer.Yes, WordsTalkFrame.partShort(SessionPart.Commands)),
            PageLink(SessionPage.ToolServers, WordsTalkPages.toolServersTitle, null, Offer.Yes, WordsTalkFrame.partShort(SessionPart.ToolServers)),
            PageLink(SessionPage.Rules, WordsTalkPages.rulesTitle, null, Offer.Yes, WordsTalkPages.rulesTitle),
        )
    }

    // ---- the line at the top, as the person chose it

    private fun band(i: Input, h: HeaderPicture): List<BandItem> {
        val s = i.summary ?: return emptyList()
        val use = changes.used()
        return talk.personal.value.band.mapNotNull { part ->
            val value: String? = when (part) {
                nebrio.manage.BandPart.State -> h.state?.words
                nebrio.manage.BandPart.Model -> s.model?.label
                nebrio.manage.BandPart.Effort -> s.effort?.let(Words::effort)
                nebrio.manage.BandPart.Freedom -> Words.caution(s.caution)
                nebrio.manage.BandPart.Provider -> s.providerName.ifBlank { null }
                nebrio.manage.BandPart.Agent -> Words.agent(s.agent)
                nebrio.manage.BandPart.Project -> s.projectName.ifBlank { null }
                nebrio.manage.BandPart.Folder -> s.projectFolder.ifBlank { null }
                nebrio.manage.BandPart.Computer -> i.serverName.ifBlank { null }
                nebrio.manage.BandPart.Sealed -> s.sealed?.let(nebrio.isolated.WordsIsolated::mark)
                nebrio.manage.BandPart.Memory -> use?.memory?.let { m -> when (m) {
                    is nebrio.model.accounts.SessionUse.Memory.Share -> Words.memoryShare(m.percent, m.certain)
                    is nebrio.model.accounts.SessionUse.Memory.Unknown -> Words.memoryUnknown(m.why) } }
                nebrio.manage.BandPart.Tokens -> use?.tokens?.let { Words.tokensUsed(it.fresh, it.written, it.reread, it.output) }
                nebrio.manage.BandPart.Cost -> use?.let { u -> u.cost?.let { Words.cost(it.amount, it.saidByAgent, it.partlyUnpriced) } }
            }
            // The memory's share alone after its key; its sentence, which names it, is what is heard.
            val share = (use?.memory as? nebrio.model.accounts.SessionUse.Memory.Share)?.takeIf { part == nebrio.manage.BandPart.Memory }
            value?.let { BandItem(part, WordsTalkFrame.band(part), it, if (share != null) it else WordsTalkFrame.band(part) + ": " + it, WordsTalkFrame.bandShort(part),
                share?.let { m -> Words.memoryBrief(m.percent, m.certain) } ?: it) }
        }
    }

    // ---- the header

    private fun header(i: Input): HeaderPicture {
        val s = i.summary
        val view = i.view
        val name = view?.name ?: ""
        val connection = when {
            view == null -> Words.serverForgotten(desktop = talk.platform.device.desktop)
            !i.live -> Words.notLive(name, view.picture?.heardAt, i.now)
            else -> null
        }
        if (s == null) {
            val gone = when (val l = i.lookup) {
                is Lookup.History -> Words.sessionInHistory(l.item.folderAway)
                Lookup.Gone -> Words.sessionGone()
                is Lookup.Unrecognised -> Words.sessionNotOnList()
                null -> if (i.live) Words.sessionLooking() else Words.sessionNotOnList()
                else -> Words.sessionNotOnList()
            }
            val hist = (i.lookup as? Lookup.History)?.item
            val title = hist?.name ?: ShortText("", false, false, false)
            return HeaderPicture(title, null, hist?.projectName ?: "", hist?.projectFolder ?: "", "", name, null, null, null, null, null, false, null, null, null,
                i.live, connection, gone, Words.headerSpoken(title.text, hist?.projectName ?: "", name, gone),
                nebrio.home.SessionStates.of(null, i.live, name, i.ended, asks = needs(i).isNotEmpty()), where = Words.headerWhere(hist?.projectName ?: "", name.takeIf { i.several }, null))
        }
        val twoAgents = (view?.picture?.agents?.keys?.filter { it != AgentKind.Unknown }?.size ?: 0) > 1
        val caution = Words.caution(s.caution)
        val state = nebrio.home.SessionStates.of(s, i.live, name, asks = needs(i).isNotEmpty())
        return HeaderPicture(
            name = s.name, pendingName = s.pendingName, project = s.projectName, folder = s.projectFolder, shortId = s.shortId,
            server = name, agent = if (twoAgents || s.agent != AgentKind.ClaudeCode) Words.agent(s.agent) else null,
            model = s.model?.label, effort = s.effort?.let(Words::effort), effortShort = s.effort?.let(nebrio.home.WordsHome::effortShort),
            provider = s.providerName.takeIf { s.providerId.value != "subscription" },
            caution = caution, cautionWarns = s.caution == Caution.SkipAsking || s.caution == Caution.OwnJudgement || s.caution == Caution.RefuseUnasked,
            sealed = s.sealed?.let(nebrio.isolated.WordsIsolated::mark),
            control = when (s.control) { Control.Watches -> Words.onlyWatched(); Control.Unknown -> Words.controlUnknown(); else -> null },
            pendingWords = s.pendingName?.let(Words::nameComing),
            live = i.live, connection = connection, gone = null,
            spoken = Words.headerSpoken(s.name.text, s.projectName, name, connection),
            state = state,
            mode = s.caution,
            stateSays = state.waits?.words,
            waitsSince = needs(i).firstOrNull()?.let { nebrio.home.WordsHome.moment(i.local(it.since), i.now, talk.platform.device.zone) },
            runsFor = s.startedAt?.let { Words.ranFor((i.serverNow - it).coerceAtLeast(0) / 1000) }, lastActive = nebrio.manage.WordsCommon.ago(i.local(s.stirredAt), i.now),
            account = SessionAccounts.name(s, view?.picture), runsOn = nebrio.manage.Entries.name(s, view?.picture, always = true),
            where = Words.headerWhere(s.projectName, name.takeIf { i.several }, s.shortId.takeIf { view?.picture?.sessions?.values.orEmpty().any { o -> o.id != s.id && o.name.text == s.name.text && o.projectName == s.projectName } }),
            old = nebrio.home.WordsHome.sessionOld.takeIf { i.live && view?.picture?.sessionsOld?.contains(s.id) == true },
        )
    }

    // ---- while it works

    /**
     * What runs beside the conversation. Where the server says what the session waits for, those numbers are all there is of
     * commands: the older ones count some of the same things, and are never added to them. The calls the turn itself waits
     * for are in no other number.
     */
    private fun beside(s: SessionSummary): String? = if (s.awaited == null) WordsToolCalls.session(s.behindCount, s.backgroundCantTell, s.callsOut)
        else listOfNotNull(WordsAwaited.bar(s), ofTheTurn(s)?.let(WordsToolCalls::calls)).takeIf { it.isNotEmpty() }?.joinToString(" · ")
    private fun besideSpoken(s: SessionSummary): String? = if (s.awaited == null) WordsToolCalls.sessionSpoken(s.behindCount, s.backgroundCantTell, s.callsOut)
        else listOfNotNull(WordsAwaited.barSpoken(s), ofTheTurn(s)?.let { WordsToolCalls.calls(it) + " running" }).takeIf { it.isNotEmpty() }?.joinToString(". ")
    private fun ofTheTurn(s: SessionSummary): Int? = s.callsOut?.let { it.running - it.background }?.takeIf { it > 0 }

    private fun work(i: Input): WorkPicture {
        val s = i.summary ?: return WorkPicture.None
        val a = i.activity
        val working = s.state is SessionState.Working || s.state is SessionState.Waiting && s.turn != null
        val turnSeconds = s.turn?.let { Times.turnSeconds(it, i.serverNow) }
        val bg = beside(s)
        val bgSpoken = besideSpoken(s)
        if (!working && a == null) return WorkPicture.None.copy(background = bg, backgroundSpoken = bgSpoken)
        // While it waits for the person nothing is under way, whatever the agent last said of itself.
        val word = if (s.state is SessionState.Waiting) nebrio.home.WordsHome.group(nebrio.model.sessions.Group.Waiting) else s.workingWord
        val step = a?.stepStartedAt?.let { ((i.serverNow - it) / 1000).coerceAtLeast(0) }
        return WorkPicture(
            working = working,
            doing = a?.doing,
            word = word,
            turn = turnSeconds?.let(Words::running),
            step = step?.let(Words::running),
            written = a?.tokensWritten?.let(Words::written),
            todo = a?.todo?.let { TodoLine(it.now, Words.stillToCome(it.next.size + it.later, it.now != null), it.next, it.later.takeIf { n -> n > 0 }?.let(Words::andMore)) },
            helpers = a?.helpers.orEmpty().map { h -> helperLine(h, i) },
            workflows = a?.workflows.orEmpty().map { w -> WorkflowLine(w.name, w.stage, Words.workflow(w.running, w.done, w.failed),
                chat.workflowAgents(i, w.runId).map { h -> helperLine(h, i) }) },
            stop = changes.stopOffer(i),
            boxes = a?.helpers.orEmpty().map { h -> nebrio.isolated.boxOf(helperLine(h, i), i.id, s.asks.any { it.helper?.id == h.helperId }) },
            background = bg,
            yoursNow = s.state is SessionState.Waiting,
            spoken = Words.workSpoken(word, a?.doing?.text, turnSeconds),
            // The state alone, without the running clock, so a screen reader isn't told it again each second.
            spokenState = Words.workSpoken(word, a?.doing?.text, null),
            backgroundSpoken = bgSpoken,
        )
    }

    private fun helperLine(h: nebrio.model.sessions.HelperActivity, i: Input) =
        HelperLine(h.helperId.value, h.purpose, h.doing, Words.helperState(h.state), h.startedAt?.takeIf { h.state == HelperState.Running }?.let { Words.running(((i.serverNow - it) / 1000).coerceAtLeast(0)) },
            h.tokens?.let(Words::tokens), h.parent?.value, h.state == HelperState.Running, h.state == HelperState.Failed)

    internal data class Input(
        val server: ServerKey, val view: ServerView?, val live: Boolean, val id: SessionId, val summary: SessionSummary?,
        val activity: SessionActivity?, val now: LocalAt, val offset: ClockOffset?, val serverNow: At, val features: Set<Feature>,
        val lookup: Lookup?,
        /** The person has more than one computer. */
        val several: Boolean = false,
    ) {
        val serverName: String get() = view?.name ?: ""
        /** No session on the computer any more, and it said so: what is written can only begin a new one. */
        val ended: Boolean get() = summary == null && (lookup is Lookup.Gone || lookup is Lookup.History)
        /** A server time as the phone's: countdowns run on it. */
        fun local(at: At): LocalAt = at - (offset?.millis ?: 0)
    }
}

/** Everything a session's screen shows. */
@Immutable
data class ViewedPicture(
    val header: HeaderPicture,
    val work: WorkPicture,
    /** What it stands still for and whether it goes on by itself (accounts 1.2, 1.5); null when nothing stops it. */
    val stop: StoppedPicture?,
    val chat: ChatPicture,
    val asks: AsksPicture,
    val box: BoxPicture,
    val changes: ChangesPicture,
    val terminal: TerminalPicture,
    /** The links to the session's pages, in this order: refused calls, background, tool servers, rules. */
    val pages: List<PageLink> = emptyList(),
    /** The pages themselves; each is closed until opened. */
    val rules: RulesPicture = RulesPicture.Closed,
    val toolServers: ToolServersPicture = ToolServersPicture.Closed,
    val background: BackgroundPicture = BackgroundPicture.Closed,
    val refused: RefusedPicture = RefusedPicture.Closed,
    /** In one sheet with [background]; null: this server tells nothing of tool calls, and nothing is said. */
    val runningCalls: RunningCallsPicture? = null,
    /** What it set going and waits for: the first part of that sheet, in place of [background]; null: that isn't known, and nothing is said. */
    val awaited: AwaitedPicture? = null,
    /** The project's files ([ViewedSession.openFiles]): can, or why not. */
    val files: Offer = Offer(false, null),
    /** The sheet the screen is open on, from elsewhere (Home's menu); null when none. */
    val sheet: SessionSheet? = null,
    /** The screen's parts as a row of tabs names them: a full name and one short word each. */
    val parts: List<PartTab> = emptyList(),
    /** Its plans and scratch files by name, as far as its chat tells them. */
    val privateFiles: PrivateFiles = PrivateFiles.None,
    /** The session that started this one, and those it started; null when there are none. */
    val family: Family? = null,
    /** Who started it, since when, how long its agent worked, its branch and folders; null: nothing told. */
    val facts: SessionFacts? = null,
    /** What a sealed session left behind; null: not sealed, or a server that doesn't look. */
    val look: nebrio.sealing.LookPicture? = null,
    /** "Its changes" (`App.changes`), and setting a message to go later (`App.sendLater`); no button where [Offer.can] is false without a why. */
    val filesAndCommits: Offer = Offer(false, null),
    val sendLater: Offer = Offer(false, null),
) {
    companion object {
        fun empty(server: String) = ViewedPicture(
            HeaderPicture(ShortText("", false, false, false), null, "", "", "", server, null, null, null, null, null, false, null, null, null, false, null, null, ""),
            WorkPicture.None, null, ChatPicture.Empty, AsksPicture.None, BoxPicture.Empty, ChangesPicture.None, TerminalPicture.Closed,
        )
    }
}

/** The top of the screen: which session, where, run how. */
@Immutable
data class HeaderPicture(
    /** The server's guarded name: draw [ShortText.cut] and [ShortText.covered] plainly. */
    val name: ShortText,
    /** A new name asked for and not taken yet; shown straight away, marked as coming. */
    val pendingName: String?,
    val project: String,
    val folder: String,
    val shortId: String,
    val server: String,
    /** Which agent; null when only Claude Code is in use (the mark would be noise). */
    val agent: String?,
    val model: String?,
    val effort: String?,
    /** The provider, when not the subscription. */
    val provider: String?,
    val caution: String?,
    val cautionWarns: Boolean,
    val sealed: String?,
    /** "Only watched", or not known: some things are then done at the terminal. */
    val control: String?,
    val pendingWords: String?,
    val live: Boolean,
    /** Not connected: what is shown is as it was, and nothing can be answered or changed. */
    val connection: String?,
    /** Not on the list: in history, gone, being looked for. */
    val gone: String?,
    val spoken: String,
    /** Its state, worded as Home's card words it for the same session ([nebrio.home.SessionStates]). */
    val state: nebrio.home.SessionStateLine? = null,
    /** The line at the top as the person chose it: in their order; what isn't known is left out. */
    val band: List<BandItem> = emptyList(),
    /** Its account's name, where the agent has more than one; null: nothing to tell apart. */
    val account: String? = null,
    /** What it runs on, of the one list, by name; null: the server has none, or nothing to say. */
    val runsOn: String? = null,
    /** What came last of it couldn't be read here, so it stands as it was before. */
    val old: String? = null,
    /**
     * The line under the name: what the person could take it for something else by. Its project; its computer where they have more than one; its short id
     * where another session here has the same name in the same project. Everything else about it stands in its details.
     */
    val where: String = "",
    /** The permission mode itself, for its sign beside [caution]. */
    val mode: nebrio.model.accounts.Caution? = null,
    /** Beside the state's tag, only what that doesn't say: "waits for 2 agents". */
    val stateSays: String? = null,
    /** Since when it needs input, as a time; null where it doesn't. */
    val waitsSince: String? = null,
    /** How long it has run, as short as it goes: "1h 24m". */
    val runsFor: String? = null,
    /** When something last happened in it. */
    val lastActive: String? = null,
    /** As a card has it after the model: "high". */ val effortShort: String? = null,
)

/**
 * A session's plans and scratch files by name. The contract lists neither: they are known only
 * from the steps of the chat that wrote or edited them; [note] says so.
 */
@Immutable data class PrivateFiles(val plans: List<PrivateFileLine>, val scratch: List<PrivateFileLine>, val note: String) {
    companion object { val None = PrivateFiles(emptyList(), emptyList(), "") }
}
/** A plan or a scratch file: [picture] for one shown as a picture; [offer] can, or why not. */
@Immutable data class PrivateFileLine(val name: String, val kind: PrivateKind, val picture: Boolean, val offer: Offer, val spoken: String)
enum class PrivateKind { Plan, Scratch }

/** Each line null where it isn't known: never a nought or a "none". */
@Immutable data class SessionFacts(val startedBy: String?, val started: String?, val worked: String?, val branch: nebrio.changes.BranchFacts?,
    /** Further folders a sealed session may change, under [foldersTitle]. */
    val writeFolders: List<String>, val foldersTitle: String?, val ends: String?, val spoken: String,
    /** "Account “Work”", where the agent has more than one. */
    val account: String? = null)

/** The session that started this one ([startedBy]) and those it started ([started]), each leading there. */
@Immutable data class Family(val startedBy: Relative?, val started: List<Relative>)
/** A related session: its name and, when on the list, its state worded as Home's card has it. */
@Immutable data class Relative(val server: ServerKey, val session: SessionId, val name: String, val state: String?, val spoken: String,
    /** An isolated session's box: the details have it under Agents. Null: it isn't one. */
    val box: nebrio.isolated.BoardLine? = null)

/** One thing on the line at the top: what it is ([label]) and its value now. */
@Immutable data class BandItem(val part: nebrio.manage.BandPart, val label: String, val value: String, val spoken: String,
    /** A short key for a narrow band ([WordsTalkFrame.bandShort]). */
    val short: String = "",
    /**
     * The value as short as it goes, for after its key: the memory's share alone ("58%",
     * "about 58%"); elsewhere the same as [value].
     */
    val brief: String = "")
/** A part of the session's screen: its full name and a short one-word name for a row of tabs. */
@Immutable data class PartTab(val part: SessionPart, val label: String, val short: String, val spoken: String)

/** Whether a session's project files can be looked at from here, and why not. A folder that asks first can: the page asks (connection 7.3). */
object ProjectFiles {
    fun offer(s: SessionSummary, live: Boolean, server: String): Offer = when {
        !live -> Offer.no(Words.notConnectedNothingSent(server))
        s.projectFolder.isBlank() -> Offer(false, null)
        s.folderAccess == nebrio.model.sessions.FolderAccess.Closed -> Offer.no(Words.filesClosed())
        else -> Offer.Yes
    }
}

/** "While it works". */
@Immutable
data class WorkPicture(
    val working: Boolean,
    val doing: ShortText?,
    /** Claude Code's playful word, as the terminal shows it, through the turn. */
    val word: String?,
    /** The turn's length without the waits for the person; null = the beginning isn't known. */
    val turn: String?,
    val step: String?,
    /** Roughly how much has been written; null = no reading (never a nought). */
    val written: String?,
    val todo: TodoLine?,
    val helpers: List<HelperLine>,
    val workflows: List<WorkflowLine>,
    val stop: Offer,
    /** [helpers] as the boxes that stand for them everywhere. */
    val boxes: List<nebrio.isolated.BoardLine>,
    /** Commands left running in the background, said quietly. */
    val background: String?,
    val spoken: String,
    /** What it is doing, spoken without the clock: say it when it changes (a live region hears this, not [spoken]). */
    val spokenState: String = "",
    /** [background] as it is heard. */
    val backgroundSpoken: String? = null,
    /** It stands still for the person: what it was on is drawn as something that doesn't get on just now. */
    val yoursNow: Boolean = false,
) {
    companion object { val None = WorkPicture(false, null, null, null, null, null, null, emptyList(), emptyList(), Offer(false, null), emptyList(), null, "") }
}

/** What is left of the agent's own list: what it is on, what comes next, and [more] beyond those named. [progress]: how much, in a few words; null: nothing after this. */
@Immutable data class TodoLine(val now: ShortText?, val progress: String?, val next: List<ShortText>, val more: String?)
@Immutable data class HelperLine(val id: String, val purpose: ShortText, val doing: ShortText?, val state: String, val ranFor: String?, val tokens: String?, val parent: String?, val running: Boolean, val failed: Boolean = false)
@Immutable data class WorkflowLine(val name: String, val stage: String, val progress: String,
    /** The agents at work inside it, each opening like a helper. */
    val agents: List<HelperLine> = emptyList())

/** The turn's length and other clock sums (PROTOCOL.md §1.4). */
internal object Times {
    /** Working time only: the waits for the person are left out; a negative result is nought. */
    fun turnSeconds(turn: SessionSummary.Turn, serverNow: At): Long {
        val end = turn.waitingSince ?: serverNow
        return ((end - turn.startedAt) / 1000 - turn.waitedSeconds).coerceAtLeast(0)
    }
}

