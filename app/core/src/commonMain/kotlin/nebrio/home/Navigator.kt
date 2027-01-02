package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.platform.Clock
import nebrio.model.common.LocalAt
import nebrio.model.connection.Scope
import nebrio.model.common.ServerKey
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import java.util.concurrent.atomic.AtomicLong

/** The note passing at the bottom: words, and at most one thing to do about them. */
data class PassingNote(val id: Long, val words: String, val action: String?, val until: LocalAt)

/** [PassingNotes], of which the last word counts: a new one takes the old one's place. [SAY_MILLIS] are for reading, [OFFER_MILLIS] for reading and pressing. */
class Notes(private val clock: Clock, private val ticker: Ticker, scope: CoroutineScope) : PassingNotes {
    private val flow = MutableStateFlow<PassingNote?>(null)
    private val ids = AtomicLong()
    @Volatile private var then: (() -> Unit)? = null

    val now: StateFlow<PassingNote?> get() = flow

    init {
        scope.launch { ticker.now.collect { t -> flow.value?.let { n -> if (t >= n.until) clear(n.id) } } }
    }

    override fun say(words: String) = show(words, null, null, SAY_MILLIS)
    override fun offer(words: String, action: String, then: () -> Unit) = show(words, action, then, OFFER_MILLIS)

    /** The person pressed the note's action. */
    fun act() {
        val run = synchronized(this) { val t = then; then = null; flow.value = null; t }
        run?.invoke()
    }

    fun dismiss() = synchronized(this) { then = null; flow.value = null }

    private fun show(words: String, action: String?, run: (() -> Unit)?, millis: Long) = synchronized(this) {
        val until = clock.now() + millis
        then = run
        flow.value = PassingNote(ids.incrementAndGet(), words, action, until)
        ticker.at(until)
    }

    private fun clear(id: Long) = synchronized(this) { if (flow.value?.id == id) { flow.value = null; then = null } }

    companion object {
        /** A sentence of a line or two, read twice over. */
        const val SAY_MILLIS = 4_000L
        /** Longer than a mere sentence: whoever reads it still has to decide whether to press. */
        const val OFFER_MILLIS = 8_000L
    }
}

/**
 * [Whereabouts]: Home at the bottom, screens above it. Opening a session replaces any session already open, so back
 * always reaches Home quickly. Back undoes the last thing: a sheet closes first, then screens unwind, then what was half typed
 * in the field goes, then the other sides of Home return to the live one; at the bottom the first press warns and a second
 * within [LEAVE_MILLIS] leaves.
 */
class Navigator internal constructor(private val app: HomeApp) : Whereabouts {
    private val clock = app.clock
    private val stack = ArrayList<LastScreen.Screen>().apply { add(LastScreen.Screen.Home) }
    private val flow = MutableStateFlow<LastScreen.Screen>(LastScreen.Screen.Home)
    private val handlers = ArrayList<() -> Boolean>()
    private var warnedAt: LocalAt? = null

    override val now: StateFlow<LastScreen.Screen> get() = flow
    private val movesFlow = MutableStateFlow(0L)
    /**
     * Counts every move, also one that ends where it began. [now] says nothing of a page left and opened again within a moment, as its
     * value is the same; whoever draws from more than one source and may have drawn in between follows this one.
     */
    internal val moves: StateFlow<Long> get() = movesFlow
    /** Under the stack's lock: first the page, then the count, so that whoever hears of the move reads the new page. */
    private fun show() {
        flow.value = stack.last(); movesFlow.value++
    }
    /** The screens from the bottom, for a test or a desktop's crumbs. */
    val trail: List<LastScreen.Screen> get() = synchronized(stack) { stack.toList() }

    /**
     * Told in the same step that a session or Home is opened, with the screen it is opened from. Who watched [now] instead missed
     * a stop at Home that was over at once, and a session opened anew from itself.
     */
    internal var opening: ((from: LastScreen.Screen, to: LastScreen.Screen) -> Unit)? = null

    /** Left for the background: from then on the hour runs. */
    @Volatile private var away = false

    private val keeping = Any()
    /** When the screen was last written, and whether one waits for its second to be over. */
    private var keptAt: LocalAt? = null
    private var waits = false
    /** The app is going down with an error: nothing is kept any more. */
    private var down = false

    /**
     * The screen is kept whenever it changes, not only when the app is left: the system may end the app without a word, and a
     * computer that is switched off tells nobody. At most once a second: what changes sooner is written when that second is over.
     * While one screen stays in front its moment is brought up to date now and then, so an hour of reading doesn't count as an
     * hour away.
     */
    private fun keep() {
        away = false
        val due = synchronized(keeping) {
            val at = keptAt; val now = clock.now()
            if (at == null || now < at || now - at >= KEEP_MILLIS) null else { waits = true; at + KEEP_MILLIS }
        }
        if (due == null) write() else app.ticker.at(due)
    }

    private fun write() = synchronized(keeping) {
        if (down) return@synchronized
        val now = clock.now()
        waits = false; keptAt = now
        app.store.update { it.copy(lastScreen = LastScreen(flow.value, now)) }
    }

    internal fun start() {
        app.scope.launch {
            app.ticker.now.collect { now ->
                if (synchronized(keeping) { waits && keptAt.let { it == null || now < it || now - it >= KEEP_MILLIS } }) write()
                val last = app.store.value.lastScreen ?: return@collect
                if (!away && app.platform.device.onScreen.value && now - last.savedAt >= REFRESH_MILLIS) app.store.update { s ->
                    if (away || s.lastScreen == null) s else s.copy(lastScreen = LastScreen(flow.value, now))
                }
            }
        }
    }

    /** The app is going down with an error: the screen isn't come back to, so one that fails can't fail for ever. */
    internal fun crashed() = synchronized(keeping) { down = true; app.store.update { it.copy(lastScreen = null) } }
    /** The app ends: from the front it starts again where the person is now; what waited for its second is written. */
    internal fun closing() { if (app.platform.device.onScreen.value || synchronized(keeping) { waits }) write() }

    /** The connection log and what waits, of one server or (null) of all. */
    fun openLog(of: ServerKey?) = open(LastScreen.Screen.ConnectionLog(of))
    fun openWaiting(of: ServerKey?) = open(LastScreen.Screen.Waiting(of))

    override fun open(screen: LastScreen.Screen) {
        val server = HomeStore.screenServer(screen)
        if (server != null && app.connections.server(server) == null) {
            app.notes.say(WordsHome.serverGone(app.platform.device.desktop)); return  // bound to its server; a forgotten one goes nowhere (CS-61)
        }
        if (screen is LastScreen.Screen.Session || screen == LastScreen.Screen.Home) opening?.invoke(flow.value, screen)
        synchronized(stack) {
            when (screen) {
                LastScreen.Screen.Home -> { stack.clear(); stack.add(LastScreen.Screen.Home) }
                is LastScreen.Screen.Session -> {
                    val i = stack.indexOfFirst { it is LastScreen.Screen.Session }
                    if (i >= 0) while (stack.size > i) stack.removeAt(stack.size - 1)
                    stack.add(screen)
                }
                else -> if (stack.last() != screen) stack.add(screen)
            }
            warnedAt = null
            show()
        }
        keep()
        if (screen is LastScreen.Screen.Session) visiting(screen)
    }

    /** Arriving from outside (a notification, the widget): nothing older is kept, Home then the place (C-48). */
    internal fun arrive(screen: LastScreen.Screen) {
        if (screen is LastScreen.Screen.Session || screen == LastScreen.Screen.Home) opening?.invoke(flow.value, screen)
        synchronized(stack) { stack.clear(); stack.add(LastScreen.Screen.Home); if (screen != LastScreen.Screen.Home) stack.add(screen); show() }
        keep()
        if (screen is LastScreen.Screen.Session) visiting(screen)
    }

    private fun visiting(screen: LastScreen.Screen.Session) {
        app.store.update { s ->
            val ar = s.arrangement ?: return@update s
            val sc = ar.scope
            // In the combined view a session is worked on its own server for as long as the visit lasts (C-25).
            val newScope = if (sc is Scope.AllServers) sc.copy(visiting = screen.server) else sc
            s.copy(arrangement = ar.copy(scope = newScope))
        }
        app.home.seen(screen.server, screen.sessionId)
        app.alerts.opened(screen.server, screen.sessionId)
    }

    /** Something on screen takes the next Back. */
    val held: Boolean get() = synchronized(stack) { handlers.isNotEmpty() }

    /**
     * Something on screen that back must close first (a sheet, or settings with unsaved edits that asks first).
     * [handler] returns true when it took the press. Close the returned handle when the sheet goes.
     */
    fun holdBack(handler: () -> Boolean): AutoCloseable {
        synchronized(stack) { handlers.add(handler) }
        return AutoCloseable { synchronized(stack) { handlers.remove(handler) } }
    }

    override fun back(): Boolean {
        val h = synchronized(stack) { handlers.lastOrNull() }
        if (h != null && h()) return true
        val popped = synchronized(stack) {
            if (stack.size > 1) { val p = stack.removeAt(stack.size - 1); show(); warnedAt = null; p } else null
        }
        if (popped != null) {
            keep()
            if (popped is LastScreen.Screen.Session) app.store.update { s ->
                val ar = s.arrangement ?: return@update s
                val sc = ar.scope
                if (sc is Scope.AllServers && sc.visiting != null) s.copy(arrangement = ar.copy(scope = sc.copy(visiting = null))) else s
            }
            return true
        }
        // Words half typed are taken away; what the list is narrowed to is an arrangement and not a place, so Back leaves it alone (DESIGN §10.35).
        if (app.home.untype()) return true
        val ar = app.store.value.arrangement
        if (ar != null && ar.side != HomeArrangement.Side.Live) {
            app.store.update { s -> s.copy(arrangement = s.arrangement?.copy(side = HomeArrangement.Side.Live)) }
            return true
        }
        val now = clock.now()
        val w = warnedAt
        if (w != null && now - w <= LEAVE_MILLIS) { warnedAt = null; return false }
        warnedAt = now
        app.notes.say(WordsHome.pressBackAgain)
        return true
    }

    /** A forgotten server's screens leave the stack (CS-61). */
    internal fun forgotten(k: ServerKey) {
        synchronized(stack) {
            stack.removeAll { HomeStore.screenServer(it) == k }
            if (stack.isEmpty()) stack.add(LastScreen.Screen.Home)
            show()
        }
        keep()
    }

    /** The app went to the background: the screen is kept for an hour. */
    fun leftApp() {
        away = true
        write()
    }
    /** In front again: the screen it stands on counts from now. */
    internal fun cameToFront() = keep()

    /**
     * The app started again after Android closed it: back to the last screen if it is less than an hour old, else Home.
     * A session goes through the same wait as an arrival, so a gone session or a forgotten server lands on Home with a note.
     */
    fun backAgain() {
        val last = app.store.value.lastScreen ?: return
        app.store.update { it.copy(lastScreen = null) }
        if (clock.now() - last.savedAt > LastScreen.keepFor) return
        val server = HomeStore.screenServer(last.screen)
        if (server != null && app.connections.server(server) == null) { app.notes.say(WordsHome.serverGone(app.platform.device.desktop)); return }
        when (val s = last.screen) {
            is LastScreen.Screen.Session -> app.arrivals.resume(s)
            else -> arrive(s)
        }
    }

    companion object {
        /** A second press on back within this leaves the app: as long as the line that says so is read. */
        const val LEAVE_MILLIS = 2_000L
        /** The time beside the screen kept, written again while the app stays in front: after an end without a word it is at most this much too old, and the start tells a short absence from a long one all the same. */
        const val REFRESH_MILLIS = 10 * 60_000L
        /** Hurrying through the screens costs one write in this time, not one for each. */
        const val KEEP_MILLIS = 1_000L
    }
}
