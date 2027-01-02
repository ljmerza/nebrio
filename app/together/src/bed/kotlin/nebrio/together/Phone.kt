package nebrio.together

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import nebrio.app.App
import nebrio.home.HomeCard
import nebrio.model.common.AppMark
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.Platform
import nebrio.model.connection.ServerPicture
import nebrio.model.connection.ServerView
import nebrio.model.device.LastScreen
import nebrio.model.sessions.SessionSummary
import nebrio.talk.ChatRow
import nebrio.talk.ViewedSession
import nebrio.talk.StartSheet
import nebrio.platform.AppIdentity
import nebrio.platform.AppPlatform
import nebrio.platform.CameraState
import nebrio.platform.Clock
import nebrio.platform.InMemoryBlobs
import nebrio.platform.InMemoryCamera
import nebrio.platform.InMemoryClipboard
import nebrio.platform.InMemoryDevice
import nebrio.platform.InMemoryFileStore
import nebrio.platform.InMemoryInstaller
import nebrio.platform.InMemoryLocalFiles
import nebrio.platform.InMemoryMicrophone
import nebrio.platform.InMemoryNetwork
import nebrio.platform.InMemoryNotifications
import nebrio.platform.InMemoryOutside
import nebrio.platform.InMemoryOwnerHand
import nebrio.platform.InMemoryPhoneListener
import nebrio.platform.InMemoryPhotos
import nebrio.platform.InMemorySavedState
import nebrio.platform.NameResolver
import nebrio.platform.NetworkState
import nebrio.platform.OwnerHand
import nebrio.platform.SoftwareDeviceKeys
import nebrio.model.device.OwnerAskedBy
import java.net.InetAddress
import java.net.UnknownHostException
import java.time.ZoneId
import java.util.UUID

/** The app's id on Android (`phone/build.gradle.kts`), which the server's offers carry too. */
const val APP_ID = "io.github.ljmerza.nebrio"

/** The device's own time: the computer's, put on by [putOn]. Waits that are due by then end. */
class MovedClock : Clock {
    @Volatile private var ahead = 0L
    override fun now(): LocalAt = System.currentTimeMillis() + ahead
    override suspend fun delayUntil(at: LocalAt) { while (true) { val left = at - now(); if (left <= 0) return; delay(minOf(left, 50L)) } }
    fun putOn(millis: Long) { ahead += millis }
}

/** A name leads to this computer or nowhere. */
private object Loopback : NameResolver {
    override fun lookup(host: String): List<InetAddress> = if (host == "localhost") listOf(InetAddress.getByName("127.0.0.1")) else throw UnknownHostException(host)
}

/**
 * One installation of the app: its whole real core ([App]) with the platform's plain in-memory parts. Only what a device gives is stood in for; the
 * connection, its TLS and all that goes over it are the app's own. [restart] is the app closed and opened again over what it kept.
 */
class Phone(val name: String = "Test phone", val desktop: Boolean = false, zone: ZoneId = ZoneId.systemDefault()) : AutoCloseable {
    val clock = MovedClock()
    val files = InMemoryFileStore()
    val blobs = InMemoryBlobs()
    val localFiles = InMemoryLocalFiles()
    val network = InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8")))
    val device = InMemoryDevice(desktop, zone).also { it.onScreenFlow.value = true }
    val outside = InMemoryOutside(blobs)
    val clipboard = InMemoryClipboard()
    val notifications = InMemoryNotifications()
    val installer = InMemoryInstaller(blobs, APP_ID)
    /** The owner is there and says yes with their finger. */
    val owner = InMemoryOwnerHand().also { it.how = OwnerAskedBy.Fingerprint; it.answers = { OwnerHand.Answer.Yes } }
    val microphone = InMemoryMicrophone()
    val listener = InMemoryPhoneListener()
    val saved = InMemorySavedState()
    private val keys = SoftwareDeviceKeys()
    val platform = AppPlatform(clock, network, keys, files, blobs, localFiles,
        AppIdentity(AppMark("app-" + UUID.randomUUID().toString().replace("-", "").take(16)), "attic-ladder.7", name, if (desktop) "Workstation" else "Larkspur L2", if (desktop) Platform.Desktop else Platform.Android, "1.0.0", 1_000_000),
        device, clipboard, outside, InMemoryCamera(if (desktop) CameraState.None else CameraState.Unasked), notifications, installer, InMemoryPhotos(), Loopback, saved, owner, microphone, listener)
    private var scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    var app = App(platform, scope).start()
        private set

    fun restart() {
        close()
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        app = App(platform, scope).start()
    }
    override fun close() { runBlocking { app.closeAndWait() }; scope.cancel() }

    // ---- pairing, as a person does it on the first page

    /** Pastes [link] on the first page and waits for the end; returns the stage it came to. */
    fun offer(link: String): PairingAttempt.Stage {
        app.home.welcome.type(link)
        app.home.welcome.submit()
        eventually("the end of pairing", 30, { "${app.connections.pairing.attempt.value}\n${story()}" }) { app.connections.pairing.attempt.value?.stage.let { it is PairingAttempt.Stage.Paired || it is PairingAttempt.Stage.Failed } }
        return app.connections.pairing.attempt.value!!.stage
    }
    /** Pairs with [host] and waits until its picture is in. */
    fun pair(host: Host): ServerKey {
        val st = offer(host.link())
        if (st !is PairingAttempt.Stage.Paired) throw AssertionError("pairing came to $st\n${story()}")
        app.home.welcome.close()
        connected(st.server)
        return st.server
    }
    fun connected(key: ServerKey, seconds: Long = 30) = eventually("connected", seconds, { "${view(key).reachability}\n${story()}" }) { view(key).live }

    // ---- sessions, as a person does it

    /** Starts a session from the sheet for a new one, with what [choose] picks there, and waits until the app stands on it and its first turn was taken. */
    fun begin(key: ServerKey, folder: String, words: String, choose: (StartSheet) -> Unit = {}): ViewedSession {
        val before = app.screen.value
        app.talk.newSessions.begin(key, folder, words, emptyList())
        val sheet = app.talk.sheet
        eventually("the sheet for a new session", more = { "${sheet.picture.value}\n${story()}" }) { sheet.picture.value?.server == key && sheet.picture.value?.agent != null }
        choose(sheet)
        eventually("a start that can be pressed", more = { "${sheet.picture.value}" }) { sheet.picture.value?.start?.can == true }
        sheet.start()
        eventually("the app on the new session", 60, { "${sheet.picture.value?.press} ${sheet.picture.value?.confirmation} ${sheet.picture.value?.trust}\n${story()}\n${sheet.picture.value}" }) {
            sheet.picture.value?.trust?.let { sheet.trust(true) }
            sheet.picture.value?.confirmation?.let { sheet.confirm() }
            app.screen.value.let { it != before && it is LastScreen.Screen.Session }
        }
        val at = app.screen.value as LastScreen.Screen.Session
        return app.session(at.server, at.sessionId)
    }

    fun view(key: ServerKey): ServerView = app.connections.view(key)!!.value
    fun picture(key: ServerKey): ServerPicture = view(key).picture ?: throw AssertionError("no picture of $key yet")
    fun session(key: ServerKey, id: SessionId): SessionSummary? = picture(key).sessions[id]
    /** The session's card as the list draws it now. */
    fun card(id: SessionId): HomeCard? = app.home.home.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId == id }
    /** What the connection's log says, newest first: for a test that fails. */
    fun story(): String = app.connections.log.entries.value.take(15).joinToString("\n") { "  " + app.connections.log.line(it.what) }
}

// ---- isolated sessions

/** Turns one switch of the page on as a person does: pressed, asked once, said yes to. */
private fun Phone.switchOn(s: nebrio.sealing.SealedScreen, w: nebrio.sealing.SealedSwitchLine.Which) {
    fun line() = s.picture.value.switches.firstOrNull { it.which == w }
    eventually("the switch $w", more = { "${s.picture.value}" }) { line()?.offer?.can == true }
    s.switch(w, true)
    eventually("asked first", more = { "${s.picture.value}" }) { s.picture.value.question != null }
    s.yes()
    eventually("$w on", more = { "${s.picture.value}\n${story()}" }) { line()?.on == true && s.picture.value.question == null }
}

/** Turns isolated sessions on, on their page, and has the image made. They have no internet until [turnInternetOn]. */
fun Host.turnIsolationOn(p: Phone, key: ServerKey) {
    val h = this
    val s = p.app.sealed(key)
    for (w in listOf(nebrio.sealing.SealedSwitchLine.Which.Sealed, nebrio.sealing.SealedSwitchLine.Which.Command)) p.switchOn(s, w)
    val image = { s.picture.value.images.firstOrNull { it.image == nebrio.model.sealed.SealedImage.WithTools } }
    eventually("an image that can be made", 30, { "${s.picture.value}\n${h.log().takeLast(1500)}" }) { image()?.build?.can == true }
    s.build(nebrio.model.sealed.SealedImage.WithTools)
    eventually("the image", 60, { "${s.picture.value}\n${h.log().takeLast(1500)}" }) { s.picture.value.question?.let { s.yes() }; image()?.need?.good == true && s.picture.value.canStart }
    s.close()
}

/** Lets isolated sessions into the internet, on the same page. */
fun Phone.turnInternetOn(key: ServerKey) { val s = app.sealed(key); switchOn(s, nebrio.sealing.SealedSwitchLine.Which.Internet); s.close() }

/** Its time after the last word is over. What the server hears of only behind the leap counts as a further word: then its time is let go by again. */
fun over(h: Host, p: Phone, key: ServerKey, id: SessionId) {
    // A leap for another may have ended it already.
    if (p.session(key, id)?.sealed?.more?.overBecause != null) return
    fun until() = p.session(key, id)!!.sealed!!.more!!.finishesAt
    eventually("its wait after its last word", 30, { "${p.session(key, id)}" }) { p.session(key, id)!!.let { it.state.toString().contains("Resting") && it.sealed!!.more!!.finishesAt!! >= it.stirredAt + 10 * 60_000L - 1_000 } }
    var waited: Long? = null
    eventually("its end", 60, { "${p.session(key, id)}\n${h.log().takeLast(1500)}" }) {
        val x = p.session(key, id)
        if (x?.sealed?.more?.overBecause != null) return@eventually x.state.toString().contains("Resting")
        if (x != null && until() != null && until() != waited && x.state.toString().contains("Resting")) { waited = until(); h.later(10 * 60_000L + 5_000); p.connected(key) }
        false
    }
}
fun onACopy(h: Host, p: Phone, key: ServerKey, words: String): ViewedSession = p.begin(key, "${h.projects}/choirbook", words) { s ->
    eventually("isolation offered", more = { "${s.picture.value}" }) { s.picture.value!!.sealedOffer.can }
    s.sealed(true)
    eventually("a copy offered", more = { "${s.picture.value?.isolated}" }) { s.picture.value!!.isolated?.onCopy?.offer?.can == true }
    s.isolatedCopy(true)
}
/** Presses, says yes to what is asked, and waits for [cond]. */
fun nebrio.isolated.IsolatedSettings.until(what: String, cond: nebrio.isolated.IsolatedSettingsPicture.() -> Boolean) =
    eventually(what, 30, { "${picture.value}" }) { picture.value.question?.let { yes() }; picture.value.cond() }

// ---- what a session's screen shows

val ViewedSession.now get() = picture.value
val ViewedSession.rows: List<ChatRow> get() = picture.value.chat.rows
/** Steps are shown folded: these are all of them. */
val ViewedSession.steps: List<ChatRow.Step> get() = rows.flatMap { if (it is ChatRow.Folded) it.steps else listOfNotNull(it as? ChatRow.Step) }
inline fun <reified R : ChatRow> ViewedSession.all(): List<R> = rows.filterIsInstance<R>()
/** The agent's words in the chat, plain. */
fun ViewedSession.says(words: String): Boolean = all<ChatRow.Reply>().any { !it.writing && it.blocks.toString().contains(words) }
fun ViewedSession.shows(what: String, seconds: Long = 25, cond: ViewedSession.() -> Boolean) = eventually(what, seconds, { "chat\n  ${rows.joinToString("\n  ") { it.toString().take(400) }}\nasks ${now.asks.cards.map { it.title to it.action?.what }} ${now.asks.menu}\nbox '${now.box.text}' ${now.box.sendPress} queue ${now.box.queue.map { it.text to it.where }} mine ${now.box.mine.map { it.text to it.says }} returned ${now.box.returned}\nstate ${now.header.state} ${now.header.connection}\nabove ${now.header}\npresses ${now.changes.presses}\nstop ${now.stop?.title}" }) { cond() }
fun ViewedSession.write(words: String) { box.type(words); shows("a box that can send") { now.box.send.can }; box.send() }
