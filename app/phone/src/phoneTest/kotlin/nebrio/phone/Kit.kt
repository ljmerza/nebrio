package nebrio.phone

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import nebrio.app.AppConfig
import nebrio.model.common.ServerKey
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingAttempt
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.platform.VirtualClock
import nebrio.testing.FakeServer
import nebrio.testing.Gate
import nebrio.testing.LoopbackResolver
import nebrio.testing.eventually
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s
import nebrio.testing.a
import nebrio.testing.set

/** The fixtures' own "now" (core's manage/testing/Bed.kt), so every time in them is now. */
const val FixtureNow = 1_797_238_800_000L

/** A phone made for a test: the real parts over Android (Robolectric), with the made-up servers' network, clock and names. */
object Kit {
    val context: Application get() = ApplicationProvider.getApplicationContext()

    fun network() = InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8")))

    fun parts(clock: nebrio.platform.Clock = VirtualClock(FixtureNow), network: InMemoryNetwork = network(), strongBox: Boolean = false, listener: nebrio.platform.PhoneListener = AndroidListener(context)): PhoneParts {
        KeysInMemory.known()
        // Robolectric's disks are empty unless told: a phone with room.
        // A phone set to twenty-four hours; what one of twelve shows has a test of its own.
        android.provider.Settings.System.putString(context.contentResolver, android.provider.Settings.System.TIME_12_24, "24")
        org.robolectric.shadows.ShadowStatFs.registerStats(context.noBackupFilesDir, 1_000_000, 500_000, 500_000)
        forgetFileProviderRoots()
        return PhoneParts(context, network = network, clock = clock, resolver = LoopbackResolver,
            keystore = KeystoreAccess(KeysInMemory.Name, strongBox = strongBox, pauses = listOf(10, 10)), listener = listener)
    }

    /** Makes the process's phone the test's (closing any earlier one), as [Phone.of] will hand it out. */
    fun phone(clock: VirtualClock = VirtualClock(FixtureNow), network: InMemoryNetwork = network(), config: AppConfig = AppConfig()): Phone {
        Phone.reset()
        val p = Phone(parts(clock, network), config)
        Phone.maker = { p }
        return Phone.of(context)
    }

    /**
     * FileProvider keeps each authority's folders in a static cache; Robolectric gives every test its own data folder,
     * so a later test's files would be "outside" the first test's. A real process has one folder for its life.
     */
    fun forgetFileProviderRoots() {
        androidx.core.content.FileProvider::class.java.declaredFields
            .filter { java.lang.reflect.Modifier.isStatic(it.modifiers) && Map::class.java.isAssignableFrom(it.type) }
            .forEach { f -> f.isAccessible = true; (f.get(null) as? MutableMap<*, *>)?.let { m -> synchronized(m) { m.clear() } } }
    }

    /** A test's end: the phone closed, the key store as new. */
    fun end() {
        forgetFileProviderRoots()
        Phone.reset()
        Phone.maker = { c -> Phone(PhoneParts(c.applicationContext)) }
        KeysInMemory.fresh()
    }
}

/** A made-up server paired with a phone, through the welcome screen as a person would. */
class Paired(val phone: Phone, val name: String = "attic-box", edit: (JsonObject) -> Unit = {}) : AutoCloseable {
    val server = FakeServer(name = name, now = phone.parts.clock::now)
    val gate: Gate = server.gate()
    val key: ServerKey
    /** Until [ask], no session of the fixtures' asks anything. */
    @Volatile private var asked = false

    init {
        server.reportedAddresses = listOf(gate.address)
        server.snapshotEdit = { snap -> edit(snap); if (!asked) snap.a("sessions").items.forEach { (it as JsonObject)["asks"] = JsonArray(arrayListOf()) } }
        val app = phone.start().app
        app.home.welcome.type(server.link(listOf(gate.address)))
        app.home.welcome.submit()
        eventually("paired") { app.connections.pairing.attempt.value?.stage.let { it is PairingAttempt.Stage.Paired || it is PairingAttempt.Stage.Failed } }
        check(app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired) { "not paired: ${app.connections.pairing.attempt.value?.stage}" }
        app.home.welcome.close()
        key = app.connections.views.value.first { it.name == name }.record.key
        eventually("live") { app.connections.view(key)?.value?.live == true }
    }

    /** The fixtures' choirbook session asking (its ask `asked-7b`, a tool to run, whole). */
    fun ask() {
        asked = true
        val choirbook = nebrio.testing.Household.session("choirbook")
        server.change(jobj("type" to jstr("session_changed"), "session" to choirbook))
    }

    val askNotification get() = "ask|${key.value}|asked-7b"

    fun settle() = server.change(nebrio.testing.Fixtures.obj("ask_settled").also { it["askId"] = nebrio.testing.jstr("asked-7b");
        it["settled"] = jobj("outcome" to jstr("allowed_once"), "by" to jstr("this_device"), "at" to nebrio.testing.jnum(phone.parts.clock.now()))
    })

    fun requests(type: String) = server.done.filter { it.s("type") == type }

    override fun close() { runCatching { gate.close() }; runCatching { server.close() } }
}

