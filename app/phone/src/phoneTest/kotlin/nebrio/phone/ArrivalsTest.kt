package nebrio.phone

import android.content.Intent
import android.content.pm.ProviderInfo
import android.net.Uri
import android.os.Bundle
import android.os.Looper
import nebrio.home.WordsArrivals
import nebrio.model.device.LastScreen
import nebrio.testing.eventually
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import java.io.ByteArrayInputStream

/**
 * A link, a share and a shortcut, each treated as from a stranger, and what was written or shared and not yet sent, kept
 * when Android ends the app.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class ArrivalsTest {
    @get:Rule val limit = Limit()
    private val context get() = Kit.context
    private var paired: Paired? = null
    private val controllers = mutableListOf<ActivityController<PhoneActivity>>()
    @After fun end() { controllers.forEach { runCatching { it.pause().stop().destroy() } }; paired?.close(); Kit.end() }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    /** The screen opened with [i] by [from] (Android's own account of who started it), or by nobody it names. */
    private fun open(i: Intent, from: String?, saved: Bundle? = null): PhoneActivity {
        val c = Robolectric.buildActivity(PhoneActivity::class.java, i)
        controllers += c
        if (from != null) ReflectionHelpers.setField(c.get(), "mReferrer", from)
        c.create(saved).start().postCreate(saved).resume().visible()
        idle()
        return c.get()
    }

    private fun stranger(authority: String, pkg: String) =
        shadowOf(context.packageManager).addOrUpdateProvider(ProviderInfo().apply { this.authority = authority; packageName = pkg; name = "P"; applicationInfo = android.content.pm.ApplicationInfo().also { it.packageName = pkg } })

    private fun sendOf(vararg uris: Uri, text: String? = null) = Intent(if (uris.size > 1) Intent.ACTION_SEND_MULTIPLE else Intent.ACTION_SEND).apply {
        type = "*/*"
        if (uris.size == 1) putExtra(Intent.EXTRA_STREAM, uris[0]) else if (uris.size > 1) putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris.toList()))
        text?.let { putExtra(Intent.EXTRA_TEXT, it) }
    }

    @Test fun `CS-16 a touch through another app's drawing is known as one while it is handled, and no longer`() {
        val phone = Kit.phone()
        val screen = open(Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java), null)
        val seen = mutableListOf<Boolean>()
        screen.window.addContentView(android.view.View(screen).apply { setOnTouchListener { _, _ -> seen += phone.app.home.welcome.pressedThrough; true } },
            android.view.ViewGroup.LayoutParams(-1, -1)); idle()
        fun touch(flags: Int) {
            val at = android.os.SystemClock.uptimeMillis()
            // Down and up, as a finger does: a press counts at the up, and a down left alone would bring a cancel before the next.
            for (what in listOf(android.view.MotionEvent.ACTION_DOWN, android.view.MotionEvent.ACTION_UP)) {
                val where = arrayOf(android.view.MotionEvent.PointerCoords().apply { x = 40f; y = 400f; pressure = 1f; size = 1f })
                val e = android.view.MotionEvent.obtain(at, at, what, 1, arrayOf(android.view.MotionEvent.PointerProperties().apply { id = 0 }), where, 0, 0, 1f, 1f, 0, 0,
                    android.view.InputDevice.SOURCE_TOUCHSCREEN, flags)
                screen.dispatchTouchEvent(e); e.recycle()
                assertFalse("over with the touch", phone.app.home.welcome.pressedThrough)
            }
        }
        touch(0); touch(android.view.MotionEvent.FLAG_WINDOW_IS_OBSCURED); touch(android.view.MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED); touch(0)
        assertEquals(listOf(false, false, true, true, true, true, false, false), seen)
    }

    @Test fun `CS-31 a file shared by the app it belongs to waits for the person to choose where`() {
        val phone = Kit.phone()
        paired = Paired(phone)
        stranger("com.other.app.files", "com.other.app")
        val uri = Uri.parse("content://com.other.app.files/doc/9")
        shadowOf(context.contentResolver).registerInputStream(uri, ByteArrayInputStream("plan".toByteArray()))
        // Extras that name a server and a session are not read.
        open(sendOf(uri, text = "look at this").putExtra("server", paired!!.key.value).putExtra("session", "6b1f0e2a-choirbook"), "com.other.app")
        eventually("asked where the shared thing goes") { phone.app.home.arrivals.sharing.value != null }
        val s = phone.app.home.arrivals.sharing.value!!
        assertNull("nothing chosen for the person", s.server)
        assertNull("nothing refused", s.refused)
        assertEquals(LastScreen.Screen.Home, phone.app.screen.value)
        assertEquals("copied in already", 4L, phone.parts.copies.length(uri.toString()))
    }

    @Test fun `CS-30 the app's own files, plain paths and a stranger's claim are refused`() {
        val phone = Kit.phone()
        paired = Paired(phone)
        stranger("com.other.app.files", "com.other.app")
        val own = Uri.parse("content://${context.packageName}.lent/handed/x/servers.json")
        val path = Uri.parse("file:///data/data/${context.packageName}/no_backup/files/servers.json")
        val notTheirs = Uri.parse("content://com.other.app.files/doc/1")
        open(sendOf(own, path, notTheirs, text = "hi"), "com.third.app")
        eventually("asked where the shared thing goes") { phone.app.home.arrivals.sharing.value != null }
        assertEquals(WordsArrivals.refused(3), phone.app.home.arrivals.sharing.value!!.refused)
        assertFalse("nothing of the app's own was copied", phone.parts.folders.local.list()!!.any { it.startsWith("in-") && it == LocalCopies.sharedName(own.toString()) })
    }

    @Test fun `CS-30 who offers is Android's word, not the intent's`() {
        val phone = Kit.phone()
        paired = Paired(phone)
        stranger("com.other.app.files", "com.other.app")
        val uri = Uri.parse("content://com.other.app.files/doc/2")
        shadowOf(context.contentResolver).registerInputStream(uri, ByteArrayInputStream("x".toByteArray()))
        // Started by someone Android doesn't name, claiming to be the owner.
        open(sendOf(uri).putExtra(Intent.EXTRA_REFERRER, Uri.parse("android-app://com.other.app")).putExtra(Intent.EXTRA_REFERRER_NAME, "android-app://com.other.app"), null)
        eventually("said") { phone.app.home.notes.now.value != null || phone.app.home.arrivals.sharing.value != null }
        val s = phone.app.home.arrivals.sharing.value
        assertTrue(s == null || s.refused == WordsArrivals.refused(1))
    }

    @Test fun `TS-35 a pairing link from outside is asked about, never paired by itself`() {
        val phone = Kit.phone()
        val server = nebrio.testing.FakeServer(name = "vestry")
        val gate = server.gate()
        try {
            open(Intent(Intent.ACTION_VIEW, Uri.parse("nebrio://join#" + server.link(listOf(gate.address)).substringAfter("#"))), "com.android.chrome")
            eventually("asked") { phone.app.connections.pairing.question.value != null }
            assertTrue(phone.app.connections.views.value.isEmpty())
            // The page's own address in a VIEW, or anyone else's: nothing.
            Kit.phone()
            open(Intent(Intent.ACTION_VIEW, Uri.parse("https://evil.example/join#x")), "com.android.chrome")
            assertNull(Phone.of(context).app.connections.pairing.question.value)
        } finally { gate.close(); server.close() }
    }

    @Test fun `CS-29 an arrival the core issued opens what it is about, any other only opens the app`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        shadowOf(context.getSystemService(android.app.KeyguardManager::class.java)).setKeyguardLocked(false)
        phone.parts.device.recheckLock()
        p.ask()
        eventually("notified") { phone.app.home.alerts.notifications.value.any { it.id == p.askNotification } }
        val opens = phone.app.home.alerts.notifications.value.first { it.id == p.askNotification }.opens
        open(Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java), null)
        val made = PhoneActivity.arrival(context, "a-ffffffffffffffffff")
        controllers.last().newIntent(made); idle()
        assertEquals(LastScreen.Screen.Home, phone.app.screen.value)
        controllers.last().newIntent(PhoneActivity.arrival(context, opens)); idle()
        eventually("at the session") { phone.app.screen.value is LastScreen.Screen.Session }
    }

    @Test fun `CS-29 shortcuts on the icon open through arrivals the core issued`() {
        val phone = Kit.phone()
        paired = Paired(phone)
        fun first() = androidx.core.content.pm.ShortcutManagerCompat.getDynamicShortcuts(context).minByOrNull { it.rank }?.intent
        // The list is given again when a session or a name comes in, and the system has it a moment after `shown`: so the two are looked at together.
        eventually("the system has what the core issued") {
            val shown = phone.shortcuts.shown.firstOrNull()?.id
            shown != null && first()?.getStringExtra(PhoneActivity.ExtraArrival) == shown
        }
        assertEquals(PhoneActivity.ActionArrive, first()!!.action)
    }

    @Test fun `killed with a share not yet sent, it is offered again when opened`() {
        val phone = Kit.phone()
        paired = Paired(phone)
        stranger("com.other.app.files", "com.other.app")
        val uri = Uri.parse("content://com.other.app.files/doc/3")
        shadowOf(context.contentResolver).registerInputStream(uri, ByteArrayInputStream("draft".toByteArray()))
        open(sendOf(uri, text = "for later"), "com.other.app")
        eventually("asked where the shared thing goes") { phone.app.home.arrivals.sharing.value != null }
        val saved = Bundle()
        controllers.last().saveInstanceState(saved)
        // The process goes; a new one opens the screen with what it saved.
        val again = Kit.phone(clock = phone.parts.clock as nebrio.platform.VirtualClock)
        open(Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java), null, saved)
        eventually("offered again") { again.app.home.arrivals.sharing.value != null }
        assertNull(again.app.home.arrivals.sharing.value!!.refused)
    }

    @Test fun `killed in a session's box holding a share, the box comes back with it`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        val k = p.key
        val session = nebrio.model.common.SessionId("6b1f0e2a-choirbook")
        val uri = Uri.parse("content://com.other.app.files/doc/4")
        shadowOf(context.contentResolver).registerInputStream(uri, ByteArrayInputStream("plan".toByteArray()))
        assertTrue(phone.parts.copies.keepShared(uri))
        phone.app.talk.shareInto(k, session, listOf(nebrio.talk.LocalFileRef(uri.toString(), "plan.txt", "text/plain", nebrio.talk.LocalFileRef.Kind.File)), "about this")
        phone.app.home.nav.open(LastScreen.Screen.Session(k, session))
        open(Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java), null)
        eventually("in the session") { phone.app.screen.value == LastScreen.Screen.Session(k, session) }
        eventually("the box shows it") { phone.app.session(k, session).picture.value.box.attachments.isNotEmpty() }
        val saved = Bundle()
        controllers.last().saveInstanceState(saved)
        val again = Kit.phone(clock = phone.parts.clock as nebrio.platform.VirtualClock)
        open(Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java), null, saved)
        eventually("box again") { again.app.session(k, session).picture.value.box.attachments.any { it.name == "plan.txt" } }
        assertEquals("about this", again.app.session(k, session).picture.value.box.text)
    }

    private val session = nebrio.model.common.SessionId("6b1f0e2a-choirbook")

    /** Every file of the app's that holds [words], in any place Android gives it. */
    private fun holding(words: String): List<java.io.File> =
        nebrio.testing.filesIn(context.dataDir, context.noBackupFilesDir, context.cacheDir, context.getExternalFilesDir(null)!!).filterValues { words in it }.keys.toList()

    @Test fun `CS-36 words not sent yet come back when Android ended the app, and stand in no file and no log`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        phone.app.debugLog.switchOn()
        val words = "Zanzibar marmalade"
        open(Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java), null)
        phone.app.session(p.key, session).box.type(words)
        val saved = Bundle()
        eventually("kept") { saved.clear(); controllers.last().saveInstanceState(saved); saved.keySet().any { k -> (saved.get(k) as? ByteArray)?.let(PhoneSavedState::unpack)?.let { words in String(it) } == true } }
        phone.app.debugLog.note(nebrio.manage.AppDebugLog.Kind.Screen, nebrio.manage.AppDebugLog.Result.Done)
        assertTrue("the log is written", phone.parts.platform.blobs.size(nebrio.manage.AppDebugLog.Blob)!! > 0)
        assertEquals(emptyList<java.io.File>(), holding(words))
        val again = Kit.phone(clock = phone.parts.clock as nebrio.platform.VirtualClock)
        open(Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java), null, saved)
        eventually("back in its box") { again.app.session(p.key, session).picture.value.box.text == words }
    }

    @Test fun `CS-12 the pairing code is in neither the saved state nor a file nor the debug log`() {
        val phone = Kit.phone()
        val server = nebrio.testing.FakeServer(name = "vestry")
        val gate = server.gate()
        try {
            phone.app.debugLog.switchOn()
            open(Intent(Intent.ACTION_VIEW, Uri.parse("nebrio://join#" + server.link(listOf(gate.address)).substringAfter("#"))), "com.android.chrome")
            eventually("asked") { phone.app.connections.pairing.question.value != null }
            phone.app.home.welcome.type(server.link(listOf(gate.address)))
            val saved = Bundle(); controllers.last().saveInstanceState(saved)
            val parts = server.code.split("-") + server.code + server.code.replace("-", "")
            val kept = saved.keySet().joinToString { k -> (saved.get(k) as? ByteArray)?.let { b -> String(PhoneSavedState.unpack(b) ?: b) } ?: saved.get(k).toString() }
            assertEquals(emptyList<String>(), parts.filter { it in kept })
            assertEquals(emptyList<java.io.File>(), parts.flatMap(::holding))
            assertFalse("nor where the screen would be made again from", server.code in controllers.last().get().intent.toUri(0))
        } finally { gate.close(); server.close() }
    }

    @Test fun `a shortcut is known to the launcher by its session, whose id it isn't told, and stays the same after a restart`() {
        val phone = Kit.phone(); paired = Paired(phone)
        fun ids() = androidx.core.content.pm.ShortcutManagerCompat.getDynamicShortcuts(context).sortedBy { it.rank }.map { it.id }
        eventually("shortcuts") { ids().size > 1 }
        val was = ids(); val issued = phone.shortcuts.shown.map { it.id }
        assertEquals("one id each", was.size, was.toSet().size)
        assertTrue(phone.shortcuts.shown.none { s -> was.any { s.session.value in it } })
        val again = Kit.phone(clock = phone.parts.clock as nebrio.platform.VirtualClock).start()
        eventually("issued anew") { again.shortcuts.shown.map { it.id }.let { it.size == issued.size && it != issued } }
        eventually("the same to the launcher") { ids() == was }
    }
}
