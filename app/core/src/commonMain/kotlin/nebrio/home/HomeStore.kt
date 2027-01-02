package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.platform.Clock
import nebrio.platform.FileStore
import nebrio.model.common.AgentKind
import nebrio.model.common.AskId
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.Scope
import nebrio.model.device.Announced
import nebrio.model.device.Dismissals
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.device.Narrowing
import nebrio.model.device.NotificationPrefs
import nebrio.model.device.ReadUpTo
import nebrio.model.device.SwipeAction
import nebrio.model.device.WidgetPicture
import nebrio.model.sessions.AwaitedKind
import nebrio.model.sessions.AwaitedNow
import nebrio.model.sessions.Group
import org.json.JSONArray
import org.json.JSONObject

/**
 * Everything Home and the alerts keep on the device (STORAGE §4.2, §4.3): how Home is
 * arranged, what has been seen, what has been announced, put-away cards, notification choices, the widget's last
 * picture and the last screen. Never in backups (the platform's job, CS-36).
 */
data class HomeState(
    /** null until the first server is paired. */
    val arrangement: HomeArrangement?,
    val seen: Map<ServerKey, ReadUpTo>,
    val announced: Announced,
    val dismissals: Dismissals,
    val prefs: NotificationPrefs,
    val widget: WidgetPicture?,
    val lastScreen: LastScreen?,
    /** The notification permission was asked once already (after the first pairing). */
    val notificationsAsked: Boolean,
    /** What lists show under a session, who listens, the tray, the drawn terminal and the desktop's window: this device's own. */
    val hanging: nebrio.model.device.HangingPrefs = nebrio.model.device.HangingPrefs(),
    val speech: nebrio.model.device.SpeechPrefs = nebrio.model.device.SpeechPrefs(null),
    val tray: nebrio.model.device.TrayPrefs = nebrio.model.device.TrayPrefs(false),
    val terminal: nebrio.model.device.TerminalPrefs = nebrio.model.device.TerminalPrefs(nebrio.window.TerminalText.First),
    /** null: never set; the window opens as it did. */
    val window: nebrio.model.device.WindowLayout? = null,
    /** The session whose helper stands in the window's pane: a helper's id says nothing of whose it is. */
    val paneOf: nebrio.model.device.SessionAt? = null,
    /** When each of [Announced.troubleOccurrences] was last met, so that those of gone things can be dropped. */
    val announcedAt: Map<ServerKey, Map<String, LocalAt>> = emptyMap(),
    /** What servers said of their own files, until it is put away: each is told once, and a server says it only once. */
    val serverSaid: Map<ServerKey, List<nebrio.model.connection.ServerNotice>> = emptyMap(),
) {
    companion object {
        val defaultPrefs = NotificationPrefs(all = true, questions = true, finished = true, failed = true, waitingForWords = true,
            accountAndLimits = true, updates = true, holdsLine = true)
        val emptyAnnounced = Announced(emptyMap(), emptyMap(), emptyMap(), emptySet(), emptyMap(), emptyMap())
        val empty = HomeState(null, emptyMap(), emptyAnnounced, Dismissals(emptyMap()), defaultPrefs, null, null, false)
        fun defaultArrangement(key: ServerKey) = HomeArrangement(Scope.OneServer(key), HomeArrangement.Side.Live, HomeArrangement.Order.ByName,
            Narrowing(), emptySet(), SwipeAction.Natural, SwipeAction.Natural)
        /** What was announced of things that are gone is kept for a week (STORAGE §4.2). */
        const val goneKeepMillis = 7 * 24 * 60 * 60 * 1000L
        /** That a thing still stands is noted once a day: often enough for a week, and seldom enough for the disk. */
        const val metAgainMillis = 24 * 60 * 60 * 1000L
        /** As many as a server sends in one event (PROTOCOL §3.3). */
        const val keepServerSaid = 10
    }
}

/** The file `home.json`, written whole and atomically on every change; a damaged one is set aside and the defaults used. */
class HomeStore(private val files: FileStore, private val clock: Clock) {
    private val lock = Any()
    private val flow: MutableStateFlow<HomeState>
    private var unknown: JSONObject = JSONObject()

    /** Set when the file couldn't be read and was set aside. */
    var damaged = false
        private set

    init {
        val bytes = files.read(NAME)
        var state = HomeState.empty
        if (bytes != null) {
            try {
                val o = JSONObject(String(bytes, Charsets.UTF_8))
                state = read(o)
                unknown = JSONObject().also { u -> o.keys().forEach { k -> if (k !in KNOWN) u.put(k, o.get(k)) } }
            } catch (e: Exception) {
                damaged = true
                files.setAside(NAME, clock.now())
            }
        }
        flow = MutableStateFlow(state)
    }

    val state: StateFlow<HomeState> get() = flow
    val value: HomeState get() = flow.value

    /** The last change couldn't be written: the next one, or the same state asked for again, writes everything. */
    private var behind = false

    /**
     * Changes the state and writes it before returning. On a disk that is full the change holds all the same while the app runs: a
     * choice isn't undone, and Home doesn't stand still, because it couldn't be noted down.
     */
    fun update(change: (HomeState) -> HomeState): HomeState = synchronized(lock) {
        val old = flow.value
        val new = change(old)
        if (new != old || behind) {
            behind = try { files.write(NAME, write(new).toString().toByteArray(Charsets.UTF_8)); false } catch (_: java.io.IOException) { true }
            flow.value = new
        }
        new
    }

    /** Everything kept for a server goes when it is forgotten. */
    fun forget(key: ServerKey) = update { s ->
        val a = s.announced
        s.copy(
            seen = s.seen - key,
            announced = Announced(a.asks - key, a.sessionOutcomes - key, a.troubleOccurrences - key, a.appVersionsOffered,
                a.batteryWarned - key, a.devicePairedNotices - key),
            dismissals = Dismissals(s.dismissals.keys.filterKeys { !it.startsWith(key.value + "|") }),
            widget = s.widget?.let { w -> w.copy(servers = w.servers.filter { it.server != key }) },
            lastScreen = s.lastScreen?.takeUnless { screenServer(it.screen) == key },
            arrangement = s.arrangement?.let { ar ->
                ar.copy(narrow = ar.narrow.copy(computers = ar.narrow.computers - key))
            },
            hanging = s.hanging.copy(against = s.hanging.against.filter { it.server != key }.toSet(), folded = s.hanging.folded.filter { it.server != key }.toSet()),
            announcedAt = s.announcedAt - key, serverSaid = s.serverSaid - key,
        )
    }

    // ---- reading and writing (format 1; unknown top-level fields written back)

    private fun write(s: HomeState): JSONObject {
        val o = JSONObject()
        unknown.keys().forEach { o.put(it, unknown.get(it)) }
        o.put("format", 1)
        s.arrangement?.let { o.put("arrangement", writeArrangement(it)) }
        o.put("seen", JSONArray().also { arr -> s.seen.values.forEach { m ->
            arr.put(JSONObject().put("server", m.server.value).put("marksFrom", m.marksFrom)
                .put("seenUpTo", JSONObject().also { j -> m.seenUpTo.forEach { (k, v) -> j.put(k.value, v) } }))
        } })
        val a = s.announced
        o.put("announced", JSONObject()
            .put("asks", mapOfSets(a.asks.mapValues { e -> e.value.map { it.value }.toSet() }))
            .put("sessionOutcomes", JSONObject().also { j -> a.sessionOutcomes.forEach { (k, m) ->
                j.put(k.value, JSONObject().also { jj -> m.forEach { (sid, at) -> jj.put(sid.value, at) } }) } })
            .put("troubleOccurrences", JSONObject().also { j -> a.troubleOccurrences.forEach { (k, l) -> j.put(k.value, JSONArray(l)) } })
            .put("appVersionsOffered", JSONArray(a.appVersionsOffered.toList()))
            .put("batteryWarned", JSONObject().also { j -> a.batteryWarned.forEach { (k, v) -> j.put(k.value, JSONArray(v.map { it.name })) } })
            .put("devicePairedNotices", mapOfSets(a.devicePairedNotices))
            .put("metAt", JSONObject().also { j -> s.announcedAt.forEach { (k, m) -> j.put(k.value, JSONObject().also { jj -> m.forEach { (key, at) -> jj.put(key, at) } }) } }))
        o.put("serverSaid", JSONObject().also { j -> s.serverSaid.forEach { (k, l) -> j.put(k.value, JSONArray().also { a -> l.forEach { a.put(JSONObject().put("kind", it.kind).put("says", it.says).put("at", it.at)) } }) } })
        o.put("dismissals", JSONObject().also { j -> s.dismissals.keys.forEach { (k, v) -> j.put(k, v) } })
        val p = s.prefs
        o.put("prefs", JSONObject().put("all", p.all).put("questions", p.questions).put("finished", p.finished).put("failed", p.failed)
            .put("waitingForWords", p.waitingForWords).put("accountAndLimits", p.accountAndLimits).put("updates", p.updates)
            .put("holdsLine", p.holdsLine).put("waitingForYou", p.waitingForYou))
        s.widget?.let { o.put("widget", WidgetFile.write(it)) }
        s.lastScreen?.let { ls -> o.put("lastScreen", JSONObject().put("savedAt", ls.savedAt).put("screen", writeScreen(ls.screen))) }
        o.put("notificationsAsked", s.notificationsAsked)
        DeviceFile.write(o, s)
        return o
    }

    private fun read(o: JSONObject): HomeState {
        val arrangement = o.optJSONObject("arrangement")?.let { readArrangement(it) }
        val seen = LinkedHashMap<ServerKey, ReadUpTo>()
        o.optJSONArray("seen")?.let { arr -> for (i in 0 until arr.length()) {
            val m = arr.getJSONObject(i); val key = ServerKey(m.getString("server"))
            val up = m.optJSONObject("seenUpTo") ?: JSONObject()
            seen[key] = ReadUpTo(key, m.getLong("marksFrom"), up.keyList().associate { SessionId(it) to up.getLong(it) })
        } }
        val an = o.optJSONObject("announced") ?: JSONObject()
        val asks = readMapOfSets(an.optJSONObject("asks")).map { (k, v) -> ServerKey(k) to v.map { AskId(it) }.toSet() }.toMap()
        val outcomes = (an.optJSONObject("sessionOutcomes") ?: JSONObject()).let { j -> j.keyList().associate { k ->
            val jj = j.getJSONObject(k); ServerKey(k) to jj.keyList().associate { SessionId(it) to jj.getLong(it) } } }
        val troubles = (an.optJSONObject("troubleOccurrences") ?: JSONObject()).let { j -> j.keyList().associate { k ->
            val arr = j.getJSONArray(k); ServerKey(k) to (0 until arr.length()).map { arr.getString(it) } } }
        val versions = an.optJSONArray("appVersionsOffered")?.let { arr -> (0 until arr.length()).map { arr.getLong(it) }.toSet() } ?: emptySet()
        val battery = (an.optJSONObject("batteryWarned") ?: JSONObject()).let { j -> j.keyList().associate { k ->
            val arr = j.getJSONArray(k); ServerKey(k) to Announced.BatteryLevel.entries.filter { l -> (0 until arr.length()).any { arr.getString(it) == l.name } }.toSet() } }
        val paired = readMapOfSets(an.optJSONObject("devicePairedNotices")).mapKeys { ServerKey(it.key) }
        val dis = (o.optJSONObject("dismissals") ?: JSONObject()).let { j -> j.keyList().associateWith { j.getLong(it) } }
        val pj = o.optJSONObject("prefs")
        val d = HomeState.defaultPrefs
        val prefs = if (pj == null) d else NotificationPrefs(pj.optBoolean("all", d.all), pj.optBoolean("questions", d.questions),
            pj.optBoolean("finished", d.finished), pj.optBoolean("failed", d.failed), pj.optBoolean("waitingForWords", d.waitingForWords),
            pj.optBoolean("accountAndLimits", d.accountAndLimits), pj.optBoolean("updates", d.updates), pj.optBoolean("holdsLine", d.holdsLine),
            pj.optBoolean("waitingForYou", d.waitingForYou))
        val widget = o.optJSONObject("widget")?.let { WidgetFile.read(it) }
        val last = o.optJSONObject("lastScreen")?.let { j -> readScreen(j.getJSONObject("screen"))?.let { LastScreen(it, j.getLong("savedAt")) } }
        val met = (an.optJSONObject("metAt") ?: JSONObject()).let { j -> j.keyList().associate { k -> val jj = j.getJSONObject(k); ServerKey(k) to jj.keyList().associateWith { jj.getLong(it) } } }
        val said = (o.optJSONObject("serverSaid") ?: JSONObject()).let { j -> j.keyList().associate { k -> val l = j.getJSONArray(k)
            ServerKey(k) to (0 until l.length()).map { n -> l.getJSONObject(n).let { nebrio.model.connection.ServerNotice(it.getString("kind"), it.getString("says"), it.getLong("at")) } } } }
        return HomeState(arrangement, seen, Announced(asks, outcomes, troubles, versions, battery, paired), Dismissals(dis), prefs, widget, last,
            o.optBoolean("notificationsAsked", false), announcedAt = met, serverSaid = said).let { DeviceFile.read(o, it) }
    }

    private fun mapOfSets(m: Map<ServerKey, Set<String>>) = JSONObject().also { j -> m.forEach { (k, v) -> j.put(k.value, JSONArray(v.toList())) } }
    private fun readMapOfSets(j: JSONObject?): Map<String, Set<String>> = j?.let { o -> o.keyList().associateWith { k ->
        val arr = o.getJSONArray(k); (0 until arr.length()).map { arr.getString(it) }.toSet() } } ?: emptyMap()

    private fun writeArrangement(a: HomeArrangement) = JSONObject()
        .put("scope", when (val s = a.scope) {
            is Scope.OneServer -> JSONObject().put("kind", "one").put("server", s.key.value)
            is Scope.AllServers -> JSONObject().put("kind", "all").put("lastChosen", s.lastChosen.value)
        })
        .put("side", a.side.name).put("order", a.order.name)
        .put("narrow", JSONObject().put("words", JSONArray(a.narrow.words))
            .put("agents", JSONArray(a.narrow.agents.map { it.wire })).put("projects", JSONArray(a.narrow.projects.toList()))
            .put("computers", JSONArray(a.narrow.computers.map { it.value }))
        )
        .put("folded", JSONArray(a.folded.map { it.name })).put("swipeLeft", a.swipeLeft.name).put("swipeRight", a.swipeRight.name)

    private fun readArrangement(o: JSONObject): HomeArrangement? {
        val s = o.getJSONObject("scope")
        val scope = when (s.getString("kind")) {
            "one" -> Scope.OneServer(ServerKey(s.getString("server")))
            "all" -> Scope.AllServers(ServerKey(s.getString("lastChosen")), null)
            else -> return null
        }
        val n = o.optJSONObject("narrow") ?: JSONObject()
        fun strings(a: JSONArray?) = a?.let { arr -> (0 until arr.length()).map { arr.getString(it) } } ?: emptyList()
        return HomeArrangement(scope,
            enumOr(o.optString("side"), HomeArrangement.Side.Live), enumOr(o.optString("order"), HomeArrangement.Order.ByName),
            Narrowing(strings(n.optJSONArray("words")),
                strings(n.optJSONArray("agents")).mapNotNull { w -> AgentKind.entries.firstOrNull { it.wire == w && it != AgentKind.Unknown } }.toSet(),
                strings(n.optJSONArray("computers")).map { ServerKey(it) }.toSet(), strings(n.optJSONArray("projects")).toSet()),
            strings(o.optJSONArray("folded")).mapNotNull { f -> Group.entries.firstOrNull { it.name == f } }.toSet(),
            enumOr(o.optString("swipeLeft"), SwipeAction.Natural), enumOr(o.optString("swipeRight"), SwipeAction.Natural))
    }

    companion object {
        const val NAME = "home.json"
        private val KNOWN = setOf("format", "arrangement", "seen", "announced", "dismissals", "prefs", "widget", "lastScreen", "notificationsAsked", "serverSaid") + DeviceFile.KEYS

        inline fun <reified E : Enum<E>> enumOr(name: String?, default: E): E = enumValues<E>().firstOrNull { it.name == name } ?: default

        fun screenServer(s: LastScreen.Screen): ServerKey? = when (s) {
            is LastScreen.Screen.Session -> s.server
            is LastScreen.Screen.Folder -> s.server
            is LastScreen.Screen.ServerPage -> s.server
            is LastScreen.Screen.Accounts -> s.server
            is LastScreen.Screen.AgentAccounts -> s.server
            is LastScreen.Screen.ConnectionLog -> s.server
            is LastScreen.Screen.Waiting -> s.server
            LastScreen.Screen.Home, LastScreen.Screen.Settings -> null
        }

        fun writeScreen(s: LastScreen.Screen): JSONObject = when (s) {
            LastScreen.Screen.Home -> JSONObject().put("kind", "home")
            LastScreen.Screen.Settings -> JSONObject().put("kind", "settings")
            is LastScreen.Screen.Session -> JSONObject().put("kind", "session").put("server", s.server.value).put("session", s.sessionId.value)
            is LastScreen.Screen.Folder -> JSONObject().put("kind", "folder").put("server", s.server.value).put("path", s.path)
            is LastScreen.Screen.ServerPage -> JSONObject().put("kind", "server").put("server", s.server.value)
            is LastScreen.Screen.Accounts -> JSONObject().put("kind", "accounts").put("server", s.server.value).put("agent", s.agent.wire)
            is LastScreen.Screen.ConnectionLog -> JSONObject().put("kind", "log").put("server", s.server?.value)
            is LastScreen.Screen.Waiting -> JSONObject().put("kind", "waiting").put("server", s.server?.value)
            is LastScreen.Screen.AgentAccounts -> JSONObject().put("kind", "agent_accounts").put("server", s.server.value).put("agent", s.agent.wire)
        }

        /** Absent: all of them. */
        private fun oneServer(o: JSONObject): ServerKey? = if (o.has("server")) ServerKey(o.getString("server")) else null

        fun readScreen(o: JSONObject): LastScreen.Screen? = when (o.optString("kind")) {
            "home" -> LastScreen.Screen.Home
            "settings" -> LastScreen.Screen.Settings
            "session" -> LastScreen.Screen.Session(ServerKey(o.getString("server")), SessionId(o.getString("session")))
            "folder" -> LastScreen.Screen.Folder(ServerKey(o.getString("server")), o.getString("path"))
            "server" -> LastScreen.Screen.ServerPage(ServerKey(o.getString("server")))
            "log" -> LastScreen.Screen.ConnectionLog(oneServer(o))
            "waiting" -> LastScreen.Screen.Waiting(oneServer(o))
            "agent_accounts" -> AgentKind.entries.firstOrNull { it.wire == o.optString("agent") && it != AgentKind.Unknown }
                ?.let { LastScreen.Screen.AgentAccounts(ServerKey(o.getString("server")), it) }
            "accounts" -> AgentKind.entries.firstOrNull { it.wire == o.optString("agent") && it != AgentKind.Unknown }
                ?.let { LastScreen.Screen.Accounts(ServerKey(o.getString("server")), it) }
            else -> null
        }
    }
}

/** The widget's picture on disk, masked as the widget shows it (it holds only the server's guarded short texts). */
internal object WidgetFile {
    fun write(w: WidgetPicture): JSONObject = JSONObject().put("takenAt", w.takenAt).put("servers", JSONArray().also { arr ->
        w.servers.forEach { s -> arr.put(JSONObject().put("server", s.server.value).put("name", s.name).put("reachable", s.reachable)
            .put("rows", JSONArray().also { ra -> s.rows.forEach { r -> ra.put(JSONObject()
                .put("sessionId", r.sessionId.value).put("sessionName", text(r.sessionName)).put("askId", r.askId?.value)
                .put("digest", r.digest).put("kind", r.kind.name).put("short", text(r.short)).put("othersWaiting", r.othersWaiting)
                .put("lapsesAt", r.lapsesAt).put("waitingSince", r.waitingSince)
                .put("whose", r.whose)) } })
            .put("atWork", s.atWork).put("waits", JSONArray().also { l -> s.waits.forEach { l.put(JSONArray().put(it.kind.wire).put(it.count)) } })) }
    })

    fun read(o: JSONObject): WidgetPicture {
        val servers = o.getJSONArray("servers")
        return WidgetPicture(o.getLong("takenAt"), (0 until servers.length()).map { i ->
            val s = servers.getJSONObject(i); val rows = s.getJSONArray("rows")
            WidgetPicture.WidgetServer(ServerKey(s.getString("server")), s.getString("name"), s.getBoolean("reachable"), (0 until rows.length()).map { j ->
                val r = rows.getJSONObject(j)
                WidgetPicture.WidgetRow(SessionId(r.getString("sessionId")), short(r.getJSONObject("sessionName")),
                    r.optString("askId", "").takeIf { it.isNotEmpty() }?.let { AskId(it) }, r.optString("digest", "").takeIf { it.isNotEmpty() },
                    HomeStore.enumOr(r.optString("kind"), WidgetPicture.WidgetRow.Kind.Words), short(r.getJSONObject("short")),
                    r.optInt("othersWaiting", 0), if (r.has("lapsesAt")) r.getLong("lapsesAt") else null, r.getLong("waitingSince"), null,
                    if (r.has("whose")) r.getString("whose") else null)
            }, s.optInt("atWork", 0), s.optJSONArray("waits")?.let(::counts) ?: emptyList())
        })
    }

    private fun counts(l: JSONArray): List<AwaitedNow.Count> =
        (0 until l.length()).map { i -> l.getJSONArray(i).let { AwaitedNow.Count(AwaitedKind.entries.firstOrNull { k -> k.wire == it.getString(0) } ?: AwaitedKind.Unknown, it.getInt(1)) } }

    private fun text(t: nebrio.model.common.ShortText) = JSONObject().put("text", t.text).put("cut", t.cut).put("covered", t.covered).put("cleaned", t.cleaned)
    private fun short(o: JSONObject) = nebrio.model.common.ShortText(o.getString("text"), o.optBoolean("cut"), o.optBoolean("covered"), o.optBoolean("cleaned"))
}

/** The local moment a server time stands for, by that server's clock offset. */
fun localOf(at: Long, offsetMillis: Long): LocalAt = at - offsetMillis

/** The keys of a JSON object. Android's own `org.json` has `keys()` but no `keySet()`. */
private fun JSONObject.keyList(): List<String> = keys().asSequence().toList()
