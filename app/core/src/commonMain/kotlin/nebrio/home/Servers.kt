package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.connection.ForgetResult
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.ConnectionLogEntry
import nebrio.model.connection.Feature
import nebrio.model.connection.Reachability
import nebrio.model.connection.Scope
import nebrio.model.connection.ServerUpdate
import nebrio.model.connection.ServerView
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Group
import nebrio.model.wire.ChangeSetting
import nebrio.model.wire.Request
import nebrio.model.wire.SwitchServerLog
import nebrio.model.wire.TakeBackFolder
import nebrio.sending.RequestIds

/** One server in the chooser. [old] = its count is from when it was last heard. */
data class ServerRow(val server: ServerKey, val name: String, val state: String, val needs: String, val needCount: Int, val old: Boolean, val chosen: Boolean, val spoken: String)

data class ChooserPicture(val title: String, val rows: List<ServerRow>, val all: String?, val allChosen: Boolean, val addAnother: String)

/** A switch on a server's page: [can] false (with [why]) when it can't be moved now. */
data class SwitchLine(val label: String, val on: Boolean, val can: Boolean, val why: String?, val busy: Boolean)

data class UpdateSection(val title: String, val switch: SwitchLine?, val cant: String?, val now: String?, val last: String?, val failure: String?,
    /** "What's new" in the versions after the one it runs (`App.whatsNew`); no button on a server that can't tell. */
    val whatsNew: nebrio.talk.Offer = nebrio.talk.Offer(false, null))
data class ServerLogSection(val title: String, val switch: SwitchLine, val ends: String?, val note: String)
/** What paired devices may see beside the projects folder: each folder with whose yes it was, and the way to take that back. */
data class FoldersSection(val title: String, val rows: List<AllowedFolderRow>, val says: String, val takeBack: String)
/** [cant]: why it can't be taken back now. */
data class AllowedFolderRow(val folder: String, val since: String, val busy: Boolean, val cant: String?, val takeBackSpoken: String)
data class DeviceLine(val name: String, val thisDevice: Boolean, val connection: String, val paired: String)

/**
 * A server's own page. [basic] when it isn't connected and only what this phone kept is shown. [problems] are the same
 * cards Home shows for it.
 */
data class ServerPage(
    val server: ServerKey,
    val name: String,
    val machine: String,
    val state: String,
    val reached: String?,
    val reachedHow: List<String>,
    val lastHeard: String?,
    val problems: List<NoticeCard>,
    val nothingWrong: String?,
    val battery: String?,
    val update: UpdateSection?,
    val serverLog: ServerLogSection?,
    val devices: List<DeviceLine>,
    val devicesNote: String?,
    /** AS-17: what a lost or stolen phone leaves behind on the computer, beyond its pairing, for the person to check. */
    val lostPhone: String?,
    /** null: the server gives no yes for a folder. */
    val folders: FoldersSection?,
    val basic: String?,
    val actions: List<NoticeAction>,
    val forget: String,
    /** The name of this server's connection log, as the way to it ([Servers.openLog]) is labelled. */
    val connectionLog: String? = null,
    /** The agents on this server, each with a line of how it stands, leading to its account ([Servers.openAgent]). */
    val agents: List<ServerAgent> = emptyList(),
    /** The way to its sealed sessions (`App.sealed`) and to what waits to go on it (`App.waiting`); false: it knows neither. */
    val sealed: Boolean = false,
    val waiting: Boolean = false,
)

/** An agent on a server's page: its name, a line of how it stands (null = nothing known). */
data class ServerAgent(val agent: nebrio.model.common.AgentKind, val name: String, val line: String?, val spoken: String)

data class LogLine(val at: String, val text: String)
/** One stretch of time in which a computer was reached, or wasn't ([nebrio.connection.ConnectionLog.Stretch]). [computer] only where the log is of several. */
data class LogStretch(val key: String, val connected: Boolean, val title: String, val time: String, val computer: String?, val why: String, val fold: String, val lines: List<LogLine>)
data class LogPicture(val title: String, val server: ServerKey?, val stretches: List<LogStretch>, val empty: String?, val safe: String, val copy: String, val clear: String, val copied: Boolean)

/** A question about to do something lasting (forget, clear, a server's demand for a yes). */
data class Asking(val says: String, val command: String?, val warning: String?, val yes: String, val no: String)

data class ServersPicture(val chooser: ChooserPicture, val page: ServerPage?, val log: LogPicture?, val asking: Asking?,
    /** Where this computer has no keychain: that its key lies in a file. */
    val keysNote: String? = null)

/**
 * Servers: the chooser at the top of Home, each server's own page, the connection log, and forgetting
 *.
 */
class Servers internal constructor(private val app: HomeApp) {
    private val clock = app.clock
    private val zone get() = app.platform.device.zone

    private sealed interface Pending {
        data class Forget(val server: ServerKey) : Pending
        /** Null: of all computers. */
        data class ClearLog(val server: ServerKey?) : Pending
        class Confirm(val confirmationId: String, val go: suspend (List<String>) -> Unit) : Pending
    }

    private data class Local(
        val page: ServerKey? = null,
        val log: LastScreen.Screen.ConnectionLog? = null,
        val copied: Boolean = false,
        val asking: Pair<Asking, Pending>? = null,
        val busy: Set<String> = emptySet(),
    )

    private val local = MutableStateFlow(Local())
    private val flow = MutableStateFlow(ServersPicture(ChooserPicture(WordsServers.chooserTitle, emptyList(), null, false, WordsServers.addAnother), null, null, null))

    val picture: StateFlow<ServersPicture> get() = flow

    /** The connection log's text for the clipboard, with the app's version and the time at the top. */
    var copiedText: String? = null
        private set

    internal fun start() {
        app.scope.launch {
            combine(app.inputs, local, app.connections.log.entries) { i, l, e -> Triple(i, l, e) }.collect { (i, l, e) -> flow.value = compute(i, l, e) }
        }
        app.scope.launch { app.nav.now.collect { s -> local.update { l ->
            val page = (s as? LastScreen.Screen.ServerPage)?.server
            // The log is a screen of its own; it shows while the app is on it.
            val log = (s as? LastScreen.Screen.ConnectionLog)
            l.copy(page = page, log = log, copied = if (log == l.log) l.copied else false)
        } } }
    }

    private fun compute(i: Inputs, l: Local, entries: List<ConnectionLogEntry>): ServersPicture {
        val rows = i.views.sortedBy { it.record.ordinal }.map { v ->
            val n = v.picture?.sessions?.values?.count { it.group == Group.Waiting } ?: 0
            val old = !v.live && v.picture != null
            val chosen = i.state.arrangement?.scope.let { it is Scope.OneServer && it.key == v.record.key }
            val state = WordsHome.state(v.reachability, v.name)
            val needs = WordsServers.needsCount(n, old)
            ServerRow(v.record.key, v.name, state, needs, n, old, chosen, WordsServers.rowSpoken(v.name, state, needs, chosen))
        }
        val several = i.views.size >= 2
        val chooser = ChooserPicture(WordsServers.chooserTitle, rows, if (several) WordsServers.allTogether else null,
            i.state.arrangement?.scope is Scope.AllServers && several, WordsServers.addAnother)
        val page = l.page?.let { k -> i.view(k)?.let { page(i, l, it) } }
        val log = l.log?.let { log(i, it.server, entries, l.copied) }
        return ServersPicture(chooser, page, log, l.asking?.first,
            nebrio.window.WordsDesktop.keysInFile.takeIf { app.platform.keys.inFile && i.views.isNotEmpty() })
    }

    private fun page(i: Inputs, l: Local, v: ServerView): ServerPage {
        val k = v.record.key
        val p = v.picture
        val r = v.reachability
        val now = i.now
        val connected = r as? Reachability.Connected
        val reachedHow = buildList {
            v.record.pairedAddress?.let { add(WordsServers.pairedAddress(hostPort(it.host, it.port))) }
            if (v.record.directAddresses.isNotEmpty()) add(WordsServers.directAddresses(v.record.directAddresses.size))
        }
        val problems = Notices.of(v, i.notes[k], i.troubles[k] ?: emptyList(), i.state, now, zone, app.ticker, app.platform.device.desktop, i.said[k])
        val machine = WordsServers.machineLine(p?.facts?.machine ?: v.record.machine, p?.facts?.version)
        val actions = buildList {
            if (!v.live && r != Reachability.Unpaired) add(NoticeAction(WordsServers.tryNow, NoticeAction.Does.TryNow))
            // The log is named once, by [ServerPage.connectionLog]; not among the actions too.
        }
        val lastHeard = if (!v.live && p != null) WordsHome.lastHeard(p.heardAt, now, zone) else null
        if (p == null) return ServerPage(k, v.name, machine, WordsHome.state(r, v.name), null, reachedHow, null, problems,
            if (problems.isEmpty()) WordsServers.nothingWrong else null, null, null, null, emptyList(), null, WordsServers.lostPhone(app.platform.device.desktop), null,
            WordsServers.basicPage(app.platform.device.desktop) + " " + WordsServers.pairedOn(WordsHome.day(localOf(v.record.pairedAt, 0), zone)), actions, WordsServers.forget,
            WordsServers.connectionLog)
        val off = p.clock.millis
        val update = p.serverUpdate?.let { u ->
            val feature = Feature.SelfUpdate in p.facts.features
            val switch = (u.switch as? ServerUpdate.Switch.Available)?.takeIf { feature }?.let {
                SwitchLine(WordsServers.updateSwitch, it.on, v.live, if (v.live) null else WordsServers.switchNeedsConnection, "update" in l.busy)
            }
            val cant = (u.switch as? ServerUpdate.Switch.Impossible)?.let { WordsServers.cantUpdate(it.why, it.howToUpdate) }
            val last = u.last?.let { WordsServers.updateLast(it.from, it.to, WordsHome.day(localOf(it.at, off), zone)) }
            // Worded once, by the card about it (the same card is among [problems]).
            val failure = u.failure?.let { i.troubles[k].orEmpty().firstOrNull { c -> c.kind == nebrio.manage.TroubleCard.Kind.ServerUpdate }?.let { c -> (listOf(c.title) + c.lines).joinToString(" ") } }
            if (!feature && cant == null) null else UpdateSection(WordsServers.updatesTitle, switch, cant, WordsServers.updateNow(u.now), last, failure, nebrio.news.WhatsNewScreen.offer(v))
        }
        val serverLog = if (Feature.ServerLog in p.facts.features) p.serverLog?.let { s ->
            ServerLogSection(WordsServers.serverLogTitle, SwitchLine(WordsServers.serverLogSwitch, s.on, v.live, if (v.live) null else WordsServers.switchNeedsConnection, "log" in l.busy),
                s.endsAt?.takeIf { s.on }?.let { WordsServers.serverLogEnds(WordsHome.moment(localOf(it, off), now, zone)) }, WordsServers.serverLogNote)
        } else null
        val devices = p.devices.sortedWith(compareByDescending<nebrio.model.connection.DeviceListing> { it.thisDevice }.thenBy { it.pairedAt }).map { d ->
            DeviceLine(if (d.thisDevice) WordsServers.thisDevice + " — " + WordsServers.device(d.name, d.model, d.platform) else WordsServers.device(d.name, d.model, d.platform),
                d.thisDevice,
                when {
                    d.connectedNow -> WordsServers.connectedNow
                    d.lastConnectedAt != null -> WordsServers.lastConnected(WordsHome.moment(localOf(d.lastConnectedAt, off), now, zone))
                    else -> WordsServers.neverConnected
                },
                WordsServers.pairedOn(WordsHome.day(localOf(d.pairedAt, off), zone)))
        }
        return ServerPage(k, v.name, machine, WordsHome.state(r, v.name), connected?.let { WordsHome.route(it.route, hostPort(it.address.host, it.address.port)) } ?: WordsServers.notReachedNow,
            reachedHow, lastHeard, problems, if (problems.isEmpty()) WordsServers.nothingWrong else null,
            WordsServers.battery(p.facts.battery), update, serverLog, devices, WordsServers.removeOnServer, WordsServers.lostPhone(app.platform.device.desktop),
            folders(v, l, now, off, zone), if (v.live) null else WordsServers.basicPage(app.platform.device.desktop), actions, WordsServers.forget, WordsServers.connectionLog,
            // The server's agents, each leading to its account.
            p.agents.values.filter { it.agent != nebrio.model.common.AgentKind.Unknown }.sortedBy { it.agent.ordinal }.map { a ->
                val name = WordsHome.agent(a.agent); val line = WordsServers.agentLine(a.version, a.notReady?.says)
                ServerAgent(a.agent, name, line, WordsServers.agentSpoken(name, line))
            }, sealed = true, waiting = true)
    }

    private fun folders(v: ServerView, l: Local, now: nebrio.model.common.LocalAt, off: Long, zone: java.time.ZoneId): FoldersSection? {
        val p = v.picture ?: return null
        if (Feature.AllowedFolders !in p.facts.features) return null
        val rows = p.settings.allowedFolders.map { f ->
            AllowedFolderRow(f.folder, WordsServers.folderSince(WordsHome.moment(localOf(f.since, off), now, zone), f.deviceName), "folder ${f.folder}" in l.busy,
                if (v.live) null else WordsServers.switchNeedsConnection, WordsServers.takeBackSpoken(f.folder))
        }
        return FoldersSection(WordsServers.foldersTitle, rows, if (rows.isEmpty()) WordsServers.noFolders else WordsServers.someFolders, WordsServers.takeBack)
    }

    private fun hostPort(h: String, port: Int) = if (h.contains(':')) "[$h]:$port" else "$h:$port"

    private fun log(i: Inputs, k: ServerKey?, entries: List<ConnectionLogEntry>, copied: Boolean): LogPicture {
        val mine = entries.filter { k == null || it.server == k }
        val several = k == null && mine.map { it.server }.distinct().size > 1
        val zone = app.platform.device.zone; val log = app.connections.log
        fun at(t: nebrio.model.common.LocalAt) = WordsHome.moment(t, i.now, zone)
        val stretches = log.stretches(mine).map { s ->
            LogStretch("${s.server.value}|${s.from}|${s.connected}", s.connected, if (s.connected) WordsServers.logConnected else WordsServers.logOut,
                s.till?.let { if (at(s.from) == at(it)) at(it) else WordsServers.logFromTo(at(s.from), at(it)) } ?: if (s.endUnseen) WordsServers.logEndUnseen(at(s.from)) else WordsServers.logSince(at(s.from)),
                if (several) s.serverName else null, log.why(s).replaceFirstChar { it.uppercase() } + ".", WordsServers.logEntries(s.entries.size), s.entries.map { LogLine(at(it.at), log.line(it.what)) })
        }
        return LogPicture(WordsServers.logTitle, k, stretches, if (stretches.isEmpty()) WordsServers.logEmpty else null, WordsServers.logSafe,
            if (copied) WordsServers.copied else WordsServers.copy, WordsServers.clear, copied)
    }

    // =================================================================================================================
    // The chooser

    /** One server on screen. Leaves the combined view; remembered. */
    fun choose(k: ServerKey) {
        if (app.connections.server(k) == null) { app.notes.say(WordsHome.serverGone(app.platform.device.desktop)); return }
        app.store.update { s -> s.copy(arrangement = s.arrangement?.copy(scope = Scope.OneServer(k))) }
    }

    /** All servers together (two or more). */
    fun chooseAll() {
        val i = app.inputs.value
        if (i.views.size < 2) return
        app.store.update { s ->
            val ar = s.arrangement ?: return@update s
            val last = (ar.scope as? Scope.OneServer)?.key ?: (ar.scope as Scope.AllServers).lastChosen
            s.copy(arrangement = ar.copy(scope = Scope.AllServers(last, null)))
        }
    }

    /** Holding the control: straight to the next server in the order they were paired. */
    fun stepToNext() {
        val i = app.inputs.value
        val order = i.views.sortedBy { it.record.ordinal }
        if (order.size < 2) return
        val current = when (val s = app.store.value.arrangement?.scope) {
            is Scope.OneServer -> s.key
            is Scope.AllServers -> s.lastChosen
            null -> null
        }
        val at = order.indexOfFirst { it.record.key == current }
        val next = order[(at + 1).mod(order.size)]
        choose(next.record.key)
        app.notes.say(WordsServers.steppedTo(next.name))
    }

    fun addAnother() = app.welcome.addAnother(scan = !app.platform.device.desktop)

    // =================================================================================================================
    // A server's page

    fun openPage(k: ServerKey) = app.nav.open(LastScreen.Screen.ServerPage(k))

    fun tryNow(k: ServerKey) = app.connections.connectAgain(k)

    /** The update switch: only on a connected server that knows the feature; turning it on looks for a release at once. */
    fun update(k: ServerKey, on: Boolean) = change(k, "update") { c -> ChangeSetting(RequestIds.next(), "self_update", on, c) }

    /** The server's own debug log: switched from here, never read from here. */
    fun serverLog(k: ServerKey, on: Boolean) = change(k, "log") { c -> SwitchServerLog(RequestIds.next(), on, c) }

    /** No device sees [folder] any more, this one neither, until somebody wants to look again and is asked. */
    fun takeBack(k: ServerKey, folder: String) = change(k, "folder $folder") { c -> TakeBackFolder(RequestIds.next(), folder, c) }

    private fun change(k: ServerKey, what: String, make: (List<String>) -> Request<*>) {
        val v = app.connections.server(k)?.view?.value ?: run { app.notes.say(WordsHome.serverGone(app.platform.device.desktop)); return }
        if (!v.live) { app.notes.say(WordsHome.notConnectedNow(v.name)); return }  // CS-62
        local.update { it.copy(busy = it.busy + what) }
        app.scope.launch { send(k, what, make, emptyList()) }
    }

    private suspend fun send(k: ServerKey, what: String, make: (List<String>) -> Request<*>, confirmed: List<String>) {
        @Suppress("UNCHECKED_CAST")
        val o = app.connections.request(k, make(confirmed) as Request<Any?>)
        local.update { it.copy(busy = it.busy - what) }
        when (o) {
            null -> app.notes.say(WordsHome.serverGone(app.platform.device.desktop))
            is Outcome.Succeeded -> Unit  // the picture brings the change (told to everyone)
            is Outcome.NotKnown -> app.notes.say(WordsHome.notKnownWhether)
            is Outcome.Refused -> {
                val c = o.refusal.confirmation
                if (o.refusal.cause == Refusal.Cause.NeedsConfirmation && c != null) {
                    val ask = Asking(c.says, c.command, c.warning, WordsHome.confirm, WordsHome.dontConfirm)
                    local.update { it.copy(asking = ask to Pending.Confirm(c.id) { ids -> local.update { l -> l.copy(busy = l.busy + what) }; send(k, what, make, confirmed + ids) }) }
                } else app.notes.say(Asks.refusalWords(o.refusal))
            }
        }
    }

    // =================================================================================================================
    // The connection log

    /** The log, for one server or (null) all. */
    fun openLog(k: ServerKey?) = app.nav.openLog(k)
    /** Closes the log as Back does: the navigator goes back from it. Nothing when the app isn't on it. */
    fun closeLog() { if (app.nav.now.value is LastScreen.Screen.ConnectionLog) app.nav.back() }

    /** An agent of the server's page: its account page. */
    fun openAgent(k: ServerKey, agent: nebrio.model.common.AgentKind) {
        if (agent == nebrio.model.common.AgentKind.Unknown) return
        app.nav.open(LastScreen.Screen.Accounts(k, agent))
    }

    /** Copies the log on screen, one computer's or all, with the app's version and the time at the top; [copiedText] holds it for the clipboard. */
    fun copyLog(): String {
        val text = app.connections.log.copy(app.platform.identity.appVersion, local.value.log?.server)
        copiedText = text
        app.platform.clipboard.copy(text)
        local.update { it.copy(copied = true) }
        return text
    }

    /** Emptying the log on screen, one computer's or all, asks first. */
    fun clearLog() {
        val k = local.value.log?.server
        val says = k?.let { app.connections.server(it)?.view?.value?.name }?.let(WordsServers::clearAskOf) ?: WordsServers.clearAsk
        local.update { it.copy(asking = Asking(says, null, null, WordsServers.clearYes, WordsServers.keep) to Pending.ClearLog(k)) }
    }

    // =================================================================================================================
    // Forgetting

    /** Forgetting is confirmed first. */
    fun confirmForget(k: ServerKey) {
        val v = app.connections.server(k)?.view?.value ?: return
        local.update { it.copy(asking = Asking(WordsServers.forgetAsk(v.name, desktop = app.platform.device.desktop), null, null, WordsServers.forgetYes, WordsServers.forgetNo) to Pending.Forget(k)) }
    }

    /** The answer to whatever is being asked. */
    fun answer(yes: Boolean) {
        val a = local.value.asking ?: return
        local.update { it.copy(asking = null) }
        if (!yes) return
        when (val p = a.second) {
            is Pending.Forget -> forget(p.server)
            is Pending.ClearLog -> { app.connections.log.let { if (p.server == null) it.clear() else it.forget(p.server) }; local.update { it.copy(copied = false) } }
            is Pending.Confirm -> app.scope.launch { p.go(listOf(p.confirmationId)) }
        }
    }

    private fun forget(k: ServerKey) {
        val name = app.connections.server(k)?.view?.value?.name ?: return
        app.scope.launch {
            val result = app.connections.forget(k) ?: return@launch
            app.forgotten(k)
            local.update { l -> if (l.page == k) l.copy(page = null) else l }
            if (app.nav.now.value.let { HomeStore.screenServer(it) == k }) app.nav.open(LastScreen.Screen.Home)
            app.notes.say(if (result == ForgetResult.ToldServer) WordsServers.forgotTold(name, desktop = app.platform.device.desktop) else WordsServers.forgotStillListed(name, desktop = app.platform.device.desktop))
        }
    }
}
