package nebrio.talk

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.home.PassingNotes
import nebrio.home.Whereabouts
import nebrio.manage.AllowanceLine
import nebrio.manage.Standing
import nebrio.manage.TroubleCard
import nebrio.model.common.AgentKind
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.wire.Json
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.testing.Base
import nebrio.testing.FakeLive
import nebrio.testing.FakeServer
import nebrio.testing.World
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

class FakeWhereabouts : Whereabouts {
    val opened = CopyOnWriteArrayList<LastScreen.Screen>()
    private val flow = MutableStateFlow<LastScreen.Screen>(LastScreen.Screen.Home)
    override val now: StateFlow<LastScreen.Screen> get() = flow
    override fun open(screen: LastScreen.Screen) { opened += screen; flow.value = screen }
    override fun back(): Boolean = false
}

class FakeNotes : PassingNotes {
    val said = CopyOnWriteArrayList<String>()
    override fun say(words: String) { said += words }
    override fun offer(words: String, action: String, then: () -> Unit) { said += words }
}

class FakeStanding : Standing {
    val cards = ConcurrentHashMap<Pair<ServerKey, AgentKind>, MutableStateFlow<TroubleCard?>>()
    /** What the session screen asked the settings' part to do with a card's button. */
    val acted = CopyOnWriteArrayList<Pair<ServerKey, nebrio.manage.TroubleAction>>()
    override fun allowance(server: ServerKey): StateFlow<AllowanceLine?> = MutableStateFlow(null)
    override fun allowances(server: ServerKey): StateFlow<List<AllowanceLine>> = MutableStateFlow(emptyList())
    override fun usage(server: ServerKey): StateFlow<List<nebrio.manage.UsageBlock>> = MutableStateFlow(emptyList())
    override fun trouble(server: ServerKey, agent: AgentKind): StateFlow<TroubleCard?> = cards.getOrPut(server to agent) { MutableStateFlow(null) }
    override fun cards(server: ServerKey): StateFlow<List<TroubleCard>> = MutableStateFlow(cards.filterKeys { it.first == server }.values.mapNotNull { it.value })
    override fun act(server: ServerKey, action: nebrio.manage.TroubleAction): Boolean { acted += server to action; return true }
}

/** The list's unread marks as a session's screen reports them: the latest moment shown, per session. */
class FakeReadMarks : nebrio.home.ReadMarks {
    val shown = ConcurrentHashMap<Pair<ServerKey, SessionId>, Long>()
    override fun shown(server: ServerKey, session: SessionId, upTo: Long) { shown.merge(server to session, upTo) { a, b -> maxOf(a, b) } }
}

const val Choirbook = "6b1f0e2a-choirbook"
const val Ferry = "c91d4b77-ferry"
const val Tariffs = "e0a3f5c2-tariffs"
const val Spokes = "77aa01c4-spokes"
const val Reports = "0d9e8f7a-reports"
const val Docs = "5a5a5a5a-docs"
const val Garden = "99c0ffee-garden"

/** A paired, connected fake server with the sessions' minds on top. */
abstract class TalkBase : Base() {
    inner class T(world: World? = null, edit: ((JsonObject) -> Unit)? = null, serverAhead: Long = 0) {
        val setup: Setup = Setup(world, serverAhead = serverAhead)
        init {
            // The made-up phone's, wherever the tests run.
            Words.zone = setup.w.device.zone
            if (edit != null) {
                setup.s.snapshotEdit = edit
                val n = setup.s.lives.size
                setup.live.sendSnapshot()   // a second snapshot is a gap: the app connects again and gets the edited one
                setup.eventually("edited snapshot") { setup.s.lives.size > n && setup.s.lives.last().greeted && setup.view.live }
            }
        }
        val w get() = setup.w
        val s: FakeServer get() = setup.s
        val key: ServerKey get() = setup.key
        /** The platform's parts (clipboard, browser, photos) the test reads and sets. */
        val parts get() = setup.w.parts
        val where = FakeWhereabouts()
        val notes = FakeNotes()
        val standing = FakeStanding()
        val log = MemoryTalkLog()
        val marks = FakeReadMarks()
        val talk: Talk = Talk(setup.w.connections, nebrio.platform.Ticker(setup.w.clock, setup.w.scope), setup.w.files, setup.w.scope, setup.w.parts.platform,
            where, notes, standing, marks, log)
            .also { t -> AutoCloseable { t.close() }.closing() }

        val live: FakeLive get() = setup.live

        fun screen(id: String) = talk.session(key, SessionId(id))
        fun eventually(what: String, seconds: Long = 15, cond: () -> Boolean) = setup.eventually(what, seconds, cond)

        /** Requests of [type] the server got. */
        fun got(type: String): List<JsonObject> = s.requests.filter { it.s("type") == type }

        private val current = HashMap<String, JsonObject>()

        /** Changes session [id] as the server would (`session_changed`); successive changes build on each other. */
        fun change(id: String, edit: (JsonObject) -> Unit) {
            val base = current[id] ?: s.snapshot("dev").session(id)
            edit(base); current[id] = base
            val before = setup.view.picture
            live.event(jobj("type" to jstr("session_changed"), "session" to base.copyDeep()))
            eventually("session changed") { setup.view.picture !== before }
        }

        /** Sends an event fixture, edited. */
        fun event(fixture: String, edit: (JsonObject) -> Unit = {}) {
            val before = setup.view.picture
            live.event(fixture, edit)
            eventually("event applied") { setup.view.picture !== before }
        }

        fun disconnect() { val l = live; s.gates.forEach { it.refuse() }; l.drop(); eventually("offline") { !setup.view.live } }

        /** Lets the app reach the server again; it connects on its own schedule (virtual time moves). */
        fun reconnect() { s.gates.forEach { it.reopen() }; w.until("back on the line", 600_000) { setup.view.live } }

        /** Moves the virtual clock on by [millis] and waits until connected again. */
        fun later(millis: Long) {
            val n = s.lives.size
            w.clock.advanceBy(millis)
            w.until("back on the line", 600_000) { setup.view.live && s.lives.size > n }
        }
    }
}

/** The session object [id] in a snapshot. */
fun JsonObject.session(id: String): JsonObject = (a("sessions").items.map { it as JsonObject }).first { it.s("id") == id }
fun JsonObject.features(): JsonArray = o("server").a("features")
fun parse(text: String): JsonObject = Json.parse(text) as JsonObject
