package nebrio.desktop

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What the app does for the packages it comes in (`packaging/`): which launcher it names, whose links it takes, and how it gives them back. */
class PackagedTest {
    private val s = Substitutes()
    private val home = File(s.root, "home").apply { mkdirs() }
    private val shared = File(s.root, "share").apply { mkdirs() }
    private val own = File(home, ".local/share/applications/nebrio-desktop-links.desktop")

    @After fun gone() = s.close()

    private fun program(path: String) = File(s.root, path).apply { parentFile.mkdirs(); writeText("") }.path
    private fun linux(launcher: String) = SystemPlaces(s.programs(SystemKind.Linux), launcher, SystemFolders(SystemKind.Linux, mapOf("XDG_DATA_DIRS" to shared.path), home.path))

    @Test fun `the launcher is a path that still starts the app tomorrow`() {
        val installed = program("opt/nebrio-desktop/bin/nebrio-desktop")
        assertEquals(installed, SystemPlaces.launcherOfPackage(installed, emptyMap()))
        assertNull("from a build", SystemPlaces.launcherOfPackage(null, emptyMap()))
        assertNull("no longer there", SystemPlaces.launcherOfPackage("$installed-gone", emptyMap()))

        // An AppImage is mounted at another place each time; the file itself is what stays.
        val mounted = program("tmp/.mount_Nebrio1/usr/bin/nebrio-desktop"); val image = program("Apps/Nebrio.AppImage")
        val said = mapOf(SystemPlaces.AppDirVariable to File(s.root, "tmp/.mount_Nebrio1").path, SystemPlaces.LauncherVariable to image)
        assertEquals(image, SystemPlaces.launcherOfPackage(mounted, said))
        assertNull("deleted while it runs", SystemPlaces.launcherOfPackage(mounted, said + (SystemPlaces.LauncherVariable to "$image-gone")))
        assertEquals("another program's environment doesn't count", installed, SystemPlaces.launcherOfPackage(installed, said))

        // On a Mac: out of the disk image, and where macOS puts a downloaded app for one start.
        assertNull(SystemPlaces.launcherOfPackage(program("private/var/folders/x/AppTranslocation/1/d/Nebrio.app/Contents/MacOS/Nebrio"), emptyMap()))
    }

    @Test fun `links go through the package's own entry, so that nothing is left when the package goes`() {
        s.script("xdg-mime", "exit 0")
        val app = "/opt/nebrio-desktop/bin/nebrio-desktop"
        // Before, the app was tried without installing it: an entry of its own is there.
        own.parentFile.mkdirs(); own.writeText(SystemPlaces.desktopEntry("/home/p/Nebrio.AppImage", "%u", autostart = false))
        File(shared, "applications").mkdirs(); File(shared, "applications/nebrio-desktop.desktop").writeText("[Desktop Entry]\nExec=$app %u\n")
        assertTrue(linux(app).registerLinks())
        assertFalse(own.exists())
        assertEquals("default nebrio-desktop.desktop x-scheme-handler/nebrio", s.calls("xdg-mime").last())

        // The one line's entry names its path in quotes, and comes before the system's.
        val line = "${home.path}/.local/lib/nebrio-desktop/current/AppRun"
        File(home, ".local/share/applications/nebrio-desktop.desktop").writeText("[Desktop Entry]\nExec=\"$line\" %u\n")
        assertTrue(linux(line).registerLinks())
        assertFalse(own.exists())

        // The app that runs is another one than the entry's.
        assertTrue(linux("/home/p/Nebrio.AppImage").registerLinks())
        assertTrue(own.readText().contains("\nTryExec=/home/p/Nebrio.AppImage\nExec=/home/p/Nebrio.AppImage %u\n"))
        assertEquals("default nebrio-desktop-links.desktop x-scheme-handler/nebrio", s.calls("xdg-mime").last())
        assertTrue(linux("/home/p/Nebrio.AppImage").leave())
        assertFalse(own.exists())
    }

    @Test fun `on a Mac the system is told whose links they are`() {
        s.script("osascript", "echo 0")
        val mac = SystemPlaces(s.programs(SystemKind.Mac), "/Applications/Nebrio.app/Contents/MacOS/Nebrio", SystemFolders(SystemKind.Mac, emptyMap(), home.path))
        assertTrue(mac.registerLinks())
        assertTrue(s.calls("osascript").single().endsWith("LSSetDefaultHandlerForURLScheme($('nebrio'), $('io.github.ljmerza.nebrio.desktop'))"))
        s.script("osascript", "echo -10814")   // kLSApplicationNotFoundErr
        assertFalse(mac.registerLinks())
        assertFalse("not installed, no links", SystemPlaces(s.programs(SystemKind.Mac), null, mac.folders).registerLinks())
        assertTrue(mac.startWithComputer(true)); assertTrue(mac.leave()); assertFalse(mac.startsWithComputer())
    }

    /** The registry as folders and files under the state; `reg` as far as the app uses it. */
    private fun registry() = s.script("reg", """
        k() { printf '%s' "${'$'}S/reg/$(printf '%s' "${'$'}1" | tr '\\\\' '/')"; }
        op=${'$'}1; key=$(k "${'$'}2"); to=${'$'}3; shift 2; v="(Default)"; d=""
        while [ ${'$'}# -gt 0 ]; do case "${'$'}1" in /v) v=${'$'}2; shift;; /d) d=${'$'}2; shift;; esac; shift; done
        case "${'$'}op" in
          add) mkdir -p "${'$'}key"; printf '%s' "${'$'}d" > "${'$'}key/${'$'}v.value";;
          query) [ -f "${'$'}key/${'$'}v.value" ] || exit 1; echo "    ${'$'}v    REG_SZ    $(cat "${'$'}key/${'$'}v.value")";;
          copy) mkdir -p "$(k "${'$'}to")"; cp -r "${'$'}key/." "$(k "${'$'}to")/";;
          delete) if [ "${'$'}v" = "(Default)" ]; then rm -rf "${'$'}key"; else rm -f "${'$'}key/${'$'}v.value"; fi;;
        esac
    """.trimIndent())
    private val scheme = File(s.state, "reg/HKCU/Software/Classes/nebrio")
    private val command = File(scheme, "shell/open/command/(Default).value")
    private val beside = File(s.state, "reg/HKCU/Software/nebrio-desktop")
    private fun windows(user: String = "p") = SystemPlaces(s.programs(SystemKind.Windows), "C:\\Users\\$user\\AppData\\Local\\Programs\\Nebrio\\Nebrio.exe", SystemFolders(SystemKind.Windows, emptyMap(), home.path))
    private val older = "\"C:\\Users\\p\\AppData\\Local\\Nebrio Client\\Nebrio Client.exe\" \"%1\""
    private fun olderTakes() { command.parentFile.mkdirs(); command.writeText(older); File(scheme, "DefaultIcon").mkdirs(); File(scheme, "DefaultIcon/(Default).value").writeText("theirs") }

    @Test fun `on Windows the older app gets its links back when this one goes`() {
        registry(); olderTakes()
        val p = windows()
        assertTrue(p.registerLinks())
        assertTrue(command.readText().contains("Programs\\Nebrio\\Nebrio.exe"))
        assertTrue("twice is once: what is kept is still the older app's", p.registerLinks())
        assertTrue(p.startWithComputer(true))
        assertTrue(p.leave { true })
        assertEquals(older, command.readText())
        assertEquals("theirs", File(scheme, "DefaultIcon/(Default).value").readText())
        assertFalse(beside.exists()); assertFalse(p.startsWithComputer())
    }

    @Test fun `on Windows nothing is given back to a program that is gone, and nothing taken from one that came later`() {
        registry(); olderTakes()
        val p = windows()
        p.registerLinks()
        assertTrue(p.leave { false })
        assertFalse(scheme.exists()); assertFalse(beside.exists())

        p.registerLinks()
        command.writeText(older)
        assertTrue(p.leave { true })
        assertEquals(older, command.readText())

        // Alone on the computer.
        scheme.deleteRecursively()
        p.registerLinks(); assertTrue(p.leave { true })
        assertFalse(scheme.exists()); assertFalse(beside.exists())
    }

    @Test fun `on Windows a name in other letters is still this app`() {
        registry()
        val p = windows("J\u00f6rg")
        p.registerLinks()
        command.writeText(command.readText().replace("\u00f6", "?"))   // as reg answers in its old code page
        p.registerLinks()
        assertFalse("its own aren't kept as another's", beside.exists())
    }
}
