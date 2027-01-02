package nebrio.desktop

import kotlinx.coroutines.runBlocking
import nebrio.window.OpenedLinks
import nebrio.model.connection.Platform
import nebrio.platform.DirectoryFileStore
import nebrio.platform.InMemoryFileStore
import nebrio.screens.Room
import atlas.desktop.AppIcon
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.nio.file.Files
import java.util.concurrent.CopyOnWriteArrayList
import javax.imageio.ImageIO

/** The window's place, one app at a time, starting with the computer, the system's look, the icon, alerts, pictures. */
class SystemPartsTest {
    private val s = Substitutes()
    @After fun end() { s.close() }

    // ---- the window's place

    private val main = Rect(0, 0, 1920, 1080)
    private val right = Rect(1920, 0, 1280, 1024)

    @Test fun theWindowComesBackWhereItWasOnAScreenThatIsStillThere() {
        assertEquals(Place(2000, 100, 900, 700), WindowPlace.restore(Place(2000, 100, 900, 700), listOf(main, right), main))
        // The screen it was on is gone: centred on the main one, its size kept.
        assertEquals(Place((1920 - 900) / 2, (1080 - 700) / 2, 900, 700), WindowPlace.restore(Place(2000, 100, 900, 700), listOf(main), main))
        // Never smaller than the least (and a title bar mostly off the screen comes back centred); never larger than the screen.
        assertEquals(Place(780, 300, 360, 480), WindowPlace.restore(Place(-10, 0, 100, 100), listOf(main), main))
        assertEquals(Place(1920, 0, 1280, 1024, true), WindowPlace.restore(Place(1950, 10, 4000, 3000, true), listOf(main, right), main))
        // First start: the first size, centred.
        assertEquals(Place(320, 140, 1280, 800), WindowPlace.restore(null, listOf(main), main))
        // Above every screen (only the title bar counts): back on the main one.
        assertEquals(Place(510, 190, 900, 700), WindowPlace.restore(Place(300, -900, 900, 700), listOf(main), main))
    }

    @Test fun thePlaceIsKeptInTheDesktopsOwnFileAndNonsenseIsIgnored() {
        val store = InMemoryFileStore()
        assertNull(WindowPlace.load(store))
        WindowPlace.save(store, Place(10, 20, 800, 600, true))
        assertEquals(Place(10, 20, 800, 600, true), WindowPlace.load(store))
        store.write("window.json", "{\"x\":1,\"y\":2,\"w\":5,\"h\":5}".toByteArray())
        assertNull(WindowPlace.load(store))
        store.write("window.json", "not json".toByteArray())
        assertNull(WindowPlace.load(store))
    }

    // ---- one app at a time

    @Test(timeout = 60_000) fun aSecondStartShowsTheFirstAndHandsItsLinks() {
        val folders = AppFolders(File(s.root, "data").toPath()).prepare(SystemKind.Linux, null)
        val first = SingleInstance(folders)
        assertTrue(first.claim(null) is SingleInstance.Claim.First)
        val heard = CopyOnWriteArrayList<SingleInstance.Ask>()
        first.listen { heard += it }
        try {
            assertEquals(SingleInstance.Claim.Second(true), SingleInstance(folders).claim(null))
            val link = nebrio.testing.FakeServer(name = "attic-box").use { it.link(listOf(nebrio.model.connection.Address("127.0.0.1", 7443))) }
            assertEquals(SingleInstance.Claim.Second(true), SingleInstance(folders).claim(OpenedLinks.of(listOf(link))))
            // Anything else said over the socket is dropped: a page, two links, a link too long, words of ours.
            for (bad in listOf("https://example.com/", "$link $link", link + "a".repeat(5_000), "quit", "show\nshow", "")) {
                java.nio.channels.SocketChannel.open(java.net.StandardProtocolFamily.UNIX).use { c ->
                    c.connect(java.net.UnixDomainSocketAddress.of(first.socket))
                    runCatching { c.write(java.nio.ByteBuffer.wrap(bad.toByteArray())); c.shutdownOutput() }
                    val b = java.nio.ByteBuffer.allocate(4); val n = runCatching { c.read(b) }.getOrDefault(-1)
                    assertTrue("not answered: $bad", n <= 0)
                }
            }
            nebrio.testing.eventually("heard") { heard.size == 2 }
            assertEquals(listOf(SingleInstance.Ask.Show, SingleInstance.Ask.Link(link.toByteArray())), heard.toList())
            assertEquals("rw-------", java.nio.file.attribute.PosixFilePermissions.toString(Files.getPosixFilePermissions(first.socket)))
            assertEquals(setOf(java.nio.file.attribute.PosixFilePermission.OWNER_READ, java.nio.file.attribute.PosixFilePermission.OWNER_WRITE,
                java.nio.file.attribute.PosixFilePermission.OWNER_EXECUTE), Files.getPosixFilePermissions(first.socket.parent))
        } finally { first.close() }
        // Gone: the next start is the first again.
        val next = SingleInstance(folders)
        assertTrue(next.claim(null) is SingleInstance.Claim.First)
        next.close()
    }

    @Test(timeout = 60_000) fun `TS-30 the socket is this user's only and lies in the runtime folder, and a link of the most it may have still comes`() {
        val run = File(System.getProperty("java.io.tmpdir"), "r${System.nanoTime()}").toPath()
        val folders = AppFolders(File(s.root, "data").toPath(), run).prepare(SystemKind.Linux, null)
        assertEquals(run.resolve("link.sock"), SingleInstance.socketPath(folders))
        val first = SingleInstance(folders)
        assertTrue(first.claim(null) is SingleInstance.Claim.First)
        val heard = CopyOnWriteArrayList<SingleInstance.Ask>()
        first.listen { heard += it }
        try {
            assertEquals("rwx------ rw-------", listOf(run, first.socket).joinToString(" ") { java.nio.file.attribute.PosixFilePermissions.toString(Files.getPosixFilePermissions(it)) })
            val link = nebrio.testing.FakeServer(name = "attic-box").use { it.link(listOf(nebrio.model.connection.Address("127.0.0.1", 7443))) }
            val most = link + "&x=" + "a".repeat(OpenedLinks.LinkMost - link.length - 3)
            assertEquals(4_096, most.length)
            assertEquals(SingleInstance.Claim.Second(true), SingleInstance(folders).claim(OpenedLinks.of(listOf(most))))
            assertNull("one character more is no link", OpenedLinks.of(listOf(most + "a")))
            nebrio.testing.eventually("heard whole") { heard.toList() == listOf(SingleInstance.Ask.Link(most.toByteArray())) }
            // Who is at the other end is told by the system, and only this user's own program is taken.
            java.nio.channels.SocketChannel.open(java.net.StandardProtocolFamily.UNIX).use { c ->
                c.connect(java.net.UnixDomainSocketAddress.of(first.socket))
                val me = c.getOption(jdk.net.ExtendedSocketOptions.SO_PEERCRED).user()
                assertTrue(SingleInstance.mine(me, Files.getOwner(folders.root)))
                val other = java.nio.file.FileSystems.getDefault().userPrincipalLookupService.lookupPrincipalByName(if (me.name == "root") "nobody" else "root")
                assertFalse(SingleInstance.mine(other, Files.getOwner(folders.root)))
            }
        } finally { first.close(); run.toFile().deleteRecursively() }
    }

    @Test(timeout = 60_000) fun twoStartsAtOnceAreOneApp() {
        val folders = AppFolders(File(s.root, "data").toPath()).prepare(SystemKind.Linux, null)
        val go = java.util.concurrent.CountDownLatch(1)
        val claims = CopyOnWriteArrayList<SingleInstance.Claim>()
        val starts = List(2) { Thread { go.await(); val c = SingleInstance(folders).claim(null); if (c is SingleInstance.Claim.First) c.instance.listen { }; claims += c }.apply { start() } }
        go.countDown(); starts.forEach { it.join() }
        try { assertEquals(1, claims.count { it is SingleInstance.Claim.First }); assertTrue(SingleInstance.Claim.Second(true) in claims) }
        finally { claims.filterIsInstance<SingleInstance.Claim.First>().forEach { it.instance.close() } }
    }

    @Test fun aFirstThatDoesntAnswerIsSaidNotWaitedForEver() {
        val folders = AppFolders(File(s.root, "data").toPath()).prepare(SystemKind.Linux, null)
        val first = SingleInstance(folders)
        assertTrue(first.claim(null) is SingleInstance.Claim.First)   // holds the lock, never listens
        try {
            val t0 = System.nanoTime()
            assertEquals(SingleInstance.Claim.Second(false), SingleInstance(folders).claim(null, triesMillis = 600))
            assertTrue((System.nanoTime() - t0) / 1_000_000 < 5_000)
        } finally { first.close() }
    }

    // ---- starting with the computer, links

    @Test fun startingWithTheComputerOnLinuxIsAnAutostartEntryOnlyWhenAsked() {
        s.script("xdg-mime", "[ \"\$1\" = query ] && exit 0; exit 0")
        val home = File(s.root, "home").apply { mkdirs() }
        val p = SystemPlaces(s.programs(SystemKind.Linux), "/opt/my apps/bin/nebrio-desktop", SystemFolders(SystemKind.Linux, emptyMap(), home.path))
        assertFalse(p.startsWithComputer())
        assertFalse("nothing written unless asked", File(home, ".config/autostart").exists())
        assertTrue(p.startWithComputer(true))
        val entry = File(home, ".config/autostart/nebrio-desktop.desktop").readText()
        assertTrue(entry.contains("Exec=\"/opt/my apps/bin/nebrio-desktop\" --hidden"))
        assertTrue(p.startsWithComputer())
        assertTrue(p.startWithComputer(false))
        assertFalse(p.startsWithComputer())

        assertTrue(p.registerLinks())
        assertTrue(File(home, ".local/share/applications/nebrio-desktop-links.desktop").readText().contains("MimeType=x-scheme-handler/nebrio;"))
        assertEquals(listOf("query default x-scheme-handler/nebrio", "default nebrio-desktop-links.desktop x-scheme-handler/nebrio"), s.calls("xdg-mime"))
        // Run from a build (no launcher): nothing offered, nothing written.
        val none = SystemPlaces(s.programs(SystemKind.Linux), null, SystemFolders(SystemKind.Linux, emptyMap(), home.path))
        assertFalse(none.canStartWithComputer)
        assertFalse(none.startWithComputer(true))
    }

    @Test fun onWindowsItIsTheRunKeyAndARegThatFailsIsSaid() {
        s.script("reg", """
            case "${'$'}mode" in fail) echo "ERROR: Access is denied." >&2; exit 1;; esac
            f="${'$'}S/run"
            case "${'$'}1" in add) touch "${'$'}f"; exit 0;; delete) rm -f "${'$'}f"; exit 0;; query) [ -f "${'$'}f" ] && exit 0; exit 1;; esac
        """.trimIndent())
        val p = SystemPlaces(s.programs(SystemKind.Windows), "C:\\Program Files\\Nebrio\\Nebrio.exe", SystemFolders(SystemKind.Windows, emptyMap(), s.root.path))
        assertTrue(p.startWithComputer(true))
        assertTrue(s.calls("reg").first().contains("/d \"C:\\Program Files\\Nebrio\\Nebrio.exe\" --hidden"))
        assertTrue(p.startsWithComputer())
        assertTrue(p.startWithComputer(false))
        assertTrue(p.registerLinks())
        assertTrue(s.calls("reg").any { "Classes\\nebrio\\shell\\open\\command" in it && "Nebrio.exe" in it })
        assertTrue("all under the one name", s.calls("reg").filter { "CurrentVersion\\Run" in it }.all { "/v nebrio-desktop" in it })
        s.mode("reg", "fail")
        assertFalse(p.startWithComputer(true))
    }

    @Test fun macAgentRunsTheAppHidden() {
        val p = SystemPlaces(s.programs(SystemKind.Mac), "/Applications/Nebrio.app/Contents/MacOS/Nebrio", SystemFolders(SystemKind.Mac, emptyMap(), s.root.path))
        assertTrue(p.startWithComputer(true))
        val plist = Files.readString(p.folders.agent)
        assertTrue(plist.contains("<string>/Applications/Nebrio.app/Contents/MacOS/Nebrio</string><string>--hidden</string>"))
        assertTrue(p.startWithComputer(false))
        assertFalse(Files.exists(p.folders.agent))
    }

    @Test fun desktopEntryQuotingFollowsTheSpecification() {
        assertEquals("\"/a/b\\\\\\\\c\\\"d\\`e\\\$f\"", SystemPlaces.execQuoted("/a/b\\c\"d`e\$f"))
    }

    // ---- the system's look

    @Test fun theLookIsReadFromTheSystemsOwnSettings() {
        s.script("gsettings", """
            case "${'$'}3" in color-scheme) echo "'prefer-dark'";; text-scaling-factor) echo 1.25;; scaling-factor) echo "uint32 2";; enable-animations) echo false;; *) exit 1;; esac
        """.trimIndent())
        assertEquals(SystemStyle(true, 1.25f, 2, true), SystemStyle.read(s.programs(SystemKind.Linux)))
        s.script("gsettings", "sleep 600")
        val before = s.calls("gsettings").size
        val t0 = System.nanoTime()
        assertEquals("a hung gsettings: the defaults, asked once", SystemStyle(), SystemStyle.read(s.programs(SystemKind.Linux), timeout = 500))
        assertTrue((System.nanoTime() - t0) / 1_000_000 < 3_000)
        assertEquals(1, s.calls("gsettings").size - before)
        // Nothing there at all.
        assertEquals(SystemStyle(), SystemStyle.read(Substitutes().use { it.programs(SystemKind.Linux) }))

        s.script("defaults", "[ \"\$2\" = -g ] && { echo 'The domain/default pair of (kCFPreferencesAnyApplication, AppleInterfaceStyle) does not exist' >&2; exit 1; }; echo 1")
        assertEquals(SystemStyle(dark = false, lessMotion = true), SystemStyle.read(s.programs(SystemKind.Mac)))

        s.script("reg", """
            case "${'$'}*" in
              *AppsUseLightTheme*) printf '\r\nHKEY_CURRENT_USER\\x\r\n    AppsUseLightTheme    REG_DWORD    0x0\r\n';;
              *TextScaleFactor*) printf '    TextScaleFactor    REG_DWORD    0x96\r\n';;
              *) exit 1;;
            esac
        """.trimIndent())
        assertEquals(SystemStyle(dark = true, textScale = 1.5f), SystemStyle.read(s.programs(SystemKind.Windows)))
    }

    // ---- who this installation is

    @Test fun theInstallationIsKeptAndTheComputerSaysItsName() {
        val store = DirectoryFileStore(File(s.root, "own").toPath())
        val a = Identity.of(store, mapOf("HOSTNAME" to "vestry"))
        val b = Identity.of(store, mapOf("HOSTNAME" to "vestry"))
        assertEquals(a.appMark, b.appMark)
        assertTrue(a.appMark.value.matches(Regex("app-[0-9a-f]{16}")))
        assertEquals("vestry", a.deviceName)
        assertEquals(Platform.Desktop, a.platform)
        assertEquals(Identity.KeyAlias, a.keyAlias)
        assertNotEquals(a.appMark, Identity.of(DirectoryFileStore(File(s.root, "other").toPath()), emptyMap()).appMark)
    }

    // ---- the icon

    @Test fun theWindowTheTrayAndThePackagesHaveTheOneIcon() {
        assertEquals(64, ImageIO.read(ByteArrayInputStream(AppIcon.png(64))).width)
        // The packages' files, where the build takes them from.
        for ((name, bytes) in AppIcon.files()) if (!name.endsWith(".png")) assertArrayEquals(name, bytes, File("../look/icon", name).readBytes())
        val build = File("build.gradle.kts").readText()
        for (name in AppIcon.files().keys) assertTrue(name, "look/icon/$name" in build)
    }

    @Test fun theBuildSaysTheVersionAndClaimsNoLicenceAndNobodysName() {
        val build = File("build.gradle.kts").readText()
        // From the one file of a release, which every test is told by too.
        assertEquals(Regex("\"version\": *\"([^\"]+)\"").find(File("../../version.json").readText())!!.groupValues[1], Identity.version)
        assertTrue("-Dnebrio.version=${"$"}release" in build && "packageVersion = release" in build)
        // Started without the build's word it still says a version that a server takes.
        val said = System.clearProperty("nebrio.version")
        try { assertTrue(Identity.codeOf(Identity.version) >= 1) } finally { System.setProperty("nebrio.version", said) }
        assertEquals(1_000_000L, Identity.codeOf("1.0.0")); assertEquals(1_012_004L, Identity.codeOf("1.12.4"))
        for (claim in listOf("copyright", "vendor", "licenseFile", "rpmLicenseType")) assertFalse(claim, claim in build)
    }

    // ---- alerts by the system's own way

    @Test fun notifySendWaitsForThePressAndIsStoppedWhenTheAlertGoes() {
        s.script("notify-send", """
            case "${'$'}mode" in
              ok) echo default; exit 0;;
              hang) exec sleep 600;;
              old) for a in "${'$'}@"; do case "${'$'}a" in --action*|--wait) echo "Unknown option ${'$'}a" >&2; exit 1;; esac; done; exit 0;;
              fail) exit 1;;
            esac
        """.trimIndent())
        val programs = s.programs(SystemKind.Linux)
        val n = NotifySend(programs, "/icon.png")
        val clicks = CopyOnWriteArrayList<String>()
        n.post("a", "Nebrio", "attic-box: <b>build</b> asks you", { clicks += "a" })
        nebrio.testing.eventually("pressed") { clicks == listOf("a") }
        val call = s.calls("notify-send").single()
        assertTrue(call, call.endsWith("-- Nebrio attic-box: &lt;b&gt;build&lt;/b&gt; asks you"))
        assertTrue(call.contains("--action=default=${nebrio.home.WordsAlerts.trayPressed}") && call.contains("--wait"))

        s.mode("notify-send", "hang")
        n.post("b", "Nebrio", "waiting", { clicks += "b" })
        nebrio.testing.eventually("waiting") { programs.runningCount() == 1 }
        n.withdraw("b")
        nebrio.testing.eventually("stopped") { programs.runningCount() == 0 }
        n.post("c", "Nebrio", "waiting", { })
        n.close()
        nebrio.testing.eventually("all stopped") { programs.runningCount() == 0 }

        // An older notify-send without actions: shown without them from then on.
        s.mode("notify-send", "old")
        n.post("d", "Nebrio", "plain", { })
        nebrio.testing.eventually("shown plainly") { s.calls("notify-send").last().startsWith("--app-name=Nebrio --icon=/icon.png -- Nebrio plain") }
        // Failing: nothing breaks.
        s.mode("notify-send", "fail")
        n.post("e", "Nebrio", "x", { })
        assertEquals(0, programs.runningCount())
    }

    @Test fun aPressOnTheTrayIconOpensTheMessageItJustShowedOnce() {
        var t = 0L
        val m = TrayMessages({ null }, { t })
        var opened = 0
        m.post("a", "Nebrio", "asks", { opened++ })
        t = 10_000
        m.takeRecent()!!.invoke()
        assertEquals(1, opened)
        assertNull("once", m.takeRecent())
        m.post("b", "Nebrio", "asks", { opened++ })
        t = 50_000
        assertNull("too long ago: the press is for the window", m.takeRecent())
    }

    // ---- pictures and the surroundings

    @Test fun picturesAreDrawnAtMostAsLargeAsAsked() {
        val png = AppIcon.png(512)
        val small = Pictures.decode(png, 100)!!
        assertEquals(100, small.width); assertEquals(100, small.height)
        assertEquals(512, Pictures.decode(png, 4000)!!.width)
        assertNull(Pictures.decode("not a picture".toByteArray(), 100))
        assertNull(Pictures.decode(ByteArray(0), 100))
    }

    @Test fun whatTheDesktopHasAndHasNot() = runBlocking {
        val copied = CopyOnWriteArrayList<String>()
        val clip = object : nebrio.platform.Clipboard { override fun copy(text: String) { copied += text }; override fun text(): String? = null }
        val picked = File(s.root, "shot.png").apply { writeBytes(AppIcon.png(32)) }
        val doc = File(s.root, "notes.txt").apply { writeText("x") }
        val asked = CopyOnWriteArrayList<Boolean>()
        val w = DesktopSurroundings(clip, Opener(s.programs(SystemKind.Linux)), SystemKind.Linux, { it.startsWith("https://attic") }) { pictures ->
            asked += pictures
            listOf(picked.toPath(), doc.toPath(), File(s.root, "gone.txt").toPath())
        }
        assertEquals(Room.SideBySide, w.room)
        assertEquals(atlas.Pointing.Pointer, w.pointing)
        assertNull("no camera", w.camera); assertNull("no photo", w.takePhoto); assertNull("pages in the browser", w.page)
        assertNotNull(w.terminal)
        w.copy("code", "ABCD"); assertEquals(listOf("ABCD"), copied)
        val files = w.chooseFiles!!()
        assertEquals(listOf("shot.png", "notes.txt"), files.map { it.name })
        assertEquals(listOf("image/png", "text/plain"), files.map { it.contentType })
        assertTrue(files.all { it.ref.startsWith("file:") })
        w.choosePictures!!()
        assertEquals(listOf(false, true), asked.toList())
        assertTrue("a server's page is taken by its door", w.openOutside("https://attic/w/x"))
        assertFalse("only web addresses go to the browser", w.openOutside("file:///etc/passwd"))
        assertEquals(0, w.picture(ByteArray(3), 10)?.width ?: 0)
    }

    // ---- the microphone (a made-up one: no test hears a real one)

    @Test fun theMicrophoneIsThereWhenTheSystemHasOneAndGivesPlainSoundUntilItIsStopped() {
        class Line(override val channels: Int, override val rate: Int, val pieces: Int) : SoundLine {
            var read = 0; @Volatile var stops = 0
            override fun read(into: ByteArray): Int { if (read++ >= pieces) return 0; for (i in 0 until into.size / 2) { into[i * 2] = 0x34; into[i * 2 + 1] = 0x12 }; return into.size }
            override fun stop() { stops++ }
        }
        var there = false
        var line: SoundLine? = null
        val m = DesktopMicrophone({ there }, { line })
        m.recheck(); assertEquals(nebrio.platform.Microphone.State.None, m.state.value)
        there = true; m.recheck(); assertEquals(nebrio.platform.Microphone.State.Granted, m.state.value)
        assertNull("none could be opened", m.listen({ }, { }))
        for ((channels, rate) in listOf(1 to 16_000, 2 to 48_000)) {
            val l = Line(channels, rate, 3); line = l
            val heard = CopyOnWriteArrayList<ByteArray>(); val ended = java.util.concurrent.CountDownLatch(1)
            assertNotNull(m.listen({ heard += it }, { ended.countDown() }))
            assertTrue("it says when it ends by itself", ended.await(5, java.util.concurrent.TimeUnit.SECONDS))
            assertEquals(listOf(3200, 3200, 3200), heard.map { it.size })
            assertEquals(0x34.toByte(), heard[0][3198]); assertEquals(0x12.toByte(), heard[0][3199])
            assertTrue(l.stops >= 1)
        }
        assertEquals("the samples of both channels together, a negative one too", listOf<Byte>(-2, -1), DesktopMicrophone.plain(byteArrayOf(-1, -1, -3, -1), 2, 1).toList())
    }

    // ---- what the system holds back (for the core)

    @Test fun heldNotificationsAreReadWhereTheSystemSays() {
        s.script("gsettings", "[ \"\$mode\" = dnd ] && echo false || echo true")
        assertEquals(false, SystemHolds.notificationsHeld(s.programs(SystemKind.Linux)))
        s.mode("gsettings", "dnd")
        assertEquals(true, SystemHolds.notificationsHeld(s.programs(SystemKind.Linux)))
        s.script("gsettings", "exit 1")
        assertNull("no GNOME: can't tell", SystemHolds.notificationsHeld(s.programs(SystemKind.Linux)))
        s.script("reg", "printf '    ToastEnabled    REG_DWORD    0x0\\r\\n'")
        assertEquals(true, SystemHolds.notificationsHeld(s.programs(SystemKind.Windows)))
        assertNull(SystemHolds.notificationsHeld(s.programs(SystemKind.Mac)))

        assertFalse("nothing to open it with", SystemHolds.openNotificationSettings(s.programs(SystemKind.Linux)))
        s.script("gnome-control-center", "exit 0")
        assertTrue(SystemHolds.openNotificationSettings(s.programs(SystemKind.Linux)))
        assertEquals(listOf("notifications"), s.calls("gnome-control-center"))
    }
}
