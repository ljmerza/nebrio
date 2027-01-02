package nebrio.desktop

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions

class FoldersTest {
    private val s = Substitutes()
    @After fun done() = s.close()

    @Test fun `every folder and entry of the app on Linux, a Mac and Windows, all in its own name`() {
        val linux = SystemFolders(SystemKind.Linux, mapOf("XDG_RUNTIME_DIR" to "/run/user/1000"), "/home/p")
        assertEquals("/home/p/.local/share/nebrio-desktop", linux.data.toString())
        assertEquals("/run/user/1000/nebrio-desktop", linux.run.toString())
        assertEquals(listOf("/home/p/.local/lib/nebrio-desktop", "/opt/nebrio-desktop"), linux.program.map { it.toString() })
        assertEquals("/home/p/.config/autostart/nebrio-desktop.desktop", linux.autostart.toString())
        assertEquals("/home/p/.local/share/applications/nebrio-desktop-links.desktop", linux.links.toString())
        val moved = SystemFolders(SystemKind.Linux, mapOf("XDG_DATA_HOME" to "/x/data", "XDG_CONFIG_HOME" to "/x/config"), "/home/p")
        assertEquals(listOf("/x/data/nebrio-desktop", "/x/data/nebrio-desktop/run", "/x/config/autostart/nebrio-desktop.desktop"), listOf(moved.data, moved.run, moved.autostart).map { it.toString() })
        // One that isn't a whole path is ignored, as the XDG rules say.
        val rel = SystemFolders(SystemKind.Linux, mapOf("XDG_DATA_HOME" to "rel", "XDG_RUNTIME_DIR" to "rel"), "/home/p")
        assertEquals(listOf("/home/p/.local/share/nebrio-desktop", "/home/p/.local/share/nebrio-desktop/run"), listOf(rel.data, rel.run).map { it.toString() })
        val mac = SystemFolders(SystemKind.Mac, emptyMap(), "/Users/p")
        assertEquals("/Users/p/Library/Application Support/nebrio-desktop", mac.data.toString())
        assertEquals("/Users/p/Library/Caches/nebrio-desktop/run", mac.run.toString())
        assertEquals(listOf("/Applications/Nebrio.app"), mac.program.map { it.toString() })
        assertEquals("/Users/p/Library/LaunchAgents/io.github.ljmerza.nebrio.desktop.plist", mac.agent.toString())
        val windows = SystemFolders(SystemKind.Windows, mapOf("LOCALAPPDATA" to "C:\\Users\\p\\AppData\\Local"), "C:\\Users\\p")
        // Written on another system, whose own mark between folders stands before the last name.
        assertEquals("C:\\Users\\p\\AppData\\Local\\nebrio-desktop", windows.data.toString().replace('/', '\\'))
        assertEquals(listOf("C:\\Users\\p\\AppData\\Local\\Programs\\Nebrio"), windows.program.map { it.toString().replace('/', '\\') })
        assertEquals("nebrio-desktop", Keychain.Service)
    }

    @Test fun `owner only, and marked to be left out of backups`() {
        val f = AppFolders(File(s.root, "data").toPath()).prepare(SystemKind.Linux, null)
        for (d in listOf(f.root, f.files, f.blobs, f.copies, f.pasted, f.desktop, f.keys))
            assertEquals("$d", "rwx------", PosixFilePermissions.toString(Files.getPosixFilePermissions(d)))
        assertTrue(Files.readString(f.root.resolve("CACHEDIR.TAG")).startsWith("Signature: 8a477f597d28d172789f06886806bc55"))
        assertTrue(Files.exists(f.root.resolve(".nobackup")))
        f.prepare(SystemKind.Linux, null)   // twice is once
    }

    @Test fun `macOS asks Time Machine to leave it out, once`() {
        s.script("tmutil", "exit 0")
        val f = AppFolders(File(s.root, "data").toPath())
        f.prepare(SystemKind.Mac, s.programs(SystemKind.Mac)); f.prepare(SystemKind.Mac, s.programs(SystemKind.Mac))
        assertEquals(listOf("addexclusion ${f.root}"), s.calls("tmutil"))
    }

    @Test fun `macOS - tmutil failing is tried again next start, and nothing breaks`() {
        s.script("tmutil", "exit 1")
        val f = AppFolders(File(s.root, "data").toPath())
        f.prepare(SystemKind.Mac, s.programs(SystemKind.Mac)); f.prepare(SystemKind.Mac, s.programs(SystemKind.Mac))
        assertEquals(2, s.calls("tmutil").size)
    }

    @Test fun `what is inside the app's own folder, also through a link`() {
        val f = AppFolders(File(s.root, "data").toPath()).prepare(SystemKind.Linux, null)
        val inside = f.copies.resolve("a.txt").also { Files.writeString(it, "x") }
        val outside = File(s.root, "elsewhere.txt").toPath().also { Files.writeString(it, "y") }
        val link = File(s.root, "link.txt").toPath().also { Files.createSymbolicLink(it, inside) }
        assertTrue(f.holds(inside)); assertTrue(f.holds(link)); assertFalse(f.holds(outside))
    }

    @Test fun `an older desktop app beside this one is told of, with how to remove it, and nothing of it is read or written`() {
        val home = File(s.root, "home").apply { mkdirs() }
        fun found(k: SystemKind, env: Map<String, String> = emptyMap()) = OlderDesktop.found(k, env, home.path, s.root)
        for (k in SystemKind.entries) assertEquals(null, found(k, mapOf("LOCALAPPDATA" to home.path)))
        val linux = File(s.root, "opt/nebrio-client").apply { mkdirs() }; File(linux, "app.asar").writeText("theirs")
        assertTrue(linux.setReadable(false) && linux.setExecutable(false))
        try {
            assertEquals("The Nebrio from before is still here. To remove it: sudo apt remove nebrio-client", found(SystemKind.Linux))
            File(s.root, "Applications/Nebrio Client.app").mkdirs()
            assertTrue(found(SystemKind.Mac)!!.contains("Trash"))
            File(home, "Programs\\Nebrio Client").mkdirs()
            assertTrue(found(SystemKind.Windows, mapOf("LOCALAPPDATA" to home.path))!!.contains("Uninstall"))
        } finally { linux.setExecutable(true); linux.setReadable(true) }
        assertEquals("theirs", File(linux, "app.asar").readText())
    }
}
